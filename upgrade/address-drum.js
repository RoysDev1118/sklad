/**
 * Модуль «Барабан» для быстрого ввода адреса ячейки (Стеллаж - Десятки - Единицы - Ярус)
 * Поддерживает: свайпы, стрелки, кнопку XX, колёсико мыши, drag-мышью и клавиатуру ПК.
 */
(function () {
    'use strict';

    function range(start, end) {
        const res = new Array();
        for (let i = start; i <= end; i++) res.push(i);
        return res;
    }

    // Конфигурация режима «Умный» (архитектура готова к расширению до «Гений»)
    const DRUM_CONFIG = {
        mode: 'smart', // 'smart' | 'genius'
        racks: range(1, 9),
        tens: range(0, 4),
        units: range(0, 9),
        tiers: range(1, 5),
        // Карта исключений для будущего режима «Гений»
        // Пример: { '1': { tiers: range(1, 4) }, '2-4': { units: range(0, 0) } }
        geniusRules: {}
    };

    const state = {
        isOpen: false,
        digits: '1,0,1,1'.split(',').map(Number), // [стеллаж, десятки, единицы, ярус]
        isXX: false,
        specialZone: "", // Выбранная особая зона ('ЗП', 'КБ' и др.) или пусто для стеллажа
        activeSlot: 0,
        onConfirm: null
    };

    function vibrateTick() {
        if (navigator.vibrate) {
            try { navigator.vibrate(15); } catch (_) {}
        }
    }

    // Движок правил (учитывает текущее состояние соседних слотов)
    function getAllowedValues(slotIndex, currentDigits = state.digits) {
        const rack = currentDigits[0];
        const ten = currentDigits[1];

        if (DRUM_CONFIG.mode === 'genius') {
            const rackRule = DRUM_CONFIG.geniusRules[String(rack)];
            const pairRule = DRUM_CONFIG.geniusRules[`${rack}-${ten}`];

            if (slotIndex === 0) return DRUM_CONFIG.racks;
            if (slotIndex === 1) return (rackRule && rackRule.tens) ? rackRule.tens : DRUM_CONFIG.tens;
            if (slotIndex === 2) {
                if (pairRule && pairRule.units) return pairRule.units;
                if (rackRule && rackRule.units) return rackRule.units;
                return DRUM_CONFIG.units;
            }
            if (slotIndex === 3) {
                if (pairRule && pairRule.tiers) return pairRule.tiers;
                if (rackRule && rackRule.tiers) return rackRule.tiers;
                return DRUM_CONFIG.tiers;
            }
        }

        // Режим «Умный»
        if (slotIndex === 0) return DRUM_CONFIG.racks;
        if (slotIndex === 1) return DRUM_CONFIG.tens;
        if (slotIndex === 2) return DRUM_CONFIG.units;
        if (slotIndex === 3) return DRUM_CONFIG.tiers;
        return new Array();
    }

    // Автокоррекция невалидных соседних слотов при изменении ведущего окна
    function sanitizeDigits() {
        for (let i = 0; i < 4; i++) {
            if (state.isXX && (i === 1 || i === 2)) continue;
            const allowed = getAllowedValues(i, state.digits);
            if (!allowed.includes(state.digits[i])) {
                const currentVal = state.digits[i];
                state.digits[i] = allowed.reduce((prev, curr) =>
                    Math.abs(curr - currentVal) < Math.abs(prev - currentVal) ? curr : prev
                );
            }
        }
    }

    function stepSlot(slotIndex, delta) {
        if (state.specialZone) {
            state.specialZone = "";
        }
        if (state.isXX && (slotIndex === 1 || slotIndex === 2)) return;
        const allowed = getAllowedValues(slotIndex, state.digits);
        if (!allowed || allowed.length === 0) return;

        let idx = allowed.indexOf(state.digits[slotIndex]);
        if (idx === -1) idx = 0;

        if (allowed.length > 1) {
            idx = (idx + delta + allowed.length) % allowed.length;
            state.digits[slotIndex] = allowed[idx];
            sanitizeDigits();
            vibrateTick();
            renderDrumUI();
        }
    }

    function formatAddressResult() {
        if (state.specialZone) return state.specialZone;
        const rack = state.digits[0];
        const middle = state.isXX ? 'xx' : `${state.digits[1]}${state.digits[2]}`;
        const tier = state.digits[3];
        return `${rack}-${middle}-${tier}`;
    }
    function injectDrumStyles() {
        if (document.getElementById('addressDrumStyles')) return;
        const style = document.createElement('style');
        style.id = 'addressDrumStyles';
        style.textContent = `
            .drum-overlay {
                position: fixed;
                inset: 0;
                background: rgba(28, 28, 30, 0.58);
                z-index: 10000;
                display: none;
                align-items: center;
                justify-content: center;
                padding: 16px;
                touch-action: none;
            }
            .drum-card {
                width: 100%;
                max-width: 365px;
                background: #fef9c3;
                border: 2px solid #eab308;
                border-radius: 16px;
                padding: 16px 14px 18px;
                box-shadow: 0 14px 32px rgba(0, 0, 0, 0.25);
            }
            .drum-top-bar {
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 12px;
            }
            .drum-top-title {
                font-size: 14px;
                font-weight: 800;
                color: #713f12;
                text-transform: uppercase;
                letter-spacing: 0.4px;
            }
            .drum-zone-select {
                background: #ffffff;
                border: 1.5px solid #eab308;
                color: #1c1c1e;
                font-weight: 800;
                font-size: 16px;
                padding: 4px 8px;
                border-radius: 8px;
                letter-spacing: 0.5px;
                cursor: pointer;
                outline: none;
            }
            .drum-matrix {
                display: grid;
                grid-template-columns: 1fr 14px 1fr 6px 1fr 14px 1fr;
                grid-template-rows: auto auto auto;
                align-items: center;
                margin-bottom: 16px;
                transition: opacity 0.2s;
            }
            .drum-matrix.is-muted {
                opacity: 0.35;
            }
            .drum-caption {
                grid-row: 1;
                text-align: center;
                font-size: 10px;
                font-weight: 700;
                color: #854d0e;
                text-transform: uppercase;
                margin-bottom: 4px;
            }
            .drum-xx-btn {
                grid-row: 2;
                grid-column: 3 / 6;
                margin-bottom: 6px;
                padding: 5px 0;
                width: 100%;
                background: #ffffff;
                border: 1.5px solid #d97706;
                border-radius: 8px;
                color: #b45309;
                font-size: 13px;
                font-weight: 800;
                letter-spacing: 1px;
                cursor: pointer;
            }
            .drum-xx-btn.is-active {
                background: #f59e0b;
                color: #ffffff;
                border-color: #b45309;
            }
            .drum-slot {
                grid-row: 3;
                display: flex;
                flex-direction: column;
                align-items: center;
            }
            .drum-arrow {
                width: 100%;
                height: 34px;
                border: none;
                background: transparent;
                color: #854d0e;
                font-size: 18px;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                user-select: none;
            }
            .drum-arrow:disabled {
                opacity: 0.25;
                cursor: not-allowed;
            }
            .drum-box {
                width: 100%;
                height: 68px;
                background: #ffffff;
                border: 2px solid #eab308;
                border-radius: 12px;
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 34px;
                font-weight: 800;
                color: #1c1c1e;
                box-shadow: inset 0 2px 5px rgba(0, 0, 0, 0.06);
                user-select: none;
                cursor: ns-resize;
            }
            .drum-box.is-focused {
                border-color: #007aff;
                box-shadow: 0 0 0 3px rgba(0, 122, 255, 0.22);
            }
            .drum-box.is-xx {
                background: #fef3c7;
                color: #b45309;
                cursor: default;
            }
            .drum-sep {
                grid-row: 3;
                text-align: center;
                font-size: 22px;
                font-weight: 800;
                color: #a16207;
                user-select: none;
            }
            .drum-go-btn {
                width: 100%;
                padding: 13px;
                background: #007aff;
                color: #ffffff;
                border: none;
                border-radius: 10px;
                font-size: 16px;
                font-weight: 700;
                cursor: pointer;
                box-shadow: 0 4px 10px rgba(0, 122, 255, 0.25);
            }
        `;
        document.head.appendChild(style);
    }
    function buildDrumDOM() {
        if (document.getElementById('addressDrumOverlay')) return;
        injectDrumStyles();

        const overlay = document.createElement('div');
        overlay.id = 'addressDrumOverlay';
        overlay.className = 'drum-overlay';
        overlay.innerHTML = `
            <div class="drum-card" id="addressDrumCard">
                <div class="drum-top-bar">
                    <span class="drum-top-title">Выбор ячейки / зоны</span>
                    <select class="drum-zone-select" id="drumZoneSelect" title="Выбор стеллажа или особой зоны"></select>
                </div>
                <div class="drum-matrix" id="drumMatrixBox">
                    <div class="drum-caption" style="grid-column: 1;">Стеллаж</div>
                    <button type="button" class="drum-xx-btn" id="drumXxToggle">XX (весь ряд)</button>
                    <div class="drum-caption" style="grid-column: 7;">Ярус</div>

                    <div class="drum-slot" style="grid-column: 1;" data-slot="0">
                        <button type="button" class="drum-arrow" data-dir="1">▲</button>
                        <div class="drum-box" id="drumBox0">1</div>
                        <button type="button" class="drum-arrow" data-dir="-1">▼</button>
                    </div>

                    <div class="drum-sep" style="grid-column: 2;">-</div>

                    <div class="drum-slot" style="grid-column: 3;" data-slot="1">
                        <button type="button" class="drum-arrow" data-dir="1">▲</button>
                        <div class="drum-box" id="drumBox1">0</div>
                        <button type="button" class="drum-arrow" data-dir="-1">▼</button>
                    </div>

                    <div class="drum-slot" style="grid-column: 5;" data-slot="2">
                        <button type="button" class="drum-arrow" data-dir="1">▲</button>
                        <div class="drum-box" id="drumBox2">1</div>
                        <button type="button" class="drum-arrow" data-dir="-1">▼</button>
                    </div>

                    <div class="drum-sep" style="grid-column: 6;">-</div>

                    <div class="drum-slot" style="grid-column: 7;" data-slot="3">
                        <button type="button" class="drum-arrow" data-dir="1">▲</button>
                        <div class="drum-box" id="drumBox3">1</div>
                        <button type="button" class="drum-arrow" data-dir="-1">▼</button>
                    </div>
                </div>
                <button type="button" class="drum-go-btn" id="drumConfirmBtn">🔎 Найти ячейку</button>
            </div>
        `;
        document.body.appendChild(overlay);
        bindDrumEvents(overlay);
    }

    function bindDrumEvents(overlay) {
        // Закрытие по клику вне жёлтой карточки
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeDrum();
        });

        // Выпадающий список особых зон в правом верхнем углу
        document.getElementById('drumZoneSelect').addEventListener('change', (e) => {
            state.specialZone = e.target.value || "";
            vibrateTick();
            renderDrumUI();
        });

        // Кнопка XX
        document.getElementById('drumXxToggle').addEventListener('click', () => {
            state.specialZone = "";
            state.isXX = !state.isXX;
            if (!state.isXX) sanitizeDigits();
            vibrateTick();
            renderDrumUI();
        });

        // Кнопка Найти
        document.getElementById('drumConfirmBtn').addEventListener('click', () => {
            const result = formatAddressResult();
            const cb = state.onConfirm;
            closeDrum();
            if (typeof cb === 'function') cb(result);
        });

        // Стрелки, свайпы, колёсико и drag мышью для каждого слота
        overlay.querySelectorAll('.drum-slot').forEach((slotEl) => {
            const slotIndex = Number(slotEl.dataset.slot);
            const boxEl = slotEl.querySelector('.drum-box');

            slotEl.querySelectorAll('.drum-arrow').forEach((btn) => {
                btn.addEventListener('click', () => {
                    state.activeSlot = slotIndex;
                    stepSlot(slotIndex, Number(btn.dataset.dir));
                });
            });

            // Колёсико мыши на ПК
            boxEl.addEventListener('wheel', (e) => {
                e.preventDefault();
                state.activeSlot = slotIndex;
                stepSlot(slotIndex, e.deltaY < 0 ? 1 : -1);
            }, { passive: false });

            // Универсальный свайп (Touch + Mouse Drag): вверх -> -1, вниз -> +1
            let startY = null;
            const onStart = (clientY) => {
                startY = clientY;
                state.activeSlot = slotIndex;
                renderDrumUI();
            };
            const onMove = (clientY) => {
                if (startY === null) return;
                const diff = clientY - startY;
                if (Math.abs(diff) >= 24) {
                    stepSlot(slotIndex, diff > 0 ? 1 : -1);
                    startY = clientY;
                }
            };
            const onEnd = () => { startY = null; };

            boxEl.addEventListener('touchstart', (e) => onStart(e.touches[0].clientY), { passive: true });
            boxEl.addEventListener('touchmove', (e) => onMove(e.touches[0].clientY), { passive: true });
            boxEl.addEventListener('touchend', onEnd);

            boxEl.addEventListener('mousedown', (e) => {
                onStart(e.clientY);
                const moveHandler = (ev) => onMove(ev.clientY);
                const upHandler = () => {
                    onEnd();
                    window.removeEventListener('mousemove', moveHandler);
                    window.removeEventListener('mouseup', upHandler);
                };
                window.addEventListener('mousemove', moveHandler);
                window.addEventListener('mouseup', upHandler);
            });
        });

        // Клавиатура на ПК
        document.addEventListener('keydown', (e) => {
            if (!state.isOpen) return;

            if (e.key === 'Escape') {
                e.preventDefault();
                closeDrum();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                document.getElementById('drumConfirmBtn').click();
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                state.activeSlot = (state.activeSlot + 3) % 4;
                renderDrumUI();
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                state.activeSlot = (state.activeSlot + 1) % 4;
                renderDrumUI();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                stepSlot(state.activeSlot, 1);
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                stepSlot(state.activeSlot, -1);
            } else if (e.key.toLowerCase() === 'x' || e.key.toLowerCase() === 'х') {
                e.preventDefault();
                document.getElementById('drumXxToggle').click();
            } else if (/^\d$/.test(e.key)) {
                e.preventDefault();
                const num = Number(e.key);
                if (!(state.isXX && (state.activeSlot === 1 || state.activeSlot === 2))) {
                    const allowed = getAllowedValues(state.activeSlot, state.digits);
                    if (allowed.includes(num)) {
                        state.digits[state.activeSlot] = num;
                        sanitizeDigits();
                        vibrateTick();
                        state.activeSlot = Math.min(3, state.activeSlot + 1);
                        renderDrumUI();
                    }
                }
            }
        });
    }

    function renderDrumUI() {
        const selectEl = document.getElementById('drumZoneSelect');
        const matrixEl = document.getElementById('drumMatrixBox');
        const xxBtn = document.getElementById('drumXxToggle');

        const rackAddr = `${state.digits[0]}-${state.isXX ? 'xx' : `${state.digits[1]}${state.digits[2]}`}-${state.digits[3]}`;
        const zones = (window.AppState && Array.isArray(window.AppState.detectedSpecialZones))
            ? window.AppState.detectedSpecialZones
            : ['ЗП', 'КБ'];

        if (selectEl) {
            let optsHtml = `<option value="">${rackAddr}</option>`;
            zones.forEach(z => {
                const selected = (state.specialZone === z) ? 'selected' : '';
                optsHtml += `<option value="${z}" ${selected}>Зона: ${z}</option>`;
            });
            selectEl.innerHTML = optsHtml;
        }

        if (matrixEl) matrixEl.classList.toggle('is-muted', Boolean(state.specialZone));
        if (xxBtn) xxBtn.classList.toggle('is-active', !state.specialZone && state.isXX);

        for (let i = 0; i < 4; i++) {
            const box = document.getElementById(`drumBox${i}`);
            const slotEl = box ? box.closest('.drum-slot') : null;
            const isLockedXX = state.isXX && (i === 1 || i === 2);

            if (box) {
                box.textContent = isLockedXX ? 'X' : String(state.digits[i]);
                box.classList.toggle('is-xx', isLockedXX);
                box.classList.toggle('is-focused', !isLockedXX && state.activeSlot === i);
            }
            if (slotEl) {
                slotEl.querySelectorAll('.drum-arrow').forEach((btn) => {
                    btn.disabled = isLockedXX;
                });
            }
        }
    }

    function openDrum(initialValue, onConfirmCallback) {
        buildDrumDOM();
        state.onConfirm = onConfirmCallback || null;

        // Если в поле уже введён адрес стеллажа или особой зоны — подхватываем его
        const rawClean = String(initialValue || '').trim();
        const clean = rawClean.toLowerCase();
        const match = clean.match(/^(\d)-(\d{2}|xx|хх)-(\d)$/);
        if (match) {
            state.specialZone = "";
            state.digits[0] = Number(match[1]);
            if (match[2] === 'xx' || match[2] === 'хх') {
                state.isXX = true;
            } else {
                state.isXX = false;
                state.digits[1] = Number(match[2][0]);
                state.digits[2] = Number(match[2][1]);
            }
            state.digits[3] = Number(match[3]);
        } else if (rawClean && !rawClean.includes('-') && rawClean.length <= 3) {
            state.specialZone = rawClean.toUpperCase();
        } else {
            state.specialZone = "";
        }

        sanitizeDigits();
        state.activeSlot = 0;
        state.isOpen = true;
        renderDrumUI();

        const overlay = document.getElementById('addressDrumOverlay');
        if (overlay) overlay.style.display = 'flex';
    }

    function closeDrum() {
        state.isOpen = false;
        const overlay = document.getElementById('addressDrumOverlay');
        if (overlay) overlay.style.display = 'none';
    }

    window.AddressDrum = {
        open: openDrum,
        close: closeDrum,
        config: DRUM_CONFIG
    };
})();