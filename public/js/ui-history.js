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
    if (entry.tipo === "correccion") {
      return `Corrección: ${amount(entry.antes?.pales, entry.antes?.bultos, entry.antes?.cajas)} → ${amount(entry.despues?.pales, entry.despues?.bultos, entry.despues?.cajas)}`;
    }
    return `Añadido: ${amount(entry.pales, entry.bultos, entry.cajas)}`;
  }

  function renderPresentations(entry) {
    return (entry.presentaciones || []).map(item =>
      `<span class="presentation-chip">${item.tipo === "bulto" ? "Bulto" : "Palé"} ${item.numero}: ${item.cajas} cajas</span>`
    ).join("");
  }

  function renderEntry(entry) {
    const presentations = renderPresentations(entry);
    return `<li class="history-entry">
      <time>${escapeHtml(formatDate(entry.registradoEn))}</time>
      <strong>${escapeHtml(window.AppStore.titleCase(entry.cliente || "Cliente"))}</strong>
      <span>${escapeHtml(describeEntry(entry))}</span>
      ${presentations ? `<div class="history-presentations">${presentations}</div>` : ""}
    </li>`;
  }

  async function renderHistory(panel, row, isVisible) {
    const request = {};
    historyRequests.set(panel, request);
    panel.innerHTML = '<p class="history-message">Cargando histórico…</p>';
    try {
      const history = await window.AppStore.getHistory(row);
      if (!panel.isConnected || historyRequests.get(panel) !== request || !isVisible()) return;
      panel.innerHTML = history.length
        ? `<ol class="history-list">${history.map(renderEntry).join("")}</ol>`
        : '<p class="history-message">No hay apuntes anteriores para este registro.</p>';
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
    buttonElement.setAttribute("aria-expanded", String(!expanded));
    panel.hidden = expanded;
    if (expanded) {
      historyRequests.delete(panel);
      return;
    }
    return renderHistory(panel, row, () => !panel.hidden);
  }

  function showHistory(panel, row) {
    panel.hidden = false;
    return renderHistory(panel, row, () => true);
  }

  function bind(container, rows) {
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
    showHistory,
    icons
  };
})();
