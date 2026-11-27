(() => {
  "use strict";

  const quantities = [
    { key: "pales", label: "Palés" },
    { key: "bultos", label: "Bultos" },
    { key: "cajas", label: "Cajas" }
  ];
  const values = { pales: 0, bultos: 0, cajas: 0 };
  let activeTransport = null;

  function escapeHtml(value) {
    const element = document.createElement("span");
    element.textContent = value == null ? "" : String(value);
    return element.innerHTML;
  }

  function allTransports(state) {
    const habitual = [
      { nombre: "Primera Frecuencia", key: "PRIMERA FRECUENCIA", esVolatil: false },
      { nombre: "Segunda frecuencia", key: "SEGUNDA FRECUENCIA", esVolatil: false },
      { nombre: "Carvajal", key: "CARVAJAL", esVolatil: false }
    ];
    const volatile = (state.volatiles || []).map(item => ({
      nombre: item.nombre,
      key: item.nombreKey,
      esVolatil: true
    }));
    return [...habitual, ...volatile];
  }

  function renderTransportSelector() {
    const state = window.App.getState();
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

  function renderQuantityControls() {
    document.querySelector("#quantityControls").innerHTML = quantities.map(item => `
      <div class="quantity-control">
        <label for="${item.key}Input">${item.label}</label>
        <div class="stepper">
          <button type="button" data-step="${item.key}" data-delta="1" aria-label="Sumar ${item.label}">+</button>
          <input id="${item.key}Input" type="number" min="0" inputmode="numeric" value="${values[item.key]}" aria-label="${item.label}">
          <button type="button" data-step="${item.key}" data-delta="-1" aria-label="Restar ${item.label}">−</button>
        </div>
      </div>
    `).join("");
    document.querySelectorAll("[data-step]").forEach(button => {
      button.addEventListener("click", () => {
        const key = button.dataset.step;
        values[key] = Math.max(0, (Number(values[key]) || 0) + Number(button.dataset.delta));
        document.querySelector(`#${key}Input`).value = values[key];
        validateForm();
      });
    });
    quantities.forEach(item => {
      document.querySelector(`#${item.key}Input`).addEventListener("input", event => {
        values[item.key] = Math.max(0, Number(event.target.value) || 0);
        validateForm();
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

  function renderRows() {
    const state = window.App.getState();
    const rows = state.filas
      .filter(row => row.transporte && window.AppStore.normalize(row.transporte) === activeTransport?.key)
      .sort((a, b) => a.cliente.localeCompare(b.cliente, "es"));
    document.querySelector("#filtroSummaryTitle").textContent = activeTransport?.nombre || "Carga seleccionada";
    document.querySelector("#filtroRows").innerHTML = rows.length ? rows.map(row => `
      <article class="row-card ${row.ratificado ? "ratificado" : "pending"}" data-edit-row-id="${escapeHtml(row.id)}" tabindex="0" title="Doble clic para editar">
        <div class="row-client">
          <strong>${escapeHtml(row.cliente)}</strong>
          <small>${row.origenMovimiento ? `Movido desde ${escapeHtml(row.origenMovimiento)}` : (row.ratificado ? "Ratificado" : "Pendiente")}</small>
        </div>
        <div class="metric"><span>Palés</span><strong>${row.pales || 0}</strong></div>
        <div class="metric"><span>Bultos</span><strong>${row.bultos || 0}</strong></div>
        <div class="metric"><span>Cajas</span><strong>${row.cajas || 0}</strong></div>
        <div class="row-actions">
          <button type="button" data-move-id="${escapeHtml(row.id)}">Mover</button>
          <button type="button" class="delete-button" data-delete-id="${escapeHtml(row.id)}">Eliminar</button>
        </div>
      </article>
    `).join("") : '<div class="empty-state">No hay mercancía apuntada en este transporte.</div>';
    document.querySelectorAll("[data-move-id]").forEach(button => {
      button.addEventListener("click", () => {
        const row = rows.find(item => item.id === button.dataset.moveId);
        window.App.openMoveDialog(row);
      });
    });
    document.querySelector("#filtroRows").querySelectorAll("[data-edit-row-id]").forEach(card => {
      const edit = () => {
        const row = rows.find(item => item.id === card.dataset.editRowId);
        window.App.openEditDialog(row);
      };
      card.addEventListener("dblclick", event => {
        if (event.target.closest("button")) return;
        edit();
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
  }

  function renderSuggestions() {
    const state = window.App.getState();
    const unique = [...new Set(state.filas.map(row => row.cliente))]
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
    try {
      await window.AppStore.saveRecord({
        fechaOperativa: window.App.getState().fecha,
        transporte: activeTransport.nombre,
        esVolatil: activeTransport.esVolatil,
        cliente,
        ...values
      });
      window.App.showToast("Mercancía guardada correctamente");
      clienteInput.value = "";
      quantities.forEach(item => { values[item.key] = 0; });
      renderQuantityControls();
      validateForm();
    } catch (error) {
      window.App.showToast(error.message || "No se pudo guardar");
    }
  }

  function init() {
    renderQuantityControls();
    document.querySelector("#transportSelect").addEventListener("change", event => {
      const state = window.App.getState();
      activeTransport = allTransports(state).find(item => item.key === event.target.value) || null;
      renderCapture();
      renderRows();
    });
    document.querySelector("#clienteInput").addEventListener("input", validateForm);
    document.querySelector("#captureForm").addEventListener("submit", save);
  }

  window.UiFiltro = { init, renderTransportSelector, renderCapture, renderRows, renderSuggestions };
})();
