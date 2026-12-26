// === УТИЛИТЫ НОРМАЛИЗАЦИИ АДРЕСА И ПРОВЕРКИ БРАКА ===
function normalizeAddressInput(raw) {
    let val = String(raw || "").trim();
    if (!val) return "";
    if (val.startsWith("#")) return val;

    // Заменяем русскую 'х' на латинскую 'x'
    val = val.replace(/х/gi, "x");

    // Автоподстановка дефисов для слитного ввода 4 цифр (например: 2143 -> 2-14-3 или 2xx3 -> 2-xx-3)
    const compactMatch = val.match(/^(\d)([\dxX]{2})(\d)$/);
    if (compactMatch) {
        return `${compactMatch[1]}-${compactMatch[2].toLowerCase()}-${compactMatch[3]}`;
    }

    // Если это стеллажный адрес с дефисами — приводим маску xx к нижнему регистру
    if (val.includes("-")) {
        return val.toLowerCase();
    }

    // Короткие зоны (ЗП, КБ) приводим к верхнему регистру
    return val.toUpperCase();
}

function isDefectOrQuarantine(item) {
    const purpose = String(item.purpose || "").toLowerCase();
    const title = String(item.title || "").toLowerCase();
    return purpose.includes("брак") || purpose.includes("карантин") || title.includes("брак") || title.includes("карантин");
}

function shouldShowDefects() {
    return localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.SHOW_DEFECTS) === "true";
}

function isValidStockRow(item) {
    if (!item || !item.title) return false;
    const t = String(item.title).trim().toUpperCase();
    return t !== "" && t !== "EMPTY";
}

// === БЫСТРЫЙ ПЕРЕХОД В ПОИСК ИЗ КАРТОЧЕК (ПУНКТЫ 5 И 5.1) ===
function jumpToSearch(queryValue) {
    const input = document.getElementById("addressInput");
    const clearBtn = document.getElementById("clearInputBtn");
    if (!input) return;

    input.value = String(queryValue || "").trim();
    if (clearBtn) {
        clearBtn.style.display = input.value ? "flex" : "none";
    }
    triggerHaptic(35);
    searchAddress();
    window.scrollTo({ top: 0, behavior: "smooth" });
}

// === ОЧИСТКА РАБОЧЕЙ ОБЛАСТИ ПОИСКА ===
function resetSearchWorkspace() {
    const resultCard = document.getElementById("resultCard");
    const analogsSection = document.getElementById("analogsSection");
    const errorBox = document.getElementById("errorBox");
    if (resultCard) { resultCard.style.display = "none"; resultCard.innerHTML = ""; }
    if (analogsSection) analogsSection.style.display = "none";
    if (errorBox) errorBox.style.display = "none";
}

// === ЗАГРУЗКА МЕТАДАННЫХ БАЗЫ (ВРЕМЯ ВЫГРУЗКИ ИЗ EXCEL) ===
async function loadDatabaseMetadata() {
    const metaText = document.getElementById("metaSyncText");
    const metaBar = document.getElementById("metaSyncBar");
    if (!metaText || !metaBar) return;

    try {
        const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/sync_meta?select=*&limit=1`;
        const res = await supabaseFetch(url, {
            headers: getSupabaseHeaders(),
            isUserAction: false
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.length > 0 && data[0].last_sync) {
            const syncDate = new Date(data[0].last_sync);
            const ageMs = Date.now() - syncDate.getTime();
            const isStale = ageMs > window.APP_CONFIG.STALE_THRESHOLD_MS;

            const formatted = syncDate.toLocaleString("ru-RU", {
                timeZone: "Europe/Moscow",
                day: "2-digit",
                month: "2-digit",
                hour: "2-digit",
                minute: "2-digit"
            });

            metaText.textContent = isStale
                ? `⚠️ База выгружена: ${formatted} МСК (Устарела!)`
                : `🕒 База выгружена: ${formatted} МСК`;
            metaBar.classList.toggle("stale", isStale);
        }
    } catch (_) {}
}

// === ФОНОВАЯ ПОДГРУЗКА ОСОБЫХ ЗОН ДЛЯ «БАРАБАНА» ===
async function preloadSpecialZones() {
    try {
        const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?select=address`;
        const res = await supabaseFetch(url, {
            headers: getSupabaseHeaders(),
            isUserAction: false
        });
        if (!res.ok) return;
        const rows = await res.json();
        updateDetectedSpecialZonesFromRows(rows);
    } catch (_) {}
}

function updateDetectedSpecialZonesFromRows(rows) {
    if (!Array.isArray(rows)) return;
    const zonesSet = new Set(window.APP_CONFIG.DEFAULT_SPECIAL_ZONES);
    rows.forEach(r => {
        const addr = String(r.address || "").trim().toUpperCase();
        if (addr && !addr.includes("-") && addr.length <= 3) {
            zonesSet.add(addr);
        }
    });
    window.AppState.detectedSpecialZones = Array.from(zonesSet);
}

// === ГЛАВНАЯ ТОЧКА ВХОДА ПОИСКА ===
async function searchAddress() {
    const inputEl = document.getElementById("addressInput");
    const loader = document.getElementById("loaderBox");
    const errorBox = document.getElementById("errorBox");
    const resultCard = document.getElementById("resultCard");
    const analogsSection = document.getElementById("analogsSection");

    const rawVal = inputEl ? inputEl.value : "";
    const query = normalizeAddressInput(rawVal);
    if (!query) return;

    if (inputEl && query !== rawVal.trim()) {
        inputEl.value = query;
    }

    errorBox.style.display = "none";
    resultCard.style.display = "none";
    resultCard.innerHTML = "";
    analogsSection.style.display = "none";
    loader.style.display = "block";

    try {
        if (query.startsWith("#")) {
            const artQuery = query.substring(1).trim();
            if (!artQuery) {
                loader.style.display = "none";
                return;
            }
            await executeArticleSearch(artQuery);
        } else if (query.toLowerCase().includes("xx")) {
            await executeHybridSearch(query.toLowerCase());
        } else {
            window.AppState.lastSearchedAddress = query;
            await executeExactAddressSearch(query);
        }
    } catch (err) {
        errorBox.textContent = `❌ Ошибка поиска: ${err.message}`;
        errorBox.style.display = "block";
    } finally {
        loader.style.display = "none";
    }
}

// === 1. ТОЧНЫЙ ПОИСК ПО ЯЧЕЙКЕ ИЛИ ЗОНЕ ===
async function executeExactAddressSearch(address) {
    const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?address=eq.${encodeURIComponent(address)}&order=id.asc`;
    const res = await supabaseFetch(url, {
        headers: getSupabaseHeaders(),
        isUserAction: true
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const rows = await res.json();
    const validItems = rows.filter(isValidStockRow);

    const errorBox = document.getElementById("errorBox");
    const resultCard = document.getElementById("resultCard");

    if (validItems.length === 0) {
        errorBox.textContent = `Ячейка / зона «${address}» пуста или не найдена.`;
        errorBox.style.display = "block";
        return;
    }

    const isShortZone = !address.includes("-") && address.length <= 3;

    if (isShortZone) {
        renderShortZoneItems(address, validItems);
    } else {
        const isMixCell = validItems.length > 1 || validItems.some(i => String(i.purpose || "").startsWith("СБХран"));
        resultCard.innerHTML = validItems
            .map(item => renderItemCard(item, { isMix: isMixCell, showJumpAddr: false, showJumpArt: isMixCell }))
            .join("");
        resultCard.style.display = "block";

        // Подгружаем аналоги по первому небракованному товару
        const mainItem = validItems.find(i => !isDefectOrQuarantine(i)) || validItems[0];
        if (mainItem && mainItem.article) {
            await loadAnalogs(mainItem.article, address);
        }
    }
}

// Отрисовка безадресной зоны (ЗП, КБ) с группировкой сборных палетов СБХран / СБХран+
function renderShortZoneItems(zoneName, items) {
    const resultCard = document.getElementById("resultCard");
    const showDefects = shouldShowDefects();

    // Группируем палеты: СБХран открывает группу, следующие за ним СБХран+ входят в неё
    const groups = [];
    let currentMixGroup = null;

    items.forEach(item => {
        const purp = String(item.purpose || "").trim();
        if (purp === "СБХран") {
            currentMixGroup = { type: "mix", headerItem: item, items: [item] };
            groups.push(currentMixGroup);
        } else if (purp === "СБХран+" && currentMixGroup) {
            currentMixGroup.items.push(item);
        } else {
            currentMixGroup = null;
            groups.push({ type: "mono", items: [item] });
        }
    });

    const filteredGroups = showDefects
        ? groups
        : groups.filter(g => !g.items.every(isDefectOrQuarantine));

    if (filteredGroups.length === 0) {
        const errorBox = document.getElementById("errorBox");
        errorBox.textContent = `В зоне «${zoneName}» нет доступного товара (позиции Брак/Карантин скрыты в настройках).`;
        errorBox.style.display = "block";
        return;
    }

    let html = `<div style="font-size: 13px; font-weight: bold; color: #007aff; margin-bottom: 10px;">📍 Зона ${escapeHtml(zoneName)} (палет: ${filteredGroups.length})</div>`;

    filteredGroups.forEach(group => {
        if (group.type === "mono") {
            html += renderItemCard(group.items[0], { isMix: false, showJumpAddr: false, showJumpArt: false });
        } else {
            const mixKey = `${zoneName}_${group.headerItem.id}`;
            const isExpanded = window.AppState.expandedMixBoxes.has(mixKey);

            if (!isExpanded) {
                html += `
                    <div class="result-item mix-highlight">
                        <div class="result-label">Сборный палет в зоне ${escapeHtml(zoneName)} <span class="mix-tag">СБОРНЫЙ (${group.items.length} поз.)</span></div>
                        <div class="result-value">Состав скрыт для защиты от пересорта</div>
                        <button class="btn-expand" onclick="expandMixBox('${escapeHtml(mixKey)}')">📦 Показать состав палета (${group.items.length})</button>
                    </div>
                `;
            } else {
                html += group.items
                    .map(subItem => renderItemCard(subItem, { isMix: true, showJumpAddr: false, showJumpArt: true }))
                    .join("");
            }
        }
    });

    resultCard.innerHTML = html;
    resultCard.style.display = "block";
}

function expandMixBox(mixKey) {
    window.AppState.expandedMixBoxes.add(mixKey);
    triggerHaptic(30);
    searchAddress();
}

// === 2. ПОИСК ПО АРТИКУЛУ (#артикул) ===
async function executeArticleSearch(artQuery) {
    const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?article=ilike.*${encodeURIComponent(artQuery)}*&order=address.asc`;
    const res = await supabaseFetch(url, {
        headers: getSupabaseHeaders(),
        isUserAction: true
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const rows = await res.json();
    let validItems = rows.filter(isValidStockRow);

    if (!shouldShowDefects()) {
        validItems = validItems.filter(i => !isDefectOrQuarantine(i));
    }

    const errorBox = document.getElementById("errorBox");
    const resultCard = document.getElementById("resultCard");

    if (validItems.length === 0) {
        errorBox.textContent = `Товар с артикулом «${artQuery}» не найден.`;
        errorBox.style.display = "block";
        return;
    }

    // Проверяем, какие ячейки являются сборными (в них >1 позиции или СБХран)
    const uniqueAddresses = [...new Set(validItems.map(i => i.address))];
    const mixAddressesSet = new Set();

    try {
        const addrFilter = uniqueAddresses.map(a => `"${a}"`).join(",");
        const checkUrl = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?address=in.(${encodeURIComponent(addrFilter)})&select=address,title,purpose`;
        const checkRes = await supabaseFetch(checkUrl, {
            headers: getSupabaseHeaders(),
            isUserAction: false
        });
        if (checkRes.ok) {
            const allInCells = await checkRes.json();
            const countByAddr = {};
            allInCells.filter(isValidStockRow).forEach(r => {
                countByAddr[r.address] = (countByAddr[r.address] || 0) + 1;
                if (String(r.purpose || "").startsWith("СБХран")) {
                    mixAddressesSet.add(r.address);
                }
            });
            Object.keys(countByAddr).forEach(a => {
                if (countByAddr[a] > 1) mixAddressesSet.add(a);
            });
        }
    } catch (_) {}

    // Сортировка FIFO / FEFO (дата производства, затем меньший остаток)
    validItems.sort((a, b) => {
        const defA = isDefectOrQuarantine(a) ? 1 : 0;
        const defB = isDefectOrQuarantine(b) ? 1 : 0;
        if (defA !== defB) return defA - defB;

        const dA = a.prod_date || "9999-12-31";
        const dB = b.prod_date || "9999-12-31";
        if (dA !== dB) return dA.localeCompare(dB);

        return (Number(a.quantity) || 0) - (Number(b.quantity) || 0);
    });

    let html = `<div style="font-size: 13px; font-weight: bold; color: #007aff; margin-bottom: 10px;">🔎 Найдено мест хранения: ${validItems.length}</div>`;
    html += validItems
        .map(item => renderItemCard(item, {
            isMix: mixAddressesSet.has(item.address),
            showJumpAddr: true,
            showJumpArt: false
        }))
        .join("");

    resultCard.innerHTML = html;
    resultCard.style.display = "block";
}

// === 3. ГИБРИДНЫЙ ПОИСК ПО МАСКЕ XX (например: 2-xx-1) ===
async function executeHybridSearch(maskPattern) {
    const sqlLike = maskPattern.replace(/xx/g, "%");
    const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?address=ilike.${encodeURIComponent(sqlLike)}&order=address.asc,id.asc`;
    const res = await supabaseFetch(url, {
        headers: getSupabaseHeaders(),
        isUserAction: true
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const rows = await res.json();
    let validItems = rows.filter(isValidStockRow);

    if (!shouldShowDefects()) {
        validItems = validItems.filter(i => !isDefectOrQuarantine(i));
    }

    const errorBox = document.getElementById("errorBox");
    const resultCard = document.getElementById("resultCard");

    if (validItems.length === 0) {
        errorBox.textContent = `По маске «${maskPattern}» занятых ячеек не найдено.`;
        errorBox.style.display = "block";
        return;
    }

    // Определяем сборные ячейки в выборке
    const countByAddr = {};
    const mixAddrSet = new Set();
    validItems.forEach(r => {
        countByAddr[r.address] = (countByAddr[r.address] || 0) + 1;
        if (String(r.purpose || "").startsWith("СБХран")) mixAddrSet.add(r.address);
    });
    Object.keys(countByAddr).forEach(a => {
        if (countByAddr[a] > 1) mixAddrSet.add(a);
    });

    let html = `<div style="font-size: 13px; font-weight: bold; color: #007aff; margin-bottom: 10px;">🧩 Найдено позиций по маске «${escapeHtml(maskPattern)}»: ${validItems.length}</div>`;

    // В гибридном поиске каждая карточка получает кнопки перехода как по ячейке, так и по артикулу (Пункт 5)
    html += validItems
        .map(item => renderItemCard(item, {
            isMix: mixAddrSet.has(item.address),
            showJumpAddr: true,
            showJumpArt: true
        }))
        .join("");

    resultCard.innerHTML = html;
    resultCard.style.display = "block";
}

// === УНИВЕРСАЛЬНЫЙ РЕНДЕР КАРТОЧКИ ТОВАРА ===
function renderItemCard(item, opts = {}) {
    const { isMix = false, showJumpAddr = false, showJumpArt = false } = opts;
    const isDefect = isDefectOrQuarantine(item);
    const isLocked = (item.status === "locked");
    const canWork = window.AppState.isAuthorized && !window.AppState.isDemoMode &&
        (window.AppState.pickerStatus === "работаю" || window.AppState.isDesktopMode);

    let cardClass = "result-item";
    if (isDefect) cardClass += " defect-highlight";
    else if (isMix) cardClass += " mix-highlight";

    let tagsHtml = "";
    if (isMix) tagsHtml += `<span class="mix-tag">СБОРНАЯ</span>`;
    if (isDefect) tagsHtml += `<span class="defect-tag">${escapeHtml(item.purpose || "БРАК")}</span>`;
    if (isLocked) tagsHtml += `<span class="locked-tag">В РАБОТЕ</span>`;

    const addrJumpBtn = showJumpAddr
        ? `<button type="button" class="jump-search-btn addr-jump" onclick="jumpToSearch('${escapeHtml(item.address)}')" title="Открыть ячейку">🔎 В ячейку</button>`
        : "";

    const hasArticle = item.article && String(item.article).trim() !== "" && String(item.article).trim() !== "—";
    const artJumpBtn = (showJumpArt && hasArticle)
        ? `<button type="button" class="jump-search-btn art-jump" onclick="jumpToSearch('#${escapeHtml(String(item.article).trim())}')" title="Найти все места этого артикула">🔎 По арт.</button>`
        : "";

    const qtyDisplay = (item.quantity !== null && item.quantity !== undefined && item.quantity !== "")
        ? `${item.quantity} шт.`
        : "Не указано";

    let actionBtnHtml = "";
    if (canWork && !isDefect) {
        if (isLocked) {
            actionBtnHtml = `<button class="btn-claim" disabled>🔒 Палета уже в работе</button>`;
        } else {
            actionBtnHtml = `<button class="btn-claim" onclick="promptClaimItem(${item.id})">📦 Забрать в работу</button>`;
        }
    }

    return `
        <div class="${cardClass}">
            <div class="result-label">Адрес хранения ${tagsHtml}</div>
            <div class="value-with-jump">
                <div class="result-value" style="color: #007aff; font-size: 18px;">${escapeHtml(item.address)}</div>
                ${addrJumpBtn}
            </div>

            <div class="result-label" style="margin-top: 8px;">Наименование</div>
            <div class="result-value">${escapeHtml(item.title)}</div>

            <div class="result-label" style="margin-top: 8px;">Артикул</div>
            <div class="value-with-jump">
                <div><span class="article-badge">${hasArticle ? escapeHtml(item.article) : "Без артикула"}</span></div>
                ${artJumpBtn}
            </div>

            <div style="display: flex; gap: 16px; margin-top: 8px; flex-wrap: wrap;">
                <div>
                    <div class="result-label">Остаток</div>
                    <div class="result-value" style="color: #34c759;">${escapeHtml(qtyDisplay)}</div>
                </div>
                <div>
                    <div class="result-label">Дата пр-ва</div>
                    <div class="result-value">${formatDate(item.prod_date)}</div>
                </div>
                <div>
                    <div class="result-label">Назначение</div>
                    <div class="result-value">${escapeHtml(item.purpose || "—")}</div>
                </div>
            </div>
            ${actionBtnHtml}
        </div>
    `;
}

// === ПОИСК АЛЬТЕРНАТИВНЫХ ЯЧЕЕК (АНАЛОГОВ) ===
async function loadAnalogs(article, excludeAddress) {
    const analogsSection = document.getElementById("analogsSection");
    const analogsList = document.getElementById("analogsList");
    if (!analogsSection || !analogsList) return;

    try {
        const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?article=eq.${encodeURIComponent(article)}&address=neq.${encodeURIComponent(excludeAddress)}`;
        const res = await supabaseFetch(url, {
            headers: getSupabaseHeaders(),
            isUserAction: false
        });
        if (!res.ok) return;

        let rows = await res.json();
        rows = rows.filter(isValidStockRow);

        if (!shouldShowDefects()) {
            rows = rows.filter(i => !isDefectOrQuarantine(i));
        }

        if (rows.length === 0) {
            analogsSection.style.display = "none";
            return;
        }

        // Проверяем сборность аналогов
        const addrs = [...new Set(rows.map(r => r.address))];
        const mixSet = new Set();
        try {
            const addrFilter = addrs.map(a => `"${a}"`).join(",");
            const checkUrl = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?address=in.(${encodeURIComponent(addrFilter)})&select=address,title,purpose`;
            const checkRes = await supabaseFetch(checkUrl, {
                headers: getSupabaseHeaders(),
                isUserAction: false
            });
            if (checkRes.ok) {
                const allRows = await checkRes.json();
                const counts = {};
                allRows.filter(isValidStockRow).forEach(r => {
                    counts[r.address] = (counts[r.address] || 0) + 1;
                    if (String(r.purpose || "").startsWith("СБХран")) mixSet.add(r.address);
                });
                Object.keys(counts).forEach(a => { if (counts[a] > 1) mixSet.add(a); });
            }
        } catch (_) {}

        // Сортировка FIFO / FEFO (обычные -> дата -> остаток -> брак в конец)
        rows.sort((a, b) => {
            const defA = isDefectOrQuarantine(a) ? 1 : 0;
            const defB = isDefectOrQuarantine(b) ? 1 : 0;
            if (defA !== defB) return defA - defB;

            const dA = a.prod_date || "9999-12-31";
            const dB = b.prod_date || "9999-12-31";
            if (dA !== dB) return dA.localeCompare(dB);

            return (Number(a.quantity) || 0) - (Number(b.quantity) || 0);
        });

        const canWork = window.AppState.isAuthorized && !window.AppState.isDemoMode &&
            (window.AppState.pickerStatus === "работаю" || window.AppState.isDesktopMode);

        analogsList.innerHTML = rows.map(item => {
            const isMix = mixSet.has(item.address);
            const isDefect = isDefectOrQuarantine(item);
            const isLocked = (item.status === "locked");

            let cardCls = "analog-card";
            if (isDefect) cardCls += " defect-analog";
            else if (isMix) cardCls += " mix-analog";

            let badges = "";
            if (isMix) badges += `<span class="mix-tag">СБОРНАЯ</span>`;
            if (isDefect) badges += `<span class="defect-tag">${escapeHtml(item.purpose || "БРАК")}</span>`;
            if (isLocked) badges += `<span class="locked-tag">В РАБОТЕ</span>`;

            const maxQty = Number(item.quantity) || 1;
            let actionRowHtml = "";

            if (canWork && !isDefect) {
                if (isLocked) {
                    actionRowHtml = `<div style="margin-top: 8px; font-size: 12px; color: #ff3b30; font-weight: bold;">🔒 Заблокировано другим сотрудником</div>`;
                } else {
                    // Пункт 4: выровненные поле ввода количества и кнопка «Забрать»
                    actionRowHtml = `
                        <div class="analog-action-row">
                            <input type="number" id="analogQty_${item.id}" class="analog-qty-input" value="${maxQty}" min="1" max="${maxQty}" inputmode="numeric">
                            <button type="button" class="btn-analog-claim" onclick="claimFromAnalog(${item.id}, ${maxQty})">Забрать</button>
                        </div>
                    `;
                }
            }

            return `
                <div class="${cardCls}">
                    <div class="analog-top">
                        <div>
                            <span class="analog-addr" style="cursor: pointer;" onclick="jumpToSearch('${escapeHtml(item.address)}')">${escapeHtml(item.address)}</span>
                            ${badges}
                        </div>
                        <span class="analog-qty">${item.quantity !== null ? item.quantity + " шт." : "—"}</span>
                    </div>
                    <div class="analog-details">
                        Дата пр-ва: <strong>${formatDate(item.prod_date)}</strong> • Назначение: <strong>${escapeHtml(item.purpose || "—")}</strong>
                    </div>
                    ${actionRowHtml}
                </div>
            `;
        }).join("");

        analogsSection.style.display = "block";
    } catch (e) {
        console.warn("Ошибка загрузки аналогов:", e);
    }
}

// === 8. МИНИМАЛЬНАЯ СКЛАДСКАЯ СТАТИСТИКА (ПО ЗАПРОСУ ПОЛЬЗОВАТЕЛЯ) ===
async function loadWarehouseStats() {
    const container = document.getElementById("warehouseStatsContent");
    const btn = document.getElementById("btnRefreshStats");
    if (!container) return;

    if (btn) {
        btn.disabled = true;
        btn.textContent = "⏳ Считаем...";
    }
    container.innerHTML = `<div style="font-size: 13px; color: #8e8e93; padding: 6px 0;">Загрузка данных из базы...</div>`;

    try {
        const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?select=address,title,quantity,purpose,status`;
        const res = await supabaseFetch(url, {
            headers: getSupabaseHeaders(),
            isUserAction: true
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const rows = await res.json();
        updateDetectedSpecialZonesFromRows(rows);

        const validPurposes = new Set(["Комплектация", "Хранение", "СБХран", "СБХран+"]);

        function isOccupiedRow(r) {
            const purp = String(r.purpose || "").trim();
            if (!validPurposes.has(purp)) return false;

            const title = String(r.title || "").trim();
            if (!title || title.toUpperCase() === "EMPTY") return false;

            const qty = (r.quantity === null || r.quantity === undefined || r.quantity === "") ? null : Number(r.quantity);
            if (r.status === "locked" && (qty === null || qty <= 0)) {
                return false;
            }
            return true;
        }

        // Разделяем на стеллажную зону (с дефисом / длиннее 3 символов) и внестеллажные зоны (<= 3 символов)
        const rackAllCells = new Set();
        const rackOccupiedRowsByAddr = {};
        const floorZonesRows = {};

        rows.forEach(r => {
            const rawAddr = String(r.address || "").trim();
            if (!rawAddr) return;

            const isRack = rawAddr.includes("-") || rawAddr.length > 3;

            if (isRack) {
                rackAllCells.add(rawAddr);
                if (isOccupiedRow(r)) {
                    if (!rackOccupiedRowsByAddr[rawAddr]) rackOccupiedRowsByAddr[rawAddr] = [];
                    rackOccupiedRowsByAddr[rawAddr].push(r);
                }
            } else {
                const zoneCode = rawAddr.toUpperCase();
                if (zoneCode === "КБ") return; // Исключаем зону КБ по ТЗ
                if (!floorZonesRows[zoneCode]) floorZonesRows[zoneCode] = [];
                if (isOccupiedRow(r)) {
                    floorZonesRows[zoneCode].push(r);
                }
            }
        });

        // Расчёт стеллажей
        const totalRackCells = rackAllCells.size;
        const occupiedRackAddrs = Object.keys(rackOccupiedRowsByAddr);
        const occupiedRackCount = occupiedRackAddrs.length;
        const fillPercent = totalRackCells > 0 ? ((occupiedRackCount / totalRackCells) * 100).toFixed(1) : "0.0";

        let rackMixCount = 0;
        let rackMonoCount = 0;

        occupiedRackAddrs.forEach(addr => {
            const cellRows = rackOccupiedRowsByAddr[addr];
            const hasSb = cellRows.some(r => String(r.purpose || "").trim().startsWith("СБХран"));
            if (hasSb || cellRows.length > 1) {
                rackMixCount++;
            } else {
                rackMonoCount++;
            }
        });

        // Расчёт внестеллажных зон (без КБ)
        const zoneNames = Object.keys(floorZonesRows).sort();
        let zonesHtml = "";

        if (zoneNames.length === 0) {
            zonesHtml = `<div style="color: #8e8e93; font-size: 12px;">Внестеллажные зоны (кроме КБ) пусты</div>`;
        } else {
            zonesHtml = zoneNames.map(z => {
                const zRows = floorZonesRows[z];
                let mixPallets = 0;
                let monoPallets = 0;

                zRows.forEach(r => {
                    const p = String(r.purpose || "").trim();
                    if (p === "СБХран") {
                        mixPallets++;
                    } else if (p === "СБХран+") {
                        // Входит в состав сборного палета СБХран
                    } else {
                        monoPallets++;
                    }
                });

                const totalZonePallets = mixPallets + monoPallets;
                return `
                    <div class="stats-zone-row">
                        <div><strong>Зона ${escapeHtml(z)}</strong> <span style="color: #8e8e93; font-size: 12px;">(всего: ${totalZonePallets})</span></div>
                        <div style="font-size: 12px;">Моно: <strong>${monoPallets}</strong> • Сборных: <strong>${mixPallets}</strong></div>
                    </div>
                `;
            }).join("");
        }

        container.innerHTML = `
            <div class="stats-grid">
                <div class="stat-tile">
                    <div class="stat-tile-label">Стеллажи</div>
                    <div class="stat-tile-value" style="color: #007aff;">${fillPercent}%</div>
                    <div class="stat-tile-sub">${occupiedRackCount} из ${totalRackCells} ячеек</div>
                </div>
                <div class="stat-tile">
                    <div class="stat-tile-label">Паллеты в стеллажах</div>
                    <div class="stat-tile-value">${occupiedRackCount} шт.</div>
                    <div class="stat-tile-sub">Моно: <strong>${rackMonoCount}</strong> • Сборн.: <strong>${rackMixCount}</strong></div>
                </div>
            </div>
            <div class="stats-zones-list">
                <div style="font-size: 11px; color: #8e8e93; text-transform: uppercase; font-weight: 700; margin-bottom: 4px;">Внестеллажные зоны (без КБ)</div>
                ${zonesHtml}
            </div>
        `;
    } catch (err) {
        container.innerHTML = `<div style="color: #ff3b30; font-size: 13px;">❌ Ошибка расчёта: ${escapeHtml(err.message)}</div>`;
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = "🔄 Обновить";
        }
    }
}
