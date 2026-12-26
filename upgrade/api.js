// === УПРАВЛЕНИЕ ЗНАЧКОМ КАНАЛА СВЯЗИ ===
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
        redirect: "follow",
        credentials: "omit"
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
        proxyTimeoutMs = 8000,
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
        redirect: "follow",
        credentials: "omit"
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

function getMoscowTimeParts() {
    const now = new Date();
    const dateFormatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Moscow",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    });
    const timeFormatter = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Europe/Moscow",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
    });
    const dateStr = dateFormatter.format(now);
    const timeStr = timeFormatter.format(now);
    return { dateStr, timeStr, timestamp: Date.parse(`${dateStr}T${timeStr}+03:00`) };
}

function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function formatDate(dateStr) {
    if (!dateStr) return "—";
    const parts = String(dateStr).split("T")[0].split("-");
    if (parts.length === 3) {
        return `${parts[2]}.${parts[1]}.${parts[0]}`;
    }
    return dateStr;
}

function playBeep(type) {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        if (type === "success") {
            osc.type = "sine";
            osc.frequency.setValueAtTime(880, ctx.currentTime);
            osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.12);
            gain.gain.setValueAtTime(0.18, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
            osc.start();
            osc.stop(ctx.currentTime + 0.19);
        } else if (type === "notify") {
            osc.type = "triangle";
            osc.frequency.setValueAtTime(660, ctx.currentTime);
            osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
            gain.gain.setValueAtTime(0.2, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.32);
            osc.start();
            osc.stop(ctx.currentTime + 0.33);
        } else if (type === "alert") {
            osc.type = "sawtooth";
            osc.frequency.setValueAtTime(440, ctx.currentTime);
            osc.frequency.setValueAtTime(330, ctx.currentTime + 0.18);
            gain.gain.setValueAtTime(0.22, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.42);
            osc.start();
            osc.stop(ctx.currentTime + 0.44);
        }
    } catch (_) {}
}

function triggerHaptic(pattern) {
    if (navigator.vibrate) {
        try { navigator.vibrate(pattern); } catch (_) {}
    }
}
