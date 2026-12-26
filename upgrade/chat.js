let activeTab = "search";
let lastSeenMessageId = parseInt(localStorage.getItem("wms_last_msg_id") || "0", 10);
let lastSoundedMessageId = lastSeenMessageId;

// === ПЕРЕКЛЮЧЕНИЕ ВКЛАДОК ===
function switchTab(tabName) {
    if (typeof hideChangelogDrawer === "function") hideChangelogDrawer();
    activeTab = tabName;
    const searchBtn = document.getElementById("tabSearchBtn");
    const chatBtn = document.getElementById("tabChatBtn");
    const settingsBtn = document.getElementById("tabSettingsBtn");

    const searchSection = document.getElementById("searchSection");
    const chatSection = document.getElementById("chatSection");
    const settingsSection = document.getElementById("settingsSection");

    [searchBtn, chatBtn, settingsBtn].forEach(btn => {
        if (btn) {
            btn.style.background = "#e5e5ea";
            btn.style.color = "#1c1c1e";
        }
    });

    if (searchSection) searchSection.style.display = "none";
    if (chatSection) chatSection.style.display = "none";
    if (settingsSection) settingsSection.style.display = "none";

    if (tabName === "chat") {
        if (chatBtn) { chatBtn.style.background = "#007aff"; chatBtn.style.color = "white"; }
        if (chatSection) chatSection.style.display = "block";
        if (typeof stopCamera === "function") stopCamera();
        markAllMessagesAsRead();
    } else if (tabName === "settings") {
        if (settingsBtn) { settingsBtn.style.background = "#007aff"; settingsBtn.style.color = "white"; }
        if (settingsSection) settingsSection.style.display = "block";
        if (typeof stopCamera === "function") stopCamera();
    } else {
        if (searchBtn) { searchBtn.style.background = "#007aff"; searchBtn.style.color = "white"; }
        if (searchSection) searchSection.style.display = "block";
    }
}

// === УПРАВЛЕНИЕ ФОНОВЫМ ОПРОСОМ ЧАТА ===
function manageChatPolling() {
    const role = window.AppState.currentPickerRole;
    const wantsRestNotify = (role === "ЗавСклад" && localStorage.getItem("wms_mgr_rest_notify") === "true" && localStorage.getItem("wms_mgr_notify") !== "false");
    const shouldPoll = (window.AppState.pickerStatus === "работаю") || wantsRestNotify;

    if (shouldPoll) {
        if (!window.AppState.chatPollInterval) {
            fetchNewMessages();
            window.AppState.chatPollInterval = setInterval(fetchNewMessages, 5000);
        }
    } else {
        if (window.AppState.chatPollInterval) {
            clearInterval(window.AppState.chatPollInterval);
            window.AppState.chatPollInterval = null;
        }
        const badge = document.getElementById("chatBadge");
        if (badge) badge.style.display = "none";
    }
}

// === ГЛУБИНА ИСТОРИИ ЧАТА ИЗ v1.9.0 (24ч для кладовщиков/карщиков, 72ч для операторов/ЗавСклада) ===
function getChatTimeLimitIso() {
    const role = window.AppState.currentPickerRole;
    if (role === "Кладовщик" || role === "Карщик") {
        return new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    }
    return new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
}

// === ПОЛУЧЕНИЕ И ФИЛЬТРАЦИЯ СООБЩЕНИЙ ===
async function fetchNewMessages() {
    const role = window.AppState.currentPickerRole;
    const myName = window.AppState.currentPickerName;
    const wantsRestNotify = (role === "ЗавСклад" && localStorage.getItem("wms_mgr_rest_notify") === "true" && localStorage.getItem("wms_mgr_notify") !== "false");
    if (!myName || (window.AppState.pickerStatus !== "работаю" && !wantsRestNotify)) return;

    if ((role === "Карщик" || role === "ЗавСклад") && typeof loadReachTasks === "function") {
        loadReachTasks();
    }

    try {
        const timeLimit = getChatTimeLimitIso();
        const response = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/wms_messages?created_at=gt.${timeLimit}&order=id.desc`, {
            headers: getSupabaseHeaders(),
            isUserAction: false
        });
        const messages = await response.json();
        if (!messages || messages.length === 0) {
            renderChatMessages([]);
            return;
        }

        const showOwnClaims = localStorage.getItem("wms_picker_own_claims") === "true";

        const filtered = messages.filter(function(msg) {
            const tRole = msg.target_role || "";

            if (tRole.startsWith("Отмена для:")) {
                const targetUser = tRole.split(":").slice(1).join(":").trim();
                if (targetUser === myName) return true;
                if (role === "Оператор") return true;
                if (role === "ЗавСклад") {
                    const mgrNotify = document.getElementById("managerNotifyToggle") ? document.getElementById("managerNotifyToggle").checked : true;
                    return mgrNotify;
                }
                return showOwnClaims && msg.trigger_by === myName;
            }

            if (showOwnClaims && msg.trigger_by === myName) {
                return true;
            }

            if (role === "Кладовщик") {
                return tRole === "all";
            }

            if (role === "Карщик") {
                return tRole === "all" || tRole === "Запрос карщику" || tRole === "Отмена запроса карщику";
            }

            if (role === "Оператор") {
                return tRole === "all" ||
                       tRole === "Операторы и Руководство" ||
                       tRole === "Запрос карщику" ||
                       tRole === "Снятие выполнено" ||
                       tRole === "Отмена запроса карщику";
            }

            if (role === "ЗавСклад") {
                const isNotifyEnabled = document.getElementById("managerNotifyToggle") ? document.getElementById("managerNotifyToggle").checked : true;
                if (!isNotifyEnabled && tRole !== "all") return false;
                return true;
            }

            return false;
        });

        renderChatMessages(filtered);
    } catch (err) {
        console.error("Ошибка обновления чата:", err);
    }
}

// === ОТРИСОВКА ЛЕНТЫ СООБЩЕНИЙ ===
function renderChatMessages(messages) {
    const container = document.getElementById("chatMessagesContainer");
    const badge = document.getElementById("chatBadge");
    const myName = window.AppState.currentPickerName;
    if (!container) return;

    if (messages.length === 0) {
        container.innerHTML = '<div style="text-align: center; color: #8e8e93; font-style: italic; font-size: 13px; padding: 20px;">Нет доступных сообщений</div>';
        if (badge) badge.style.display = "none";
        return;
    }

    const foreignUnread = messages.filter(function(m) {
        return m.id > lastSeenMessageId && m.trigger_by !== myName;
    });

    const maxIdInList = Math.max.apply(Math, messages.map(function(m) { return m.id; }));
    if (foreignUnread.length === 0 && maxIdInList > lastSeenMessageId) {
        lastSeenMessageId = maxIdInList;
        localStorage.setItem("wms_last_msg_id", maxIdInList);
    }

    if (foreignUnread.length > 0) {
        const maxForeignId = Math.max.apply(Math, foreignUnread.map(function(m) { return m.id; }));
        if (maxForeignId > lastSoundedMessageId) {
            lastSoundedMessageId = maxForeignId;
            playNotificationSound();

            const isDesktop = (window.innerWidth > 768);
            if (isDesktop && "Notification" in window && Notification.permission === "granted") {
                const freshMsg = foreignUnread.find(function(m) { return m.id === maxForeignId; });
                if (freshMsg) {
                    new Notification("📦 Складской поиск+", {
                        body: freshMsg.text,
                        icon: "../icon.png"
                    });
                }
            }
        }

        if (activeTab === "chat") {
            lastSeenMessageId = maxIdInList;
            localStorage.setItem("wms_last_msg_id", maxIdInList);
        }
    }

    if (foreignUnread.length > 0 && activeTab !== "chat") {
        if (badge) {
            badge.innerText = foreignUnread.length;
            badge.style.display = "block";
        }
    } else if (activeTab === "chat") {
        if (badge) badge.style.display = "none";
    }

    container.innerHTML = "";
    const storedReadId = parseInt(localStorage.getItem("wms_last_msg_id") || "0", 10);

    messages.forEach(function(msg) {
        const dateObj = new Date(msg.created_at);
        const dateStr = dateObj.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
        const timeStr = dateObj.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
        const isOwn = (msg.trigger_by === myName);
        const isUrgentCancel = (msg.target_role || "").startsWith("Отмена для:");
        const isReachReq = (msg.target_role === "Запрос карщику");

        const isRead = isOwn || (msg.id <= storedReadId);
        const opacityStyle = isRead ? "opacity: 0.78;" : "border-right: 3px solid #007aff; font-weight: 500;";

        let borderLeftStyle = "border-left: 4px solid #8e8e93;";
        if (isOwn) {
            borderLeftStyle = "border-left: 4px solid #34c759; background: #f2fbf4;";
        } else if (isUrgentCancel) {
            borderLeftStyle = "border-left: 4px solid #ff3b30; background: #fef2f2;";
        } else if (isReachReq) {
            borderLeftStyle = "border-left: 4px solid #f59e0b; background: #fffbeb;";
        }

        const roleLabel = isOwn
            ? '<span style="color:#248a3d; font-weight:bold;">📋 Мое действие</span>'
            : '<span style="color:#5856d6;">' + escapeHtml(msg.target_role) + "</span>";

        container.innerHTML += '<div class="result-card" style="margin-top: 0; padding: 10px; ' + borderLeftStyle + " " + opacityStyle + '">' +
            '<div style="display: flex; justify-content: space-between; font-size: 11px; color: #8e8e93; margin-bottom: 4px;">' +
                "<span>⏱️ " + dateStr + " " + timeStr + " | От: " + escapeHtml(msg.trigger_by) + "</span>" +
                roleLabel +
            "</div>" +
            '<div style="font-size: 14px; color: #1c1c1e;">' + escapeHtml(msg.text) + "</div>" +
        "</div>";
    });
}

function markAllMessagesAsRead() {
    const badge = document.getElementById("chatBadge");
    if (badge) badge.style.display = "none";

    const timeLimit = getChatTimeLimitIso();
    supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/wms_messages?created_at=gt.${timeLimit}&order=id.desc&limit=1`, {
        headers: getSupabaseHeaders(),
        isUserAction: false
    })
    .then(response => response.json())
    .then(data => {
        if (data && data.length > 0) {
            const maxId = data[0].id;
            localStorage.setItem("wms_last_msg_id", maxId);
            lastSeenMessageId = maxId;
        }
        fetchNewMessages();
    })
    .catch(err => console.error("Ошибка при отметке сообщений:", err));
}

// === ПЕРЕКЛЮЧАТЕЛИ НАСТРОЕК РУКОВОДИТЕЛЯ И КЛАДОВЩИКА ===
function toggleManagerNotifications() {
    const mainToggle = document.getElementById("managerNotifyToggle");
    const restToggle = document.getElementById("managerRestNotifyToggle");
    const restLabel = document.getElementById("managerRestNotifyLabel");

    localStorage.setItem("wms_mgr_notify", mainToggle.checked);

    if (mainToggle.checked) {
        restToggle.disabled = false;
        restLabel.style.opacity = "1";
        restLabel.style.cursor = "pointer";
    } else {
        restToggle.disabled = true;
        restToggle.checked = false;
        localStorage.setItem("wms_mgr_rest_notify", "false");
        restLabel.style.opacity = "0.5";
        restLabel.style.cursor = "not-allowed";
    }

    manageChatPolling();
    fetchNewMessages();
}

function toggleManagerRestNotifications() {
    const restToggle = document.getElementById("managerRestNotifyToggle");
    localStorage.setItem("wms_mgr_rest_notify", restToggle.checked);
    manageChatPolling();
}

function togglePickerOwnClaims() {
    const ownToggle = document.getElementById("pickerOwnClaimsToggle");
    if (ownToggle) {
        localStorage.setItem("wms_picker_own_claims", ownToggle.checked);
    }
    fetchNewMessages();
}

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && window.AppState.currentPickerName && !window.AppState.isDemoMode) {
        fetchNewMessages();
        if (typeof loadReachTasks === "function") loadReachTasks();
    }
});
