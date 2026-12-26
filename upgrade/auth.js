function isDesktopClient() {
    const ua = navigator.userAgent || "";
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
    const isIpadOS = (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    return !isMobile && !isIpadOS;
}

// === АВТОРИЗАЦИЯ ПО ТОКЕНУ И ДЕМО-ССЫЛКЕ ===
async function checkDeviceAuthorization() {
    const urlParams = new URLSearchParams(window.location.search);
    const inviteCode = urlParams.get("invite");
    if (inviteCode) {
        const demoActivated = await tryActivateDemoInvite(inviteCode.trim());
        if (demoActivated) return;
    }

    const sessionDemoCode = sessionStorage.getItem("wms_demo_code");
    if (sessionDemoCode) {
        const demoActivated = await tryActivateDemoInvite(sessionDemoCode);
        if (demoActivated) return;
    }

    const savedToken = localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN);
    if (!savedToken) {
        setViewingMode();
        return;
    }

    try {
        const res = await gasFetch("check_auth", { token: savedToken }, { method: "GET", isUserAction: true });

        if (res && res.ok && res.employee) {
            const employee = res.employee;
            window.AppState.isAuthorized = true;
            window.AppState.isDemoMode = false;
            window.AppState.currentPickerName = employee.name;
            window.AppState.pickerStatus = employee.status || "отдыхаю";
            window.AppState.currentPickerRole = employee.role || "Кладовщик";
            updateAuthUiVisuals();
            if (typeof manageChatPolling === "function") manageChatPolling();
        } else if (res && res.not_found) {
            localStorage.removeItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN);
            setViewingMode();
        } else {
            throw new Error("Некорректный ответ сервера авторизации");
        }
    } catch (err) {
        console.error("Сетевая ошибка авто-авторизации:", err);
        const statusText = document.getElementById("authStatusText");
        const statusBar = document.getElementById("secureAuthBar");
        if (statusText && statusBar) {
            statusText.innerHTML = `⚠️ Нет связи с сервером <button onclick="checkDeviceAuthorization()" style="margin-left:6px; padding:3px 8px; background:#007aff; color:white; border:none; border-radius:5px; font-size:12px; font-weight:bold; cursor:pointer;">🔄 Повторить</button>`;
            statusBar.style.backgroundColor = "#fff3cd";
            statusText.style.color = "#856404";
        }
    }
}

async function tryActivateDemoInvite(inviteCode) {
    try {
        const fullQrCode = inviteCode.toLowerCase().startsWith("demo:") ? inviteCode : `demo:${inviteCode}`;
        const res = await gasFetch("check_demo", { code: fullQrCode }, { method: "GET", isUserAction: true });

        if (res && res.ok) {
            window.AppState.isAuthorized = true;
            window.AppState.isDemoMode = true;
            window.AppState.currentPickerName = null;
            window.AppState.pickerStatus = "отдыхаю";
            window.AppState.currentPickerRole = "Гость";
            sessionStorage.setItem("wms_demo_code", res.full_code || fullQrCode);
            updateAuthUiVisuals();
            return true;
        } else {
            sessionStorage.removeItem("wms_demo_code");
            alert("❌ Пригласительная ссылка недействительна или срок демонстрации завершен.");
            return false;
        }
    } catch (err) {
        console.error("Ошибка проверки пригласительного кода:", err);
        return false;
    }
}

function setViewingMode() {
    if (typeof stopGuestCamera === "function") stopGuestCamera();
    window.AppState.isAuthorized = false;
    window.AppState.isDemoMode = false;
    window.AppState.currentPickerName = null;
    window.AppState.pickerStatus = "отдыхаю";
    window.AppState.currentPickerRole = "Кладовщик";
    sessionStorage.removeItem("wms_demo_code");

    const statusText = document.getElementById("authStatusText");
    const statusBar = document.getElementById("secureAuthBar");
    const cornerBtn = document.getElementById("cornerActionBtn");
    const managerBlock = document.getElementById("managerSettingsBlock");
    const pickerHistoryBlock = document.getElementById("pickerHistorySettingsBlock");
    const lockedScreen = document.getElementById("lockedAccessScreen");
    const workspace = document.getElementById("authorizedWorkspace");

    if (statusText) {
        statusText.innerText = "Статус: 🔒 Не авторизован";
        statusText.style.color = "#ff3b30";
    }
    if (statusBar) statusBar.style.backgroundColor = "#ffe5e5";
    if (cornerBtn) cornerBtn.style.display = "none";
    if (managerBlock) managerBlock.style.display = "none";
    if (pickerHistoryBlock) pickerHistoryBlock.style.display = "none";

    if (workspace) workspace.style.display = "none";
    if (lockedScreen) lockedScreen.style.display = "flex";

    const linkPcBtn = document.getElementById("linkPcBtn");
    if (linkPcBtn) {
        const isDesktop = isDesktopClient();
        linkPcBtn.style.display = isDesktop ? "block" : "none";
    }

    const myClaimsSection = document.getElementById("myActiveClaimsSection");
    if (myClaimsSection) myClaimsSection.style.display = "none";
    const reachSection = document.getElementById("reachTasksSection");
    if (reachSection) reachSection.style.display = "none";

    stopDesktopLinking();
    if (typeof clearSearchResults === "function") clearSearchResults();
    if (typeof manageChatPolling === "function") manageChatPolling();
}

// === КОМПАКТНАЯ ОТРИСОВКА ПЛАШКИ СОТРУДНИКА И КНОПКИ В УГЛУ (🕒 / 🚪) ===
function updateAuthUiVisuals() {
    if (typeof stopGuestCamera === "function") stopGuestCamera();
    const statusText = document.getElementById("authStatusText");
    const statusBar = document.getElementById("secureAuthBar");
    const managerBlock = document.getElementById("managerSettingsBlock");
    const pickerHistoryBlock = document.getElementById("pickerHistorySettingsBlock");
    const cornerBtn = document.getElementById("cornerActionBtn");
    const linkPcBtn = document.getElementById("linkPcBtn");
    const lockedScreen = document.getElementById("lockedAccessScreen");
    const workspace = document.getElementById("authorizedWorkspace");
    const chatTabBtn = document.getElementById("tabChatBtn");

    if (lockedScreen) lockedScreen.style.display = "none";
    if (workspace) workspace.style.display = "block";
    if (linkPcBtn) linkPcBtn.style.display = "none";

    const isDesktop = isDesktopClient();

    if (window.AppState.isDemoMode) {
        statusText.innerHTML = `🎭 <strong>Демо-режим</strong> (Только просмотр)`;
        statusBar.style.backgroundColor = "#eef2ff";
        statusText.style.color = "#4f46e5";
        if (cornerBtn) {
            cornerBtn.style.display = "flex";
            cornerBtn.className = "corner-action-btn logout-mode";
            cornerBtn.innerText = "🚪";
            cornerBtn.title = "Выйти из демо-режима";
        }
        if (chatTabBtn) chatTabBtn.style.display = "none";
        if (managerBlock) managerBlock.style.display = "none";
        if (pickerHistoryBlock) pickerHistoryBlock.style.display = "none";
        return;
    }

    if (chatTabBtn) chatTabBtn.style.display = "block";

    if (managerBlock) {
        if (window.AppState.currentPickerRole === "ЗавСклад") {
            managerBlock.style.display = "flex";
            document.getElementById("managerNotifyToggle").checked = localStorage.getItem("wms_mgr_notify") !== "false";
            document.getElementById("managerRestNotifyToggle").checked = localStorage.getItem("wms_mgr_rest_notify") === "true";
            if (typeof toggleManagerNotifications === "function") toggleManagerNotifications();
        } else {
            managerBlock.style.display = "none";
        }
    }

    if (pickerHistoryBlock) {
        if (window.AppState.currentPickerName && (window.AppState.currentPickerRole === "Кладовщик" || window.AppState.currentPickerRole === "Карщик")) {
            pickerHistoryBlock.style.display = "flex";
            const ownToggle = document.getElementById("pickerOwnClaimsToggle");
            if (ownToggle) {
                ownToggle.checked = localStorage.getItem("wms_picker_own_claims") === "true";
            }
        } else {
            pickerHistoryBlock.style.display = "none";
        }
    }

    const isWorking = (window.AppState.pickerStatus === "работаю");

    if (cornerBtn) {
        if (!window.AppState.currentPickerName) {
            cornerBtn.style.display = "none";
        } else if (isWorking && !isDesktop) {
            cornerBtn.style.display = "flex";
            cornerBtn.className = "corner-action-btn manual-close-mode";
            cornerBtn.innerText = "🕒";
            cornerBtn.title = "Закрыть смену вручную без QR";
        } else {
            cornerBtn.style.display = "flex";
            cornerBtn.className = "corner-action-btn logout-mode";
            cornerBtn.innerText = "🚪";
            cornerBtn.title = "Выйти из учетной записи";
        }
    }

    if (isWorking) {
        statusText.innerHTML = `👤 [${escapeHtml(window.AppState.currentPickerRole)}] <strong>${escapeHtml(window.AppState.currentPickerName)}</strong> (В РАБОТЕ)`;
        statusBar.style.backgroundColor = "#e6f4ea";
        statusText.style.color = "#248a3d";
    } else {
        statusText.innerHTML = `👤 [${escapeHtml(window.AppState.currentPickerRole)}] <strong>${escapeHtml(window.AppState.currentPickerName)}</strong> (ОТДЫХАЮ)`;
        statusBar.style.backgroundColor = "#f2f2f7";
        statusText.style.color = "#8e8e93";
    }

    if (typeof loadMyActiveClaims === "function") loadMyActiveClaims();
    if (typeof loadReachTasks === "function") loadReachTasks();
}

// === ОБРАБОТЧИК ПЕРЕКЛЮЧАЕМОЙ КНОПКИ В УГЛУ (🕒 / 🚪) ===
function handleCornerActionClick() {
    const isDesktop = isDesktopClient();
    if (!window.AppState.isDemoMode && window.AppState.pickerStatus === "работаю" && !isDesktop) {
        confirmManualShiftClose();
    } else {
        executeManualLogout();
    }
}

function executeManualLogout() {
    if (window.AppState.isDemoMode) {
        if (confirm("Завершить демонстрационный просмотр?")) {
            window.history.replaceState({}, document.title, window.location.pathname);
            setViewingMode();
        }
        return;
    }

    const isDesktop = isDesktopClient();
    const confirmMsg = isDesktop
        ? `Вы действительно хотите отвязать этот КОМПЬЮТЕР от вашей учетной записи? \n(Ваша рабочая смена на телефоне останется ОТКРЫТОЙ)`
        : "Вы действительно хотите отвязать это устройство от текущего сотрудника?";

    if (confirm(confirmMsg)) {
        localStorage.removeItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN);
        setViewingMode();
        alert(isDesktop ? "Компьютер переведен в режим просмотра." : "Устройство успешно переведено в режим просмотра.");
    }
}

async function confirmManualShiftClose() {
    const savedToken = localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN);
    if (!savedToken) return;

    const msk = getMoscowNowParts();
    const approxTime = (msk.timeStr >= "20:00:00" || msk.timeStr < "08:30:00") ? "08:00" : "18:00";

    const ok = confirm(
        `Вы действительно хотите закрыть смену вручную без сканирования двери? ` +
        `Будет записано время ${approxTime}.`
    );
    if (!ok) return;

    const statusText = document.getElementById("authStatusText");
    const prevHtml = statusText ? statusText.innerHTML : "";
    if (statusText) statusText.innerHTML = "⏳ Закрытие смены вручную...";

    try {
        const res = await gasFetch("manual_close", {}, {
            method: "POST",
            body: { token: savedToken },
            isUserAction: true
        });

        if (!res || !res.ok) {
            if (statusText) statusText.innerHTML = prevHtml;
            playErrorBeep();
            alert(`❌ Не удалось закрыть смену: ${res && res.error ? res.error : "Ошибка сервера"}`);
            return;
        }

        window.AppState.pickerStatus = "отдыхаю";
        updateAuthUiVisuals();
        if (typeof manageChatPolling === "function") manageChatPolling();
        if (typeof clearSearchResults === "function") clearSearchResults();
        triggerVibration(100);
        alert(res.message);
    } catch (err) {
        if (statusText) statusText.innerHTML = prevHtml;
        playErrorBeep();
        alert(`❌ Сетевой сбой при закрытии смены: ${err.message}`);
    }
}

// === СОПРЯЖЕНИЕ С КОМПЬЮТЕРОМ (ЛОКАЛЬНЫЙ QR + GAS) ===
function startDesktopLinking() {
    if ("Notification" in window && Notification.permission !== "granted" && Notification.permission !== "denied") {
        Notification.requestPermission();
    }
    const qrCanvasDiv = document.getElementById("pcQrCanvas");
    const qrContainer = document.getElementById("pcQrContainer");
    const linkPcBtn = document.getElementById("linkPcBtn");

    qrCanvasDiv.innerHTML = "";
    qrContainer.style.display = "flex";
    linkPcBtn.style.display = "none";

    const sessionId = "pc_" + Math.random().toString(36).substring(2, 15);
    const qrPayload = "linkpc:" + sessionId;

    new QRCode(qrCanvasDiv, {
        text: qrPayload,
        width: 128,
        height: 128,
        correctLevel: QRCode.CorrectLevel.M
    });

    if (window.AppState.pcLinkPollInterval) clearInterval(window.AppState.pcLinkPollInterval);
    window.AppState.pcLinkPollInterval = setInterval(async () => {
        try {
            const res = await gasFetch("check_pc_link", { session_id: sessionId }, { method: "GET", isUserAction: false });
            if (res && res.ok && res.token) {
                localStorage.setItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN, res.token);
                clearInterval(window.AppState.pcLinkPollInterval);
                alert(`Успешно сопряжено! Вход выполнен под учетной записью: ${res.name}`);
                location.reload();
            }
        } catch (err) {
            console.error("Ошибка опроса сессии сопряжения:", err);
        }
    }, 3000);
}

function stopDesktopLinking() {
    if (window.AppState.pcLinkPollInterval) {
        clearInterval(window.AppState.pcLinkPollInterval);
        window.AppState.pcLinkPollInterval = null;
    }
    const qrContainer = document.getElementById("pcQrContainer");
    const linkPcBtn = document.getElementById("linkPcBtn");
    if (qrContainer) qrContainer.style.display = "none";
    if (linkPcBtn && !window.AppState.currentPickerName) {
        const isDesktop = isDesktopClient();
        linkPcBtn.style.display = isDesktop ? "block" : "none";
    }
}

// === ПРИВЯЗКА УСТРОЙСТВА ПО QR СОТРУДНИКА (login:...) ===
async function executeSecureLogin(secretQrValue) {
    try {
        const res = await gasFetch("login", {}, {
            method: "POST",
            body: { qr_code: secretQrValue },
            isUserAction: true
        });

        if (res && res.ok && res.token && res.employee) {
            localStorage.setItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN, res.token);
            window.AppState.isAuthorized = true;
            window.AppState.isDemoMode = false;
            window.AppState.currentPickerName = res.employee.name;
            window.AppState.pickerStatus = "отдыхаю";
            window.AppState.currentPickerRole = res.employee.role || "Кладовщик";

            updateAuthUiVisuals();
            if (typeof manageChatPolling === "function") manageChatPolling();
            alert(`🎯 Доступ успешно активирован для устройства! Добро пожаловать, ${window.AppState.currentPickerName}. Нажмите на входе QR двери для старта работы.`);
        } else {
            alert(`❌ Ошибка авторизации: ${res && res.error ? res.error : "Код не распознан или запись заблокирована."}`);
            playErrorBeep();
        }
    } catch (err) {
        alert("Критическая ошибка привязки устройства: " + err.message);
        playErrorBeep();
    }
}

// === СКАНИРОВАНИЕ QR ДВЕРИ (УЧЕТ СМЕН НА СЕРВЕРЕ GAS) ===
async function executeTimeTrackingDoorLogic(doorKey) {
    if (!window.AppState.currentPickerName) {
        if (typeof showError === "function") showError("Вход на склад по QR доступен только зарегистрированным устройствам!");
        playErrorBeep();
        return;
    }

    const scanBtn = document.getElementById("toggleScanBtn");
    const statusText = document.getElementById("authStatusText");
    const prevStatusHtml = statusText ? statusText.innerHTML : "";

    if (scanBtn) {
        scanBtn.disabled = true;
        scanBtn.innerText = "⏳ Фиксация смены в базе...";
        scanBtn.style.backgroundColor = "#8e8e93";
    }
    if (statusText) {
        statusText.innerHTML = "⏳ Проверка QR двери и связь с базой...";
    }

    try {
        const savedToken = localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN);
        const res = await gasFetch("door_scan", {}, {
            method: "POST",
            body: { token: savedToken, door_key: doorKey },
            isUserAction: true
        });

        if (!res || !res.ok) {
            throw new Error(res && res.error ? res.error : "Сбой фиксации смены на сервере.");
        }

        window.AppState.pickerStatus = res.new_status || "отдыхаю";
        updateAuthUiVisuals();
        if (typeof manageChatPolling === "function") manageChatPolling();

        if (window.AppState.pickerStatus === "отдыхаю" && typeof clearSearchResults === "function") {
            clearSearchResults();
        }

        if (res.is_over_limit) {
            triggerVibration(400);
            playErrorBeep();
        } else {
            triggerVibration(100);
        }

        alert(res.message);
    } catch (err) {
        if (statusText && prevStatusHtml) statusText.innerHTML = prevStatusHtml;
        playErrorBeep();
        alert("Критическая ошибка модуля смен: " + err.message);
    } finally {
        if (scanBtn && !window.AppState.videoStream) {
            scanBtn.disabled = false;
            scanBtn.innerText = "📷 Включить сканер";
            scanBtn.style.backgroundColor = "#34c759";
        }
    }
}
