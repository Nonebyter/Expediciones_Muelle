(() => {
  "use strict";

  const today = new Date();
  const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const state = { fecha: localToday, filas: [], volatiles: [], view: "filtro" };
  let unsubscribe = null;
  let movingRow = null;
  let deletingRow = null;
  let editingRow = null;
  let deferredInstallPrompt = null;

  function getState() {
    return state;
  }

  function showToast(message) {
    const toast = document.querySelector("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove("show"), 2800);
  }

  function populateMoveDestinations() {
    const habitual = ["Primera Frecuencia", "Segunda frecuencia", "Carvajal"];
    const volatile = state.volatiles.map(item => item.nombre);
    const usedVolatile = [...new Set(
      state.filas.filter(row => row.esVolatil).map(row => row.transporte)
    )];
    const destinations = [...new Set([...habitual, ...volatile, ...usedVolatile])]
      .filter(nombre => movingRow ? nombre !== movingRow.transporte : true);
    document.querySelector("#moveDestination").innerHTML =
      destinations.map(nombre => `<option value="${nombre}">${nombre}</option>`).join("");
  }

  function openMoveDialog(row) {
    if (!row) return;
    movingRow = row;
    document.querySelector("#moveDialogClient").textContent =
      `Cliente: ${row.cliente} · ${row.pales || 0} palés, ${row.bultos || 0} bultos, ${row.cajas || 0} cajas`;
    populateMoveDestinations();
    document.querySelector("#moveDialog").hidden = false;
  }

  function openDeleteDialog(row) {
    if (!row) return;
    deletingRow = row;
    document.querySelector("#deleteDialogMessage").textContent =
      `Se eliminará la carga de ${row.cliente} en ${row.transporte} (${row.pales || 0} palés, ${row.bultos || 0} bultos y ${row.cajas || 0} cajas).`;
    document.querySelector("#deleteDialog").hidden = false;
    document.querySelector("#cancelDeleteButton").focus();
  }

  function openEditDialog(row) {
    if (!row) return;
    editingRow = row;
    document.querySelector("#editClient").value = row.cliente || "";
    document.querySelector("#editPales").value = row.pales || 0;
    document.querySelector("#editBultos").value = row.bultos || 0;
    document.querySelector("#editCajas").value = row.cajas || 0;
    document.querySelector("#editDialog").hidden = false;
    document.querySelector("#editClient").focus();
  }

  async function saveEdit(event) {
    event.preventDefault();
    if (!editingRow) return;
    try {
      await window.AppStore.updateRecord(editingRow, {
        cliente: document.querySelector("#editClient").value,
        pales: document.querySelector("#editPales").valueAsNumber,
        bultos: document.querySelector("#editBultos").valueAsNumber,
        cajas: document.querySelector("#editCajas").valueAsNumber
      });
      document.querySelector("#editDialog").hidden = true;
      editingRow = null;
      showToast("Cambios guardados");
    } catch (error) {
      showToast(error.message || "No se pudo editar el registro");
    }
  }

  async function confirmDelete() {
    if (!deletingRow) return;
    try {
      await window.AppStore.deleteRecord(deletingRow);
      document.querySelector("#deleteDialog").hidden = true;
      deletingRow = null;
      showToast("Registro eliminado");
    } catch (error) {
      showToast(error.message || "No se pudo eliminar");
    }
  }

  async function confirmMove() {
    if (!movingRow) return;
    const destination = document.querySelector("#moveDestination").value;
    try {
      await window.AppStore.moveRecord(movingRow, destination);
      document.querySelector("#moveDialog").hidden = true;
      movingRow = null;
      showToast("Carga movida correctamente");
    } catch (error) {
      showToast(error.message || "No se pudo mover");
    }
  }

  async function createVolatile() {
    const nombre = window.prompt("Nombre del transporte extraordinario:");
    if (!nombre) return;
    try {
      await window.AppStore.createVolatile(state.fecha, nombre);
      showToast("Orden de carga creada");
    } catch (error) {
      showToast(error.message || "No se pudo crear");
    }
  }

  function switchView(view) {
    state.view = view;
    document.querySelectorAll(".view").forEach(section => section.classList.remove("active"));
    document.querySelectorAll(".view-button").forEach(button => button.classList.remove("active"));
    document.querySelector(view === "filtro" ? "#filtroView" : "#expedicionesView").classList.add("active");
    document.querySelector(`[data-view="${view}"]`).classList.add("active");
  }

  function subscribeToDate() {
    if (unsubscribe) unsubscribe();
    unsubscribe = window.AppStore.subscribe(state.fecha, snapshot => {
      state.filas = snapshot.filas;
      state.volatiles = snapshot.volatiles;
      window.UiFiltro.renderTransportSelector();
      window.UiFiltro.renderCapture();
      window.UiFiltro.renderRows();
      window.UiFiltro.renderSuggestions();
      window.UiExpediciones.render();
    });
  }

  function init() {
    const dateInput = document.querySelector("#fechaOperativa");
    dateInput.value = state.fecha;
    dateInput.addEventListener("change", () => {
      if (!dateInput.value) return;
      state.fecha = dateInput.value;
      subscribeToDate();
    });

    document.querySelectorAll(".view-button").forEach(button => {
      button.addEventListener("click", () => switchView(button.dataset.view));
    });
    document.querySelector("#createVolatileButton").addEventListener("click", createVolatile);
    document.querySelector("#cancelMoveButton").addEventListener("click", () => {
      document.querySelector("#moveDialog").hidden = true;
      movingRow = null;
    });
    document.querySelector("#confirmMoveButton").addEventListener("click", confirmMove);
    document.querySelector("#cancelDeleteButton").addEventListener("click", () => {
      document.querySelector("#deleteDialog").hidden = true;
      deletingRow = null;
    });
    document.querySelector("#confirmDeleteButton").addEventListener("click", confirmDelete);
    document.querySelector("#editForm").addEventListener("submit", saveEdit);
    document.querySelector("#cancelEditButton").addEventListener("click", () => {
      document.querySelector("#editDialog").hidden = true;
      editingRow = null;
    });
    document.querySelector("#editDialog").addEventListener("click", event => {
      if (event.target.id === "editDialog") {
        event.currentTarget.hidden = true;
        editingRow = null;
      }
    });
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      if (!document.querySelector("#deleteDialog").hidden) {
        document.querySelector("#deleteDialog").hidden = true;
        deletingRow = null;
      }
      if (!document.querySelector("#moveDialog").hidden) {
        document.querySelector("#moveDialog").hidden = true;
        movingRow = null;
      }
      if (!document.querySelector("#editDialog").hidden) {
        document.querySelector("#editDialog").hidden = true;
        editingRow = null;
      }
    });
    document.querySelector("#deleteDialog").addEventListener("click", event => {
      if (event.target.id === "deleteDialog") {
        event.currentTarget.hidden = true;
        deletingRow = null;
      }
    });
    document.querySelector("#moveDialog").addEventListener("click", event => {
      if (event.target.id === "moveDialog") {
        event.currentTarget.hidden = true;
        movingRow = null;
      }
    });

    window.UiFiltro.init();
    window.UiExpediciones.init();
    const status = document.querySelector("#connectionStatus");
    status.textContent = window.AppConfig.status;
    status.classList.toggle("online", window.AppConfig.useFirebase);
    subscribeToDate();

    window.addEventListener("beforeinstallprompt", event => {
      event.preventDefault();
      deferredInstallPrompt = event;
      document.querySelector("#installButton").hidden = false;
    });
    document.querySelector("#installButton").addEventListener("click", async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      document.querySelector("#installButton").hidden = true;
    });

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(error =>
        console.warn("No se pudo registrar el Service Worker", error)
      );
    }
  }

  window.App = {
    getState,
    showToast,
    openMoveDialog,
    openDeleteDialog,
    openEditDialog
  };

  document.addEventListener("DOMContentLoaded", init);
})();
