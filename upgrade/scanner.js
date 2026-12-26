let isCameraStarting = false;

// === ПОДСВЕТКА КАМЕРЫ (TORCH) ===
function setupTorchButton(stream) {
    const torchBtn = document.getElementById("btnToggleTorch");
    if (!torchBtn) return;

    window.AppState.torchEnabled = false;
    torchBtn.style.display = "none";
    torchBtn.classList.remove("is-on");
    torchBtn.innerText = "🔦 Подсветка";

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
        torchBtn.innerText = nextState ? "💡 Выкл. свет" : "🔦 Подсветка";
        triggerVibration(30);
    } catch (err) {
        console.warn("Не удалось переключить подсветку:", err);
    }
}

function createSafeBarcodeDetector() {
    if (typeof window.BarcodeDetector === "undefined") return null;
    try {
        return new window.BarcodeDetector({ formats: ["qr_code"] });
    } catch (_) {
        return null;
    }
}

// === ОСНОВНОЙ СКАНЕР КАМЕРЫ ===
async function toggleScanner() {
    if (isCameraStarting) return;
    const videoContainer = document.getElementById("videoContainer");
    const video = document.getElementById("webcamVideo");
    const btn = document.getElementById("toggleScanBtn");
    const errBlock = document.getElementById("errorBlock");
    if (errBlock) errBlock.style.display = "none";

    if (!window.AppState.videoStream) {
        isCameraStarting = true;
        try {
            videoContainer.style.display = "block";
            btn.innerText = "⏳ Запуск камеры...";
            btn.style.backgroundColor = "#8e8e93";

            video.setAttribute("playsinline", "");
            video.setAttribute("autoplay", "");
            video.muted = true;

            const stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: "environment" } },
                audio: false
            });
            window.AppState.videoStream = stream;

            video.srcObject = stream;
            await video.play();
            btn.innerText = "🛑 Остановить сканер";
            btn.style.backgroundColor = "#ff3b30";

            setupTorchButton(stream);
            startQrDetectionLoop(video);
        } catch (err) {
            if (typeof showError === "function") showError("Не удалось получить доступ к камере: " + err.message);
            playErrorBeep();
            stopCamera();
        } finally {
            isCameraStarting = false;
        }
    } else {
        stopCamera();
    }
}

function startQrDetectionLoop(video) {
    let detector = createSafeBarcodeDetector();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const loop = () => {
        if (!window.AppState.videoStream) return;
        if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
            requestAnimationFrame(loop);
            return;
        }

        if (detector) {
            detector.detect(video).then(barcodes => {
                if (!window.AppState.videoStream) return;
                if (barcodes.length > 0) {
                    handleFoundQr(barcodes[0].rawValue.trim());
                    stopCamera();
                    return;
                }
                requestAnimationFrame(loop);
            }).catch(() => {
                detector = null;
                requestAnimationFrame(loop);
            });
            return;
        }

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

        if (typeof jsQR === "function") {
            const code = jsQR(imageData.data, canvas.width, canvas.height);
            if (code) {
                handleFoundQr(code.data.trim());
                stopCamera();
                return;
            }
        }
        requestAnimationFrame(loop);
    };
    loop();
}

function stopCamera() {
    const videoContainer = document.getElementById("videoContainer");
    const video = document.getElementById("webcamVideo");
    const btn = document.getElementById("toggleScanBtn");
    const torchBtn = document.getElementById("btnToggleTorch");

    window.AppState.torchEnabled = false;
    if (torchBtn) {
        torchBtn.style.display = "none";
        torchBtn.classList.remove("is-on");
    }

    if (window.AppState.videoStream) {
        window.AppState.videoStream.getTracks().forEach(track => track.stop());
        window.AppState.videoStream = null;
    }
    if (video) video.srcObject = null;
    if (videoContainer) videoContainer.style.display = "none";
    if (btn) {
        btn.innerText = "📷 Включить сканер";
        btn.style.backgroundColor = "#34c759";
    }
}

// === ФИЛЬТР ШТРИХКОДОВ (ДВЕРЬ / ПК / АРТИКУЛ / ЯЧЕЙКА) ===
async function handleFoundQr(rawValue) {
    // 1. Ключ от двери
    if (rawValue.length > 15 && rawValue.startsWith("$#@")) {
        await executeTimeTrackingDoorLogic(rawValue);
        return;
    }

    // 2. Привязка десктоп-сессии (через GAS)
    if (rawValue.startsWith("linkpc:")) {
        const pcSessionId = rawValue.split(":")[1];
        if (!window.AppState.currentPickerName) {
            if (typeof showError === "function") showError("Ошибка: Авторизовать ПК может только вошедший в систему сотрудник!");
            playErrorBeep();
            return;
        }
        const savedToken = localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN);
        if (!savedToken || !pcSessionId) return;

        if (confirm(`Авторизовать компьютер под вашим именем (${window.AppState.currentPickerName})?`)) {
            try {
                const res = await gasFetch("linkpc", {}, {
                    method: "POST",
                    body: { token: savedToken, session_id: pcSessionId },
                    isUserAction: true
                });
                if (res && res.ok) {
                    alert("Компьютер успешно авторизован! Он войдет в систему автоматически через секунду.");
                } else {
                    throw new Error(res && res.error ? res.error : "Ошибка записи сессии.");
                }
            } catch (err) {
                alert("Не удалось передать авторизацию: " + err.message);
                playErrorBeep();
            }
        }
        return;
    }

    // 3. Активация устройства
    if (rawValue.toLowerCase().startsWith("login:")) {
        if (window.AppState.currentPickerName) {
            if (typeof showError === "function") showError(`Запрещено: Устройство уже закреплено за сотрудником ${window.AppState.currentPickerName}!`);
            playErrorBeep();
            return;
        }
        await executeSecureLogin(rawValue);
        return;
    }

    // 4. Артикул товара
    if (rawValue.startsWith("#")) {
        const input = document.getElementById("addressInput");
        if (input) input.value = rawValue;
        if (typeof syncHashBtnState === "function") syncHashBtnState();
        if (typeof searchAddress === "function") searchAddress();
        return;
    }

    // 5. Адрес ячейки или короткая зона
    const isOnlyDigits = /^\d+$/.test(rawValue) && (rawValue.length === 4 || rawValue.length === 5);
    const isShortZone = rawValue.length <= 3;
    const isMaskWithDashes = rawValue.includes("-");

    if (isOnlyDigits || isShortZone || isMaskWithDashes) {
        const input = document.getElementById("addressInput");
        if (input) input.value = rawValue;
        if (typeof syncHashBtnState === "function") syncHashBtnState();
        if (typeof searchAddress === "function") searchAddress();
        return;
    }

    if (typeof showError === "function") showError(`Отфильтрован неизвестный штрихкод (Мусор): "${rawValue}"`);
    playErrorBeep();
}

// === ГОСТЕВОЙ СКАНЕР НА ЭКРАНЕ БЛОКИРОВКИ ===
async function toggleGuestScanner() {
    if (isCameraStarting) return;
    const videoContainer = document.getElementById("guestVideoContainer");
    const video = document.getElementById("guestWebcamVideo");
    const btn = document.getElementById("guestScanBtn");
    const errBlock = document.getElementById("guestErrorBlock");
    if (errBlock) errBlock.style.display = "none";

    if (!window.AppState.authVideoStream) {
        isCameraStarting = true;
        try {
            videoContainer.style.display = "block";
            btn.innerText = "⏳ Запуск камеры...";
            btn.style.backgroundColor = "#8e8e93";

            video.setAttribute("playsinline", "");
            video.setAttribute("autoplay", "");
            video.muted = true;

            const stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: "environment" } },
                audio: false
            });
            window.AppState.authVideoStream = stream;
            video.srcObject = stream;
            await video.play();
            btn.innerText = "🛑 Остановить сканер";
            btn.style.backgroundColor = "#ff3b30";
            startGuestQrLoop(video);
        } catch (err) {
            if (errBlock) {
                errBlock.innerText = "Не удалось включить камеру: " + err.message;
                errBlock.style.display = "block";
            }
            playErrorBeep();
            stopGuestCamera();
        } finally {
            isCameraStarting = false;
        }
    } else {
        stopGuestCamera();
    }
}

function startGuestQrLoop(video) {
    let detector = createSafeBarcodeDetector();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const loop = () => {
        if (!window.AppState.authVideoStream) return;
        if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
            requestAnimationFrame(loop);
            return;
        }

        const processCode = async (raw) => {
            stopGuestCamera();
            if (raw.toLowerCase().startsWith("login:")) {
                await executeSecureLogin(raw);
            } else if (raw.toLowerCase().startsWith("demo:")) {
                await tryActivateDemoInvite(raw);
            } else {
                const errBlock = document.getElementById("guestErrorBlock");
                if (errBlock) {
                    errBlock.innerText = "Этот QR-код не предназначен для входа. Отсканируйте QR сотрудника (login:...) или пригласительный QR.";
                    errBlock.style.display = "block";
                }
                playErrorBeep();
            }
        };

        if (detector) {
            detector.detect(video).then(barcodes => {
                if (!window.AppState.authVideoStream) return;
                if (barcodes.length > 0) {
                    processCode(barcodes[0].rawValue.trim());
                    return;
                }
                requestAnimationFrame(loop);
            }).catch(() => {
                detector = null;
                requestAnimationFrame(loop);
            });
            return;
        }

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        if (typeof jsQR === "function") {
            const code = jsQR(imageData.data, canvas.width, canvas.height);
            if (code) {
                processCode(code.data.trim());
                return;
            }
        }
        requestAnimationFrame(loop);
    };
    loop();
}

function stopGuestCamera() {
    const videoContainer = document.getElementById("guestVideoContainer");
    const video = document.getElementById("guestWebcamVideo");
    const btn = document.getElementById("guestScanBtn");
    if (window.AppState.authVideoStream) {
        window.AppState.authVideoStream.getTracks().forEach(track => track.stop());
        window.AppState.authVideoStream = null;
    }
    if (video) video.srcObject = null;
    if (videoContainer) videoContainer.style.display = "none";
    if (btn) {
        btn.innerText = "📷 Активировать по QR-коду";
        btn.style.backgroundColor = "#34c759";
    }
}
