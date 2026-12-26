// === ОПРЕДЕЛЕНИЕ ТИПА УСТРОЙСТВА И ГЕНЕРАЦИЯ СЕССИИ ПК ===
function detectDesktopDevice() {
    const ua = navigator.userAgent || "";
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
    const isIpadOS = (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    return !isMobile && !isIpadOS;
}

function getOrCreatePcSessionId() {
    let sid = localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.PC_SESSION);
    if (!sid) {
        sid = "pc_" + Math.random().toString(36).substring(2, 10) + "_" + Date.now().toString(36);
        localStorage.setItem(window.APP_CONFIG.STORAGE_KEYS.PC_SESSION, sid);
    }
    return sid;
}

// === ДЕМО-ДОСТУП ПО ИНВАЙТ-ССЫЛКЕ ===
async function tryActivateDemoInvite() {
    const urlParams = new URLSearchParams(window.location.search);
    const inviteCode = urlParams.get("invite");
    if (!inviteCode) return false;

    const cleanCode = inviteCode.trim().toLowerCase();
    try {
        const res = await gasFetch("check_demo", { code: cleanCode }, { method: "GET", isUserAction: true });
        if (res && res.ok) {
            window.history.replaceState({}, document.title, window.location.pathname);
            activateDemoSession(res.demo_name, res.full_code);
            return true;
        }
    } catch (e) {
        console.warn("Ошибка проверки инвайт-ссылки:", e);
    }
    window.history.replaceState({}, document.title, window.location.pathname);
    return false;
}

function activateDemoSession(demoName, fullCode) {
    window.AppState.isAuthorized = true;
    window.AppState.isDemoMode = true;
    window.AppState.currentPickerName = demoName || "Демо (Гость)";
    window.AppState.currentPickerRole = "Гость (Демо)";
    window.AppState.pickerStatus = "демо";

    const authBar = document.getElementById("secureAuthBar");
    authBar.className = "auth-status-bar demo";
    authBar.innerHTML = `
        <button class="corner-action-btn logout-mode" onclick="logoutDevice()" title="Выйти из демо-режима">🚪</button>
        <div>🎭 <strong>${escapeHtml(window.AppState.currentPickerName)}</strong> • Режим просмотра</div>
        <div style="font-size: 12px; color: #4338ca;">Поиск остатков доступен без права списания товара</div>
    `;

    document.getElementById("lockScreen").style.display = "none";
    document.getElementById("appWorkspace").style.display = "block";
    document.getElementById("tabChat").style.display = "none";
    document.getElementById("tabSettings").style.display = "block";
    document.getElementById("metaSyncBar").style.display = "flex";
    document.getElementById("btnScanDoor").style.display = "none";

    if (typeof loadDatabaseMetadata === "function") loadDatabaseMetadata();
    if (typeof preloadSpecialZones === "function") preloadSpecialZones();
}

// === ПРОВЕРКА АВТОРИЗАЦИИ ПРИ СТАРТЕ ===
async function checkDeviceAuthorization() {
    window.AppState.isDesktopMode = detectDesktopDevice();
    const authBar = document.getElementById("secureAuthBar");

    const demoActivated = await tryActivateDemoInvite();
    if (demoActivated) return;

    const savedToken = localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN);
    if (!savedToken) {
        showLockScreen("Доступ закрыт. Отсканируйте персональный QR-код сотрудника.");
        return;
    }

    try {
        const res = await gasFetch("check_auth", { token: savedToken }, { method: "GET", isUserAction: true });

        if (!res || !res.ok) {
            if (res && res.not_found) {
                localStorage.removeItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN);
                showLockScreen("Токен доступа аннулирован или не найден. Пройдите активацию заново.");
            } else {
                showOfflineAuthBanner("Не удалось проверить статус смены (ошибка сервера).");
            }
            return;
        }

        const emp = res.employee;
        window.AppState.isAuthorized = true;
        window.AppState.isDemoMode = false;
        window.AppState.currentPickerName = emp.name;
        window.AppState.pickerStatus = emp.status || "отдыхаю";
        window.AppState.currentPickerRole = emp.role || "Кладовщик";

        renderAuthorizedHeader();

        document.getElementById("lockScreen").style.display = "none";
        document.getElementById("appWorkspace").style.display = "block";
        document.getElementById("metaSyncBar").style.display = "flex";

        const btnScanDoor = document.getElementById("btnScanDoor");
        const tabChat = document.getElementById("tabChat");
        const tabSettings = document.getElementById("tabSettings");

        if (window.AppState.isDesktopMode) {
            btnScanDoor.style.display = "none";
            tabChat.style.display = "block";
            tabSettings.style.display = "block";
            if (typeof requestDesktopNotificationPermission === "function") {
                requestDesktopNotificationPermission();
            }
            if (typeof startChatPolling === "function") startChatPolling();
            if (typeof startReachPolling === "function") startReachPolling();
        } else {
            btnScanDoor.style.display = "flex";
            if (window.AppState.pickerStatus === "работаю") {
                tabChat.style.display = "block";
                tabSettings.style.display = "block";
                if (typeof startChatPolling === "function") startChatPolling();
                if (typeof startReachPolling === "function") startReachPolling();
                if (typeof loadActiveClaims === "function") loadActiveClaims();
            } else {
                const isBossOffShift = (window.AppState.currentPickerRole === "ЗавСклад" && localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.BOSS_OFFSHIFT) === "true");
                if (isBossOffShift) {
                    tabChat.style.display = "block";
                    tabSettings.style.display = "block";
                    if (typeof startChatPolling === "function") startChatPolling();
                } else {
                    tabChat.style.display = "none";
                    tabSettings.style.display = "block";
                }
            }
        }

        if (typeof loadDatabaseMetadata === "function") loadDatabaseMetadata();
        if (typeof preloadSpecialZones === "function") preloadSpecialZones();

    } catch (err) {
        console.warn("Сетевой сбой при проверке авторизации:", err);
        showOfflineAuthBanner("Нет связи с сервером учета смен. Проверьте интернет.");
    }
}

function showOfflineAuthBanner(reasonText) {
    const authBar = document.getElementById("secureAuthBar");
    authBar.className = "auth-status-bar offline-warn";
    authBar.innerHTML = `
        <button class="corner-action-btn logout-mode" onclick="logoutDevice()" title="Сбросить сессию">🚪</button>
        <div>⚠️ <strong>Нет связи с сервером</strong></div>
        <div style="font-size: 12px;">${escapeHtml(reasonText)}</div>
        <button class="retry-conn-btn" onclick="checkDeviceAuthorization()">🔄 Повторить</button>
    `;
}

// === ОТРИСОВКА ВЕРХНЕЙ ПЛАШКИ И ПЕРЕКЛЮЧАЕМОЙ КНОПКИ В УГЛУ ===
function renderAuthorizedHeader() {
    const authBar = document.getElementById("secureAuthBar");
    const isWorking = (window.AppState.pickerStatus === "работаю");
    const roleBadge = `<strong>${escapeHtml(window.AppState.currentPickerRole)}</strong>`;

    if (window.AppState.isDesktopMode) {
        authBar.className = "auth-status-bar authorized";
        authBar.innerHTML = `
            <button class="corner-action-btn logout-mode" onclick="logoutDevice()" title="Выйти из учетной записи">🚪</button>
            <div>💻 ПК: <strong>${escapeHtml(window.AppState.currentPickerName)}</strong> • ${roleBadge}</div>
            <div style="font-size: 12px;">Статус смены на телефоне: <strong>${isWorking ? "В РАБОТЕ" : "ОТДЫХАЮ"}</strong></div>
        `;
        return;
    }

    if (isWorking) {
        authBar.className = "auth-status-bar working";
        authBar.innerHTML = `
            <button class="corner-action-btn manual-close-mode" onclick="confirmManualShiftClose()" title="Закрыть смену вручную без QR">🕒</button>
            <div>🟢 <strong>${escapeHtml(window.AppState.currentPickerName)}</strong> (${roleBadge}) • <strong>В РАБОТЕ</strong></div>
            <div style="font-size: 11px;">Нажмите 🕒 в углу, если забыли закрыть смену у двери</div>
        `;
    } else {
        authBar.className = "auth-status-bar resting";
        authBar.innerHTML = `
            <button class="corner-action-btn logout-mode" onclick="logoutDevice()" title="Выйти из учетной записи">🚪</button>
            <div>🟠 <strong>${escapeHtml(window.AppState.currentPickerName)}</strong> (${roleBadge}) • <strong>ОТДЫХАЮ</strong></div>
            <div style="font-size: 11px;">Для начала работы отсканируйте QR на двери склада</div>
        `;
    }
}

function showLockScreen(message) {
    window.AppState.isAuthorized = false;
    window.AppState.isDemoMode = false;
    window.AppState.currentPickerName = null;
    if (typeof stopChatPolling === "function") stopChatPolling();
    if (typeof stopReachPolling === "function") stopReachPolling();

    const authBar = document.getElementById("secureAuthBar");
    authBar.className = "auth-status-bar";
    authBar.innerHTML = `🔒 ${escapeHtml(message)}`;

    document.getElementById("lockScreen").style.display = "block";
    document.getElementById("appWorkspace").style.display = "none";
    document.getElementById("metaSyncBar").style.display = "none";

    if (window.AppState.isDesktopMode) {
        document.getElementById("mobileActivationBlock").style.display = "none";
        document.getElementById("desktopActivationBlock").style.display = "block";
        startDesktopPcPolling();
    } else {
        document.getElementById("mobileActivationBlock").style.display = "block";
        document.getElementById("desktopActivationBlock").style.display = "none";
    }
}

// === ВЫХОД ИЗ УЧЕТНОЙ ЗАПИСИ И РУЧНОЕ ЗАКРЫТИЕ СМЕНЫ ===
function logoutDevice() {
    const confirmMsg = window.AppState.isDemoMode
        ? "Выйти из гостевого демо-режима?"
        : `Выйти из учетной записи ${window.AppState.currentPickerName}? Для повторного входа потребуется персональный QR-код.`;

    if (!confirm(confirmMsg)) return;

    localStorage.removeItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN);
    localStorage.removeItem(window.APP_CONFIG.STORAGE_KEYS.PC_SESSION);
    window.location.reload();
}

async function confirmManualShiftClose() {
    if (window.AppState.isDemoMode || window.AppState.isDesktopMode) return;
    const savedToken = localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN);
    if (!savedToken) return;

    // Вычисляем ориентировочное плановое время для текста подтверждения (18:00 или 08:00)
    const msk = getMoscowTimeParts();
    const approxTime = msk.timeStr >= "20:00:00" || msk.timeStr < "08:30:00" ? "08:00" : "18:00";

    const ok = confirm(
        `Вы действительно хотите закрыть смену вручную без сканирования двери?\n` +
        `Будет записано плановое время окончания смены (ориентировочно ${approxTime}).`
    );
    if (!ok) return;

    const authBar = document.getElementById("secureAuthBar");
    authBar.className = "auth-status-bar offline-warn";
    authBar.innerHTML = `<div>⏳ <strong>Закрытие смены вручную...</strong></div>`;

    try {
        const res = await gasFetch("manual_close", {}, {
            method: "POST",
            body: { token: savedToken },
            isUserAction: true
        });

        if (!res || !res.ok) {
            alert(`❌ Не удалось закрыть смену: ${res && res.error ? res.error : "Ошибка сервера"}`);
            renderAuthorizedHeader();
            return;
        }

        playBeep("success");
        triggerHaptic([100, 50, 100]);
        alert(res.message);

        // Очищаем экран поиска и перезагружаем статус
        if (typeof resetSearchWorkspace === "function") resetSearchWorkspace();
        await checkDeviceAuthorization();
    } catch (err) {
        alert(`❌ Сетевой сбой при закрытии смены: ${err.message}`);
        renderAuthorizedHeader();
    }
}

// === АКТИВАЦИЯ УСТРОЙСТВА ПО QR СОТРУДНИКА ===
async function activateDeviceByQr(rawCode) {
    const code = String(rawCode || "").trim();
    if (!code) return;

    if (code.toLowerCase().startsWith("demo:")) {
        try {
            const demoRes = await gasFetch("check_demo", { code }, { method: "GET", isUserAction: true });
            if (demoRes && demoRes.ok) {
                playBeep("success");
                triggerHaptic(120);
                activateDemoSession(demoRes.demo_name, demoRes.full_code);
            } else {
                playBeep("alert");
                alert("❌ Демо-код недействителен или отключен.");
            }
        } catch (e) {
            alert(`❌ Ошибка проверки демо-кода: ${e.message}`);
        }
        return;
    }

    try {
        const res = await gasFetch("login", {}, {
            method: "POST",
            body: { qr_code: code },
            isUserAction: true
        });

        if (!res || !res.ok) {
            playBeep("alert");
            triggerHaptic([200, 100, 200]);
            alert(`❌ ${res && res.error ? res.error : "Код не распознан или заблокирован."}`);
            return;
        }

        localStorage.setItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN, res.token);
        playBeep("success");
        triggerHaptic([100, 50, 100]);
        alert(`✅ Устройство привязано!\nСотрудник: ${res.employee.name} (${res.employee.role})`);
        await checkDeviceAuthorization();
    } catch (err) {
        alert(`❌ Ошибка активации: ${err.message}`);
    }
}

// === СОПРЯЖЕНИЕ С ПК (QR + ОПРОС) ===
function startDesktopPcPolling() {
    const sid = getOrCreatePcSessionId();
    const qrContainer = document.getElementById("pcQrImage");
    if (qrContainer) {
        const payload = encodeURIComponent(`linkpc:${sid}`);
        qrContainer.src = "https://api.qrserver.com/v1/create-qr-code/?size=180x180&data="+payload;
    }

    if (window.AppState.pcLinkPollInterval) clearInterval(window.AppState.pcLinkPollInterval);
    window.AppState.pcLinkPollInterval = setInterval(async () => {
        if (!window.AppState.isDesktopMode || window.AppState.isAuthorized) {
            clearInterval(window.AppState.pcLinkPollInterval);
            return;
        }
        try {
            const res = await gasFetch("check_pc_link", { session_id: sid }, { method: "GET", isUserAction: false });
            if (res && res.ok && res.token) {
                clearInterval(window.AppState.pcLinkPollInterval);
                localStorage.setItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN, res.token);
                playBeep("success");
                await checkDeviceAuthorization();
            }
        } catch (_) {}
    }, 3500);
}

async function handleLinkPcQrScanned(scannedText) {
    const sessionId = scannedText.replace(/^linkpc:/i, "").trim();
    const savedToken = localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN);
    if (!savedToken || !sessionId) return;

    try {
        const res = await gasFetch("linkpc", {}, {
            method: "POST",
            body: { token: savedToken, session_id: sessionId },
            isUserAction: true
        });
        if (res && res.ok) {
            playBeep("success");
            triggerHaptic(150);
            alert("✅ Компьютер успешно привязан к вашей учетной записи!");
        } else {
            alert(`❌ Не удалось привязать ПК: ${res && res.error ? res.error : "Ошибка"}`);
        }
    } catch (err) {
        alert(`❌ Ошибка связи при привязке ПК: ${err.message}`);
    }
}

// === СКАНИРОВАНИЕ QR ДВЕРИ (ОТКРЫТИЕ / ЗАКРЫТИЕ СМЕНЫ В GAS) ===
async function executeTimeTrackingDoorLogic(doorKey) {
    if (window.AppState.isDemoMode) {
        alert("🎭 В демо-режиме отметка смен недоступна.");
        return;
    }

    const savedToken = localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.TOKEN);
    if (!savedToken) {
        alert("❌ Ошибка авторизации устройства.");
        return;
    }

    const authBar = document.getElementById("secureAuthBar");
    authBar.className = "auth-status-bar offline-warn";
    authBar.innerHTML = `<div>⏳ <strong>Фиксация смены на сервере...</strong></div>`;

    try {
        const res = await gasFetch("door_scan", {}, {
            method: "POST",
            body: { token: savedToken, door_key: doorKey },
            isUserAction: true
        });

        if (!res || !res.ok) {
            playBeep("alert");
            alert(`❌ Ошибка отметки двери: ${res && res.error ? res.error : "Неизвестная ошибка"}`);
            renderAuthorizedHeader();
            return;
        }

        if (res.is_over_limit) {
            playBeep("alert");
            triggerHaptic([300, 100, 300]);
        } else {
            playBeep("success");
            triggerHaptic([120, 60, 120]);
        }

        alert(res.message);

        if (res.new_status === "отдыхаю" && typeof resetSearchWorkspace === "function") {
            resetSearchWorkspace();
        }
        await checkDeviceAuthorization();
    } catch (err) {
        playBeep("alert");
        alert(`❌ Сетевой сбой при фиксации смены: ${err.message}`);
        renderAuthorizedHeader();
    }
}
