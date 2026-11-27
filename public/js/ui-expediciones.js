(() => {
  "use strict";

  let selectedTransportKey = null;

  function escapeHtml(value) {
    const element = document.createElement("span");
    element.textContent = value == null ? "" : String(value);
    return element.innerHTML;
  }

  function allTransports(state) {
    const habitual = [
      { nombre: "Primera Frecuencia", key: "PRIMERA FRECUENCIA" },
      { nombre: "Segunda frecuencia", key: "SEGUNDA FRECUENCIA" },
      { nombre: "Carvajal", key: "CARVAJAL" }
    ];
    const volatile = (state.volatiles || []).map(item => ({
      nombre: item.nombre,
      key: item.nombreKey
    }));
    const usedVolatile = [...new Map(
      state.filas
        .filter(row => row.esVolatil)
        .map(row => [window.AppStore.normalize(row.transporte), {
          nombre: row.transporte,
          key: window.AppStore.normalize(row.transporte)
        }])
    ).values()];
    return [...habitual, ...volatile, ...usedVolatile.filter(
      item => !volatile.some(existing => existing.key === item.key)
    )];
  }

  function render() {
    const state = window.App.getState();
    const transports = allTransports(state);
    if (!selectedTransportKey || !transports.some(item => item.key === selectedTransportKey)) {
      selectedTransportKey = transports[0].key;
    }
    const selector = document.querySelector("#officeTransportSelect");
    selector.innerHTML = transports.map(transport =>
      `<option value="${escapeHtml(transport.key)}">${escapeHtml(transport.nombre)}</option>`
    ).join("");
    selector.value = selectedTransportKey;
    const selectedTransport = transports.find(item => item.key === selectedTransportKey);
    const container = document.querySelector("#expedicionesBlocks");
    const rows = state.filas
      .filter(row => window.AppStore.normalize(row.transporte) === selectedTransport.key)
      .sort((a, b) => a.cliente.localeCompare(b.cliente, "es"));
    const totals = rows.reduce((sum, row) => ({
      pales: sum.pales + (row.pales || 0),
      bultos: sum.bultos + (row.bultos || 0),
      cajas: sum.cajas + (row.cajas || 0)
    }), { pales: 0, bultos: 0, cajas: 0 });
    const pending = rows.filter(row => !row.ratificado).length;
    container.innerHTML = `
        <section class="transport-block">
          <div class="block-header">
            <h2>${escapeHtml(selectedTransport.nombre)}</h2>
            <div class="block-stats">
              <span class="stat-chip">Clientes <strong>${rows.length}</strong></span>
              <span class="stat-chip">Palés <strong>${totals.pales}</strong></span>
              <span class="stat-chip">Bultos <strong>${totals.bultos}</strong></span>
              <span class="stat-chip">Cajas <strong>${totals.cajas}</strong></span>
              <span class="stat-chip">Pendientes <strong>${pending}</strong></span>
            </div>
          </div>
          <div class="block-rows">
            ${rows.length ? rows.map(row => `
              <article class="row-card ${row.ratificado ? "ratificado" : "pending"}" data-edit-row-id="${escapeHtml(row.id)}" tabindex="0" title="Doble clic para editar">
                <div class="row-client">
                  <strong>${escapeHtml(row.cliente)}</strong>
                  <small>${row.origenMovimiento ? `Movido desde ${escapeHtml(row.origenMovimiento)}` : (row.ratificado ? "Ratificado" : "Pendiente de ratificar")}</small>
                </div>
                <div class="metric"><span>Palés</span><strong>${row.pales || 0}</strong></div>
                <div class="metric"><span>Bultos</span><strong>${row.bultos || 0}</strong></div>
                <div class="metric"><span>Cajas</span><strong>${row.cajas || 0}</strong></div>
                <div class="row-actions">
                  <button type="button" data-exp-move-id="${escapeHtml(row.id)}">Mover</button>
                  <button type="button" class="status-button ${row.ratificado ? "ratificado" : ""}" data-ratify-id="${escapeHtml(row.id)}">
                    ${row.ratificado ? "Ratificado" : "Pendiente"}
                  </button>
                  <button type="button" class="delete-button" data-exp-delete-id="${escapeHtml(row.id)}">Eliminar</button>
                </div>
              </article>
            `).join("") : '<div class="empty-state">Sin registros en este transporte.</div>'}
          </div>
        </section>
      `;

    container.querySelectorAll("[data-edit-row-id]").forEach(card => {
      const edit = () => {
        const row = state.filas.find(item => item.id === card.dataset.editRowId);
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

    document.querySelectorAll("[data-exp-move-id]").forEach(button => {
      button.addEventListener("click", () => {
        const row = state.filas.find(item => item.id === button.dataset.expMoveId);
        window.App.openMoveDialog(row);
      });
    });
    document.querySelectorAll("[data-ratify-id]").forEach(button => {
      button.addEventListener("click", async () => {
        const row = state.filas.find(item => item.id === button.dataset.ratifyId);
        try {
          await window.AppStore.toggleRatificacion(row);
          window.App.showToast(row.ratificado ? "Ratificación retirada" : "Carga ratificada");
        } catch (error) {
          window.App.showToast(error.message || "No se pudo actualizar");
        }
      });
    });
    document.querySelectorAll("[data-exp-delete-id]").forEach(button => {
      button.addEventListener("click", () => {
        const row = state.filas.find(item => item.id === button.dataset.expDeleteId);
        window.App.openDeleteDialog(row);
      });
    });
  }

  function init() {
    document.querySelector("#officeTransportSelect").addEventListener("change", event => {
      selectedTransportKey = event.target.value;
      render();
    });
  }

  window.UiExpediciones = { init, render };
})();
