let isClaimProcessing = false;

// === ПРОВЕРКА ВЫСОТНОГО ЯРУСА (Длиннее 3 символов и последний символ > 1) ===
function isHighTierAddress(address) {
    if (!address) return false;
    const clean = String(address).trim();
    if (clean.length <= 3) return false;
    const lastChar = clean.slice(-1);
    const tierNum = parseInt(lastChar, 10);
    return !isNaN(tierNum) && tierNum > 1;
}

// === МОДАЛЬНОЕ ОКНО ВЫБОРА: САМ ИЛИ КАРЩИК ===
function askReachTruckDelegation(address, title, claimQty, unit) {
    return new Promise((resolve) => {
        const modal = document.getElementById("reachChoiceModal");
        const textEl = document.getElementById("reachChoiceText");
        const btnDelegate = document.getElementById("btnDelegateReach");
        const btnSelf = document.getElementById("btnSelfPick");
        const btnCancel = document.getElementById("btnCancelReachModal");

        textEl.innerHTML = `Ячейка <strong>${escapeHtml(address)}</strong> находится выше 1-го яруса.<br>Товар: <strong>${escapeHtml(title)}</strong> (${claimQty} ${escapeHtml(unit)}).<br><br>Как выполнить отбор?`;
        modal.style.display = "flex";

        const cleanup = (result) => {
            modal.style.display = "none";
            btnDelegate.onclick = null;
            btnSelf.onclick = null;
            btnCancel.onclick = null;
            resolve(result);
        };

        btnDelegate.onclick = () => cleanup("delegate");
        btnSelf.onclick = () => cleanup("self");
        btnCancel.onclick = () => cleanup("cancel");
    });
}

function executeClaimAction(btnElement, rowId, sku, title, address, purpose, unit, batch, productionDate, qualityStatus = "", numberRow = null) {
    if (isClaimProcessing) return;
    triggerVibration(50);
    createOrderClaim(btnElement, rowId, sku, title, address, purpose, unit, batch, productionDate, qualityStatus, numberRow);
}

// === ГЛАВНАЯ ФУНКЦИЯ СОЗДАНИЯ ЗАЯВКИ НА СПИСАНИЕ ===
async function createOrderClaim(btnElement, rowId, sku, title, address, purpose, unit, batch, productionDate, qualityStatus = "", numberRow = null) {
    if (isClaimProcessing) return;

    let qtyInput = document.getElementById(`claimQty_${rowId}`) || document.getElementById(`claimQty_analog_${rowId}`);
    if (!qtyInput) {
        alert("Ошибка: Не найдено поле ввода количества.");
        playErrorBeep();
        return;
    }

    const claimQty = parseInt(qtyInput.value.trim(), 10);
    const maxQty = parseInt(qtyInput.max, 10);

    if (isNaN(claimQty) || claimQty < 1) {
        alert("Пожалуйста, введите корректное количество (минимум 1).");
        playErrorBeep();
        return;
    }
    if (claimQty > maxQty) {
        alert(`Нельзя взять больше, чем есть в ячейке! Максимум: ${maxQty} ${unit}`);
        playErrorBeep();
        return;
    }
    if (!window.AppState.currentPickerName) {
        alert("Ошибка: Списание доступно только после авторизации сотрудника!");
        playErrorBeep();
        return;
    }
    if (window.AppState.pickerStatus === "отдыхаю") {
        alert("Ошибка: Ты не можешь списывать позиции в режиме 'ОТДЫХАЮ'! Отметь приход на двери.");
        playErrorBeep();
        return;
    }

    if (qualityStatus === "Карантин" || qualityStatus === "Брак") {
        playErrorBeep();
        const firstConfirm = confirm(`⚠️ ВНИМАНИЕ! Вы пытаетесь взять товар со статусом "${qualityStatus.toUpperCase()}"!\n\nТовар: ${title}\nЯчейка: ${address}\n\nВы точно уверены, что хотите взять эту позицию в работу?`);
        if (!firstConfirm) return;
    }

    let isDelegatedToReach = false;
    const needReachOffer = (window.AppState.currentPickerRole === "Кладовщик") && isHighTierAddress(address);

    if (needReachOffer) {
        const choice = await askReachTruckDelegation(address, title, claimQty, unit);
        if (choice === "cancel") return;
        isDelegatedToReach = (choice === "delegate");
    } else {
        if (!confirm(`Вы действительно хотите взять в работу товар из ячейки ${address} в количестве ${claimQty} ${unit}?`)) {
            return;
        }
    }

    isClaimProcessing = true;
    const originalBtnText = btnElement ? btnElement.innerText : "";
    if (btnElement) {
        btnElement.disabled = true;
        btnElement.innerText = "⏳...";
    }

    try {
        // Контрольный запрос актуального остатка
        const checkResponse = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?id=eq.${rowId}&select=quantity,status`, {
            headers: getSupabaseHeaders(),
            isUserAction: true
        });
        if (!checkResponse.ok) throw new Error("Не удалось проверить актуальный остаток.");

        const currentRows = await checkResponse.json();
        if (!currentRows || currentRows.length === 0) {
            throw new Error("Строка товара не найдена в базе.");
        }

        const actualRow = currentRows[0];
        const actualQty = actualRow.quantity !== null ? parseInt(actualRow.quantity, 10) : 0;

        if (actualRow.status === "locked" || actualQty <= 0) {
            alert("⚠️ Не успели! Пока вы оформляли заявку, этот товар уже полностью забрал другой кладовщик.");
            playErrorBeep();
            searchAddress();
            return;
        }

        if (claimQty > actualQty) {
            alert(`⚠️ Остаток в ячейке изменился! Пока вы оформляли заявку, другой кладовщик забрал часть товара.\n\nСейчас доступно: ${actualQty} ${unit}. Пожалуйста, введите новое количество.`);
            playErrorBeep();
            searchAddress();
            return;
        }

        const newQty = actualQty - claimQty;
        const updatePayload = newQty > 0
            ? { quantity: newQty }
            : { quantity: 0, status: "locked" };

        const responseUpdateStock = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?id=eq.${rowId}`, {
            method: "PATCH",
            headers: getSupabaseHeaders("return=minimal"),
            body: JSON.stringify(updatePayload),
            isUserAction: true
        });
        if (!responseUpdateStock.ok) throw new Error("Не удалось обновить остаток палеты.");

        const claimStatus = isDelegatedToReach ? "wait_reach" : "new";
        const responseClaim = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/order_claims`, {
            method: "POST",
            headers: getSupabaseHeaders("return=minimal"),
            body: JSON.stringify({
                picker_name: window.AppState.currentPickerName,
                sku: sku,
                title: title,
                address: address,
                purpose: purpose,
                quantity: claimQty,
                unit: unit,
                batch: batch,
                production_date: productionDate || null,
                number_row: numberRow,
                status: claimStatus
            }),
            isUserAction: true
        });
        if (!responseClaim.ok) throw new Error("Не удалось отправить заявку в базу.");

        const qualityPrefix = qualityStatus ? `[${qualityStatus.toUpperCase()}] ` : "";
        const msgTargetRole = isDelegatedToReach ? "Запрос карщику" : "Операторы и Руководство";
        const msgText = isDelegatedToReach
            ? `🏗️ ${qualityPrefix}Кладовщик ${window.AppState.currentPickerName} просит снять с высоты: "${title}" (${claimQty} ${unit}) из ячейки ${address}.`
            : `📥 ${qualityPrefix}${window.AppState.currentPickerRole} ${window.AppState.currentPickerName} взял в работу товар "${title}" (${claimQty} ${unit}) из ячейки ${address}.`;

        await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/wms_messages`, {
            method: "POST",
            headers: getSupabaseHeaders("return=minimal"),
            body: JSON.stringify({
                target_role: msgTargetRole,
                text: msgText,
                trigger_by: window.AppState.currentPickerName,
                address: address
            }),
            isUserAction: false
        });

        const leftInfo = newQty > 0 ? `\nВ ячейке осталось: ${newQty} ${unit}.` : `\nЯчейка полностью выбрана и заблокирована.`;
        if (isDelegatedToReach) {
            alert(`🏗️ Запрос на снятие из ячейки ${address} отправлен карщику!${leftInfo}`);
        } else {
            alert(`✅ Товар успешно взят в работу вами (${window.AppState.currentPickerName}).${leftInfo}`);
        }

        await loadMyActiveClaims();
        if (typeof loadReachTasks === "function") await loadReachTasks();
        searchAddress();
    } catch (error) {
        alert(`❌ Произошла ошибка: ${error.message}`);
        playErrorBeep();
        if (btnElement) {
            btnElement.disabled = false;
            btnElement.innerText = originalBtnText;
        }
    } finally {
        isClaimProcessing = false;
    }
}

// === ЗАГРУЗКА ЗАЯВОК НА СНЯТИЕ С ВЫСОТЫ (ДЛЯ 'Карщик' И 'ЗавСклад') ===
async function loadReachTasks() {
    const section = document.getElementById("reachTasksSection");
    const listContainer = document.getElementById("reachTasksList");
    const countEl = document.getElementById("reachTasksCount");
    if (!section || !listContainer) return;

    const role = window.AppState.currentPickerRole;
    if (!window.AppState.currentPickerName || window.AppState.isDemoMode || (role !== "Карщик" && role !== "ЗавСклад")) {
        section.style.display = "none";
        listContainer.innerHTML = "";
        return;
    }

    try {
        const response = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/order_claims?status=eq.wait_reach&order=id.asc`, {
            headers: getSupabaseHeaders(),
            isUserAction: false
        });
        if (!response.ok) return;

        const tasks = await response.json();
        if (!tasks || tasks.length === 0) {
            section.style.display = "none";
            listContainer.innerHTML = "";
            if (countEl) countEl.innerText = "0";
            return;
        }

        if (countEl) countEl.innerText = tasks.length;
        listContainer.innerHTML = "";

        const isResting = (window.AppState.pickerStatus === "отдыхаю");
        const btnDisabledAttr = isResting ? "disabled" : "";
        const btnBg = isResting ? "#aeaeae" : "#16a34a";
        const btnCursor = isResting ? "not-allowed" : "pointer";

        tasks.forEach(task => {
            const unitStr = task.unit || "шт.";
            const timeStr = task.created_at
                ? new Date(task.created_at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
                : "";
            const skuBadge = task.sku ? `<span class="sku-badge" style="font-size:11px; padding:1px 5px;">${escapeHtml(task.sku)}</span>` : "";

            listContainer.innerHTML += `
                <div style="background: #ffffff; border: 1px solid #fcd34d; border-left: 4px solid #f59e0b; border-radius: 8px; padding: 10px; font-size: 13px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                        <span style="font-weight: bold; color: #1c1c1e;">📍 Ячейка: <span style="color:#d97706; font-size:15px;">${escapeHtml(task.address)}</span> ${skuBadge}</span>
                        <span style="font-size: 11px; color: #8e8e93;">⏱️ ${timeStr}</span>
                    </div>
                    <div style="font-size: 12px; color: #b45309; font-weight: 600; margin-bottom: 4px;">
                        🙋 Запросил: ${escapeHtml(task.picker_name)}
                    </div>
                    <div style="color: #2c3e50; font-weight: 500; margin-bottom: 6px; line-height: 1.3;">${escapeHtml(task.title)}</div>
                    <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; border-top: 1px dashed #fde68a; padding-top: 6px;">
                        <span style="font-weight: bold; color: #1c1c1e;">Снять: ${task.quantity} ${escapeHtml(unitStr)}</span>
                        <button onclick="confirmReachTask(this, ${task.id}, '${escapeHtml(task.picker_name)}', '${escapeHtml(task.address)}', '${escapeHtml(task.title)}', ${task.quantity}, '${escapeHtml(unitStr)}')"
                                style="padding: 7px 12px; background: ${btnBg}; color: white; border: none; border-radius: 6px; font-size: 12px; font-weight: bold; cursor: ${btnCursor};" ${btnDisabledAttr}>
                            ✅ ВЗЯЛ / СНЯЛ
                        </button>
                    </div>
                    ${isResting ? '<div style="color:#ff3b30; font-size:10px; font-weight:bold; margin-top:4px;">Откройте смену на двери, чтобы подтверждать снятие</div>' : ""}
                </div>`;
        });

        section.style.display = "block";
    } catch (err) {
        console.error("Ошибка загрузки заявок на снятие:", err);
    }
}

// === ПОДТВЕРЖДЕНИЕ СНЯТИЯ КАРЩИКОМ ===
async function confirmReachTask(btnElement, claimId, requesterName, address, title, claimQty, unit) {
    if (isClaimProcessing) return;

    const role = window.AppState.currentPickerRole;
    if (!window.AppState.currentPickerName || (role !== "Карщик" && role !== "ЗавСклад")) {
        alert("Ошибка: Подтвердить снятие может только Карщик или ЗавСклад.");
        playErrorBeep();
        return;
    }
    if (window.AppState.pickerStatus === "отдыхаю") {
        alert("Ошибка: Вы не на смене ('ОТДЫХАЮ')! Отметьте приход на двери.");
        playErrorBeep();
        return;
    }

    if (!confirm(`Подтвердить снятие товара "${title}" (${claimQty} ${unit}) из ячейки ${address} для ${requesterName}?`)) {
        return;
    }

    isClaimProcessing = true;
    const origText = btnElement ? btnElement.innerText : "";
    if (btnElement) {
        btnElement.disabled = true;
        btnElement.innerText = "⏳...";
    }

    try {
        const checkRes = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/order_claims?id=eq.${claimId}&select=id,status,picker_name`, {
            headers: getSupabaseHeaders(),
            isUserAction: true
        });
        if (!checkRes.ok) throw new Error("Не удалось проверить статус заявки.");

        const rows = await checkRes.json();
        if (!rows || rows.length === 0 || rows[0].status !== "wait_reach") {
            alert("⚠️ Эта заявка уже выполнена другим сотрудником или отменена заказчиком!");
            playErrorBeep();
            await loadReachTasks();
            return;
        }

        const combinedPickerName = `${requesterName}-${window.AppState.currentPickerName}`;

        const patchRes = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/order_claims?id=eq.${claimId}`, {
            method: "PATCH",
            headers: getSupabaseHeaders("return=minimal"),
            body: JSON.stringify({
                status: "new",
                picker_name: combinedPickerName
            }),
            isUserAction: true
        });
        if (!patchRes.ok) throw new Error("Не удалось обновить статус заявки в базе.");

        await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/wms_messages`, {
            method: "POST",
            headers: getSupabaseHeaders("return=minimal"),
            body: JSON.stringify({
                target_role: "Снятие выполнено",
                text: `✅ ${role} ${window.AppState.currentPickerName} снял для ${requesterName}: "${title}" (${claimQty} ${unit}) из ячейки ${address}.`,
                trigger_by: window.AppState.currentPickerName,
                address: address
            }),
            isUserAction: false
        });

        triggerVibration(100);
        alert(`✅ Снятие подтверждено! Заявка (${combinedPickerName}) сформирована для оператора.`);
        await loadReachTasks();
        await loadMyActiveClaims();
    } catch (err) {
        alert(`❌ Ошибка при подтверждении снятия: ${err.message}`);
        playErrorBeep();
        if (btnElement) {
            btnElement.disabled = false;
            btnElement.innerText = origText;
        }
    } finally {
        isClaimProcessing = false;
    }
}

// === МОИ АКТИВНЫЕ ОТБОРЫ ===
async function loadMyActiveClaims() {
    const section = document.getElementById("myActiveClaimsSection");
    const listContainer = document.getElementById("myActiveClaimsList");
    if (!section || !listContainer) return;

    const myName = window.AppState.currentPickerName;
    if (!myName || window.AppState.isDemoMode) {
        section.style.display = "none";
        listContainer.innerHTML = "";
        return;
    }

    try {
        const response = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/order_claims?status=in.(new,wait_reach)&order=id.desc`, {
            headers: getSupabaseHeaders(),
            isUserAction: false
        });
        if (!response.ok) return;

        const allActive = await response.json();
        const myClaims = (allActive || []).filter(claim => {
            const pName = (claim.picker_name || "").trim();
            if (pName === myName) return true;
            if (pName.endsWith(`-${myName}`)) return true;
            return false;
        });

        if (myClaims.length === 0) {
            section.style.display = "none";
            listContainer.innerHTML = "";
            return;
        }

        listContainer.innerHTML = "";
        myClaims.forEach(claim => {
            const unitStr = claim.unit || "шт.";
            const timeStr = claim.created_at
                ? new Date(claim.created_at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
                : "";
            const skuBadge = claim.sku ? `<span class="sku-badge" style="font-size:11px; padding:1px 5px;">${escapeHtml(claim.sku)}</span>` : "";
            const isWaitReach = (claim.status === "wait_reach");
            const isReachCompleted = (claim.status === "new" && claim.picker_name.includes("-"));

            const statusBadge = isWaitReach
                ? `<span style="background:#fef3c7; color:#b45309; padding:2px 6px; border-radius:4px; font-size:11px; font-weight:bold;">⏳ Ожидает карщика</span>`
                : (isReachCompleted
                    ? `<span style="background:#dcfce7; color:#15803d; padding:2px 6px; border-radius:4px; font-size:11px; font-weight:bold;">🏗️ Снято для: ${escapeHtml(claim.picker_name.split("-")[0])}</span>`
                    : "");

            const cardBorderColor = isWaitReach ? "#f59e0b" : "#5856d6";
            const cardBgColor = isWaitReach ? "#fffbeb" : "#f5f3ff";

            listContainer.innerHTML += `
                <div style="background: ${cardBgColor}; border: 1px solid #ddd6fe; border-left: 4px solid ${cardBorderColor}; border-radius: 8px; padding: 10px; font-size: 13px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; gap: 4px; flex-wrap: wrap;">
                        <span style="font-weight: bold; color: #1c1c1e;">📍 Ячейка: <span style="color:${cardBorderColor};">${escapeHtml(claim.address)}</span> ${skuBadge}</span>
                        <span style="font-size: 11px; color: #8e8e93;">⏱️ ${timeStr}</span>
                    </div>
                    ${statusBadge ? `<div style="margin-bottom: 5px;">${statusBadge}</div>` : ""}
                    <div style="color: #2c3e50; font-weight: 500; margin-bottom: 6px; line-height: 1.3;">${escapeHtml(claim.title)}</div>
                    <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; border-top: 1px dashed #ddd6fe; padding-top: 6px;">
                        <span style="font-weight: bold; color: ${cardBorderColor};">Взято: ${claim.quantity} ${escapeHtml(unitStr)}</span>
                        <button onclick="cancelOrderClaim(this, ${claim.id}, ${claim.number_row ?? "null"}, '${escapeHtml(claim.address)}', '${escapeHtml(claim.title)}', ${claim.quantity}, '${escapeHtml(unitStr)}', '${escapeHtml(claim.batch || "")}')"
                                style="padding: 6px 10px; background: #ff3b30; color: white; border: none; border-radius: 6px; font-size: 12px; font-weight: bold; cursor: pointer;">
                            ↩️ Отменить
                        </button>
                    </div>
                </div>`;
        });

        section.style.display = "block";
    } catch (err) {
        console.error("Ошибка загрузки активных заявок:", err);
    }
}

// === ОТМЕНА ЗАЯВКИ И ВОЗВРАТ ОСТАТКА В БАЗУ ===
async function cancelOrderClaim(btnElement, claimId, numberRow, address, title, claimQty, unit, batch) {
    if (isClaimProcessing) return;

    const myName = window.AppState.currentPickerName;
    if (!myName) {
        alert("Ошибка: Необходимо авторизоваться.");
        playErrorBeep();
        return;
    }
    if (window.AppState.pickerStatus === "отдыхаю") {
        alert("Ошибка: Отмена заявки недоступна в режиме 'ОТДЫХАЮ'! Отметь приход на двери.");
        playErrorBeep();
        return;
    }

    if (!confirm(`Отменить отбор товара "${title}" (${claimQty} ${unit}) из ячейки ${address} и вернуть его на остаток?`)) {
        return;
    }

    isClaimProcessing = true;
    const originalText = btnElement ? btnElement.innerText : "";
    if (btnElement) {
        btnElement.disabled = true;
        btnElement.innerText = "⏳...";
    }

    try {
        const checkClaimRes = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/order_claims?id=eq.${claimId}&select=id,status,picker_name`, {
            headers: getSupabaseHeaders(),
            isUserAction: true
        });
        if (!checkClaimRes.ok) throw new Error("Не удалось проверить статус заявки в базе.");

        const claimRows = await checkClaimRes.json();
        if (!claimRows || claimRows.length === 0) {
            alert("❌ Заявка не найдена в базе.");
            playErrorBeep();
            await loadMyActiveClaims();
            return;
        }

        const dbClaim = claimRows[0];
        if (dbClaim.status !== "new" && dbClaim.status !== "wait_reach") {
            alert("❌ Оператор уже загрузил эту заявку в основную базу (или она уже отменена)! Обратитесь к оператору для ручной корректировки.");
            playErrorBeep();
            await loadMyActiveClaims();
            if (typeof loadReachTasks === "function") await loadReachTasks();
            return;
        }

        const dbPickerName = (dbClaim.picker_name || "").trim();
        const isCombinedName = dbPickerName.includes("-");
        let requesterName = dbPickerName;
        let reachOperatorName = null;

        if (isCombinedName) {
            const parts = dbPickerName.split("-");
            requesterName = parts[0];
            reachOperatorName = parts.slice(1).join("-");

            if (reachOperatorName !== myName) {
                alert(`❌ Карщик ${reachOperatorName} уже снял этот палет! Отменить заявку теперь может только ${reachOperatorName}.`);
                playErrorBeep();
                await loadMyActiveClaims();
                return;
            }
        } else if (dbPickerName !== myName) {
            alert("❌ Вы не можете отменить чужую заявку.");
            playErrorBeep();
            await loadMyActiveClaims();
            return;
        }

        // Возврат остатка в test_products по number_row или по совпадению
        let productRow = null;
        if (numberRow !== null && numberRow !== undefined && !isNaN(Number(numberRow))) {
            const byRowRes = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?number_row=eq.${Number(numberRow)}&address=eq.${encodeURIComponent(address)}&select=id,quantity,status`, {
                headers: getSupabaseHeaders(),
                isUserAction: true
            });
            if (byRowRes.ok) {
                const rows = await byRowRes.json();
                if (rows && rows.length > 0) productRow = rows[0];
            }
        }

        if (!productRow) {
            const fallbackUrl = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?address=eq.${encodeURIComponent(address)}&title=eq.${encodeURIComponent(title)}&select=id,quantity,status,batch`;
            const fallbackRes = await supabaseFetch(fallbackUrl, {
                headers: getSupabaseHeaders(),
                isUserAction: true
            });
            if (fallbackRes.ok) {
                const rows = await fallbackRes.json();
                if (rows && rows.length > 0) {
                    productRow = rows.find(r => (r.batch || "") === (batch || "")) || rows[0];
                }
            }
        }

        if (productRow) {
            const currentStockQty = productRow.quantity !== null ? parseInt(productRow.quantity, 10) : 0;
            const restoredQty = currentStockQty + parseInt(claimQty, 10);

            const restoreRes = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?id=eq.${productRow.id}`, {
                method: "PATCH",
                headers: getSupabaseHeaders("return=minimal"),
                body: JSON.stringify({
                    quantity: restoredQty,
                    status: null
                }),
                isUserAction: true
            });
            if (!restoreRes.ok) throw new Error("Не удалось вернуть количество на остаток ячейки.");
        }

        const cancelRes = await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/order_claims?id=eq.${claimId}`, {
            method: "PATCH",
            headers: getSupabaseHeaders("return=minimal"),
            body: JSON.stringify({ status: "canceled" }),
            isUserAction: true
        });
        if (!cancelRes.ok) throw new Error("Не удалось обновить статус заявки на canceled.");

        let msgTargetRole = "Операторы и Руководство";
        let msgText = `↩️ ${window.AppState.currentPickerRole} ${myName} ОТМЕНИЛ отбор товара "${title}" (${claimQty} ${unit}) из ячейки ${address}. Остаток возвращен.`;

        if (dbClaim.status === "wait_reach") {
            msgTargetRole = "Отмена запроса карщику";
            msgText = `↩️ Кладовщик ${myName} ОТМЕНИЛ запрос на снятие товара "${title}" (${claimQty} ${unit}) из ячейки ${address}.`;
        } else if (isCombinedName && requesterName !== myName) {
            msgTargetRole = `Отмена для:${requesterName}`;
            msgText = `⚠️ ВНИМАНИЕ ${requesterName}! ${window.AppState.currentPickerRole} ${myName} ОТМЕНИЛ снятие товара "${title}" (${claimQty} ${unit}) из ячейки ${address}. Остаток возвращен в ячейку.`;
        }

        await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/wms_messages`, {
            method: "POST",
            headers: getSupabaseHeaders("return=minimal"),
            body: JSON.stringify({
                target_role: msgTargetRole,
                text: msgText,
                trigger_by: myName,
                address: address
            }),
            isUserAction: false
        });

        triggerVibration(80);
        alert(`↩️ Заявка отменена! Товар (${claimQty} ${unit}) возвращен в ячейку ${address}.`);
        await loadMyActiveClaims();
        if (typeof loadReachTasks === "function") await loadReachTasks();

        const currentInput = document.getElementById("addressInput").value.trim();
        if (currentInput) {
            searchAddress();
        }
    } catch (err) {
        alert(`❌ Ошибка при отмене заявки: ${err.message}`);
        playErrorBeep();
        if (btnElement) {
            btnElement.disabled = false;
            btnElement.innerText = originalText;
        }
    } finally {
        isClaimProcessing = false;
    }
}
