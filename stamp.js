
/* ========================================
   BLEビーコン共通設定
======================================== */

// 全ビーコン共通のUUID
const BEACON_UUID = "FDA50693-A4E2-4FB1-AFCF-C6EB07647825";

// UUID比較用（ハイフン除去）
const BEACON_UUID_NORMALIZED =
    BEACON_UUID.replace(/-/g, "").toUpperCase();

// 全ビーコン共通Major
const BEACON_MAJOR = 1;

// iBeaconのManufacturer ID
const APPLE_COMPANY_ID = 0x004C;


/* ========================================
   ビーコンMinorと場所IDの対応
======================================== */

const beaconLocations = {
    1: { locationId: "spot01", beaconName: "R1Beacon" },
    2: { locationId: "spot02", beaconName: "R2Beacon" },
    3: { locationId: "spot03", beaconName: "R3Beacon" },
    4: { locationId: "spot04", beaconName: "R4Beacon" },
    5: { locationId: "stair01", beaconName: "R5Beacon" },
    6: { locationId: "stair02", beaconName: "R6Beacon" }
};


/* ========================================
   場所の設定
   x・yはマップ上の位置（％）
   現在は仮の座標
======================================== */

const locations = {

    spot01: {
        name: "フューチャーコリドー前",
        floor: 1,
        stamp: true,
        x: 50,
        y: 50,
        nearby: ["フューチャーコリドー"],
        video: ""
    },

    spot02: {
        name: "情報セキュリティ演習室前",
        floor: 1,
        stamp: true,
        x: 50,
        y: 50,
        nearby: ["情報セキュリティ演習室"],
        video: ""
    },

    spot03: {
        name: "コミュニケーション・ワークスペース前",
        floor: 2,
        stamp: true,
        x: 50,
        y: 50,
        nearby: ["コミュニケーション・ワークスペース"],
        video: ""
    },

    spot04: {
        name: "学生実験室前",
        floor: 3,
        stamp: true,
        x: 50,
        y: 50,
        nearby: ["学生実験室"],
        video: ""
    },

    stair01: {
        name: "2階階段踊り場",
        floor: 2,
        stamp: false,
        x: 50,
        y: 50,
        nearby: ["階段"],
        video: ""
    },

    stair02: {
        name: "3階階段踊り場",
        floor: 3,
        stamp: false,
        x: 50,
        y: 50,
        nearby: ["階段"],
        video: ""
    }
};


/* ========================================
   スタンプ状態の保存
======================================== */

const STAMP_STORAGE_KEY = "sieboldDigitalStampStateV1";

function loadStampState() {

    const initialState = {
        spot01: false,
        spot02: false,
        spot03: false,
        spot04: false
    };

    try {

        const saved = localStorage.getItem(STAMP_STORAGE_KEY);

        if (!saved) {
            return initialState;
        }

        const parsed = JSON.parse(saved);

        Object.keys(initialState).forEach(function(id) {
            initialState[id] = parsed[id] === true;
        });

    } catch (error) {

        console.warn("スタンプ状態の読み込みエラー", error);

    }

    return initialState;
}


function saveStampState() {

    try {

        localStorage.setItem(
            STAMP_STORAGE_KEY,
            JSON.stringify(stamps)
        );

    } catch (error) {

        console.warn("スタンプ状態の保存エラー", error);

    }
}


const stamps = loadStampState();

let currentLocationId = null;
let currentBeaconLabel = "未検知";
let selectedFloor = 1;

let bleScan = null;

let lastProcessedAtByLocation = new Map();
let detectionHistoryByMinor = new Map();

const REQUIRED_DETECTIONS = 1;
const DETECTION_WINDOW_MS = 6000;
const SAME_LOCATION_COOLDOWN_MS = 5000;


/* ========================================
   BLE画面表示
======================================== */

function setBLEStatus(message) {

    const element = document.getElementById("ble-status");

    if (element) {
        element.textContent = message;
    }

}


function setScanButtons(isScanning) {

    const startButton = document.getElementById("ble-start");
    const stopButton = document.getElementById("ble-stop");

    if (startButton) {
        startButton.disabled = isScanning;
    }

    if (stopButton) {
        stopButton.disabled = !isScanning;
    }

}


/* ========================================
   iBeaconデータ解析
======================================== */

function parseIBeacon(dataView) {

    if (!dataView || dataView.byteLength < 23) {
        return null;
    }

    const bytes = new Uint8Array(
        dataView.buffer,
        dataView.byteOffset,
        dataView.byteLength
    );

    // iBeacon形式の確認
    if (
        bytes[0] !== 0x02 ||
        bytes[1] !== 0x15
    ) {
        return null;
    }

    // UUID取得
    const uuidHex = Array.from(bytes.slice(2, 18))
        .map(function(byte) {
            return byte.toString(16).padStart(2, "0");
        })
        .join("")
        .toUpperCase();

    const uuid = [
        uuidHex.slice(0, 8),
        uuidHex.slice(8, 12),
        uuidHex.slice(12, 16),
        uuidHex.slice(16, 20),
        uuidHex.slice(20, 32)
    ].join("-");

    // Major取得
    const major =
        (bytes[18] << 8) | bytes[19];

    // Minor取得
    const minor =
        (bytes[20] << 8) | bytes[21];

    // 測定電力
    const measuredPower =
        bytes[22] > 127
            ? bytes[22] - 256
            : bytes[22];

    return {
        uuid: uuid,
        uuidNormalized: uuidHex,
        major: major,
        minor: minor,
        measuredPower: measuredPower
    };

}


/* ========================================
   BLE広告受信処理
======================================== */

function handleAdvertisement(event) {

    const deviceName = event.device.name || "名前なし";
    const rssi = event.rssi;

    // Manufacturer Dataの有無を確認
    if (
        !event.manufacturerData ||
        typeof event.manufacturerData.get !== "function"
    ) {

        if (/R1Beacon|R2Beacon/i.test(deviceName)) {

            setBLEStatus(
                "ビーコンを検知しましたが、メーカー情報がありません。" +
                " デバイス：" + deviceName
            );

        }

        return;
    }

    // Manufacturer ID一覧を取得
    const companyIds = Array.from(
        event.manufacturerData.keys()
    );

    // AppleのManufacturer IDを取得
    const data =
        event.manufacturerData.get(APPLE_COMPANY_ID);

    // Appleの広告データがない場合
    if (!data) {

        if (/R1Beacon|R2Beacon/i.test(deviceName)) {

            setBLEStatus(
                "ビーコンを検知しましたが、iBeacon広告が確認できません。" +
                " デバイス：" + deviceName +
                " / RSSI：" + rssi +
                " / Manufacturer ID：" +
                companyIds.map(function(id) {
                    return "0x" + id.toString(16);
                }).join(", ")
            );

        }

        return;
    }

    // iBeaconデータを解析
    const beacon = parseIBeacon(data);

    // iBeacon形式ではない場合
    if (!beacon) {

        const bytes = Array.from(
            new Uint8Array(
                data.buffer,
                data.byteOffset,
                data.byteLength
            )
        );

        const rawData = bytes.map(function(byte) {
            return byte.toString(16).padStart(2, "0");
        }).join(" ");

        setBLEStatus(
            "Appleの広告を受信しましたが、iBeacon形式ではありません。" +
            " デバイス：" + deviceName +
            " / データ：" + rawData
        );

        return;
    }

    // UUID確認
    if (
        beacon.uuidNormalized !== BEACON_UUID_NORMALIZED
    ) {

        setBLEStatus(
            "iBeacon受信：UUIDが一致しません。" +
            " 取得：" + beacon.uuid +
            " / 期待：" + BEACON_UUID
        );

        return;
    }

    // Major確認
    if (beacon.major !== BEACON_MAJOR) {

        setBLEStatus(
            "iBeacon受信：Majorが一致しません。" +
            " 取得：" + beacon.major +
            " / 期待：" + BEACON_MAJOR
        );

        return;
    }

    // Minorから設置場所を判定
    const mapping = beaconLocations[beacon.minor];

    if (!mapping) {

        setBLEStatus(
            "UUID・Major一致。未登録のMinorです：" +
            beacon.minor
        );

        return;
    }

    const locationId = mapping.locationId;
    const now = Date.now();

    // Minorごとの検知履歴
    let history =
        detectionHistoryByMinor.get(String(beacon.minor));

    if (
        !history ||
        now - history.lastSeen > DETECTION_WINDOW_MS
    ) {

        history = {
            count: 0,
            lastSeen: now
        };

    }

    history.count++;
    history.lastSeen = now;

    detectionHistoryByMinor.set(
        String(beacon.minor),
        history
    );

    // 2回検知するまで場所を確定しない
    if (history.count < REQUIRED_DETECTIONS) {

        setBLEStatus(
            "iBeaconを受信しました！確認中..." +
            " 場所：" + locations[locationId].name +
            " / " + history.count + "/2回"
        );

        return;
    }

    // 同じ場所の連続処理を抑制
    const lastProcessedAt =
        lastProcessedAtByLocation.get(locationId) || 0;

    if (
        currentLocationId === locationId &&
        now - lastProcessedAt < SAME_LOCATION_COOLDOWN_MS
    ) {
        return;
    }

    lastProcessedAtByLocation.set(locationId, now);

    const beaconLabel =
        mapping.beaconName +
        "（Major " + beacon.major +
        " / Minor " + beacon.minor + "）";

    setBLEStatus(
        "検知成功：" +
        locations[locationId].name +
        " / RSSI：" + rssi + " dBm"
    );

    // 場所更新・スタンプ獲得
    receiveSignal(locationId, beaconLabel);

}


/* ========================================
   BLEスキャン開始
======================================== */

async function startBLEScan() {

    if (!window.isSecureContext) {

        setBLEStatus(
            "HTTPSでページを開いてください。"
        );

        return;
    }

    if (
        !navigator.bluetooth ||
        typeof navigator.bluetooth.requestLEScan !== "function"
    ) {

        setBLEStatus(
            "このブラウザではBLE広告スキャンを利用できません。"
        );

        return;
    }

    if (bleScan) {

        setBLEStatus("すでにスキャン中です。");

        return;
    }

    try {

        // 前回のイベント登録を解除
        navigator.bluetooth.removeEventListener(
            "advertisementreceived",
            handleAdvertisement
        );

        // 広告受信イベントを登録
        navigator.bluetooth.addEventListener(
            "advertisementreceived",
            handleAdvertisement
        );

        setBLEStatus(
            "Bluetooth広告の受信を開始しています..."
        );

        // BLEスキャン開始
        bleScan = await navigator.bluetooth.requestLEScan({
            acceptAllAdvertisements: true,
            keepRepeatedDevices: true
        });

        setScanButtons(true);

        setBLEStatus(
            "BLEスキャン中です。登録済みビーコンを探しています。"
        );

    } catch (error) {

        bleScan = null;

        setScanButtons(false);

        navigator.bluetooth.removeEventListener(
            "advertisementreceived",
            handleAdvertisement
        );

        setBLEStatus(
            "スキャンを開始できませんでした：" +
            error.name + " / " + error.message
        );

    }

}


/* ========================================
   BLEスキャン停止
======================================== */

function stopBLEScan() {

    if (bleScan) {

        try {

            bleScan.stop();

        } catch (error) {

            console.warn("BLE停止エラー", error);

        }

        bleScan = null;

    }

    if (navigator.bluetooth) {

        navigator.bluetooth.removeEventListener(
            "advertisementreceived",
            handleAdvertisement
        );

    }

    setScanButtons(false);

    setBLEStatus("BLEスキャンを停止しました。");

}


/* ========================================
   ビーコン受信時の場所更新
======================================== */

function receiveSignal(locationId, beaconLabel) {

    const location = locations[locationId];

    if (!location) {

        console.warn(
            "登録されていない場所です：",
            locationId
        );

        return;
    }

    // 現在地・ビーコンを更新
    currentLocationId = locationId;

    currentBeaconLabel =
        beaconLabel || ("テスト信号：" + locationId);

    selectedFloor = location.floor;

    showFloor(selectedFloor);

    updateLocationInfo();
    updateVideo();

    // 通過地点ではスタンプを取得しない
    if (!location.stamp) {

        updateNavigationInfo();

        return;
    }

    // 取得済みでなければスタンプ追加
    if (!stamps[locationId]) {

        stamps[locationId] = true;

        saveStampState();

        updateStampDisplay();
        updateStampSpotList();
        updateNavigationInfo();

        alert(
            "「" + location.name +
            "」のスタンプを獲得しました！"
        );

        return;
    }

    // 取得済みなら重複取得しない
    updateNavigationInfo();

}


/* ========================================
   フロア切り替え
======================================== */

function showFloor(floor) {

    selectedFloor = floor;

    document.getElementById("floor-label").textContent =
        floor + "F";

    const map = document.getElementById("campus-map");
    const pin = document.getElementById("current-pin");
    const mapMessage = document.getElementById("map-message");

    if (floor === 1) {

        map.src = "images/map-1f.jpg";
        map.alt = "1階のキャンパスマップ";

    } else {

        map.src = "images/map-upper.jpg";
        map.alt = floor + "階のキャンパスマップ";

    }

    // 現在地が選択中フロアにある場合
    if (
        currentLocationId !== null &&
        locations[currentLocationId].floor === floor
    ) {

        const location = locations[currentLocationId];

        pin.style.display = "block";

        pin.style.left = location.x + "%";
        pin.style.top = location.y + "%";

        mapMessage.textContent =
            floor + "階の現在地：" + location.name;

    } else {

        pin.style.display = "none";

        if (currentLocationId === null) {

            mapMessage.textContent =
                "信号を受信すると、現在地が地図に表示されます。";

        } else {

            mapMessage.textContent =
                "現在地は" +
                locations[currentLocationId].floor +
                "階です。";

        }

    }

    // フロアボタンの強調
    document.querySelectorAll(".floor-switcher button")
        .forEach(function(button) {

            button.classList.remove("active-floor");

        });

    const buttons =
        document.querySelectorAll(".floor-switcher button");

    if (buttons[floor - 1]) {

        buttons[floor - 1].classList.add("active-floor");

    }

}


/* ========================================
   現在地表示
======================================== */

function updateLocationInfo() {

    if (currentLocationId === null) {
        return;
    }

    const location = locations[currentLocationId];

    document.getElementById("location-message").textContent =
        "現在地：" +
        location.name +
        "（" + location.floor + "階）";

}


/* ========================================
   現在地・ビーコン・次の目的地
======================================== */

function updateNavigationInfo() {

    const currentPlace =
        document.getElementById("current-place");

    const currentBeacon =
        document.getElementById("current-beacon");

    const nextDestination =
        document.getElementById("next-destination");

    const navigationNote =
        document.getElementById("navigation-note");

    if (currentLocationId === null) {

        currentPlace.textContent = "未検知";
        currentBeacon.textContent = "未検知";

        nextDestination.textContent =
            "ビーコン信号を受信してください。";

        navigationNote.textContent =
            "現在地が検知されると、次のスタンプスポットを案内します。";

        return;
    }

    const location = locations[currentLocationId];

    currentPlace.textContent =
        location.name +
        "（" + location.floor + "階）";

    currentBeacon.textContent = currentBeaconLabel;

    // 未取得のスタンプ地点
    const remainingSpots = Object.keys(stamps).filter(
        function(id) {
            return stamps[id] === false;
        }
    );

    // 全スタンプ取得済み
    if (remainingSpots.length === 0) {

        nextDestination.textContent =
            "すべてのスタンプを取得しました！";

        navigationNote.textContent =
            "スタンプラリー達成です。ご参加ありがとうございました！";

        return;
    }

    // 現在地が未取得スタンプ地点
    if (
        location.stamp &&
        !stamps[currentLocationId]
    ) {

        nextDestination.textContent =
            location.name +
            "でスタンプを取得しましょう。";

        navigationNote.textContent =
            "現在地はスタンプスポットです。";

        return;
    }

    // 次の目的地を案内
    const nextId = remainingSpots[0];

    const nextLocation = locations[nextId];

    nextDestination.textContent =
        nextLocation.name +
        "（" + nextLocation.floor + "階）";

    navigationNote.textContent =
        "次の目的地は" +
        nextLocation.name +
        "です。地図を確認して移動してください。";

}


/* ========================================
   スタンプ数表示
======================================== */

function updateStampDisplay() {

    const count = Object.values(stamps)
        .filter(Boolean).length;

    const total = Object.keys(stamps).length;

    document.getElementById("stamp-count").textContent =
        count + " / " + total;

}


/* ========================================
   スタンプ設置場所一覧
======================================== */

function updateStampSpotList() {

    const list =
        document.getElementById("stamp-spot-list");

    list.innerHTML = "";

    Object.keys(locations).forEach(function(locationId) {

        const location = locations[locationId];

        // 通過地点は表示しない
        if (!location.stamp) {
            return;
        }

        const li = document.createElement("li");

        const collected = stamps[locationId];

        li.textContent =
            location.name +
            "（" + location.floor + "階）" +
            (collected
                ? " - 取得済み"
                : " - 未取得");

        if (collected) {
            li.classList.add("collected");
        }

        list.appendChild(li);

    });

}


/* ========================================
   場所の紹介動画
======================================== */

function updateVideo() {

    const video =
        document.getElementById("location-video");

    const videoLocation =
        document.getElementById("video-location");

    if (currentLocationId === null) {

        videoLocation.textContent =
            "場所を検知すると、その場所の紹介動画を表示します。";

        video.removeAttribute("src");

        video.load();

        return;
    }

    const location = locations[currentLocationId];

    videoLocation.textContent =
        "現在地：" + location.name;

    if (location.video) {

        if (
            video.getAttribute("src") !== location.video
        ) {

            video.src = location.video;

            video.load();

        }

    } else {

        video.removeAttribute("src");

        video.load();

    }

}


/* ========================================
   開発者用テストボタン
======================================== */

function updateTestButtons() {

    const container =
        document.getElementById("test-buttons");

    container.innerHTML = "";

    Object.keys(locations).forEach(function(locationId) {

        const location = locations[locationId];

        const button = document.createElement("button");

        button.type = "button";

        button.textContent =
            location.name +
            "の信号を受信" +
            (location.stamp
                ? "（スタンプ地点）"
                : "（通過地点）");

        button.addEventListener("click", function() {

            receiveSignal(
                locationId,
                "テスト信号：" + locationId
            );

        });

        container.appendChild(button);

    });

}


/* ========================================
   スタンプ取得状況のリセット
======================================== */

function resetStamps() {

    const confirmed = window.confirm(
        "獲得した4つのスタンプをすべて未取得に戻しますか？"
    );

    if (!confirmed) {
        return;
    }

    Object.keys(stamps).forEach(function(id) {

        stamps[id] = false;

    });

    saveStampState();

    updateStampDisplay();
    updateStampSpotList();
    updateNavigationInfo();

    alert("スタンプ取得状況をリセットしました。");

}


/* ========================================
   初期化
======================================== */

function initialize() {

    updateStampDisplay();

    updateStampSpotList();

    updateTestButtons();

    showFloor(1);

    updateNavigationInfo();

    updateVideo();

    setScanButtons(false);

}


/* ========================================
   ボタンのイベント登録
======================================== */

document.getElementById("ble-start")
    .addEventListener("click", startBLEScan);

document.getElementById("ble-stop")
    .addEventListener("click", stopBLEScan);

document.getElementById("reset-stamps")
    .addEventListener("click", resetStamps);


/* ========================================
   ページを離れるときにBLE停止
======================================== */

window.addEventListener("pagehide", function() {

    if (bleScan) {

        try {

            bleScan.stop();

        } catch (error) {

            console.warn("ページ終了時のBLE停止エラー", error);

        }

    }

});


/* ========================================
   システム起動
======================================== */

initialize();
