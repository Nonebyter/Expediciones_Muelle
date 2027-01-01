(() => {
  "use strict";

  const quantities = [
    { key: "pales", label: "Palés" },
    { key: "bultos", label: "Bultos" },
    { key: "cajas", label: "Cajas" }
  ];
  const values = { pales: 0, bultos: 0, cajas: 0 };
  const boxAllocations = new Map();
  const controlQueue = new Map();
  let allocationMode = false;
  let activeTransport = null;
  let pendingTransport = null;

  function escapeHtml(value) {
    const element = document.createElement("span");
    element.textContent = value == null ? "" : String(value);
    return element.innerHTML;
  }

  function allTransports(state) {
    const habitual = [
      { nombre: "Primera Frecuencia", key: "PRIMERA FRECUENCIA", esVolatil: false },
      { nombre: "Segunda Frecuencia", key: "SEGUNDA FRECUENCIA", esVolatil: false },
      { nombre: "Carvajal", key: "CARVAJAL", esVolatil: false }
    ];
    const volatile = (state.volatiles || []).map(item => ({
      nombre: window.AppStore.titleCase(item.nombre),
      key: item.nombreKey,
      esVolatil: true
    }));
    if (pendingTransport && pendingTransport.fecha === state.fecha &&
        !volatile.some(item => window.AppStore.normalize(item.key) === pendingTransport.key)) {
      volatile.push(pendingTransport);
    }
    const unique = new Map();
    [...habitual, ...volatile].forEach(item => {
      const key = window.AppStore.normalize(item.key || item.nombre);
      if (!unique.has(key)) unique.set(key, { ...item, key });
    });
    return [...unique.values()];
  }

  function renderTransportSelector() {
    const state = window.App.getState();
    if (pendingTransport && (pendingTransport.fecha !== state.fecha ||
        state.volatiles.some(item => window.AppStore.normalize(item.nombreKey) === pendingTransport.key))) {
      pendingTransport = null;
    }
    const transports = allTransports(state);
    if (!activeTransport || !transports.some(item => item.key === activeTransport.key)) {
      activeTransport = transports[0];
    }
    const selector = document.querySelector("#transportSelect");
    selector.innerHTML = transports.map(item =>
      `<option value="${escapeHtml(item.key)}">${escapeHtml(item.nombre)}</option>`
    ).join("");
    selector.value = activeTransport.key;
  }

  function selectCreatedTransport(transport, fecha) {
    const state = window.App.getState();
    if (state.fecha !== fecha) return;
    pendingTransport = { ...transport, esVolatil: true, fecha };
    activeTransport = allTransports(state).find(item => item.key === transport.key);
    renderTransportSelector();
    renderCapture();
    renderRows();
  }

  function renderQuantityControls() {
    document.querySelector("#quantityControls").innerHTML = quantities.map(item => `
      <div class="quantity-control">
        <label for="${item.key}Input">${item.label}</label>
        <div class="stepper">
          <button type="button" data-step="${item.key}" data-delta="1" aria-label="Sumar ${item.label}">+</button>
          <input id="${item.key}Input" type="number" min="0" step="1" inputmode="numeric" value="${values[item.key]}" aria-label="${item.label}">
          <button type="button" data-step="${item.key}" data-delta="-1" aria-label="Restar ${item.label}">−</button>
        </div>
      </div>
    `).join("");
    document.querySelectorAll("[data-step]").forEach(button => {
      button.addEventListener("click", () => {
        const key = button.dataset.step;
        values[key] = Math.max(0, (Number(values[key]) || 0) + Number(button.dataset.delta));
        document.querySelector(`#${key}Input`).value = values[key];
        if (key !== "cajas") renderPresentationBreakdown();
        validateForm();
      });
    });
    quantities.forEach(item => {
      document.querySelector(`#${item.key}Input`).addEventListener("input", event => {
        values[item.key] = Math.max(0, Number(event.target.value) || 0);
        if (item.key !== "cajas") renderPresentationBreakdown();
        validateForm();
      });
    });
  }

  function getPresentations() {
    const presentations = [];
    for (let numero = 1; numero <= values.pales; numero++) {
      presentations.push({ tipo: "pale", numero, cajas: boxAllocations.get(`pale-${numero}`) || 0 });
    }
    for (let numero = 1; numero <= values.bultos; numero++) {
      presentations.push({ tipo: "bulto", numero, cajas: boxAllocations.get(`bulto-${numero}`) || 0 });
    }
    return presentations;
  }

  function renderPresentationBreakdown() {
    const presentations = getPresentations();
    const breakdown = document.querySelector("#presentationBreakdown");
    const cajasInput = document.querySelector("#cajasInput");
    const cajaButtons = document.querySelectorAll('[data-step="cajas"]');
    const shouldAllocate = presentations.length > 1;
    const activeKeys = new Set(presentations.map(item => `${item.tipo}-${item.numero}`));
    [...boxAllocations.keys()].forEach(key => {
      if (!activeKeys.has(key)) boxAllocations.delete(key);
    });

    if (shouldAllocate && !allocationMode && values.cajas > 0) {
      const first = presentations[0];
      boxAllocations.set(`${first.tipo}-${first.numero}`, values.cajas);
    }
    allocationMode = shouldAllocate;
    cajaButtons.forEach(button => { button.disabled = shouldAllocate; });
    cajasInput.readOnly = shouldAllocate;

    if (!shouldAllocate) {
      if (presentations.length === 1) {
        const only = presentations[0];
        const allocated = boxAllocations.get(`${only.tipo}-${only.numero}`);
        if (allocated !== undefined) values.cajas = allocated;
      }
      cajasInput.value = values.cajas;
      breakdown.hidden = true;
      breakdown.innerHTML = "";
      return;
    }

    values.cajas = presentations.reduce((total, item) =>
      total + (boxAllocations.get(`${item.tipo}-${item.numero}`) || 0), 0);
    cajasInput.value = values.cajas;
    breakdown.hidden = false;
    breakdown.innerHTML = `
      <div class="presentation-heading">
        <strong>Cajas por presentación</strong>
        <span>Total: <b id="presentationBoxesTotal">${values.cajas}</b> cajas</span>
      </div>
      <div class="presentation-grid">
        ${presentations.map(item => {
          const key = `${item.tipo}-${item.numero}`;
          const label = `${item.tipo === "bulto" ? "Bulto" : "Palé"} ${item.numero}`;
          return `<label class="presentation-input" for="boxes-${key}">
            <span>${label}</span>
            <input id="boxes-${key}" type="number" min="0" step="1" inputmode="numeric"
              data-presentation-boxes="${key}" value="${boxAllocations.has(key) ? boxAllocations.get(key) : ""}">
          </label>`;
        }).join("")}
      </div>
    `;
    breakdown.querySelectorAll("[data-presentation-boxes]").forEach(input => {
      input.addEventListener("focus", () => {
        input.dataset.previousValue = input.value;
        input.dataset.edited = "false";
        if (input.value !== "") input.value = "";
      });
      input.addEventListener("input", () => {
        input.dataset.edited = "true";
        if (input.value === "") {
          boxAllocations.delete(input.dataset.presentationBoxes);
        } else {
          const count = Math.max(0, Math.floor(Number(input.value) || 0));
          input.value = count;
          boxAllocations.set(input.dataset.presentationBoxes, count);
        }
        values.cajas = getPresentations().reduce((total, item) => total + item.cajas, 0);
        cajasInput.value = values.cajas;
        breakdown.querySelector("#presentationBoxesTotal").textContent = values.cajas;
        validateForm();
      });
      input.addEventListener("blur", () => {
        if (input.dataset.edited === "false") input.value = input.dataset.previousValue;
        delete input.dataset.previousValue;
        delete input.dataset.edited;
      });
    });
  }

  function renderCapture() {
    if (!activeTransport) return;
    document.querySelector("#activeTransportTitle").textContent = activeTransport.nombre;
    document.querySelector("#activeTransportKind").textContent =
      activeTransport.esVolatil ? "Carga extraordinaria" : "Frecuencia habitual";
  }

  function validateForm() {
    const cliente = document.querySelector("#clienteInput").value.trim();
    const hasQuantity = quantities.some(item => values[item.key] > 0);
    document.querySelector("#saveButton").disabled =
      !activeTransport || !cliente || !hasQuantity;
  }

  function controlValue(row) {
    return controlQueue.get(row.id)?.desired ?? Boolean(row.controladoFiltro);
  }

  function updateControlButton(rowId, controlled) {
    const button = [...document.querySelectorAll("[data-filter-control-id]")]
      .find(element => element.dataset.filterControlId === rowId);
    if (!button) return;
    button.classList.toggle("is-controlled", controlled);
    button.setAttribute("aria-pressed", String(controlled));
    button.setAttribute("aria-label", controlled ? "Retirar control de Filtro" : "Marcar control de Filtro");
    button.title = button.getAttribute("aria-label");
  }

  async function flushControlQueue(rowId) {
    const operation = controlQueue.get(rowId);
    if (!operation || operation.running) return;
    operation.running = true;
    try {
      while (operation.confirmed !== operation.desired) {
        const desired = operation.desired;
        const row = window.App.getState().filas.find(item => item.id === rowId);
        if (!row) throw new Error("Este registro ya no existe.");
        await window.AppStore.setControladoFiltro(row, desired);
        operation.confirmed = desired;
      }
      const current = window.App.getState().filas.find(item => item.id === rowId);
      if (current) current.controladoFiltro = operation.confirmed;
      controlQueue.delete(rowId);
      renderRows();
      window.App.showToast(operation.confirmed ? "Carga controlada en Filtro" : "Control de Filtro retirado");
    } catch (error) {
      const current = window.App.getState().filas.find(item => item.id === rowId);
      if (current) current.controladoFiltro = operation.confirmed;
      controlQueue.delete(rowId);
      renderRows();
      window.App.showToast(error.message || "No se pudo actualizar el control de Filtro");
    }
  }

  function setControl(rowId, desired) {
    const row = window.App.getState().filas.find(item => item.id === rowId);
    if (!row || controlValue(row) === desired) return;
    let operation = controlQueue.get(rowId);
    if (!operation) {
      operation = { confirmed: Boolean(row.controladoFiltro), desired, running: false };
      controlQueue.set(rowId, operation);
    } else {
      operation.desired = desired;
    }
    updateControlButton(rowId, desired);
    flushControlQueue(rowId);
  }

  function renderRows() {
    const state = window.App.getState();
    const rows = state.filas
      .filter(row => row.transporte && window.AppStore.normalize(row.transporte) === activeTransport?.key)
      .sort((a, b) => a.cliente.localeCompare(b.cliente, "es"));
    document.querySelector("#filtroSummaryTitle").textContent = activeTransport?.nombre || "Carga seleccionada";
    document.querySelector("#filtroRows").innerHTML = rows.length ? rows.map(row => `
      <article class="row-card ${row.ratificado ? "ratificado" : "pending"}" data-edit-row-id="${escapeHtml(row.id)}" tabindex="0" title="Doble clic para editar">
        <div class="row-client">
          <strong>${escapeHtml(window.AppStore.titleCase(row.cliente))}</strong>
          <small>Oficina: ${row.ratificado ? "ratificada" : "pendiente"}${row.origenMovimiento ? ` · Movido desde ${escapeHtml(window.AppStore.titleCase(row.origenMovimiento))}` : ""}</small>
        </div>
        <div class="metric"><span>Palés</span><strong>${row.pales || 0}</strong></div>
        <div class="metric"><span>Bultos</span><strong>${row.bultos || 0}</strong></div>
        <div class="metric"><span>Cajas</span><strong>${row.cajas || 0}</strong></div>
        <div class="row-actions">
          <button type="button" class="filter-control-button ${controlValue(row) ? "is-controlled" : ""}" data-filter-control-id="${escapeHtml(row.id)}" aria-pressed="${controlValue(row)}" aria-label="${controlValue(row) ? "Retirar control de Filtro" : "Marcar control de Filtro"}" title="${controlValue(row) ? "Retirar control de Filtro" : "Marcar control de Filtro"}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path class="filter-control-check" d="m8 12 3 3 5-6"/></svg>
          </button>
          ${window.UiHistory.button("history", "Ver histórico", `data-history-toggle="${escapeHtml(row.id)}"`, "history-toggle")}
          ${window.UiHistory.button("move", "Mover carga", `data-move-id="${escapeHtml(row.id)}"`, "move-button")}
          ${window.UiHistory.button("delete", "Eliminar carga", `data-delete-id="${escapeHtml(row.id)}"`, "delete-button")}
        </div>
        <div class="history-panel" data-history-panel="${escapeHtml(row.id)}" hidden></div>
      </article>
    `).join("") : '<div class="empty-state">No hay mercancía apuntada en este transporte.</div>';
    document.querySelectorAll("[data-move-id]").forEach(button => {
      button.addEventListener("click", () => {
        const row = rows.find(item => item.id === button.dataset.moveId);
        window.App.openMoveDialog(row);
      });
    });
    document.querySelector("#filtroRows").querySelectorAll("[data-edit-row-id]").forEach(card => {
      window.UiHistory.bindSwipe(card,
        () => {
          const row = window.App.getState().filas.find(item => item.id === card.dataset.editRowId);
          return row ? controlValue(row) : null;
        },
        desired => setControl(card.dataset.editRowId, desired)
      );
      const edit = () => {
        const row = rows.find(item => item.id === card.dataset.editRowId);
        window.App.openEditDialog(row);
      };
      card.addEventListener("dblclick", event => {
        if (event.target.closest("button")) return;
        edit();
      });
      card.querySelector("[data-filter-control-id]").addEventListener("click", () => {
        const row = window.App.getState().filas.find(item => item.id === card.dataset.editRowId);
        if (row) setControl(row.id, !controlValue(row));
      });
      card.addEventListener("keydown", event => {
        if (event.target === card && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          edit();
        }
      });
    });
    document.querySelectorAll("[data-delete-id]").forEach(button => {
      button.addEventListener("click", () => {
        const row = rows.find(item => item.id === button.dataset.deleteId);
        window.App.openDeleteDialog(row);
      });
    });
    window.UiHistory.bind(document.querySelector("#filtroRows"), rows);
  }

  function renderSuggestions() {
    const state = window.App.getState();
    const unique = [...new Set(state.filas.map(row => window.AppStore.titleCase(row.cliente)))]
      .sort((a, b) => a.localeCompare(b, "es"));
    document.querySelector("#clientesSugeridos").innerHTML =
      unique.map(cliente => `<option value="${escapeHtml(cliente)}"></option>`).join("");
  }

  async function save(event) {
    event.preventEvent?.();
    event.preventDefault();
    const clienteInput = document.querySelector("#clienteInput");
    const cliente = clienteInput.value.trim();
    if (!activeTransport || !cliente || !quantities.some(item => values[item.key] > 0)) return;
    const presentations = getPresentations();
    const savedPresentations = presentations.length > 1
      ? presentations.map(item => ({
        ...item,
        cajas: boxAllocations.get(`${item.tipo}-${item.numero}`) || 0
      }))
      : presentations.length === 1
        ? [{ ...presentations[0], cajas: values.cajas }]
        : [];
    try {
      await window.AppStore.saveRecord({
        fechaOperativa: window.App.getState().fecha,
        transporte: activeTransport.nombre,
        esVolatil: activeTransport.esVolatil,
        cliente,
        ...values,
        presentaciones: savedPresentations
      });
      window.App.showToast("Mercancía guardada correctamente");
      clienteInput.value = "";
      quantities.forEach(item => { values[item.key] = 0; });
      boxAllocations.clear();
      allocationMode = false;
      renderQuantityControls();
      renderPresentationBreakdown();
      validateForm();
    } catch (error) {
      window.App.showToast(error.message || "No se pudo guardar");
    }
  }

  function init() {
    renderQuantityControls();
    renderPresentationBreakdown();
    document.querySelector("#transportSelect").addEventListener("change", event => {
      const state = window.App.getState();
      activeTransport = allTransports(state).find(item => item.key === event.target.value) || null;
      renderCapture();
      renderRows();
    });
    document.querySelector("#clienteInput").addEventListener("input", validateForm);
    document.querySelector("#clienteInput").addEventListener("blur", event => {
      event.target.value = window.AppStore.titleCase(event.target.value);
      validateForm();
    });
    document.querySelector("#captureForm").addEventListener("submit", save);
  }

  window.UiFiltro = { init, renderTransportSelector, selectCreatedTransport, renderCapture, renderRows, renderSuggestions };
})();
