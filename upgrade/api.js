// === УПРАВЛЕНИЕ ЗНАЧКОМ КАНАЛА СВЯЗИ В СТРОКЕ МЕТАДАННЫХ ===
function updateConnectionBadge(state) {
    const badge = document.getElementById("connBadge");
    if (!badge) return;

    if (state === "pending") {
        badge.textContent = "⏳";
        badge.className = "conn-icon-badge pulse";
        badge.title = "Выполнение запроса...";
    } else if (state === "proxy") {
        window.AppState.lastUserTransport = "proxy";
        badge.textContent = "🛡️";
        badge.className = "conn-icon-badge";
        badge.title = "Последний запрос: через резервный канал";
    } else {
        window.AppState.lastUserTransport = "direct";
        badge.textContent = "⚡";
        badge.className = "conn-icon-badge";
        badge.title = "Последний запрос: прямой канал";
    }
}

// === ПРЯМОЙ ЗАПРОС К GOOGLE APPS SCRIPT (УЧЕТ СМЕН И АВТОРИЗАЦИЯ) ===
async function gasFetch(action, params = {}, options = {}) {
    const {
        method = "GET",
        body = null,
        isUserAction = true,
        maxRetries = 2,
        timeoutMs = 9000
    } = options;

    if (isUserAction) {
        updateConnectionBadge("pending");
    }

    const query = new URLSearchParams({ action, ...params }).toString();
    const url = `${window.APP_CONFIG.GAS_API_URL}?${query}`;

    const fetchOptions = {
        method: method.toUpperCase(),
        redirect: "follow"
    };

    if (fetchOptions.method === "POST" && body) {
        fetchOptions.headers = { "Content-Type": "text/plain;charset=utf-8" };
        fetchOptions.body = JSON.stringify(body);
    }

    let lastError = null;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        const controller = new AbortController();
        const timerId = setTimeout(() => controller.abort(), timeoutMs);

        try {
            const response = await fetch(url, { ...fetchOptions, signal: controller.signal });
            clearTimeout(timerId);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            const data = await response.json();
            if (isUserAction) {
                updateConnectionBadge("proxy");
            }
            return data;
        } catch (err) {
            clearTimeout(timerId);
            lastError = err;
            if (attempt < maxRetries) {
                await new Promise(res => setTimeout(res, 600));
            }
        }
    }

    if (isUserAction) {
        updateConnectionBadge(window.AppState.lastUserTransport);
    }
    throw lastError || new Error("Нет связи с сервером учета смен");
}

// === ГИБРИДНЫЙ ТРАНСПОРТ К SUPABASE (ОСТАТКИ, ЗАЯВКИ, ЧАТ) ===
async function supabaseFetch(url, options = {}) {
    const {
        isUserAction = false,
        maxProxyRetries = 2,
        directTimeoutMs = 1200,
        proxyTimeoutMs = 10000,
        ...fetchOpts
    } = options;

    if (isUserAction) {
        updateConnectionBadge("pending");
    }

    // 1. Быстрая попытка прямого соединения с Supabase (1.2 сек)
    const directController = new AbortController();
    const directTimer = setTimeout(() => directController.abort(), directTimeoutMs);

    try {
        const directResponse = await fetch(url, { ...fetchOpts, signal: directController.signal });
        clearTimeout(directTimer);
        if (isUserAction) {
            updateConnectionBadge("direct");
        }
        return directResponse;
    } catch (_) {
        clearTimeout(directTimer);
    }

    // 2. Автоматический переход на резервный прокси GAS
    const path = url.replace(window.APP_CONFIG.SUPABASE_URL, "");
    const method = (fetchOpts.method || "GET").toUpperCase();
    const prefer = (fetchOpts.headers && fetchOpts.headers["Prefer"]) ? fetchOpts.headers["Prefer"] : "";
    const proxyTarget = `${window.APP_CONFIG.GAS_API_URL}?path=${encodeURIComponent(path)}&method=${encodeURIComponent(method)}${prefer ? `&prefer=${encodeURIComponent(prefer)}` : ""}`;

    const proxyFetchOptions = {
        method: method === "GET" ? "GET" : "POST",
        redirect: "follow"
    };

    if (method !== "GET" && fetchOpts.body) {
        proxyFetchOptions.headers = { "Content-Type": "text/plain;charset=utf-8" };
        proxyFetchOptions.body = fetchOpts.body;
    }

    let lastProxyError = null;
    for (let attempt = 1; attempt <= maxProxyRetries; attempt++) {
        const proxyController = new AbortController();
        const proxyTimer = setTimeout(() => proxyController.abort(), proxyTimeoutMs);

        try {
            const proxyRes = await fetch(proxyTarget, { ...proxyFetchOptions, signal: proxyController.signal });
            clearTimeout(proxyTimer);
            const rawText = await proxyRes.text();

            let parsed = null;
            try { parsed = JSON.parse(rawText); } catch (_) {}

            if (parsed && parsed.__proxy_error) {
                if (isUserAction) updateConnectionBadge("proxy");
                return new Response(parsed.body || "", {
                    status: parsed.status || 500,
                    headers: { "Content-Type": "application/json" }
                });
            }

            if (isUserAction) updateConnectionBadge("proxy");
            return new Response(rawText, {
                status: 200,
                headers: { "Content-Type": "application/json" }
            });
        } catch (err) {
            clearTimeout(proxyTimer);
            lastProxyError = err;
            if (attempt < maxProxyRetries) {
                await new Promise(res => setTimeout(res, 600));
            }
        }
    }

    if (isUserAction) {
        updateConnectionBadge(window.AppState.lastUserTransport);
    }
    throw lastProxyError || new Error("Сетевой сбой: недоступны прямой канал и резервный прокси.");
}

// === ХЕЛПЕРЫ ЗАГОЛОВКОВ, ВРЕМЕНИ МСК, ЗВУКА И БЕЗОПАСНОСТИ ===
function getSupabaseHeaders(prefer = "") {
    const h = {
        "apikey": window.APP_CONFIG.SUPABASE_KEY,
        "Authorization": `Bearer ${window.APP_CONFIG.SUPABASE_KEY}`,
        "Content-Type": "application/json"
    };
    if (prefer) h["Prefer"] = prefer;
    return h;
}

function getMoscowNowParts() {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Moscow",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
    });
    const parts = formatter.formatToParts(now);
    const map = {};
    parts.forEach(p => { map[p.type] = p.value; });
    const hour = map.hour === "24" ? "00" : map.hour;
    const dateStr = `${map.year}-${map.month}-${map.day}`;
    const timeStr = `${hour}:${map.minute}:${map.second}`;
    const timestamp = Date.parse(`${dateStr}T${timeStr}+03:00`);
    return { dateStr, timeStr, timestamp };
}

function escapeHtml(string) {
    if (string === null || string === undefined) return "";
    return String(string)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function playErrorBeep() {
    try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        function beep(delay, duration, frequency) {
            setTimeout(() => {
                const oscillator = audioCtx.createOscillator();
                const gainNode = audioCtx.createGain();
                oscillator.type = "sine";
                oscillator.frequency.value = frequency;
                gainNode.gain.setValueAtTime(0.1, audioCtx.currentTime);
                oscillator.connect(gainNode);
                gainNode.connect(audioCtx.destination);
                oscillator.start();
                setTimeout(() => oscillator.stop(), duration);
            }, delay);
        }
        beep(0, 120, 850);
        beep(200, 120, 850);
    } catch (_) {}
}

function playNotificationSound() {
    try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const pattern = [[587, 0.08, 0.03], [587, 0.08, 0.03], [880, 0.40, 0]];
        triggerVibration(150);

        pattern.forEach((note, index) => {
            const frequency = note[0];
            const duration = note[1] * 1000;
            const delay = pattern.slice(0, index).reduce((acc, curr) => acc + (curr[1] + curr[2]) * 1000, 0);

            setTimeout(() => {
                const oscillator = audioCtx.createOscillator();
                const gainNode = audioCtx.createGain();
                oscillator.type = "sine";
                oscillator.frequency.value = frequency;
                gainNode.gain.setValueAtTime(1.0, audioCtx.currentTime);
                oscillator.connect(gainNode);
                gainNode.connect(audioCtx.destination);
                oscillator.start();
                setTimeout(() => oscillator.stop(), duration);
            }, delay);
        });
    } catch (_) {}
}

function triggerVibration(duration) {
    if (navigator.vibrate) {
        try { navigator.vibrate(duration); } catch (_) {}
    }
}
