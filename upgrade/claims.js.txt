// === ВЗЯТИЕ ТОВАРА В РАБОТУ (СПИСАНИЕ И ВЫСОТНЫЙ ЯРУС) ===
async function promptClaimItem(productId) {
    if (window.AppState.isClaimSubmitting) return;
    if (!window.AppState.isAuthorized || window.AppState.isDemoMode) return;
    if (window.AppState.pickerStatus !== "работаю" && !window.AppState.isDesktopMode) {
        alert("⚠️ Для оформления заявок необходимо открыть смену (отсканировать QR на двери).");
        return;
    }

    try {
        const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?id=eq.${productId}`;
        const res = await supabaseFetch(url, {
            headers: getSupabaseHeaders(),
            isUserAction: true
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rows = await res.json();
        if (!rows || rows.length === 0) {
            alert("❌ Позиция не найдена в базе.");
            return;
        }

        const item = rows[0];
        if (item.status === "locked") {
            alert("🔒 Эту палету только что забрал в работу другой сотрудник.");
            searchAddress();
            return;
        }

        const availableQty = Number(item.quantity) || 1;
        const inputQtyStr = prompt(
            `Ячейка: ${item.address}\nТовар: ${item.title}\nДоступно: ${availableQty} шт.\n\nСколько штук забираете в работу?`,
            String(availableQty)
        );
        if (inputQtyStr === null) return;

        const takeQty = parseInt(inputQtyStr.trim(), 10);
        if (isNaN(takeQty) || takeQty <= 0 || takeQty > availableQty) {
            alert(`❌ Укажите корректное количество от 1 до ${availableQty}.`);
            return;
        }

        await executeClaimSubmission(item, takeQty);
    } catch (err) {
        alert(`❌ Ошибка проверки палеты: ${err.message}`);
    }
}

async function claimFromAnalog(productId, maxQty) {
    if (window.AppState.isClaimSubmitting) return;
    const inputEl = document.getElementById(`analogQty_${productId}`);
    const takeQty = inputEl ? parseInt(inputEl.value, 10) : maxQty;

    if (isNaN(takeQty) || takeQty <= 0 || takeQty > maxQty) {
        alert(`❌ Укажите корректное количество от 1 до ${maxQty}.`);
        return;
    }

    try {
        const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?id=eq.${productId}`;
        const res = await supabaseFetch(url, {
            headers: getSupabaseHeaders(),
            isUserAction: true
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rows = await res.json();
        if (!rows || rows.length === 0) return;

        const item = rows[0];
        if (item.status === "locked") {
            alert("🔒 Эту палету уже забрал в работу другой сотрудник.");
            searchAddress();
            return;
        }

        await executeClaimSubmission(item, takeQty);
    } catch (err) {
        alert(`❌ Ошибка оформления заявки: ${err.message}`);
    }
}

async function executeClaimSubmission(item, takeQty) {
    if (window.AppState.isClaimSubmitting) return;
    window.AppState.isClaimSubmitting = true;

    try {
        // Проверяем высотный ярус (2-й и выше)
        const tierMatch = String(item.address || "").match(/^\d+-\d+-(\d+)$/);
        const tier = tierMatch ? parseInt(tierMatch[1], 10) : 1;
        let needReachTruck = false;

        if (tier >= 2 && window.AppState.currentPickerRole !== "Карщик") {
            needReachTruck = confirm(
                `🏗️ Товар находится на ${tier}-м ярусе (${item.address}).\n\n` +
                `Нажмите «ОК», чтобы ПЕРЕДАТЬ задание карщику на спуск палеты.\n` +
                `Нажмите «Отмена», если заберёте товар САМИ.`
            );
        }

        const totalQty = Number(item.quantity) || takeQty;
        const remainder = totalQty - takeQty;
        const isPartial = remainder > 0;

        // 1. Обновляем строку в test_products
        const patchPayload = isPartial
            ? { quantity: remainder }
            : { quantity: 0, status: "locked" };

        const patchUrl = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?id=eq.${item.id}&status=neq.locked`;
        const patchRes = await supabaseFetch(patchUrl, {
            method: "PATCH",
            headers: getSupabaseHeaders("return=representation"),
            body: JSON.stringify(patchPayload),
            isUserAction: true
        });

        if (!patchRes.ok) throw new Error("Не удалось заблокировать палету в базе.");
        const updatedRows = await patchRes.json();
        if (!updatedRows || updatedRows.length === 0) {
            alert("⚠️ Палета уже была изменена другим сотрудником.");
            searchAddress();
            return;
        }

        // 2. Создаём запись в order_claims
        const claimPayload = {
            picker_name: window.AppState.currentPickerName,
            address: item.address,
            article: item.article || "",
            title: item.title,
            quantity: takeQty,
            purpose: item.purpose || "",
            excel_row: item.excel_row || null,
            product_id: item.id,
            need_reach: needReachTruck,
            reach_done: false
        };

        const claimUrl = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/order_claims`;
        const claimRes = await supabaseFetch(claimUrl, {
            method: "POST",
            headers: getSupabaseHeaders("return=minimal"),
            body: JSON.stringify(claimPayload),
            isUserAction: true
        });

        if (!claimRes.ok) throw new Error("Не удалось записать заявку в order_claims.");

        // 3. Уведомления в чат смен (при необходимости)
        if (needReachTruck) {
            await sendSystemChatMessage(
                "Карщик",
                `🏗️ Спуск с высоты: ячейка ${item.address} (${item.title}, ${takeQty} шт.) — запросил ${window.AppState.currentPickerName}`,
                item.address
            );
        } else if (localStorage.getItem(window.APP_CONFIG.STORAGE_KEYS.SELF_CHAT) === "true") {
            await sendSystemChatMessage(
                window.AppState.currentPickerName,
                `📦 Вы забрали: ${item.address} — ${item.title} (${takeQty} шт.)`,
                item.address
            );
        }

        playBeep("success");
        triggerHaptic([80, 40, 80]);
        alert(
            needReachTruck
                ? `✅ Заявка оформлена и передана карщику на спуск из ${item.address}!`
                : `✅ Забрано в работу: ${item.title} (${takeQty} шт.) из ${item.address}.`
        );

        await loadActiveClaims();
        await searchAddress();
    } catch (err) {
        playBeep("alert");
        alert(`❌ Ошибка при оформлении: ${err.message}`);
    } finally {
        window.AppState.isClaimSubmitting = false;
    }
}

// === МОИ АКТИВНЫЕ ОТБОРЫ И ОТМЕНА ОШИБОЧНОЙ ЗАЯВКИ ===
async function loadActiveClaims() {
    const box = document.getElementById("activeClaimsBox");
    const list = document.getElementById("activeClaimsList");
    if (!box || !list || !window.AppState.currentPickerName || window.AppState.isDemoMode) return;

    try {
        const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/order_claims?picker_name=eq.${encodeURIComponent(window.AppState.currentPickerName)}&order=id.desc`;
        const res = await supabaseFetch(url, {
            headers: getSupabaseHeaders(),
            isUserAction: false
        });
        if (!res.ok) return;

        const claims = await res.json();
        if (!claims || claims.length === 0) {
            box.style.display = "none";
            return;
        }

        list.innerHTML = claims.map(c => `
            <div class="claim-item-card">
                <div style="font-size: 13px; line-height: 1.35;">
                    <div><strong>${escapeHtml(c.address)}</strong> • <span style="color: #e65100; font-weight: bold;">${c.quantity} шт.</span> ${c.need_reach && !c.reach_done ? "🏗️ <em>(ждёт карщика)</em>" : ""}</div>
                    <div style="color: #3a3a3c;">${escapeHtml(c.title)}</div>
                </div>
                <button type="button" class="btn-cancel-claim" onclick="cancelActiveClaim(${c.id}, ${c.product_id || 0}, ${c.quantity}, '${escapeHtml(c.address)}', '${escapeHtml(c.title)}')">✖ Отмена</button>
            </div>
        `).join("");

        box.style.display = "block";
    } catch (_) {}
}

async function cancelActiveClaim(claimId, productId, returnQty, address, title) {
    if (!confirm(`Отменить отбор из ячейки ${address} (${title}, ${returnQty} шт.) и вернуть остаток в базу?`)) {
        return;
    }

    try {
        // 1. Удаляем заявку из order_claims
        const delUrl = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/order_claims?id=eq.${claimId}`;
        const delRes = await supabaseFetch(delUrl, {
            method: "DELETE",
            headers: getSupabaseHeaders("return=representation"),
            isUserAction: true
        });
        if (!delRes.ok) throw new Error("Не удалось удалить заявку.");
        const deleted = await delRes.json();
        if (!deleted || deleted.length === 0) {
            alert("⚠️ Заявка уже была выгружена оператором и не может быть отменена.");
            await loadActiveClaims();
            return;
        }

        const wasReachTask = deleted[0].need_reach && !deleted[0].reach_done;

        // 2. Возвращаем остаток и снимаем блокировку в test_products
        if (productId) {
            const getProdUrl = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?id=eq.${productId}`;
            const prodRes = await supabaseFetch(getProdUrl, {
                headers: getSupabaseHeaders(),
                isUserAction: true
            });
            if (prodRes.ok) {
                const prods = await prodRes.json();
                if (prods && prods.length > 0) {
                    const currentQty = Number(prods[0].quantity) || 0;
                    await supabaseFetch(`${window.APP_CONFIG.SUPABASE_URL}/rest/v1/test_products?id=eq.${productId}`, {
                        method: "PATCH",
                        headers: getSupabaseHeaders("return=minimal"),
                        body: JSON.stringify({ quantity: currentQty + Number(returnQty), status: "available" }),
                        isUserAction: true
                    });
                }
            }
        }

        // 3. Если задание висело на карщике — отправляем экстренную отмену в чат
        if (wasReachTask) {
            await sendSystemChatMessage(
                "Карщик",
                `🚨 ОТМЕНА СПУСКА: ${window.AppState.currentPickerName} отменил заявку по ячейке ${address} (${title})!`,
                address
            );
        }

        playBeep("notify");
        triggerHaptic(100);
        await loadActiveClaims();
        if (document.getElementById("addressInput").value.trim()) {
            await searchAddress();
        }
    } catch (err) {
        alert(`❌ Ошибка отмены заявки: ${err.message}`);
    }
}

// === ОЧЕРЕДЬ ЗАДАНИЙ ДЛЯ РОЛИ «КАРЩИК» ===
function startReachPolling() {
    if (window.AppState.currentPickerRole !== "Карщик" && !window.AppState.isDesktopMode) return;
    loadReachTasks();
    if (window.AppState.reachPollInterval) clearInterval(window.AppState.reachPollInterval);
    window.AppState.reachPollInterval = setInterval(loadReachTasks, 7000);
}

function stopReachPolling() {
    if (window.AppState.reachPollInterval) {
        clearInterval(window.AppState.reachPollInterval);
        window.AppState.reachPollInterval = null;
    }
}

async function loadReachTasks() {
    const box = document.getElementById("reachTasksBox");
    const list = document.getElementById("reachTasksList");
    if (!box || !list) return;

    try {
        const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/order_claims?need_reach=eq.true&reach_done=eq.false&order=id.asc`;
        const res = await supabaseFetch(url, {
            headers: getSupabaseHeaders(),
            isUserAction: false
        });
        if (!res.ok) return;

        const tasks = await res.json();
        if (!tasks || tasks.length === 0) {
            box.style.display = "none";
            window.AppState.knownReachTaskIds.clear();
            window.AppState.isFirstReachLoad = false;
            return;
        }

        let hasNewTask = false;
        tasks.forEach(t => {
            if (!window.AppState.knownReachTaskIds.has(t.id)) {
                window.AppState.knownReachTaskIds.add(t.id);
                if (!window.AppState.isFirstReachLoad) hasNewTask = true;
            }
        });
        window.AppState.isFirstReachLoad = false;

        if (hasNewTask && window.AppState.currentPickerRole === "Карщик") {
            playBeep("notify");
            triggerHaptic([200, 100, 200]);
            showDesktopPush("🏗️ Новое задание на спуск!", `Ячейка ${tasks[tasks.length - 1].address}`);
        }

        list.innerHTML = tasks.map(t => `
            <div class="reach-task-card">
                <div class="reach-task-header">
                    <span class="reach-task-addr">🏗️ ${escapeHtml(t.address)}</span>
                    <span class="reach-task-badge">${t.quantity} шт. • ${escapeHtml(t.picker_name)}</span>
                </div>
                <div style="font-size: 14px; font-weight: 600; color: #1c1c1e;">${escapeHtml(t.title)}</div>
                <button type="button" class="btn-reach-done" onclick="completeReachTask(${t.id}, '${escapeHtml(t.address)}', '${escapeHtml(t.picker_name)}')">✅ Палета спущена</button>
            </div>
        `).join("");

        box.style.display = "block";
    } catch (_) {}
}

async function completeReachTask(claimId, address, pickerName) {
    try {
        const url = `${window.APP_CONFIG.SUPABASE_URL}/rest/v1/order_claims?id=eq.${claimId}`;
        const res = await supabaseFetch(url, {
            method: "PATCH",
            headers: getSupabaseHeaders("return=minimal"),
            body: JSON.stringify({ reach_done: true }),
            isUserAction: true
        });
        if (!res.ok) throw new Error("Не удалось закрыть задание");

        await sendSystemChatMessage(
            pickerName,
            `✅ Карщик ${window.AppState.currentPickerName} спустил палету из ячейки ${address}!`,
            address
        );

        playBeep("success");
        triggerHaptic(100);
        await loadReachTasks();
    } catch (err) {
        alert(`❌ Ошибка: ${err.message}`);
    }
}
