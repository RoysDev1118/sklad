// === ИНИЦИАЛИЗАЦИЯ СТРАНИЦЫ, ПОЛЯ ВВОДА, PWA И ЖУРНАЛА ВЕРСИЙ ===
window.addEventListener("DOMContentLoaded", async () => {
    const qualityToggle = document.getElementById("showDefectQuarantineToggle");
    if (qualityToggle) qualityToggle.checked = false;
    const indicator = document.getElementById("qualityModeIndicator");
    if (indicator) indicator.style.display = "none";

    const addressInputEl = document.getElementById("addressInput");
    if (addressInputEl) {
        addressInputEl.addEventListener("input", () => {
            if (typeof syncHashBtnState === "function") syncHashBtnState();
        });
        addressInputEl.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                if (typeof triggerManualSearch === "function") triggerManualSearch();
            }
        });
    }

    // 4 быстрых тапа по плашке версии открывают шторку истории развития
    const versionBtn = document.getElementById("versionTagBtn");
    if (versionBtn) {
        let tapCount = 0;
        let resetTimer = null;
        versionBtn.addEventListener("click", (e) => {
            e.preventDefault();
            if (window.getSelection) {
                try { window.getSelection().removeAllRanges(); } catch (_) {}
            }
            tapCount++;
            if (resetTimer) clearTimeout(resetTimer);
            resetTimer = setTimeout(() => { tapCount = 0; }, 800);

            if (tapCount >= 4) {
                tapCount = 0;
                clearTimeout(resetTimer);
                showChangelogDrawer();
            }
        });
    }

    if (typeof loadMetaSyncData === "function") loadMetaSyncData();
    if (typeof loadSpecialZonesOnce === "function") loadSpecialZonesOnce();
    await checkDeviceAuthorization();
});

// === УСТАНОВКА PWA ===
let deferredPrompt;
const installBtn = document.getElementById("pwaInstallBtn");

window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (installBtn) installBtn.style.display = "flex";
});

if (installBtn) {
    installBtn.addEventListener("click", async () => {
        if (!deferredPrompt) return;
        deferredPrompt.prompt();
        await deferredPrompt.userChoice;
        deferredPrompt = null;
        installBtn.style.display = "none";
    });
}

window.addEventListener("appinstalled", () => {
    if (installBtn) installBtn.style.display = "none";
});

// === РЕГИСТРАЦИЯ SERVICE WORKER ===
if ("serviceWorker" in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);

    window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js")
            .then(reg => reg.update())
            .catch(err => console.error("Ошибка SW:", err));
    });

    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController || window.AppState.videoStream || window.AppState.authVideoStream) {
            return;
        }
        if (!refreshing) {
            refreshing = true;
            window.location.reload();
        }
    });
}

// === ЖУРНАЛ ВЕРСИЙ ===
function hideChangelogDrawer() {
    const drawer = document.getElementById("changelogDrawer");
    if (drawer && drawer.style.display !== "none") {
        drawer.style.display = "none";
    }
}

function showChangelogDrawer() {
    const drawer = document.getElementById("changelogDrawer");
    const listEl = document.getElementById("changelogList");
    if (!drawer || !listEl) return;

    const items = Array.isArray(window.APP_CHANGELOG) ? window.APP_CHANGELOG : [];
    if (items.length === 0) {
        listEl.innerHTML = '<div style="color:#8e8e93; font-size:12px;">Список версий не загружен.</div>';
    } else {
        listEl.innerHTML = items.map(item => `
            <div class="changelog-item">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px;">
                    <strong style="color:#007aff; font-size:13px;">v${escapeHtml(item.ver)}</strong>
                    <span style="color:#8e8e93; font-size:11px;">${escapeHtml(item.date)}</span>
                </div>
                <div style="font-weight:600; color:#1c1c1e; margin-bottom:2px;">${escapeHtml(item.title)}</div>
                <div style="color:#3a3a3c;">${escapeHtml(item.desc)}</div>
            </div>
        `).join("");
    }

    drawer.style.display = "block";
    triggerVibration(60);
    drawer.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
