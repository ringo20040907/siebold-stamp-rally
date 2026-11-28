
/* ========================================
   BLEビーコン共通設定
======================================== */

// 全ビーコンで共通のUUID
const BEACON_UUID = "FDA50693-A4E2-4FB1-AFCF-C6EB07647825";

// UUIDの比較用（ハイフンを除去）
const BEACON_UUID_NORMALIZED =
    BEACON_UUID.replace(/-/g, "").toUpperCase();

// Majorは全地点で1
const BEACON_MAJOR = 1;

// iBeaconのManufacturer ID
const APPLE_COMPANY_ID = 0x004C;


/* ========================================
   ビーコンMinorと場所IDの対応

   Minor 1～4：スタンプ地点
   Minor 5～6：通過地点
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

        console.warn(
            "スタンプ状態を読み込めませんでした。",
            error
        );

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

        console.warn(
            "スタンプ状態を保存できませんでした。",
            error
        );

    }
}


const stamps = loadStampState();

let currentLocationId = null;
let currentBeaconLabel = "未検知";
let selectedFloor = 1;

let bleScan = null;

let lastProcessedAtByLocation = new Map();
let detectionHistoryByMinor = new Map();

// 広告を2回確認してから場所を確定
const REQUIRED_DETECTIONS = 2;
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
   UUID・Major・Minorの解析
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

    // iBeaconの先頭2バイトを確認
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
   BLE広告を受信したときの処理
======================================== */

function handleAdvertisement(event) {

    if (
        !event.manufacturerData ||
        typeof event.manufacturerData.get !== "function"
    ) {
        return;
    }

    // AppleのManufacturer IDを取得
    const manufacturerData =
        event.manufacturerData.get(APPLE_COMPANY_ID);

    if (!manufacturerData) {
        return;
    }

    // iBeacon解析
    const beacon = parseIBeacon(manufacturerData);

    if (!beacon) {
        return;
    }

    // UUIDが一致するか確認
    if (
        beacon.uuidNormalized !== BEACON_UUID_NORMALIZED
    ) {
        return;
    }

    // Majorが一致するか確認
    if (beacon.major !== BEACON_MAJOR) {
        return;
    }

    // Minorから設置場所を判定
    const mapping = beaconLocations[beacon.minor];

    if (!mapping) {

        setBLEStatus(
            "登録されていないMinorを受信しました：" +
            beacon.minor
        );

        return;
    }

    const now = Date.now();
    const minorKey = String(beacon.minor);

    // 検知回数を記録
    let history = detectionHistoryByMinor.get(minorKey);

    if (
        !history ||
        now - history.lastSeen > DETECTION_WINDOW_MS
    ) {

        history = {
            count: 0,
            lastSeen: now
        };

    }

    history.count += 1;
    history.lastSeen = now;

    detectionHistoryByMinor.set(minorKey, history);

    // 2回検知するまで確定しない
    if (history.count < REQUIRED_DETECTIONS) {

        setBLEStatus(
            mapping.beaconName +
            "を受信しています。確認中..."
        );

        return;
    }

    const locationId = mapping.locationId;

    const lastProcessedAt =
        lastProcessedAtByLocation.get(locationId) || 0;

    // 同じ場所の連続検知を抑制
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
        " / RSSI " + event.rssi + " dBm"
    );

    // 場所判定後、スタンプ処理へ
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

    if (bleScan && bleScan.active) {

        setBLEStatus("すでにスキャン中です。");

        return;
    }

    try {

        // イベント登録
        navigator.bluetooth.removeEventListener(
            "advertisementreceived",
            handleAdvertisement
        );

        navigator.bluetooth.addEventListener(
            "advertisementreceived",
            handleAdvertisement
        );

        setBLEStatus(
            "Bluetoothの許可を確認しています..."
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

            console.warn(
                "BLEスキャン停止時のエラー",
                error
            );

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
   ビーコン信号を受信したときの処理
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

    // 現在地とフロアを更新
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

    // 未取得の場合だけスタンプを追加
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

    // 取得済みの場合は重複取得しない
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

        // 2階・3階は共通マップ
        map.src = "images/map-upper.jpg";
        map.alt = floor + "階のキャンパスマップ";

    }

    // 選択中フロアに現在地がある場合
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

    // フロアボタンの強調表示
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
   現在地の表示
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

    // 未取得スタンプを取得
    const remainingSpots = Object.keys(stamps).filter(
        function(id) {
            return stamps[id] === false;
        }
    );

    // すべて取得済みの場合
    if (remainingSpots.length === 0) {

        nextDestination.textContent =
            "すべてのスタンプを取得しました！";

        navigationNote.textContent =
            "スタンプラリー達成です。ご参加ありがとうございました！";

        return;
    }

    // 現在地が未取得のスタンプ地点の場合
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

    // 次の未取得スポットを案内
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
   スタンプ数の表示
======================================== */

function updateStampDisplay() {

    const count = Object.values(stamps)
        .filter(Boolean).length;

    const total = Object.keys(stamps).length;

    document.getElementById("stamp-count").textContent =
        count + " / " + total;

}


/* ========================================
   スタンプスポット一覧
======================================== */

function updateStampSpotList() {

    const list =
        document.getElementById("stamp-spot-list");

    list.innerHTML = "";

    Object.keys(locations).forEach(function(locationId) {

        const location = locations[locationId];

        // スタンプ地点だけ表示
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

        // 動画が未完成なら読み込まない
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

            // ページ終了時は停止処理の失敗を無視
        }

    }

});


/* ========================================
   システム起動
======================================== */

initialize();
