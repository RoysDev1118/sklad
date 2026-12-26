let currentMetaBaseHtml = "Загрузка данных об актуальности базы...";

// === ЗАГРУЗКА ДАТЫ АКТУАЛЬНОСТИ ОСТАТКОВ (sync_meta: date_load, name_nsgp) ===
async function loadMetaSyncData() {
    const metaText = document.getElementById("metaSyncText");
    if (!metaText) return;

    try {
        const response = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/sync_meta?id=eq.1`, {
            headers: getSupabaseHeaders(),
            isUserAction: false
        });
        const data = await response.json();
        if (data && data.length > 0) {
            const meta = data[0];
            const dateObj = new Date(meta.date_load);
            const formattedDate = dateObj.toLocaleDateString("ru-RU", { timeZone: "UTC" }) + " " +
                                  dateObj.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
            currentMetaBaseHtml = `База от: <strong>${formattedDate}</strong> | Файл: <strong>${escapeHtml(meta.name_nsgp || "—")}</strong>`;
        } else {
            currentMetaBaseHtml = "Данные об актуальности базы отсутствуют.";
        }
    } catch (err) {
        console.error("Ошибка загрузки метаданных:", err);
        currentMetaBaseHtml = "Не удалось загрузить время актуальности базы.";
    }
    metaText.innerHTML = currentMetaBaseHtml;
}

// === ОДНОКРАТНАЯ ЛЁГКАЯ ПОДГРУЗКА ОСОБЫХ ЗОН ДЛЯ «БАРАБАНА» ===
async function loadSpecialZonesOnce() {
    try {
        const cached = localStorage.getItem("wms_cached_special_zones");
        if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) {
                window.AppState.detectedSpecialZones = parsed;
            }
        }
    } catch (_) {}

    // Запрашиваем только адреса без дефиса (короткие зоны), чтобы не тянуть всю базу
    try {
        const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?select=address&address=not.like.*-*`;
        const res = await supabaseFetch(url, {
            headers: { ...getSupabaseHeaders(), "Range": "0-9999" },
            isUserAction: false
        });
        if (!res.ok) return;
        const rows = await res.json();
        updateDetectedSpecialZonesFromRows(rows);
    } catch (_) {}
}

function updateDetectedSpecialZonesFromRows(rows) {
    if (!Array.isArray(rows)) return;
    const zonesSet = new Set(window.APP_CONFIG.DEFAULT_SPECIAL_ZONES || ["ЗП", "КБ"]);
    rows.forEach(r => {
        const addr = String(r.address || "").trim().toUpperCase();
        if (addr && !addr.includes("-") && addr.length <= 3) {
            zonesSet.add(addr);
        }
    });
    const list = Array.from(zonesSet);
    window.AppState.detectedSpecialZones = list;
    try {
        localStorage.setItem("wms_cached_special_zones", JSON.stringify(list));
    } catch (_) {}
}

// === УПРАВЛЕНИЕ ПОЛЕМ ВВОДА, ПЕРЕКЛЮЧАТЕЛЕМ # И КНОПКОЙ ОЧИСТКИ ===
function syncHashBtnState() {
    const input = document.getElementById("addressInput");
    const btn = document.getElementById("toggleHashBtn");
    const clearBtn = document.getElementById("clearInputBtn");
    if (!input) return;

    const val = input.value;
    const isHashMode = val.trim().startsWith("#");

    if (btn) btn.classList.toggle("is-active", isHashMode);
    input.placeholder = isHashMode ? "Артикул" : "Ячейка / 1-xx-1 / #Арт";

    if (clearBtn) {
        clearBtn.style.display = val.length > 0 ? "flex" : "none";
    }
}

function toggleHashPrefix() {
    const input = document.getElementById("addressInput");
    if (!input) return;
    triggerVibration(30);
    const val = input.value;
    if (val.startsWith("#")) {
        input.value = val.slice(1);
    } else {
        input.value = "#" + val;
    }
    syncHashBtnState();
    input.focus();
}

function clearSearchInput() {
    const input = document.getElementById("addressInput");
    if (input) {
        input.value = "";
        input.focus();
    }
    syncHashBtnState();
    clearSearchResults();
}

function openAddressDrumModal() {
    triggerVibration(30);
    const input = document.getElementById("addressInput");
    if (!window.AddressDrum) {
        showError("Модуль «Барабан» не загружен. Обновите страницу.");
        return;
    }
    window.AddressDrum.open(input ? input.value : "", (selectedAddress) => {
        if (input) {
            input.value = selectedAddress;
            syncHashBtnState();
        }
        triggerManualSearch();
    });
}

function triggerManualSearch() {
    triggerVibration(50);
    syncHashBtnState();
    searchAddress();
}

function jumpToSearch(queryValue) {
    const input = document.getElementById("addressInput");
    if (!input) return;
    input.value = String(queryValue || "").trim();
    syncHashBtnState();
    triggerVibration(35);
    searchAddress();
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function clearSearchResults() {
    const addressInput = document.getElementById("addressInput");
    if (addressInput) addressInput.value = "";
    syncHashBtnState();

    const addressHeader = document.getElementById("addressHeader");
    if (addressHeader) addressHeader.style.display = "none";

    const productsContainer = document.getElementById("productsContainer");
    if (productsContainer) productsContainer.innerHTML = "";

    const analogsSection = document.getElementById("analogsSection");
    if (analogsSection) analogsSection.style.display = "none";

    const analogsList = document.getElementById("analogsList");
    if (analogsList) analogsList.innerHTML = "";

    const errorBlock = document.getElementById("errorBlock");
    if (errorBlock) errorBlock.style.display = "none";

    const warningHintBlock = document.getElementById("warningHintBlock");
    if (warningHintBlock) warningHintBlock.style.display = "none";
}

// === ФИЛЬТР И СОРТИРОВКА КАЧЕСТВА (КАРАНТИН / БРАК) ===
function isQualityFilterEnabled() {
    const toggle = document.getElementById("showDefectQuarantineToggle");
    return toggle ? toggle.checked : false;
}

function normalizeQualityStatus(rawStatus) {
    if (!rawStatus) return "";
    const s = String(rawStatus).trim().toLowerCase();
    if (s === "карантин") return "Карантин";
    if (s === "брак") return "Брак";
    return "";
}

function getQualityPriority(item) {
    const q = normalizeQualityStatus(item.quality_status);
    if (q === "Карантин") return 1;
    if (q === "Брак") return 2;
    return 0;
}

function sortProductsWithQuality(items) {
    return [...items].sort((a, b) => {
        const qA = getQualityPriority(a);
        const qB = getQualityPriority(b);
        if (qA !== qB) return qA - qB;

        const dateA = a.production_date ? new Date(a.production_date).getTime() : Infinity;
        const dateB = b.production_date ? new Date(b.production_date).getTime() : Infinity;
        if (dateA !== dateB) return dateA - dateB;

        return (a.quantity !== null ? a.quantity : 0) - (b.quantity !== null ? b.quantity : 0);
    });
}

function onQualityFilterChanged() {
    const enabled = isQualityFilterEnabled();
    const indicator = document.getElementById("qualityModeIndicator");
    if (indicator) {
        indicator.style.display = enabled ? "block" : "none";
    }
    const currentInput = document.getElementById("addressInput").value.trim();
    if (currentInput) {
        searchAddress();
    }
}

// === ГЛАВНЫЙ МАРШРУТИЗАТОР ПОИСКА ===
async function searchAddress() {
    if (typeof hideChangelogDrawer === "function") hideChangelogDrawer();
    let inputValue = document.getElementById("addressInput").value.trim();

    document.getElementById("addressHeader").style.display = "none";
    document.getElementById("productsContainer").innerHTML = "";
    document.getElementById("analogsSection").style.display = "none";
    document.getElementById("analogsList").innerHTML = "";
    document.getElementById("errorBlock").style.display = "none";
    document.getElementById("warningHintBlock").style.display = "none";

    if (!inputValue) {
        showError("Пожалуйста, введите или отсканируйте данные");
        playErrorBeep();
        return;
    }

    if (inputValue.startsWith("#")) {
        const cleanSku = inputValue.substring(1).trim();
        if (!cleanSku) {
            showError("Артикул после # не может быть пустым");
            playErrorBeep();
            return;
        }
        await executeSkuSearch(cleanSku);
        return;
    }

    if (inputValue.length <= 3) {
        await executeCellSearch(inputValue.toUpperCase());
        return;
    }

    if (!inputValue.includes("-")) {
        let clean = inputValue.toLowerCase();
        if (clean.length === 4) {
            inputValue = `${clean.charAt(0)}-${clean.substring(1, 3)}-${clean.charAt(3)}`;
        } else if (clean.length === 5) {
            inputValue = `${clean.substring(0, 2)}-${clean.substring(2, 4)}-${clean.charAt(4)}`;
        }
    }

    if (inputValue.toLowerCase().includes("хх") || inputValue.toLowerCase().includes("xx")) {
        const dbSearchMask = inputValue.toLowerCase().replace(/x/g, "%").replace(/х/g, "%");
        await executeHybridSearch(dbSearchMask, inputValue);
        return;
    }

    await executeCellSearch(inputValue);
}

// === 1. ПОИСК ПО ТОЧНОЙ ЯЧЕЙКЕ ИЛИ ОСОБОЙ ЗОНЕ ===
async function executeCellSearch(addressValue) {
    const addressHeader = document.getElementById("addressHeader");
    const productsContainer = document.getElementById("productsContainer");
    const analogsSection = document.getElementById("analogsSection");
    const showBad = isQualityFilterEnabled();

    try {
        const response = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?address=eq.${encodeURIComponent(addressValue)}`, {
            headers: getSupabaseHeaders(),
            isUserAction: true
        });
        if (!response.ok) throw new Error(`Ошибка сервера: ${response.status}`);
        let targetData = await response.json();

        let allValidItems = targetData.filter(item => item.title && item.title.trim() !== "" && item.title.trim().toUpperCase() !== "EMPTY");
        if (allValidItems.length === 0) {
            showError(`Ячейка или зона "${addressValue}" пуста или не существует.`);
            playErrorBeep();
            return;
        }

        let validItems = showBad
            ? allValidItems
            : allValidItems.filter(item => normalizeQualityStatus(item.quality_status) === "");

        if (validItems.length === 0 && !showBad) {
            showWarningHint(`В ячейке/зоне "${addressValue}" нет доступного товара (найдены позиции в статусе Карантин или Брак — включите фильтр во вкладке «⚙️ Настройки», чтобы увидеть).`);
            return;
        }

        // Точечное раскрытие конкретного сборного палета (Пункт из 1.9.0)
        let isExplicitlyExpanded = false;
        if (window.nextSearchTargetIds && Array.isArray(window.nextSearchTargetIds)) {
            validItems = validItems.filter(item => window.nextSearchTargetIds.includes(item.id));
            window.nextSearchTargetIds = null;
            isExplicitlyExpanded = true;
        }

        document.getElementById("targetAddressTitle").innerText = addressValue.toUpperCase();
        addressHeader.style.display = "block";

        const isUnstructuredZone = addressValue.length <= 3;

        if (isUnstructuredZone) {
            validItems.sort((a, b) => a.id - b.id);

            if (isExplicitlyExpanded) {
                const sortedExpanded = sortProductsWithQuality(validItems);
                sortedExpanded.forEach(targetItem => {
                    // В раскрытом сборном палете добавляем кнопку быстрого перехода по артикулу (Пункт 5.1)
                    renderItemCard(productsContainer, targetItem, true, { showJumpArt: true });
                });
            } else {
                let i = 0;
                let groupCounter = 1;
                let normalCards = [];
                let quarantineCards = [];
                let defectCards = [];

                while (i < validItems.length) {
                    let currentItem = validItems[i];
                    let purpose = (currentItem.purpose || "").trim();

                    if (purpose === "СБХран") {
                        let mixBlockItems = [currentItem];
                        i++;
                        while (i < validItems.length && (validItems[i].purpose || "").trim() === "СБХран+") {
                            mixBlockItems.push(validItems[i]);
                            i++;
                        }

                        const stringifiedIds = JSON.stringify(mixBlockItems.map(item => item.id));
                        const hasDefect = mixBlockItems.some(b => normalizeQualityStatus(b.quality_status) === "Брак");
                        const hasQuarantine = mixBlockItems.some(b => normalizeQualityStatus(b.quality_status) === "Карантин");

                        let qTag = "";
                        if (hasDefect) qTag += ' <span class="quality-badge defect" style="margin-bottom:0;">🛑 БРАК</span>';
                        if (hasQuarantine) qTag += ' <span class="quality-badge quarantine" style="margin-bottom:0;">⚠️ КАРАНТИН</span>';

                        const htmlBlock = `
                            <div class="result-card multi-item" style="border-left-color: #ff9500; background-color: #fff9f0;">
                                <div class="result-item" style="font-size: 16px; color: #ff9500;"><strong>📍 Зона:</strong> <span style="font-weight: bold;">${escapeHtml(currentItem.address)}</span></div>
                                <div class="result-item" style="font-weight: bold; color: #d97706; margin-top: 5px;">⚠️ СБОРНЫЙ ПАЛЕТ №${groupCounter} (${mixBlockItems.length} поз.) ${qTag}</div>
                                <div class="result-item" style="font-size: 12px; color: #7f8c8d;">Содержит артикулы: ${mixBlockItems.map(b => escapeHtml(b.sku || "без арт.")).join(", ")}</div>
                                <button onclick='quickViewCell("${escapeHtml(currentItem.address)}", ${stringifiedIds})' style="margin-top:8px; width:100%; padding:8px; background:#ff9500; color:white; border:none; border-radius:6px; font-weight:bold; cursor:pointer; font-size:13px;">🔎 Раскрыть только этот палет</button>
                            </div>`;

                        if (hasDefect) defectCards.push(htmlBlock);
                        else if (hasQuarantine) quarantineCards.push(htmlBlock);
                        else normalCards.push(htmlBlock);

                        groupCounter++;
                    } else {
                        const tempDiv = document.createElement("div");
                        renderItemCard(tempDiv, currentItem, false);
                        const q = normalizeQualityStatus(currentItem.quality_status);
                        if (q === "Брак") defectCards.push(tempDiv.innerHTML);
                        else if (q === "Карантин") quarantineCards.push(tempDiv.innerHTML);
                        else normalCards.push(tempDiv.innerHTML);
                        i++;
                    }
                }
                productsContainer.innerHTML = normalCards.join("") + quarantineCards.join("") + defectCards.join("");
            }
            analogsSection.style.display = "none";
        } else {
            const isMixCell = validItems.length > 1 || validItems.some(i => (i.purpose || "").trim().startsWith("СБХран"));
            const sortedCellItems = sortProductsWithQuality(validItems);
            sortedCellItems.forEach(targetItem => {
                renderItemCard(productsContainer, targetItem, isMixCell, { showJumpArt: isMixCell });
            });

            const singleProductTitle = sortedCellItems[0].title;
            const responseAnalogs = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?title=eq.${encodeURIComponent(singleProductTitle)}&address=neq.${encodeURIComponent(addressValue)}`, {
                headers: getSupabaseHeaders(),
                isUserAction: false
            });
            let analogsData = await responseAnalogs.json();

            if (!showBad) {
                analogsData = analogsData.filter(item => normalizeQualityStatus(item.quality_status) === "");
            }

            if (analogsData.length > 0) {
                const sortedAnalogs = sortProductsWithQuality(analogsData);
                const cellAddresses = [...new Set(sortedAnalogs.map(item => item.address))];
                renderAnalogsListWithMixCheck(sortedAnalogs, cellAddresses);
            } else {
                analogsSection.style.display = "none";
            }
        }
    } catch (error) {
        showError(`Ошибка: ${error.message}`);
        playErrorBeep();
    }
}

// === ОТРИСОВКА КАРТОЧКИ ТОВАРА (ОРИГИНАЛЬНЫЙ ДИЗАЙН v1.9.0 + КНОПКИ БЫСТРОГО ПЕРЕХОДА) ===
function renderItemCard(container, targetItem, forceOrange = false, extraOpts = {}) {
    const { showJumpArt = false } = extraOpts;
    const cleanSku = (targetItem.sku && targetItem.sku !== "0" && String(targetItem.sku).trim() !== "")
        ? String(targetItem.sku).trim()
        : "";

    let skuHtml = cleanSku
        ? `<span class="sku-badge">${escapeHtml(cleanSku)}</span>`
        : '<span class="sku-none">без артикула</span>';

    const artJumpHtml = (showJumpArt && cleanSku)
        ? `<button type="button" class="jump-search-btn art-jump" onclick="jumpToSearch('#${escapeHtml(cleanSku)}')" title="Найти все места этого артикула">🔎 По арт.</button>`
        : "";

    const displayUnit = targetItem.unit ? targetItem.unit : "шт.";
    const itemPurpose = (targetItem.purpose || "").trim();
    const isMixColor = forceOrange || (itemPurpose === "СБХран" || itemPurpose === "СБХран+");

    const qStatus = normalizeQualityStatus(targetItem.quality_status);
    let cardClass = isMixColor ? "result-card multi-item" : "result-card";
    let qualityBadgeHtml = "";

    if (qStatus === "Брак") {
        cardClass = "result-card defect-card";
        qualityBadgeHtml = `<div><span class="quality-badge defect">🛑 СТАТУС: БРАК</span></div>`;
    } else if (qStatus === "Карантин") {
        cardClass = "result-card quarantine-card";
        qualityBadgeHtml = `<div><span class="quality-badge quarantine">⚠️ СТАТУС: КАРАНТИН</span></div>`;
    }

    let actionBlockHtml = "";
    const itemQty = targetItem.quantity !== null ? targetItem.quantity : 0;

    if (targetItem.status === "locked") {
        actionBlockHtml = `
            <div style="margin-top: 12px; padding: 10px; background: #ffe5e5; border-radius: 6px; border: 1px solid #ff3b30; color: #ff3b30; font-size: 13px; font-weight: bold; text-align: center;">
                🛑 ПАЛЕТА БЛОКИРОВАНА: Уже взята в работу!
            </div>`;
    } else if (itemQty > 0) {
        const maxAttr = itemQty > 0 ? `max="${itemQty}"` : "";
        const valAttr = itemQty > 0 ? `value="${itemQty}"` : 'value="1"';

        if (window.AppState.currentPickerName) {
            const isResting = (window.AppState.pickerStatus === "отдыхаю");
            const btnDisabledAttr = isResting ? "disabled" : "";
            const btnBgColor = isResting ? "#aeaeae" : (qStatus === "Брак" ? "#dc2626" : (qStatus === "Карантин" ? "#d97706" : "#5856d6"));
            const btnCursor = isResting ? "not-allowed" : "pointer";
            const subText = isResting ? '<div style="color:#ff3b30; font-size:11px; font-weight:bold; margin-top:4px;">Заблокировано: ты не на смене (Отдыхаешь)</div>' : "";

            actionBlockHtml = `
                <div style="margin-top: 15px; padding-top: 12px; border-top: 1px dashed #c7c7cc; display: flex; flex-direction: column; gap: 8px;">
                    <div style="font-size: 12px; font-weight: bold; color: #5856d6; text-transform: uppercase;">Списание позиции:</div>
                    <div style="display: flex; gap: 8px; align-items: center;">
                        <input type="number" id="claimQty_${targetItem.id}" ${valAttr} min="1" ${maxAttr}
                               style="width: 80px; margin-bottom: 0; padding: 8px; font-size: 15px; letter-spacing: 0; text-align: center;" ${isResting ? "disabled" : ""}>
                        <span style="font-size: 14px; color: #505050; font-weight: 500;">${escapeHtml(displayUnit)}</span>
                        <button onclick="executeClaimAction(this, ${targetItem.id}, '${escapeHtml(cleanSku)}', '${escapeHtml(targetItem.title)}', '${escapeHtml(targetItem.address)}', '${escapeHtml(targetItem.purpose || "")}', '${escapeHtml(displayUnit)}', '${escapeHtml(targetItem.batch || "")}', '${targetItem.production_date || ""}', '${escapeHtml(qStatus)}', ${targetItem.number_row ?? "null"})"
                                style="flex: 1; padding: 10px; background-color: ${btnBgColor}; color: white; border: none; border-radius: 6px; font-weight: bold; cursor: ${btnCursor}; font-size: 14px;" ${btnDisabledAttr}>
                            Взять в работу
                        </button>
                    </div>
                    ${subText}
                </div>`;
        } else {
            actionBlockHtml = `
                <div style="margin-top: 12px; font-size: 12px; color: #8e8e93; text-align: center; font-style: italic;">
                    Авторизуйтесь, чтобы активировать списание товара.
                </div>`;
        }
    }

    container.innerHTML += `
        <div class="${cardClass}">
            ${qualityBadgeHtml}
            <div class="result-item">
                <strong>Артикул:</strong>
                <div class="value-with-jump">
                    <div>${skuHtml}</div>
                    ${artJumpHtml}
                </div>
            </div>
            <div class="result-item"><strong>Наименование продукции:</strong> <span style="font-weight: 500;">${escapeHtml(targetItem.title)}</span></div>
            <div class="result-item"><strong>Назначение:</strong> <span>${escapeHtml(targetItem.purpose || "—")}</span></div>
            <div class="result-item"><strong>Количество здесь:</strong> <span>${itemQty > 0 ? itemQty + " " + escapeHtml(displayUnit) : "—"}</span></div>
            <div class="result-item"><strong>Партия:</strong> <span>${escapeHtml(targetItem.batch || "—")}</span></div>
            <div class="result-item"><strong>Дата производства:</strong> <span>${escapeHtml(targetItem.production_date || "—")}</span></div>
            ${actionBlockHtml}
        </div>`;
}

function quickViewCell(address, targetIds = null) {
    const input = document.getElementById("addressInput");
    if (input) input.value = address;
    syncHashBtnState();
    window.nextSearchTargetIds = targetIds;
    searchAddress();
}

// === 2. ГИБРИДНЫЙ ПОИСК ПО МАСКЕ (С КНОПКАМИ ПЕРЕХОДА В ЯЧЕЙКУ И ПО АРТИКУЛУ) ===
async function executeHybridSearch(dbSearchMask, originalInput) {
    const addressHeader = document.getElementById("addressHeader");
    const productsContainer = document.getElementById("productsContainer");
    const showBad = isQualityFilterEnabled();

    try {
        const response = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?address=like.${encodeURIComponent(dbSearchMask)}`, {
            headers: getSupabaseHeaders(),
            isUserAction: true
        });
        if (!response.ok) throw new Error(`Ошибка сервера: ${response.status}`);
        let data = await response.json();

        const allValidItems = data.filter(item => item.title && item.title.trim() !== "" && item.title.trim().toUpperCase() !== "EMPTY");
        if (allValidItems.length === 0) {
            showError(`В зоне/на стеллаже по запросу "${originalInput}" товаров не найдено.`);
            playErrorBeep();
            return;
        }

        const validItems = showBad
            ? allValidItems
            : allValidItems.filter(item => normalizeQualityStatus(item.quality_status) === "");

        if (validItems.length === 0 && !showBad) {
            showWarningHint(`По запросу "${originalInput}" нет доступного товара (найдены только позиции Карантин или Брак — включите фильтр во вкладке «⚙️ Настройки»).`);
            return;
        }

        document.getElementById("targetAddressTitle").innerText = originalInput.toUpperCase();
        addressHeader.style.display = "block";

        const isCellStyle = originalInput.includes("-");

        if (isCellStyle) {
            const cellsMap = {};
            validItems.forEach(item => {
                if (!cellsMap[item.address]) cellsMap[item.address] = [];
                cellsMap[item.address].push(item);
            });

            const sortedAddresses = Object.keys(cellsMap).sort((a, b) => a.localeCompare(b));
            let normalCards = [], quarantineCards = [], defectCards = [];

            sortedAddresses.forEach(addr => {
                const itemsInCell = cellsMap[addr];
                const hasMixMarkers = itemsInCell.some(i => (i.purpose || "").trim() === "СБХран" || (i.purpose || "").trim() === "СБХран+");
                const isMix = itemsInCell.length > 1 || hasMixMarkers;
                const hasDefect = itemsInCell.some(i => normalizeQualityStatus(i.quality_status) === "Брак");
                const hasQuarantine = itemsInCell.some(i => normalizeQualityStatus(i.quality_status) === "Карантин");

                let qBadge = "";
                if (hasDefect) qBadge += '<span class="quality-badge defect">🛑 БРАК</span> ';
                if (hasQuarantine) qBadge += '<span class="quality-badge quarantine">⚠️ КАРАНТИН</span> ';

                let htmlCard = "";
                if (isMix) {
                    htmlCard = `
                        <div class="result-card multi-item" style="border-left-color: #ff9500; background-color: #fff9f0;">
                            ${qBadge ? "<div>" + qBadge + "</div>" : ""}
                            <div class="result-item" style="font-size: 16px; color: #ff9500;"><strong>📍 Адрес хранения:</strong> <span style="font-weight: bold;">${escapeHtml(addr)}</span></div>
                            <div class="result-item" style="font-weight: bold; color: #d97706; margin-top: 5px;">⚠️ СБОРНЫЙ МИКС-ПАЛЕТ (СБХран)</div>
                            <button onclick="quickViewCell('${escapeHtml(addr)}')" style="margin-top:8px; width:100%; padding:8px; background:#ff9500; color:white; border:none; border-radius:6px; font-weight:bold; cursor:pointer; font-size:13px;">🔎 Открыть состав ячейки</button>
                        </div>`;
                } else {
                    const item = itemsInCell[0];
                    const isLocked = item.status === "locked";
                    const cleanSku = (item.sku && item.sku !== "0" && String(item.sku).trim() !== "") ? String(item.sku).trim() : "";
                    let skuHtml = cleanSku
                        ? `<span class="sku-badge">${escapeHtml(cleanSku)}</span>`
                        : '<span class="sku-none">без артикула</span>';

                    const addrJumpBtn = `<button type="button" class="jump-search-btn addr-jump" onclick="jumpToSearch('${escapeHtml(item.address)}')" title="Перейти в ячейку">🔎 В ячейку</button>`;
                    const artJumpBtn = cleanSku
                        ? `<button type="button" class="jump-search-btn art-jump" onclick="jumpToSearch('#${escapeHtml(cleanSku)}')" title="Найти все места этого артикула">🔎 По арт.</button>`
                        : "";

                    const displayUnit = item.unit ? item.unit : "шт.";

                    let cardStyle = "border-left-color: #34c759;";
                    if (isLocked) {
                        cardStyle = "border-left-color: #ef4444; background-color: #fff5f5;";
                    } else if (hasDefect) {
                        cardStyle = "border-left-color: #ef4444; background-color: #fef2f2;";
                    } else if (hasQuarantine) {
                        cardStyle = "border-left-color: #eab308; background-color: #fefce8;";
                    }

                    const lockedBadgeHtml = isLocked
                        ? '<div><span class="quality-badge defect">⛔ БЛОКИРОВАН (В работе)</span></div>'
                        : "";

                    htmlCard = `
                        <div class="result-card" style="${cardStyle}">
                            ${lockedBadgeHtml}
                            ${qBadge ? "<div>" + qBadge + "</div>" : ""}
                            <div class="result-item" style="font-size: 16px; color: #34c759;">
                                <strong>📍 Адрес хранения:</strong>
                                <div class="value-with-jump">
                                    <span style="font-weight: bold;">${escapeHtml(item.address)}</span>
                                    ${addrJumpBtn}
                                </div>
                            </div>
                            <div class="result-item">
                                <strong>Артикул:</strong>
                                <div class="value-with-jump">
                                    <div>${skuHtml}</div>
                                    ${artJumpBtn}
                                </div>
                            </div>
                            <div class="result-item"><strong>Наименование:</strong> <span style="font-weight: 500;">${escapeHtml(item.title)}</span></div>
                            <div class="result-item"><strong>Количество:</strong> <span style="${isLocked ? "color: #dc2626; font-weight: bold;" : ""}">${item.quantity !== null ? item.quantity : 0} ${escapeHtml(displayUnit)}</span></div>
                            <div class="result-item"><strong>Назначение:</strong> <span>${escapeHtml(item.purpose || "—")}</span></div>
                            <div class="result-item"><strong>Дата производства:</strong> <span>${escapeHtml(item.production_date || "—")}</span></div>
                        </div>`;
                }

                if (hasDefect) defectCards.push(htmlCard);
                else if (hasQuarantine) quarantineCards.push(htmlCard);
                else normalCards.push(htmlCard);
            });

            productsContainer.innerHTML = normalCards.join("") + quarantineCards.join("") + defectCards.join("");
        } else {
            validItems.sort((a, b) => a.id - b.id);
            let i = 0, groupCounter = 1;
            let normalCards = [], quarantineCards = [], defectCards = [];

            while (i < validItems.length) {
                let currentItem = validItems[i];
                let purpose = (currentItem.purpose || "").trim();

                if (purpose === "СБХран") {
                    let mixBlockItems = [currentItem];
                    i++;
                    while (i < validItems.length && (validItems[i].purpose || "").trim() === "СБХран+") {
                        mixBlockItems.push(validItems[i]);
                        i++;
                    }

                    const stringifiedIds = JSON.stringify(mixBlockItems.map(item => item.id));
                    const hasDefect = mixBlockItems.some(b => normalizeQualityStatus(b.quality_status) === "Брак");
                    const hasQuarantine = mixBlockItems.some(b => normalizeQualityStatus(b.quality_status) === "Карантин");

                    let qTag = "";
                    if (hasDefect) qTag += ' <span class="quality-badge defect" style="margin-bottom:0;">🛑 БРАК</span>';
                    if (hasQuarantine) qTag += ' <span class="quality-badge quarantine" style="margin-bottom:0;">⚠️ КАРАНТИН</span>';

                    const htmlBlock = `
                        <div class="result-card multi-item" style="border-left-color: #ff9500; background-color: #fff9f0;">
                            <div class="result-item" style="font-size: 16px; color: #ff9500;"><strong>📍 Зона:</strong> <span style="font-weight: bold;">${escapeHtml(currentItem.address)}</span></div>
                            <div class="result-item" style="font-weight: bold; color: #d97706; margin-top: 5px;">⚠️ СБОРНЫЙ ПАЛЕТ №${groupCounter} (${mixBlockItems.length} поз.) ${qTag}</div>
                            <div class="result-item" style="font-size: 12px; color: #7f8c8d;">Содержит артикулы: ${mixBlockItems.map(b => escapeHtml(b.sku || "без арт.")).join(", ")}</div>
                            <button onclick='quickViewCell("${escapeHtml(currentItem.address)}", ${stringifiedIds})' style="margin-top:8px; width:100%; padding:8px; background:#ff9500; color:white; border:none; border-radius:6px; font-weight:bold; cursor:pointer; font-size:13px;">🔎 Раскрыть только этот палет</button>
                        </div>`;

                    if (hasDefect) defectCards.push(htmlBlock);
                    else if (hasQuarantine) quarantineCards.push(htmlBlock);
                    else normalCards.push(htmlBlock);

                    groupCounter++;
                } else {
                    const cleanSku = (currentItem.sku && currentItem.sku !== "0" && String(currentItem.sku).trim() !== "") ? String(currentItem.sku).trim() : "";
                    let skuHtml = cleanSku
                        ? `<span class="sku-badge">${escapeHtml(cleanSku)}</span>`
                        : '<span class="sku-none">без артикула</span>';
                    const addrJumpBtn = `<button type="button" class="jump-search-btn addr-jump" onclick="jumpToSearch('${escapeHtml(currentItem.address)}')" title="Перейти в зону">🔎 В зону</button>`;
                    const artJumpBtn = cleanSku
                        ? `<button type="button" class="jump-search-btn art-jump" onclick="jumpToSearch('#${escapeHtml(cleanSku)}')" title="Найти все места этого артикула">🔎 По арт.</button>`
                        : "";

                    const displayUnit = currentItem.unit ? currentItem.unit : "шт.";
                    const qStatus = normalizeQualityStatus(currentItem.quality_status);
                    const isLocked = currentItem.status === "locked";

                    let qBadge = "";
                    let cardStyle = "border-left-color: #34c759;";
                    if (isLocked) {
                        qBadge = '<div><span class="quality-badge defect">⛔ БЛОКИРОВАН (В работе)</span></div>';
                        cardStyle = "border-left-color: #ef4444; background-color: #fff5f5;";
                    } else if (qStatus === "Брак") {
                        qBadge = '<div><span class="quality-badge defect">🛑 СТАТУС: БРАК</span></div>';
                        cardStyle = "border-left-color: #ef4444; background-color: #fef2f2;";
                    } else if (qStatus === "Карантин") {
                        qBadge = '<div><span class="quality-badge quarantine">⚠️ СТАТУС: КАРАНТИН</span></div>';
                        cardStyle = "border-left-color: #eab308; background-color: #fefce8;";
                    }

                    const htmlBlock = `
                        <div class="result-card" style="${cardStyle}">
                            ${qBadge}
                            <div class="result-item" style="font-size: 16px; color: #34c759;">
                                <strong>📍 Адрес хранения:</strong>
                                <div class="value-with-jump">
                                    <span style="font-weight: bold;">${escapeHtml(currentItem.address)}</span>
                                    ${addrJumpBtn}
                                </div>
                            </div>
                            <div class="result-item">
                                <strong>Артикул:</strong>
                                <div class="value-with-jump">
                                    <div>${skuHtml}</div>
                                    ${artJumpBtn}
                                </div>
                            </div>
                            <div class="result-item"><strong>Наименование:</strong> <span style="font-weight: 500;">${escapeHtml(currentItem.title)}</span></div>
                            <div class="result-item"><strong>Количество:</strong> <span style="${isLocked ? "color: #dc2626; font-weight: bold;" : ""}">${currentItem.quantity !== null ? currentItem.quantity : 0} ${escapeHtml(displayUnit)}</span></div>
                            <div class="result-item"><strong>Назначение:</strong> <span>${escapeHtml(currentItem.purpose || "—")}</span></div>
                            <div class="result-item"><strong>Дата производства:</strong> <span>${escapeHtml(currentItem.production_date || "—")}</span></div>
                        </div>`;

                    if (qStatus === "Брак") defectCards.push(htmlBlock);
                    else if (qStatus === "Карантин") quarantineCards.push(htmlBlock);
                    else normalCards.push(htmlBlock);

                    i++;
                }
            }
            productsContainer.innerHTML = normalCards.join("") + quarantineCards.join("") + defectCards.join("");
        }
    } catch (error) {
        showError(`Ошибка гибридного поиска: ${error.message}`);
        playErrorBeep();
    }
}

// === 3. ПОИСК ПО АРТИКУЛУ (#sku) ===
async function executeSkuSearch(skuValue) {
    const addressHeader = document.getElementById("addressHeader");
    const productsContainer = document.getElementById("productsContainer");
    const showBad = isQualityFilterEnabled();

    try {
        const response = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?sku=eq.${encodeURIComponent(skuValue)}`, {
            headers: getSupabaseHeaders(),
            isUserAction: true
        });
        if (!response.ok) throw new Error(`Ошибка сервера: ${response.status}`);
        const data = await response.json();

        const allValidItems = data.filter(item => item.title && item.title.trim() !== "" && item.title.trim().toUpperCase() !== "EMPTY");
        if (allValidItems.length === 0) {
            showError(`Товар с артикулом "${skuValue}" не найден в базе остатков.`);
            playErrorBeep();
            return;
        }

        const validItems = showBad
            ? allValidItems
            : allValidItems.filter(item => normalizeQualityStatus(item.quality_status) === "");

        if (validItems.length === 0 && !showBad) {
            showWarningHint(`По артикулу "${skuValue}" нет доступного товара (весь остаток в статусе Карантин или Брак — включите фильтр во вкладке «⚙️ Настройки»).`);
            return;
        }

        const productInfo = validItems[0];
        document.getElementById("targetAddressTitle").innerText = `Арт: ${skuValue}`;
        addressHeader.style.display = "block";

        productsContainer.innerHTML = `
            <div class="result-card" style="border-left-color: #5856d6; background-color: #f0effb;">
                <div class="result-item"><strong style="color: #5856d6;">Найденный товар:</strong> <span style="font-weight: bold; font-size: 16px;">${escapeHtml(productInfo.title)}</span></div>
            </div>`;

        const sortedItems = sortProductsWithQuality(validItems);
        const cellAddresses = [...new Set(sortedItems.map(item => item.address))];
        await renderAnalogsListWithMixCheck(sortedItems, cellAddresses);
    } catch (error) {
        showError(`Ошибка поиска по артикулу: ${error.message}`);
        playErrorBeep();
    }
}

// === ОТРИСОВКА СПИСКА АНАЛОГОВ (С ВЫРОВНЕННЫМИ ПОЛЕМ И КНОПКОЙ «ЗАБРАТЬ») ===
async function renderAnalogsListWithMixCheck(arrayData, cellAddresses) {
    const analogsSection = document.getElementById("analogsSection");
    const analogsList = document.getElementById("analogsList");
    analogsList.innerHTML = "";

    const isSkuSearch = document.getElementById("targetAddressTitle").innerText.includes("Арт:");
    analogsSection.querySelector(".analogs-title").innerText = isSkuSearch
        ? "Адреса размещения товара на складе (Приоритет FEFO):"
        : "Также этот товар лежит в ячейках:";

    arrayData.forEach(item => {
        const unitStr = item.unit ? item.unit : "шт.";
        const cleanSku = (item.sku && item.sku !== "0" && String(item.sku).trim() !== "") ? String(item.sku).trim() : "";
        let skuBadgeHtml = cleanSku
            ? `<span class="sku-badge" style="font-size:11px; padding:1px 4px;">Арт: ${escapeHtml(cleanSku)}</span>`
            : '<span class="sku-none" style="font-size:11px;">без арт.</span>';

        const itemPurpose = (item.purpose || "").trim();
        const isMix = itemPurpose === "СБХран" || itemPurpose === "СБХран+";
        const qStatus = normalizeQualityStatus(item.quality_status);

        let rowStyle = isMix
            ? "border-left: 4px solid #ff9500; background: #fff9f0;"
            : "border-left: 4px solid #5856d6;";

        let qualityTagHtml = "";
        if (qStatus === "Брак") {
            rowStyle = "border-left: 4px solid #ef4444; background: #fef2f2; border: 1px solid #fca5a5; border-left-width: 4px;";
            qualityTagHtml = ' <span class="quality-badge defect" style="font-size:10px; padding:1px 5px; margin-bottom:0;">🛑 БРАК</span>';
        } else if (qStatus === "Карантин") {
            rowStyle = "border-left: 4px solid #eab308; background: #fefce8; border: 1px solid #fde047; border-left-width: 4px;";
            qualityTagHtml = ' <span class="quality-badge quarantine" style="font-size:10px; padding:1px 5px; margin-bottom:0;">⚠️ КАРАНТИН</span>';
        }

        let claimBlockHtml = "";
        const itemQty = item.quantity !== null ? item.quantity : 0;

        if (isMix) {
            claimBlockHtml = `
                <div style="margin-top: 6px; border-top: 1px dashed #ff9500; padding-top: 6px;">
                    <button onclick="quickViewCell('${escapeHtml(item.address)}')"
                            style="width: 100%; padding: 6px 10px; background: #ff9500; color: white; border: none; border-radius: 4px; font-weight: bold; cursor: pointer; font-size: 12px;">
                        🔎 Открыть сборную ячейку и раскрыть состав
                    </button>
                </div>`;
        } else if (item.status === "locked") {
            claimBlockHtml = `<div style="color:#ff3b30; font-size:11px; font-weight:bold; margin-top:5px;">🛑 БЛОКИРОВАН (В работе)</div>`;
        } else if (itemQty > 0 && window.AppState.currentPickerName) {
            const isResting = (window.AppState.pickerStatus === "отдыхаю");
            const btnDisabledAttr = isResting ? "disabled" : "";
            const btnBgColor = isResting ? "#aeaeae" : (qStatus === "Брак" ? "#dc2626" : (qStatus === "Карантин" ? "#d97706" : "#5856d6"));
            const btnCursor = isResting ? "not-allowed" : "pointer";
            const restWarning = isResting ? '<div style="color:#ff3b30; font-size:10px; font-weight:bold; margin-top:3px;">Кнопка заблокирована (Отдых)</div>' : "";

            claimBlockHtml = `
                <div style="margin-top: 8px; display: flex; flex-direction: column; border-top: 1px dashed #d1d1d6; padding-top: 6px;">
                    <div class="analog-action-row">
                        <input type="number" id="claimQty_analog_${item.id}" class="analog-qty-input" value="${itemQty}" min="1" max="${itemQty}" ${isResting ? "disabled" : ""}>
                        <button onclick="executeClaimAction(this, ${item.id}, '${escapeHtml(cleanSku)}', '${escapeHtml(item.title)}', '${escapeHtml(item.address)}', '${escapeHtml(item.purpose || "")}', '${escapeHtml(unitStr)}', '${escapeHtml(item.batch || "")}', '${item.production_date || ""}', '${escapeHtml(qStatus)}', ${item.number_row ?? "null"})"
                                class="btn-analog-claim" style="background: ${btnBgColor}; cursor: ${btnCursor};" ${btnDisabledAttr}>
                            Забрать
                        </button>
                    </div>
                    ${restWarning}
                </div>`;
        }

        analogsList.innerHTML += `
            <div class="analog-row" style="${rowStyle}">
                <div style="display: flex; justify-content: space-between; font-weight: bold; align-items: center;">
                    <div style="cursor: pointer;" onclick="jumpToSearch('${escapeHtml(item.address)}')">📍 Ячейка: <span style="color:#007aff;">${escapeHtml(item.address)}</span> ${isMix ? '<span style="color:#ff9500; font-size:11px;">[В СБОРНОЙ]</span>' : ""}${qualityTagHtml}</div>
                    <div class="analog-qty" style="color: ${itemQty > 0 ? "#248a3d" : "#8e8e93"}">${itemQty} ${escapeHtml(unitStr)}</div>
                </div>
                <div class="analog-meta">
                    Назначение: <span style="color:#1c1c1e; font-weight:500;">${escapeHtml(item.purpose || "—")}</span><br>
                    Партия: ${escapeHtml(item.batch || "—")} | Дата: ${escapeHtml(item.production_date || "—")} | ${skuBadgeHtml}
                </div>
                ${claimBlockHtml}
            </div>`;
    });
    analogsSection.style.display = "block";
}

function showError(text) {
    const errorBlock = document.getElementById("errorBlock");
    if (errorBlock) {
        errorBlock.innerText = text;
        errorBlock.style.display = "block";
    }
}

function showWarningHint(text) {
    const hintBlock = document.getElementById("warningHintBlock");
    if (hintBlock) {
        hintBlock.innerText = text;
        hintBlock.style.display = "block";
    }
}

// === МИНИМАЛЬНАЯ СКЛАДСКАЯ СТАТИСТИКА (С ПОЛНОЙ ВЫБОРКОЙ ВСЕХ СТРОК ЧЕРЕЗ Range: 0-9999) ===
async function loadWarehouseStats() {
    const container = document.getElementById("warehouseStatsContent");
    const btn = document.getElementById("btnRefreshStats");
    if (!container) return;

    if (btn) {
        btn.disabled = true;
        btn.innerText = "⏳ Считаем...";
    }
    container.innerHTML = `<div style="font-size: 12px; color: #8e8e93;">Загрузка всей базы остатков...</div>`;

    try {
        let rows = [];
        let offset = 0;
        const pageSize = 1000;

        while (true) {
            const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?select=id,address,title,quantity,purpose,status&order=id.asc`;
            const res = await supabaseFetch(url, {
                headers: { ...getSupabaseHeaders(), "Range": `${offset}-${offset + pageSize - 1}` },
                isUserAction: true
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);

            const chunk = await res.json();
            if (!Array.isArray(chunk) || chunk.length === 0) break;
            rows = rows.concat(chunk);
            if (chunk.length < pageSize) break;
            offset += pageSize;
        }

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
                        <div><strong>Зона ${escapeHtml(z)}</strong> <span style="color: #8e8e93;">(всего: ${totalZonePallets})</span></div>
                        <div>Моно: <strong>${monoPallets}</strong> • Сборн.: <strong>${mixPallets}</strong></div>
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
                <div style="font-size: 10px; color: #8e8e93; text-transform: uppercase; font-weight: 700; margin-bottom: 4px;">Внестеллажные зоны (без КБ)</div>
                ${zonesHtml}
            </div>
        `;
    } catch (err) {
        container.innerHTML = `<div style="color: #ff3b30; font-size: 12px;">❌ Ошибка расчёта: ${escapeHtml(err.message)}</div>`;
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerText = "🔄 Обновить";
        }
    }
}
