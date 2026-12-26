// === ПЕРЕКЛЮЧЕНИЕ ВКЛАДОК (ПОИСК / ЧАТ / НАСТРОЙКИ) ===
function switchTab(tabName) {
    const searchSection = document.getElementById("searchWorkspace");
    const chatSection = document.getElementById("chatWorkspace");
    const settingsSection = document.getElementById("settingsWorkspace");

    const tabSearch = document.getElementById("tabSearch");
    const tabChat = document.getElementById("tabChat");
    const tabSettings = document.getElementById("tabSettings");

    searchSection.style.display = (tabName === "search") ? "block" : "none";
    chatSection.style.display = (tabName === "chat") ? "flex" : "none";
    settingsSection.style.display = (tabName === "settings") ? "flex" : "none";

    tabSearch.classList.toggle("active", tabName === "search");
    tabChat.classList.toggle("active", tabName === "chat");
    tabSettings.classList.toggle("active", tabName === "settings");

    if (tabName === "chat") {
        markAllChatMessagesRead();
    }
    if (tabName === "settings") {
        syncSettingsCheckboxes();
    }
}

// === ЧАТ СМЕН И УВЕДОМЛЕНИЯ ===
function startChatPolling() {
    fetchNewMessages();
    if (window.AppState.chatPollInterval) clearInterval(window.AppState.chatPollInterval);
    window.AppState.chatPollInterval = setInterval(fetchNewMessages, 8000);
}

function stopChatPolling() {
    if (window.AppState.chatPollInterval) {
        clearInterval(window.AppState.chatPollInterval);
        window.AppState.chatPollInterval = null;
    }
}

async function sendSystemChatMessage(targetRole, text, address = "") {
    try {
        const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/wms_messages`;
        await supabaseFetch(url, {
            method: "POST",
            headers: getSupabaseHeaders("return=minimal"),
            body: JSON.stringify({
                target_role: targetRole,
                text: text,
                trigger_by: window.AppState.currentPickerName || "Система",
                address: address
            }),
            isUserAction: false
        });
    } catch (_) {}
}

function isMessageRelevantForMe(msg) {
    const role = window.AppState.currentPickerRole;
    const myName = window.AppState.currentPickerName;
    const target = String(msg.target_role || "").trim();

    if (target === "Все") return true;
    if (target === myName) return true;
    if (target === role) return true;
    if (target === "Операторы и Руководство" && (role === "Оператор" || role === "ЗавСклад")) return true;
    return false;
}

async function fetchNewMessages() {
    if (!window.AppState.isAuthorized || window.AppState.isDemoMode) return;

    try {
        const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/wms_messages?created_at=gte.${encodeURIComponent(sinceIso)}&order=id.desc&limit=60`;
        const res = await supabaseFetch(url, {
            headers: getSupabaseHeaders(),
            isUserAction: false
        });
        if (!res.ok) return;

        const allMsgs = await res.json();
        const myMsgs = allMsgs.filter(isMessageRelevantForMe);

        renderChatList(myMsgs);

        const lastSeenId = parseInt(localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.LAST_SEEN_MSG) || "0", 10);
        const unreadMsgs = myMsgs.filter(m => m.id > lastSeenId && m.trigger_by !== window.AppState.currentPickerName);

        const isChatOpen = document.getElementById("chatWorkspace").style.display === "flex";
        const badge = document.getElementById("chatUnreadBadge");

        if (isChatOpen && myMsgs.length > 0) {
            markAllChatMessagesRead(myMsgs[0].id);
        } else if (badge) {
            if (unreadMsgs.length > 0) {
                badge.textContent = unreadMsgs.length;
                badge.style.display = "inline-block";
            } else {
                badge.style.display = "none";
            }
        }

        // Звук и пуш только на реально новые сообщения после первой загрузки
        if (!window.AppState.isFirstChatLoad && myMsgs.length > 0) {
            const newest = myMsgs[0];
            if (newest.id > window.AppState.lastKnownMsgId && newest.trigger_by !== window.AppState.currentPickerName) {
                const isUrgent = String(newest.text || "").includes("ОТМЕНА");
                playBeep(isUrgent ? "alert" : "notify");
                triggerHaptic(isUrgent ? [250, 100, 250] : 120);
                showDesktopPush("💬 Сообщение склада", newest.text);
            }
        }

        if (myMsgs.length > 0) {
            window.AppState.lastKnownMsgId = Math.max(window.AppState.lastKnownMsgId, myMsgs[0].id);
        }
        window.AppState.isFirstChatLoad = false;
    } catch (_) {}
}

function renderChatList(messages) {
    const listEl = document.getElementById("chatMessagesList");
    if (!listEl) return;

    if (!messages || messages.length === 0) {
        listEl.innerHTML = `<div style="text-align: center; color: #8e8e93; font-size: 13px; padding: 20px;">За последние 24 часа сообщений нет</div>`;
        return;
    }

    listEl.innerHTML = messages.map(m => {
        const timeFormatted = new Date(m.created_at).toLocaleTimeString("ru-RU", {
            timeZone: "Europe/Moscow",
            hour: "2-digit",
            minute: "2-digit"
        });
        const isUrgent = String(m.text || "").includes("ОТМЕНА") || String(m.text || "").includes("ВРУЧНУЮ");
        const jumpBtn = m.address
            ? `<br><button type="button" class="btn-chat-jump" onclick="jumpFromChatToAddress('${escapeHtml(m.address)}')">🔎 Открыть ${escapeHtml(m.address)}</button>`
            : "";

        return `
            <div class="chat-msg ${isUrgent ? "urgent" : ""}">
                <div class="chat-msg-header">
                    <span>${escapeHtml(m.trigger_by || "Система")} → ${escapeHtml(m.target_role || "Все")}</span>
                    <span>${timeFormatted} МСК</span>
                </div>
                <div class="chat-msg-text">${escapeHtml(m.text)}${jumpBtn}</div>
            </div>
        `;
    }).join("");
}

function markAllChatMessagesRead(explicitMaxId = null) {
    const maxId = explicitMaxId || window.AppState.lastKnownMsgId;
    if (maxId > 0) {
        localStorage.setItem(window.APP_CONFIG.STORAGE_KEYS.LAST_SEEN_MSG, String(maxId));
    }
    const badge = document.getElementById("chatUnreadBadge");
    if (badge) badge.style.display = "none";
}

function jumpFromChatToAddress(addr) {
    switchTab("search");
    jumpToSearch(addr);
}

// === НАСТРОЙКИ И PUSH-УВЕДОМЛЕНИЯ НА ПК ===
function syncSettingsCheckboxes() {
    const cbDefects = document.getElementById("settingShowDefects");
    const cbBoss = document.getElementById("settingBossOffshift");
    const cbSelfChat = document.getElementById("settingSelfChat");
    const bossRow = document.getElementById("bossOffshiftSettingRow");

    if (cbDefects) cbDefects.checked = (localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.SHOW_DEFECTS) === "true");
    if (cbSelfChat) cbSelfChat.checked = (localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.SELF_CHAT) === "true");

    if (bossRow) {
        bossRow.style.display = (window.AppState.currentPickerRole === "ЗавСклад") ? "flex" : "none";
    }
    if (cbBoss) {
        cbBoss.checked = (localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.BOSS_OFFSHIFT) === "true");
    }
}

function toggleSetting(keyName, checkboxEl) {
    localStorage.setItem(keyName, checkboxEl.checked ? "true" : "false");
    triggerHaptic(25);
}

function requestDesktopNotificationPermission() {
    if ("Notification" in window && Notification.permission === "default") {
        try { Notification.requestPermission(); } catch (_) {}
    }
}

function showDesktopPush(title, bodyText) {
    if (!window.AppState.isDesktopMode) return;
    if ("Notification" in window && Notification.permission === "granted") {
        try {
            new Notification(title, { body: bodyText, icon: "../icon.png" });
        } catch (_) {}
    }
}
