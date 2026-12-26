// === УПРАВЛЕНИЕ ФОНАРИКОМ (ПОДСВЕТКОЙ КАМЕРЫ) ===
function setupTorchButton(stream) {
    const torchBtn = document.getElementById("btnToggleTorch");
    if (!torchBtn) return;

    window.AppState.torchEnabled = false;
    torchBtn.style.display = "none";
    torchBtn.classList.remove("is-on");
    torchBtn.textContent = "🔦 Подсветка";

    if (!stream) return;
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== "function") return;

    try {
        const caps = track.getCapabilities();
        if (caps && caps.torch) {
            torchBtn.style.display = "inline-flex";
        }
    } catch (_) {}
}

async function toggleCameraTorch() {
    const stream = window.AppState.videoStream;
    const torchBtn = document.getElementById("btnToggleTorch");
    if (!stream || !torchBtn) return;

    const track = stream.getVideoTracks()[0];
    if (!track) return;

    const nextState = !window.AppState.torchEnabled;
    try {
        await track.applyConstraints({ advanced: [{ torch: nextState }] });
        window.AppState.torchEnabled = nextState;
        torchBtn.classList.toggle("is-on", nextState);
        torchBtn.textContent = nextState ? "💡 Выкл. свет" : "🔦 Подсветка";
        triggerHaptic(30);
    } catch (err) {
        console.warn("Не удалось переключить подсветку:", err);
    }
}

// === ОСНОВНОЙ СКАНЕР (ЯЧЕЙКИ, ДВЕРЬ, ПРИВЯЗКА ПК) ===
async function toggleScanner() {
    if (window.AppState.isScanning) {
        stopScanner();
        return;
    }

    const videoContainer = document.getElementById("videoContainer");
    const video = document.getElementById("qrVideo");
    const btnScan = document.getElementById("btnScanDoor");

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: "environment" },
            audio: false
        });
        window.AppState.videoStream = stream;
        window.AppState.isScanning = true;

        video.srcObject = stream;
        video.setAttribute("playsinline", true);
        await video.play();

        videoContainer.style.display = "block";
        btnScan.textContent = "⏹️ Остановить камеру";
        btnScan.classList.add("stop");

        setupTorchButton(stream);
        requestAnimationFrame(scanVideoFrame);
    } catch (err) {
        alert("❌ Не удалось получить доступ к камере. Проверьте разрешения браузера.");
    }
}

function stopScanner() {
    window.AppState.isScanning = false;
    window.AppState.torchEnabled = false;

    const torchBtn = document.getElementById("btnToggleTorch");
    if (torchBtn) {
        torchBtn.style.display = "none";
        torchBtn.classList.remove("is-on");
    }

    if (window.AppState.videoStream) {
        window.AppState.videoStream.getTracks().forEach(t => t.stop());
        window.AppState.videoStream = null;
    }
    const videoContainer = document.getElementById("videoContainer");
    const btnScan = document.getElementById("btnScanDoor");
    if (videoContainer) videoContainer.style.display = "none";
    if (btnScan) {
        btnScan.textContent = "📷 Сканировать QR (Дверь / Ячейка / ПК)";
        btnScan.classList.remove("stop");
    }
}

function scanVideoFrame() {
    if (!window.AppState.isScanning) return;
    const video = document.getElementById("qrVideo");

    if (video && video.readyState === video.HAVE_ENOUGH_DATA) {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        if (typeof jsQR === "function") {
            const code = jsQR(imageData.data, imageData.width, imageData.height, {
                inversionAttempts: "dontInvert"
            });

            if (code && code.data) {
                const rawText = code.data.trim();
                if (isValidWarehouseQr(rawText)) {
                    stopScanner();
                    handleScannedQrPayload(rawText);
                    return;
                }
            }
        }
    }
    requestAnimationFrame(scanVideoFrame);
}

// Фильтр мусорных штрихкодов товаров (пропускаем только QR склада, двери, ПК)
function isValidWarehouseQr(text) {
    if (!text) return false;
    const lower = text.toLowerCase();
    if (lower.startsWith("door:") || lower.startsWith("linkpc:") || lower.startsWith("cell:")) return true;
    // Формат стеллажа 1-01-1 или короткой зоны (ЗП, КБ)
    if (/^\d{1,2}-\d{2}-\d{1,2}$/.test(text)) return true;
    if (/^[А-ЯA-Z]{2,3}$/i.test(text)) return true;
    return false;
}

function handleScannedQrPayload(rawText) {
    const lower = rawText.toLowerCase();
    if (lower.startsWith("door:")) {
        const doorKey = rawText.substring(5).trim();
        executeTimeTrackingDoorLogic(doorKey);
        return;
    }
    if (lower.startsWith("linkpc:")) {
        handleLinkPcQrScanned(rawText);
        return;
    }

    const cleanAddr = rawText.replace(/^cell:/i, "").trim();
    const input = document.getElementById("addressInput");
    if (input) {
        input.value = cleanAddr;
        const clearBtn = document.getElementById("clearInputBtn");
        if (clearBtn) clearBtn.style.display = "flex";
    }
    triggerHaptic(60);
    if (typeof searchAddress === "function") searchAddress();
}

// === СКАНЕР ЭКРАНА БЛОКИРОВКИ (ВХОД ПО QR-БЭЙДЖУ) ===
async function toggleAuthScanner() {
    if (window.AppState.isAuthScanning) {
        stopAuthScanner();
        return;
    }

    const container = document.getElementById("authVideoContainer");
    const video = document.getElementById("authQrVideo");
    const btn = document.getElementById("btnAuthScan");

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: "environment" },
            audio: false
        });
        window.AppState.authVideoStream = stream;
        window.AppState.isAuthScanning = true;

        video.srcObject = stream;
        video.setAttribute("playsinline", true);
        await video.play();

        container.style.display = "block";
        btn.textContent = "⏹️ Отменить сканирование";
        btn.classList.add("stop");

        requestAnimationFrame(scanAuthVideoFrame);
    } catch (err) {
        alert("❌ Нет доступа к камере для сканирования QR-бэйджа.");
    }
}

function stopAuthScanner() {
    window.AppState.isAuthScanning = false;
    if (window.AppState.authVideoStream) {
        window.AppState.authVideoStream.getTracks().forEach(t => t.stop());
        window.AppState.authVideoStream = null;
    }
    const container = document.getElementById("authVideoContainer");
    const btn = document.getElementById("btnAuthScan");
    if (container) container.style.display = "none";
    if (btn) {
        btn.textContent = "📷 Отсканировать QR-бэйдж сотрудника";
        btn.classList.remove("stop");
    }
}

function scanAuthVideoFrame() {
    if (!window.AppState.isAuthScanning) return;
    const video = document.getElementById("authQrVideo");

    if (video && video.readyState === video.HAVE_ENOUGH_DATA) {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        if (typeof jsQR === "function") {
            const code = jsQR(imageData.data, imageData.width, imageData.height, {
                inversionAttempts: "dontInvert"
            });

            if (code && code.data) {
                const raw = code.data.trim();
                if (raw.toLowerCase().startsWith("login:") || raw.toLowerCase().startsWith("demo:")) {
                    stopAuthScanner();
                    activateDeviceByQr(raw);
                    return;
                }
            }
        }
    }
    requestAnimationFrame(scanAuthVideoFrame);
}
