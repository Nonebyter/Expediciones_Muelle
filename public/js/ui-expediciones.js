(() => {
  "use strict";

  let selectedTransportKey = null;
  let printing = false;
  const ratificationQueue = new Map();
  const emailQueue = new Map();
  const swipeThreshold = 48;

  function escapeHtml(value) {
    const element = document.createElement("span");
    element.textContent = value == null ? "" : String(value);
    return element.innerHTML;
  }

  function allTransports(state) {
    const habitual = [
      { nombre: "Primera Frecuencia", key: "PRIMERA FRECUENCIA" },
      { nombre: "Segunda Frecuencia", key: "SEGUNDA FRECUENCIA" },
      { nombre: "Carvajal", key: "CARVAJAL" }
    ];
    const volatile = (state.volatiles || []).map(item => ({
      nombre: window.AppStore.titleCase(item.nombre),
      key: item.nombreKey
    }));
    const usedVolatile = [...new Map(
      state.filas
        .filter(row => row.esVolatil)
        .map(row => [window.AppStore.normalize(row.transporte), {
          nombre: window.AppStore.titleCase(row.transporte),
          key: window.AppStore.normalize(row.transporte)
        }])
    ).values()];
    const unique = new Map();
    [...habitual, ...volatile, ...usedVolatile].forEach(item => {
      const key = window.AppStore.normalize(item.key || item.nombre);
      if (!unique.has(key)) unique.set(key, { ...item, key });
    });
    return [...unique.values()];
  }

  function displayRows(rows) {
    return rows.map(row => {
      const ratification = ratificationQueue.get(row.id);
      const email = emailQueue.get(row.id);
      if (!ratification && !email) return row;
      return {
        ...row,
        ...(ratification ? { ratificado: ratification.desired } : {}),
        ...(email ? { emailEnviado: email.desired } : {})
      };
    });
  }

  function updateBooleanControls(row) {
    const container = document.querySelector("#expedicionesBlocks");
    const card = [...container.querySelectorAll("[data-office-row]")]
      .find(element => element.dataset.officeRow === row.id);
    if (!card) return;

    card.className = `row-card ${row.ratificado ? "ratificado" : "pending"} ${row.emailEnviado ? "email-sent" : ""}`;
    card.querySelector(".row-client small").textContent = row.origenMovimiento
      ? `Movido desde ${window.AppStore.titleCase(row.origenMovimiento)}`
      : (row.ratificado ? "Ratificado" : "Pendiente de ratificar");

    const ratifyButton = card.querySelector("[data-ratify-id]");
    if (ratifyButton) {
      const label = row.ratificado ? "Retirar ratificación" : "Ratificar carga";
      ratifyButton.classList.toggle("ratificado", Boolean(row.ratificado));
      ratifyButton.setAttribute("aria-label", label);
      ratifyButton.title = label;
      const labelNode = [...ratifyButton.childNodes].find(node =>
        node.nodeType === Node.TEXT_NODE && node.textContent.trim()
      );
      if (labelNode) {
        const leading = labelNode.textContent.match(/^\s*/)[0];
        const trailing = labelNode.textContent.match(/\s*$/)[0];
        labelNode.textContent = `${leading}${row.ratificado ? "Ratificado" : "Pendiente"}${trailing}`;
      }
    }

    const emailButton = card.querySelector("[data-email-id]");
    if (emailButton) {
      const label = row.emailEnviado ? "Marcar correo como pendiente" : "Marcar correo como enviado";
      emailButton.classList.toggle("sent", Boolean(row.emailEnviado));
      emailButton.setAttribute("aria-label", label);
      emailButton.title = label;
      emailButton.querySelector("span").textContent = row.emailEnviado ? "Enviado" : "Pendiente";
    }

    if (ratifyButton) {
      const pending = container.querySelectorAll(".row-card.pending").length;
      const pendingStat = [...container.querySelectorAll(".block-stats .stat-chip")]
        .find(stat => stat.textContent.startsWith("Pendientes"));
      if (pendingStat) pendingStat.querySelector("strong").textContent = pending;
    }
  }

  async function flushBooleanQueue(rowId, field, queue, save, messages) {
    const operation = queue.get(rowId);
    if (!operation || operation.running) return;
    operation.running = true;
    try {
      while (operation.confirmed !== operation.desired) {
        const desired = operation.desired;
        const row = window.App.getState().filas.find(item => item.id === rowId);
        if (!row) throw new Error("Este registro ya no existe.");
        await save(row, desired);
        operation.confirmed = desired;
      }
      const current = window.App.getState().filas.find(item => item.id === rowId);
      if (current) current[field] = operation.confirmed;
      if (queue.get(rowId) === operation) queue.delete(rowId);
      render();
      window.App.showToast(operation.confirmed ? messages.enabled : messages.disabled);
    } catch (error) {
      operation.desired = operation.confirmed;
      const current = window.App.getState().filas.find(item => item.id === rowId);
      if (current) current[field] = operation.confirmed;
      if (queue.get(rowId) === operation) queue.delete(rowId);
      render();
      window.App.showToast(error.message || messages.error);
    }
  }

  function queueBooleanChange(row, field, queue, save, messages) {
    const current = window.App.getState().filas.find(item => item.id === row.id);
    if (!current) return;
    let operation = queue.get(row.id);
    if (operation) {
      operation.desired = !operation.desired;
    } else {
      operation = {
        confirmed: Boolean(current[field]),
        desired: !Boolean(current[field]),
        running: false
      };
      queue.set(row.id, operation);
    }
    current[field] = operation.desired;
    updateBooleanControls(current);
    flushBooleanQueue(row.id, field, queue, save, messages);
  }

  function addSwipeToSend(card, row) {
    let gesture = null;
    let returnTimer = null;
    let transitionHandler = null;

    function updateSwipePosition(deltaX) {
      const offset = Math.max(-120, Math.min(120, deltaX));
      const isSent = Boolean(window.App.getState().filas.find(item => item.id === row.id)?.emailEnviado);
      card.style.transform = `translateX(${offset}px)`;
      card.classList.toggle("swipe-mark-preview", offset < 0 && !isSent);
      card.classList.toggle("swipe-clear-preview", offset > 0 && isSent);
    }

    function finishGesture(commit) {
      if (!gesture || !gesture.horizontal) {
        gesture = null;
        return;
      }

      const completedGesture = gesture;
      gesture = null;
      const deltaX = completedGesture.lastX - completedGesture.startX;
      const current = window.App.getState().filas.find(item => item.id === row.id);
      const desired = commit && Math.abs(deltaX) >= swipeThreshold && current
        ? deltaX < 0
        : null;
      const shouldUpdate = desired !== null && current.emailEnviado !== desired;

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
        if (!shouldUpdate) return;

        const latest = window.App.getState().filas.find(item => item.id === row.id);
        if (!latest || latest.emailEnviado === desired) return;
        queueBooleanChange(
          latest,
          "emailEnviado",
          emailQueue,
          window.AppStore.setEmailEnviado,
          { enabled: "Correo marcado como enviado", disabled: "Marcado como pendiente", error: "No se pudo actualizar el envío" }
        );
      };

      transitionHandler = event => {
        if (event.target === card && event.propertyName === "transform") completeReturn();
      };
      card.addEventListener("transitionend", transitionHandler);
      returnTimer = window.setTimeout(completeReturn, 240);
    }

    card.addEventListener("pointerdown", event => {
      if (
        event.pointerType !== "touch" ||
        card.classList.contains("swipe-returning") ||
        event.target.closest("button")
      ) return;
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
      updateSwipePosition(deltaX);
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
        updateSwipePosition(deltaX);
      }
      finishGesture(true);
    });
    card.addEventListener("pointercancel", event => {
      if (gesture && event.pointerId === gesture.pointerId) finishGesture(false);
    });
  }

  function render() {
    const state = window.App.getState();
    const transports = allTransports(state);
    if (!selectedTransportKey || !transports.some(item => item.key === selectedTransportKey)) {
      selectedTransportKey = transports[0].key;
    }
    const selector = document.querySelector("#officeTransportSelect");
    const optionsMarkup = transports.map(transport =>
      `<option value="${escapeHtml(transport.key)}">${escapeHtml(transport.nombre)}</option>`
    ).join("");
    if (selector.innerHTML !== optionsMarkup) selector.innerHTML = optionsMarkup;
    selector.value = selectedTransportKey;
    const selectedTransport = transports.find(item => item.key === selectedTransportKey);
    const container = document.querySelector("#expedicionesBlocks");
    const rows = displayRows(state.filas
      .filter(row => window.AppStore.normalize(row.transporte) === selectedTransport.key)
      .sort((a, b) => a.cliente.localeCompare(b.cliente, "es")));
    const totals = rows.reduce((sum, row) => ({
      pales: sum.pales + (row.pales || 0),
      bultos: sum.bultos + (row.bultos || 0),
      cajas: sum.cajas + (row.cajas || 0)
    }), { pales: 0, bultos: 0, cajas: 0 });
    const pending = rows.filter(row => !row.ratificado).length;
    const markup = `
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
              <article class="row-card ${row.ratificado ? "ratificado" : "pending"} ${row.emailEnviado ? "email-sent" : ""}" data-office-row="${escapeHtml(row.id)}" data-edit-row-id="${escapeHtml(row.id)}" tabindex="0" title="Doble clic para ver histórico y acciones">
                <div class="row-client">
                  <strong>${escapeHtml(window.AppStore.titleCase(row.cliente))}</strong>
                  <small>${row.origenMovimiento ? `Movido desde ${escapeHtml(window.AppStore.titleCase(row.origenMovimiento))}` : (row.ratificado ? "Ratificado" : "Pendiente de ratificar")}</small>
                </div>
                <div class="metric"><span>Palés</span><strong>${row.pales || 0}</strong></div>
                <div class="metric"><span>Bultos</span><strong>${row.bultos || 0}</strong></div>
                <div class="metric"><span>Cajas</span><strong>${row.cajas || 0}</strong></div>
                <div class="row-actions">
                  ${window.UiHistory.button("history", "Ver histórico", `data-history-toggle="${escapeHtml(row.id)}"`, "history-toggle")}
                  <button type="button" class="email-button ${row.emailEnviado ? "sent" : ""}" aria-label="${row.emailEnviado ? "Marcar correo como pendiente" : "Marcar correo como enviado"}" title="${row.emailEnviado ? "Marcar correo como pendiente" : "Marcar correo como enviado"}" data-email-id="${escapeHtml(row.id)}">
                    ${window.UiHistory.icons.email}
                    <span>${row.emailEnviado ? "Enviado" : "Pendiente"}</span>
                  </button>
                  <button type="button" class="status-button ${row.ratificado ? "ratificado" : ""}" aria-label="${row.ratificado ? "Retirar ratificación" : "Ratificar carga"}" title="${row.ratificado ? "Retirar ratificación" : "Ratificar carga"}" data-ratify-id="${escapeHtml(row.id)}">
                    ${window.UiHistory.icons.check}
                    ${row.ratificado ? "Ratificado" : "Pendiente"}
                  </button>
                  ${window.UiHistory.button("delete", "Eliminar carga", `data-exp-delete-id="${escapeHtml(row.id)}"`, "delete-button")}
                  ${window.UiHistory.button("details", "Ver histórico y acciones", `data-office-detail-id="${escapeHtml(row.id)}"`, "details-button")}
                </div>
                <div class="history-panel" data-history-panel="${escapeHtml(row.id)}" hidden></div>
              </article>
            `).join("") : '<div class="empty-state">Sin registros en este transporte.</div>'}
          </div>
        </section>
      `;

    window.UiHistory.bind(container, rows);
    if (container.innerHTML === markup) return;
    container.innerHTML = markup;
    container.querySelectorAll("[data-office-row]").forEach(card => {
      const openDetails = () => {
        const row = state.filas.find(item => item.id === card.dataset.editRowId);
        window.App.openOfficeDetailDialog(row);
      };
      card.addEventListener("dblclick", event => {
        if (event.target.closest("button")) return;
        openDetails();
      });
      card.addEventListener("keydown", event => {
        if (event.target === card && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          openDetails();
        }
      });
      addSwipeToSend(card, rows.find(item => item.id === card.dataset.officeRow));
    });

    container.querySelectorAll("[data-ratify-id]").forEach(button => {
      button.addEventListener("click", () => {
        const row = state.filas.find(item => item.id === button.dataset.ratifyId);
        if (!row) return;
        queueBooleanChange(
          row,
          "ratificado",
          ratificationQueue,
          window.AppStore.setRatificacion,
          { enabled: "Carga ratificada", disabled: "Ratificación retirada", error: "No se pudo actualizar la ratificación" }
        );
      });
    });
    container.querySelectorAll("[data-email-id]").forEach(button => {
      button.addEventListener("click", () => {
        const row = state.filas.find(item => item.id === button.dataset.emailId);
        if (!row) return;
        queueBooleanChange(
          row,
          "emailEnviado",
          emailQueue,
          window.AppStore.setEmailEnviado,
          { enabled: "Correo marcado como enviado", disabled: "Marcado como pendiente", error: "No se pudo actualizar el envío" }
        );
      });
    });
    container.querySelectorAll("[data-office-detail-id]").forEach(button => {
      button.addEventListener("click", () => {
        const row = state.filas.find(item => item.id === button.dataset.officeDetailId);
        window.App.openOfficeDetailDialog(row);
      });
    });
    container.querySelectorAll("[data-exp-delete-id]").forEach(button => {
      button.addEventListener("click", () => {
        const row = state.filas.find(item => item.id === button.dataset.expDeleteId);
        window.App.openDeleteDialog(row);
      });
    });
  }

  function printSelectedTransport() {
    if (printing) return;
    printing = true;
    try {
      const state = window.App.getState();
      const currentTransportKey = state.view === "filtro"
        ? document.querySelector("#transportSelect").value
        : selectedTransportKey;
      const selectedTransport = allTransports(state)
        .find(item => item.key === currentTransportKey);
      if (!selectedTransport) throw new Error("No hay ningún transporte seleccionado.");

      const rows = displayRows(state.filas
        .filter(row => window.AppStore.normalize(row.transporte) === selectedTransport.key)
        .sort((a, b) => a.cliente.localeCompare(b.cliente, "es")));
      const report = document.querySelector("#printReport");
      const [year, month, day] = state.fecha.split("-");
      const formattedDate = `${day}/${month}/${year}`;
      const clients = rows.map((row, index) => {
        const quantities = [
          `${row.pales || 0} palés`,
          `${row.bultos || 0} bultos`,
          `${row.cajas || 0} cajas`
        ].map(escapeHtml).join(" · ");
        return `<li class="print-client">
          <div class="print-client-heading">
            <span class="print-client-number">${index + 1}.</span>
            <strong>${escapeHtml(window.AppStore.titleCase(row.cliente))}</strong>
            <span class="print-checkbox" aria-label="Casilla para marcar a mano"></span>
          </div>
          <p class="print-quantities">${quantities}</p>
        </li>`;
      });

      report.innerHTML = `
        <header class="print-report-header">
          <h1>Lista de clientes</h1>
          <p><strong>${escapeHtml(selectedTransport.nombre)}</strong> · Fecha: ${escapeHtml(formattedDate)}</p>
        </header>
        ${clients.length
          ? `<ol class="print-client-list">${clients.join("")}</ol>`
          : '<p class="print-empty-state">No hay clientes en este transporte.</p>'}
      `;
      report.hidden = false;
      window.print();
    } catch (error) {
      console.error("No se pudo preparar la lista para imprimir:", error);
      window.App.showToast(error.message || "No se pudo preparar la lista para imprimir.");
    } finally {
      document.querySelector("#printReport").hidden = true;
      printing = false;
    }
  }

  function init() {
    document.querySelector("#officeTransportSelect").addEventListener("change", event => {
      selectedTransportKey = event.target.value;
      render();
    });
  }

  window.UiExpediciones = { init, render, print: printSelectedTransport };
})();
