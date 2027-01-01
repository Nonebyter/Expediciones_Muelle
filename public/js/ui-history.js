(() => {
  "use strict";

  const icons = {
    history: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 2.64-6.36L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>',
    move: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>',
    delete: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="m5 7 1 13h12l1-13M9 7V4h6v3"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>',
    email: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
    details: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>'
  };
  const historyRequests = new WeakMap();
  const historyBindings = new WeakMap();
  const presentationBindings = new WeakSet();
  const selectedPresentationChips = new Set();
  const selectedPresentationChipsKey = "expediciones-muelle-selected-presentation-chips-v1";
  const expandedRows = new Set();
  const containers = new Set();
  const panelCache = new Map();
  const knownChipKeys = new Map();
  let syncedDate = null;
  let stopUiSync = null;
  let uiStateLoaded = false;
  let allRows = [];

  function persist(field, add, remove) {
    if (!syncedDate) return;
    window.AppStore.updateUiState(syncedDate, field, add, remove);
  }

  function loadSelectedChips(fecha) {
    try {
      const saved = JSON.parse(localStorage.getItem(selectedPresentationChipsKey) || "{}");
      const keys = Array.isArray(saved) ? saved : saved[fecha];
      replaceSet(selectedPresentationChips, Array.isArray(keys)
        ? keys.filter(item => typeof item === "string")
        : []);
    } catch (error) {
      console.warn("No se pudieron recuperar las selecciones del histórico:", error);
      selectedPresentationChips.clear();
    }
  }

  function saveSelectedChips() {
    if (!syncedDate) return;
    try {
      const saved = JSON.parse(localStorage.getItem(selectedPresentationChipsKey) || "{}");
      const byDate = Array.isArray(saved) ? { [syncedDate]: saved } : saved;
      if (selectedPresentationChips.size) {
        byDate[syncedDate] = [...selectedPresentationChips];
      } else {
        delete byDate[syncedDate];
      }
      localStorage.setItem(selectedPresentationChipsKey, JSON.stringify(byDate));
    } catch (error) {
      console.warn("No se pudieron guardar las selecciones del histórico:", error);
    }
  }

  function rowIdOf(key) {
    return key.split(":")[0];
  }

  function chipsOf(root) {
    return [...root.querySelectorAll("[data-presentation-chip-toggle]")];
  }

  function applyChipState(root) {
    chipsOf(root).forEach(chip => {
      const selected = selectedPresentationChips.has(chip.dataset.presentationChipToggle);
      chip.setAttribute("aria-pressed", String(selected));
      chip.classList.toggle("is-selected", selected);
    });
  }

  function progressOf(rowId) {
    const keys = knownChipKeys.get(rowId);
    if (!keys || !keys.length) return null;
    return { done: keys.filter(key => selectedPresentationChips.has(key)).length, total: keys.length };
  }

  function updateProgress(container) {
    container.querySelectorAll("[data-history-toggle]").forEach(toggle => {
      const progress = progressOf(toggle.dataset.historyToggle);
      let badge = toggle.querySelector(".history-progress");
      if (!progress) {
        if (badge) badge.remove();
        return;
      }
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "history-progress";
        toggle.insertBefore(badge, toggle.querySelector(".sr-only"));
      }
      badge.textContent = `${progress.done}/${progress.total}`;
      badge.classList.toggle("is-complete", progress.done === progress.total);
    });
  }

  function setPanelOpen(container, panel, open) {
    const id = panel.dataset.historyPanel;
    const toggle = container.querySelector(`[data-history-toggle="${CSS.escape(id)}"]`);
    if (toggle) toggle.setAttribute("aria-expanded", String(open));
    if (!open) {
      panel.hidden = true;
      historyRequests.delete(panel);
      return;
    }
    if (!panel.hidden) return;
    const binding = historyBindings.get(container);
    const row = binding?.rows.find(item => item.id === id);
    if (!row) return;
    panel.hidden = false;
    renderHistory(panel, row, () => !panel.hidden);
  }

  function refreshAll() {
    containers.forEach(container => {
      container.querySelectorAll("[data-history-panel]").forEach(panel => {
        if (uiStateLoaded) setPanelOpen(container, panel, expandedRows.has(panel.dataset.historyPanel));
        applyChipState(panel);
      });
      updateProgress(container);
    });
  }

  function replaceSet(target, items) {
    target.clear();
    items.forEach(item => target.add(item));
  }

  function pruneStale() {
    if (!uiStateLoaded || !allRows.length) return;
    const ids = new Set(allRows.map(row => row.id));
    const staleChips = [...selectedPresentationChips].filter(key => !ids.has(rowIdOf(key)));
    const staleOpen = [...expandedRows].filter(id => !ids.has(id));
    staleChips.forEach(key => selectedPresentationChips.delete(key));
    staleOpen.forEach(id => expandedRows.delete(id));
    if (staleChips.length) saveSelectedChips();
    persist("abiertos", null, staleOpen);
  }

  function sync(fecha, rows) {
    allRows = rows || [];
    if (fecha !== syncedDate) {
      if (stopUiSync) stopUiSync();
      syncedDate = fecha;
      uiStateLoaded = false;
      loadSelectedChips(fecha);
      expandedRows.clear();
      stopUiSync = window.AppStore.subscribeUiState(fecha, data => {
        replaceSet(expandedRows, data.abiertos);
        uiStateLoaded = true;
        pruneStale();
        refreshAll();
      });
      return;
    }
    pruneStale();
  }

  function collapsePanel(panel) {
    const id = panel.dataset.historyPanel;
    const container = [...containers].find(item => item.contains(panel));
    if (container) setPanelOpen(container, panel, false);
    if (id && expandedRows.delete(id)) persist("abiertos", null, [id]);
  }

  function escapeHtml(value) {
    const element = document.createElement("span");
    element.textContent = value == null ? "" : String(value);
    return element.innerHTML;
  }

  function button(icon, label, attributes, className) {
    const dropdown = icon === "history"
      ? '<svg class="history-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>'
      : "";
    return `<button type="button" class="icon-button ${className || ""}" aria-label="${label}" title="${label}" ${attributes || ""}>${icons[icon]}${dropdown}<span class="sr-only">${label}</span></button>`;
  }

  function bindSwipe(card, getSelected, setSelected) {
    let gesture = null;
    let returnTimer = null;
    let transitionHandler = null;

    function updatePosition(deltaX) {
      const offset = Math.max(-120, Math.min(120, deltaX));
      const selected = getSelected();
      card.style.transform = `translateX(${offset}px)`;
      card.classList.toggle("swipe-mark-preview", offset < 0 && !selected);
      card.classList.toggle("swipe-clear-preview", offset > 0 && selected);
    }

    function finishGesture(commit) {
      if (!gesture || !gesture.horizontal) {
        gesture = null;
        return;
      }
      const deltaX = gesture.lastX - gesture.startX;
      gesture = null;
      const desired = commit && Math.abs(deltaX) >= 48 ? deltaX < 0 : null;
      card.classList.remove("is-swiping", "swipe-mark-preview", "swipe-clear-preview");
      card.classList.add("swipe-returning");
      card.style.transform = "translateX(0px)";

      let completed = false;
      const completeReturn = () => {
        if (completed) return;
        completed = true;
        window.clearTimeout(returnTimer);
        card.removeEventListener("transitionend", transitionHandler);
        card.classList.remove("swipe-returning");
        card.style.transform = "";
        if (desired !== null && getSelected() !== desired) setSelected(desired);
      };
      transitionHandler = event => {
        if (event.target === card && event.propertyName === "transform") completeReturn();
      };
      card.addEventListener("transitionend", transitionHandler);
      returnTimer = window.setTimeout(completeReturn, 240);
    }

    card.addEventListener("pointerdown", event => {
      if (event.pointerType !== "touch" || card.classList.contains("swipe-returning") ||
          event.target.closest("button")) return;
      gesture = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        horizontal: false
      };
      if (card.setPointerCapture) card.setPointerCapture(event.pointerId);
    });
    card.addEventListener("pointermove", event => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const deltaX = event.clientX - gesture.startX;
      const deltaY = event.clientY - gesture.startY;
      if (!gesture.horizontal) {
        if (Math.abs(deltaX) < 8 && Math.abs(deltaY) < 8) return;
        if (Math.abs(deltaX) <= Math.abs(deltaY)) {
          gesture = null;
          return;
        }
        gesture.horizontal = true;
        card.classList.add("is-swiping");
      }
      gesture.lastX = event.clientX;
      updatePosition(deltaX);
    });
    card.addEventListener("pointerup", event => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const deltaX = event.clientX - gesture.startX;
      const deltaY = event.clientY - gesture.startY;
      if (!gesture.horizontal && Math.abs(deltaX) >= 8 && Math.abs(deltaX) > Math.abs(deltaY)) {
        gesture.horizontal = true;
        card.classList.add("is-swiping");
      }
      if (gesture.horizontal) {
        gesture.lastX = event.clientX;
        updatePosition(deltaX);
      }
      finishGesture(true);
    });
    card.addEventListener("pointercancel", event => {
      if (gesture && event.pointerId === gesture.pointerId) finishGesture(false);
    });
  }

  function formatDate(value) {
    let date;
    if (value && typeof value.toDate === "function") date = value.toDate();
    else date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Hora no disponible";
    return new Intl.DateTimeFormat("es-ES", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    }).format(date);
  }

  function amount(pales, bultos, cajas) {
    return `${pales || 0} palés · ${bultos || 0} bultos · ${cajas || 0} cajas`;
  }

  function describeEntry(entry) {
    return `Añadido: ${amount(entry.pales, entry.bultos, entry.cajas)}`;
  }

  function renderPresentations(entry, variant, namespace) {
    const presentations = entry.presentaciones || [];
    return presentations.map(item => {
      const key = `${namespace}:${item.tipo}-${item.numero}`;
      const selected = selectedPresentationChips.has(key);
      const className = `presentation-chip ${variant ? `presentation-chip-${variant}` : ""}${selected ? " is-selected" : ""}`;
      const label = `${item.tipo === "bulto" ? "Bulto" : "Palé"} ${escapeHtml(item.numero)}: ${escapeHtml(item.cajas)} cajas`;
      return `<button type="button" class="${className}" data-presentation-chip-toggle="${escapeHtml(key)}" aria-pressed="${selected}">${label}</button>`;
    }).join("");
  }

  function bindPresentationChips(panel) {
    if (presentationBindings.has(panel)) return;
    presentationBindings.add(panel);
    panel.addEventListener("click", event => {
      const chip = event.target instanceof Element
        ? event.target.closest("[data-presentation-chip-toggle]")
        : null;
      if (!chip || !panel.contains(chip)) return;
      const selected = chip.getAttribute("aria-pressed") === "true";
      const key = chip.dataset.presentationChipToggle;
      if (!key) return;
      if (selected) selectedPresentationChips.delete(key);
      else selectedPresentationChips.add(key);
      saveSelectedChips();
      applyChipState(panel);
      containers.forEach(container => {
        applyChipState(container);
        updateProgress(container);
      });
      const chips = [...panel.querySelectorAll(".history-current [data-presentation-chip-toggle]")];
      if (chips.length && chips.every(item => item.getAttribute("aria-pressed") === "true")) {
        collapsePanel(panel);
      }
    });
  }

  function renderCurrentSnapshot(row, presentations) {
    const currentChips = presentations?.length
      ? renderPresentations({ presentaciones: presentations }, "current", `${row.id}:current`)
      : "";
    return `<section class="history-current" aria-label="Estado actual de la carga">
      <div class="history-current-heading">
        <strong>Estado actual</strong>
        <span>Vigente</span>
      </div>
      <strong class="history-current-summary">${escapeHtml(amount(row.pales, row.bultos, row.cajas))}</strong>
      ${currentChips
        ? `<div class="history-presentations">${currentChips}</div>`
        : '<p class="history-current-note">No se pudo reconstruir el detalle por palé o bulto con fiabilidad.</p>'}
    </section>`;
  }

  function renderEntry(entry, isLatestEvent, rowId, index) {
    const correction = entry.tipo === "correccion";
    const identity = entry.id || `${entry.orden || "evento"}-${entry.registradoEn || index}`;
    const presentations = correction
      ? renderPresentations(entry.despues || {}, "", `${rowId}:history:${identity}:after`)
      : renderPresentations(entry, "", `${rowId}:history:${identity}`);
    const previousPresentations = correction
      ? renderPresentations(entry.antes || {}, "previous", `${rowId}:history:${identity}:before`)
      : "";
    return `<li class="history-entry ${correction ? "is-correction" : ""} ${isLatestEvent ? "is-latest-event" : ""}">
      <div class="history-entry-heading">
        <time>${escapeHtml(formatDate(entry.registradoEn))}</time>
        <div class="history-badges">
          <span class="history-badge">${correction ? "Corrección" : "Añadido"}</span>
          ${isLatestEvent ? '<span class="history-badge latest-event">Último movimiento</span>' : ""}
        </div>
      </div>
      <strong>${escapeHtml(window.AppStore.titleCase(entry.cliente || "Cliente"))}</strong>
      ${correction
        ? `<div class="history-comparison">
            <div class="history-amount before">
              <span>Antes</span>
              <strong>${escapeHtml(amount(entry.antes?.pales, entry.antes?.bultos, entry.antes?.cajas))}</strong>
            </div>
            <span class="history-arrow" aria-hidden="true">→</span>
            <div class="history-amount after">
              <span>Después</span>
              <strong>${escapeHtml(amount(entry.despues?.pales, entry.despues?.bultos, entry.despues?.cajas))}</strong>
            </div>
          </div>
          ${previousPresentations ? `<div class="history-presentations"><span class="history-detail-label">Antes</span>${previousPresentations}</div>` : ""}
          ${presentations ? `<div class="history-presentations"><span class="history-detail-label">Después</span>${presentations}</div>` : ""}`
        : `<span>${escapeHtml(describeEntry(entry))}</span>
          ${presentations ? `<div class="history-presentations">${presentations}</div>` : ""}`}
    </li>`;
  }

  async function renderHistory(panel, row, isVisible) {
    const request = {};
    historyRequests.set(panel, request);
    bindPresentationChips(panel);
    const cached = panelCache.get(row.id);
    panel.innerHTML = cached || '<p class="history-message">Cargando histórico…</p>';
    if (cached) applyChipState(panel);
    try {
      const history = await window.AppStore.getHistory(row);
      if (!panel.isConnected || historyRequests.get(panel) !== request || !isVisible()) return;
      const currentPresentations = await window.AppStore.getCurrentPresentations(row, history);
      if (!panel.isConnected || historyRequests.get(panel) !== request || !isVisible()) return;
      const html = `${renderCurrentSnapshot(row, currentPresentations)}
        ${history.length
          ? `<ol class="history-list">${history.map((entry, index) => renderEntry(entry, index === 0, row.id, index)).join("")}</ol>`
          : '<p class="history-message">No hay apuntes anteriores para este registro.</p>'}`;
      if (currentPresentations?.length) {
        knownChipKeys.set(row.id, currentPresentations.map(item => `${row.id}:current:${item.tipo}-${item.numero}`));
      } else {
        knownChipKeys.delete(row.id);
      }
      panelCache.set(row.id, html);
      if (cached !== html) panel.innerHTML = html;
      applyChipState(panel);
      containers.forEach(updateProgress);
    } catch (error) {
      if (!panel.isConnected || historyRequests.get(panel) !== request || !isVisible()) return;
      panel.innerHTML = '<p class="history-message history-error">No se pudo cargar el histórico. Inténtalo de nuevo.</p>';
      console.error("No se pudo mostrar el histórico:", error);
    }
  }

  async function loadHistory(container, buttonElement, row) {
    const panel = [...container.querySelectorAll("[data-history-panel]")]
      .find(element => element.dataset.historyPanel === row.id);
    if (!panel) return;
    const expanded = buttonElement.getAttribute("aria-expanded") === "true";
    if (expanded) expandedRows.delete(row.id);
    else expandedRows.add(row.id);
    persist("abiertos", expanded ? null : [row.id], expanded ? [row.id] : null);
    setPanelOpen(container, panel, !expanded);
  }

  function showHistory(panel, row) {
    panel.hidden = false;
    return renderHistory(panel, row, () => true);
  }

  function restore(container, rows) {
    refreshAll();
  }

  function bind(container, rows) {
    containers.add(container);
    rows.forEach(row => {
      const stored = window.AppStore.getStoredPresentations(row);
      if (stored?.length) knownChipKeys.set(row.id, stored.map(item => `${row.id}:current:${item.tipo}-${item.numero}`));
    });
    const binding = historyBindings.get(container);
    if (binding) {
      binding.rows = rows;
      return;
    }

    const newBinding = { rows };
    historyBindings.set(container, newBinding);
    container.addEventListener("click", event => {
      const buttonElement = event.target instanceof Element
        ? event.target.closest("[data-history-toggle]")
        : null;
      if (!buttonElement || !container.contains(buttonElement)) return;
      const row = newBinding.rows.find(item => item.id === buttonElement.dataset.historyToggle);
      if (row) loadHistory(container, buttonElement, row);
    });
  }

  window.UiHistory = {
    button,
    bind,
    restore,
    sync,
    bindSwipe,
    showHistory,
    icons
  };
})();
