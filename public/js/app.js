(() => {
  "use strict";

  const today = new Date();
  const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const state = { fecha: localToday, filas: [], volatiles: [], view: "filtro" };
  let unsubscribe = null;
  let movingRow = null;
  let officeDetailRow = null;
  let deletingRow = null;
  let editingRow = null;
  const editAllocations = new Map();
  let editBreakdownUnknown = false;
  let editBreakdownLoading = false;
  let editRequest = 0;
  let deferredInstallPrompt = null;
  let authExpiryTimer = null;
  let workspaceInitialized = false;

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

  function setAuthError(message) {
    const error = document.querySelector("#authError");
    error.textContent = message;
    error.hidden = !message;
  }

  function setConnectionStatus(message, online) {
    const status = document.querySelector("#connectionStatus");
    status.textContent = message;
    status.classList.toggle("online", Boolean(online));
  }

  function populateMoveDestinations() {
    const habitual = ["Primera Frecuencia", "Segunda frecuencia", "Carvajal"];
    const volatile = state.volatiles.map(item => window.AppStore.titleCase(item.nombre));
    const usedVolatile = [...new Set(
      state.filas.filter(row => row.esVolatil).map(row => window.AppStore.titleCase(row.transporte))
    )];
    const destinations = [...new Set([...habitual, ...volatile, ...usedVolatile])]
      .filter(nombre => movingRow ? nombre !== movingRow.transporte : true);
    const selector = document.querySelector("#moveDestination");
    selector.replaceChildren(...destinations.map(nombre => {
      const option = document.createElement("option");
      option.value = nombre;
      option.textContent = nombre;
      return option;
    }));
  }

  function openMoveDialog(row) {
    if (!row) return;
    movingRow = row;
    document.querySelector("#moveDialogClient").textContent =
      `Cliente: ${window.AppStore.titleCase(row.cliente)} · ${row.pales || 0} palés, ${row.bultos || 0} bultos, ${row.cajas || 0} cajas`;
    populateMoveDestinations();
    document.querySelector("#moveDialog").hidden = false;
  }

  function openOfficeDetailDialog(row) {
    if (!row) return;
    officeDetailRow = row;
    document.querySelector("#officeDetailTitle").textContent = window.AppStore.titleCase(row.cliente);
    document.querySelector("#officeDetailTransport").textContent = window.AppStore.titleCase(row.transporte);
    document.querySelector("#officeDetailDialog").hidden = false;
    window.UiHistory.showHistory(document.querySelector("#officeDetailHistory"), row);
  }

  function closeOfficeDetailDialog() {
    document.querySelector("#officeDetailDialog").hidden = true;
    officeDetailRow = null;
  }

  function editOfficeDetail() {
    const row = officeDetailRow;
    closeOfficeDetailDialog();
    openEditDialog(row);
  }

  function moveOfficeDetail() {
    const row = officeDetailRow;
    closeOfficeDetailDialog();
    openMoveDialog(row);
  }

  function openDeleteDialog(row) {
    if (!row) return;
    deletingRow = row;
    document.querySelector("#deleteDialogMessage").textContent =
      `Se eliminará la carga de ${row.cliente} en ${row.transporte} (${row.pales || 0} palés, ${row.bultos || 0} bultos y ${row.cajas || 0} cajas).`;
    document.querySelector("#deleteDialog").hidden = false;
    document.querySelector("#cancelDeleteButton").focus();
  }

  async function openEditDialog(row) {
    if (!row) return;
    const request = ++editRequest;
    editingRow = row;
    editAllocations.clear();
    const totalPresentations = (row.pales || 0) + (row.bultos || 0);
    const storedPresentations = Array.isArray(row.presentaciones) ? row.presentaciones : [];
    const expectedKeys = new Set([
      ...Array.from({ length: row.pales || 0 }, (_, index) => `pale-${index + 1}`),
      ...Array.from({ length: row.bultos || 0 }, (_, index) => `bulto-${index + 1}`)
    ]);
    const storedKeys = storedPresentations.map(item => `${item.tipo}-${item.numero}`);
    const hasCompleteBreakdown = storedPresentations.length === totalPresentations &&
      storedPresentations.every(item => Number.isInteger(Number(item.cajas)) && Number(item.cajas) >= 0) &&
      new Set(storedKeys).size === storedKeys.length &&
      storedKeys.every(key => expectedKeys.has(key)) &&
      expectedKeys.size === storedKeys.length &&
      storedPresentations.reduce((total, item) => total + Number(item.cajas), 0) === (row.cajas || 0);
    editBreakdownUnknown = totalPresentations > 1 && !hasCompleteBreakdown;
    editBreakdownLoading = totalPresentations > 1 && !hasCompleteBreakdown;
    if (hasCompleteBreakdown) {
      storedPresentations.forEach(item => editAllocations.set(`${item.tipo}-${item.numero}`, item.cajas));
    } else if (totalPresentations === 1) {
      const type = row.pales ? "pale" : "bulto";
      editAllocations.set(`${type}-1`, row.cajas || 0);
    }
    document.querySelector("#editClient").value = window.AppStore.titleCase(row.cliente || "");
    document.querySelector("#editPales").value = row.pales || 0;
    document.querySelector("#editBultos").value = row.bultos || 0;
    document.querySelector("#editCajas").value = row.cajas || 0;
    setEditBreakdownLoading(editBreakdownLoading);
    renderEditPresentationBreakdown();
    document.querySelector("#editDialog").hidden = false;
    document.querySelector("#editClient").focus();
    if (!editBreakdownLoading) return;

    try {
      const currentPresentations = await window.AppStore.getCurrentPresentations(row);
      if (request !== editRequest) return;
      if (currentPresentations) {
        currentPresentations.forEach(item =>
          editAllocations.set(`${item.tipo}-${item.numero}`, item.cajas)
        );
        editBreakdownUnknown = false;
      }
    } catch (error) {
      if (request !== editRequest) return;
      console.error("No se pudo recuperar el desglose actual:", error);
      showToast("No se pudo recuperar el desglose actual. Comprueba las cantidades antes de corregir.");
    } finally {
      if (request === editRequest) {
        editBreakdownLoading = false;
        setEditBreakdownLoading(false);
        renderEditPresentationBreakdown();
      }
    }
  }

  function setEditBreakdownLoading(loading) {
    document.querySelector("#editPales").disabled = loading;
    document.querySelector("#editBultos").disabled = loading;
    document.querySelector('#editForm button[type="submit"]').disabled = loading;
  }

  function closeEditDialog() {
    editRequest += 1;
    editBreakdownLoading = false;
    document.querySelector("#editDialog").hidden = true;
    document.querySelector("#editPales").disabled = false;
    document.querySelector("#editBultos").disabled = false;
    document.querySelector('#editForm button[type="submit"]').disabled = false;
    editingRow = null;
    editAllocations.clear();
  }

  function renderEditPresentationBreakdown() {
    const pales = Number(document.querySelector("#editPales").value) || 0;
    const bultos = Number(document.querySelector("#editBultos").value) || 0;
    const presentations = [
      ...Array.from({ length: pales }, (_, index) => ({ tipo: "pale", numero: index + 1 })),
      ...Array.from({ length: bultos }, (_, index) => ({ tipo: "bulto", numero: index + 1 }))
    ];
    const breakdown = document.querySelector("#editPresentationBreakdown");
    const boxesInput = document.querySelector("#editCajas");
    if (presentations.length <= 1) {
      breakdown.hidden = true;
      breakdown.innerHTML = "";
      boxesInput.readOnly = false;
      boxesInput.required = true;
      const only = presentations[0];
      if (only && editAllocations.has(`${only.tipo}-1`)) {
        boxesInput.value = editAllocations.get(`${only.tipo}-1`);
      }
      return;
    }

    boxesInput.readOnly = true;
    boxesInput.required = false;
    breakdown.hidden = false;
    if (editBreakdownLoading) {
      breakdown.innerHTML = `
        <div class="presentation-heading">
          <strong>Cajas por presentación</strong>
          <span>Recuperando cantidades actuales…</span>
        </div>
        <p class="dialog-help">Total actual: ${Number(editingRow?.cajas) || 0} cajas.</p>
      `;
      return;
    }
    breakdown.innerHTML = `
      <div class="presentation-heading">
        <strong>Cajas por presentación</strong>
        <span id="editPresentationTotal">Completa el desglose</span>
      </div>
      ${editBreakdownUnknown
        ? '<p class="edit-breakdown-warning">Este registro no conserva un desglose fiable. Introduce las cajas actuales de cada unidad.</p>'
        : ""}
      <div class="presentation-grid">
        ${presentations.map(item => {
          const key = `${item.tipo}-${item.numero}`;
          const label = `${item.tipo === "bulto" ? "Bulto" : "Palé"} ${item.numero}`;
          const storedValue = editAllocations.get(key);
          const value = Number.isInteger(Number(storedValue)) && Number(storedValue) >= 0
            ? Number(storedValue)
            : "";
          return `<div class="presentation-edit-item">
            <label class="presentation-input" for="edit-boxes-${key}">
              <span>${label}</span>
              <input id="edit-boxes-${key}" type="number" min="0" step="1" inputmode="numeric"
                data-edit-presentation="${key}" value="${value}" required>
            </label>
            ${presentations.length > 1
              ? `<button class="remove-presentation-button" type="button" data-remove-edit-presentation="${key}"
                  aria-label="Eliminar ${label}" title="Eliminar ${label}">×</button>`
              : ""}
          </div>`;
        }).join("")}
      </div>
    `;
    breakdown.querySelectorAll("[data-edit-presentation]").forEach(input => {
      input.addEventListener("input", event => {
        const key = event.currentTarget.dataset.editPresentation;
        if (event.currentTarget.value === "") editAllocations.delete(key);
        else editAllocations.set(key, event.currentTarget.valueAsNumber);
        updateEditPresentationTotal(presentations);
      });
    });
    breakdown.querySelectorAll("[data-remove-edit-presentation]").forEach(button => {
      button.addEventListener("click", () => {
        const [type, number] = button.dataset.removeEditPresentation.split("-");
        removeEditPresentation(type, Number(number));
      });
    });
    updateEditPresentationTotal(presentations);
  }

  function removeEditPresentation(type, number) {
    const countInput = document.querySelector(type === "pale" ? "#editPales" : "#editBultos");
    const count = Number(countInput.value) || 0;
    if (count <= 0 || number < 1 || number > count) return;
    for (let current = number; current < count; current++) {
      const sourceKey = `${type}-${current + 1}`;
      const targetKey = `${type}-${current}`;
      if (editAllocations.has(sourceKey)) editAllocations.set(targetKey, editAllocations.get(sourceKey));
      else editAllocations.delete(targetKey);
    }
    editAllocations.delete(`${type}-${count}`);
    countInput.value = count - 1;
    renderEditPresentationBreakdown();
  }

  function updateEditPresentationTotal(presentations) {
    const total = document.querySelector("#editPresentationTotal");
    if (!total) return;
    const keys = presentations.map(item => `${item.tipo}-${item.numero}`);
    const complete = keys.every(key =>
      editAllocations.has(key) &&
      Number.isInteger(Number(editAllocations.get(key))) &&
      Number(editAllocations.get(key)) >= 0
    );
    if (!complete) {
      const currentTotal = Number(editingRow?.cajas) || 0;
      total.textContent = `Total actual: ${currentTotal} cajas · completa las unidades`;
      return;
    }
    const sum = keys.reduce((amount, key) => amount + Number(editAllocations.get(key)), 0);
    total.textContent = `Total: ${sum} cajas`;
    document.querySelector("#editCajas").value = sum;
  }

  function getEditPresentations(pales, bultos, cajas) {
    if (pales + bultos <= 1) {
      if (!pales && !bultos) return [];
      return [{ tipo: pales ? "pale" : "bulto", numero: 1, cajas }];
    }
    return [
      ...Array.from({ length: pales }, (_, index) => ({
        tipo: "pale",
        numero: index + 1,
        cajas: Number(editAllocations.get(`pale-${index + 1}`))
      })),
      ...Array.from({ length: bultos }, (_, index) => ({
        tipo: "bulto",
        numero: index + 1,
        cajas: Number(editAllocations.get(`bulto-${index + 1}`))
      }))
    ];
  }

  async function saveEdit(event) {
    event.preventDefault();
    if (!editingRow) return;
    try {
      const pales = document.querySelector("#editPales").valueAsNumber;
      const bultos = document.querySelector("#editBultos").valueAsNumber;
      const cajas = document.querySelector("#editCajas").valueAsNumber;
      await window.AppStore.updateRecord(editingRow, {
        cliente: document.querySelector("#editClient").value,
        pales,
        bultos,
        cajas,
        presentaciones: getEditPresentations(pales, bultos, cajas)
      });
      document.querySelector("#editDialog").hidden = true;
      closeEditDialog();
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
    const fecha = state.fecha;
    try {
      const transport = await window.AppStore.createVolatile(fecha, nombre);
      window.UiFiltro.selectCreatedTransport(transport, fecha);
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
    setConnectionStatus("Conectando con Firestore...", false);
    unsubscribe = window.AppStore.subscribe(state.fecha, snapshot => {
      state.filas = snapshot.filas;
      state.volatiles = snapshot.volatiles;
      setConnectionStatus("Sincronizado en tiempo real", true);
      window.UiFiltro.renderTransportSelector();
      window.UiFiltro.renderCapture();
      window.UiFiltro.renderRows();
      window.UiFiltro.renderSuggestions();
      window.UiExpediciones.render();
    });
  }

  function initWorkspace() {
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
    document.querySelector("#closeOfficeDetailButton").addEventListener("click", closeOfficeDetailDialog);
    document.querySelector("#officeDetailEditButton").addEventListener("click", editOfficeDetail);
    document.querySelector("#officeDetailMoveButton").addEventListener("click", moveOfficeDetail);
    document.querySelector("#officeDetailDialog").addEventListener("click", event => {
      if (event.target.id === "officeDetailDialog") closeOfficeDetailDialog();
    });
    document.querySelector("#cancelDeleteButton").addEventListener("click", () => {
      document.querySelector("#deleteDialog").hidden = true;
      deletingRow = null;
    });
    document.querySelector("#confirmDeleteButton").addEventListener("click", confirmDelete);
    document.querySelector("#editForm").addEventListener("submit", saveEdit);
    ["#editPales", "#editBultos"].forEach(selector => {
      document.querySelector(selector).addEventListener("input", renderEditPresentationBreakdown);
    });
    document.querySelector("#editClient").addEventListener("blur", event => {
      event.target.value = window.AppStore.titleCase(event.target.value);
    });
    document.querySelector("#cancelEditButton").addEventListener("click", () => {
      closeEditDialog();
    });
    document.querySelector("#editDialog").addEventListener("click", event => {
      if (event.target.id === "editDialog") {
        closeEditDialog();
      }
    });
    document.addEventListener("keydown", event => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "p" &&
        !document.querySelector("#appShell").hidden
      ) {
        event.preventDefault();
        window.UiExpediciones.print();
        return;
      }
      if (event.key !== "Escape") return;
      if (!document.querySelector("#deleteDialog").hidden) {
        document.querySelector("#deleteDialog").hidden = true;
        deletingRow = null;
      }
      if (!document.querySelector("#moveDialog").hidden) {
        document.querySelector("#moveDialog").hidden = true;
        movingRow = null;
      }
      if (!document.querySelector("#officeDetailDialog").hidden) closeOfficeDetailDialog();
      if (!document.querySelector("#editDialog").hidden) {
        closeEditDialog();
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

  async function handleAuthState(user) {
    clearTimeout(authExpiryTimer);
    if (!user) {
      if (unsubscribe) unsubscribe();
      unsubscribe = null;
      state.filas = [];
      state.volatiles = [];
      document.querySelector("#appShell").hidden = true;
      document.querySelector("#authGate").hidden = false;
      document.querySelector("#signOutButton").hidden = true;
      return;
    }

    try {
      const email = String(user.email || "").toLowerCase();
      if (email !== String(window.AppConfig.adminEmail || "").toLowerCase()) {
        setAuthError("Esta cuenta no está autorizada para acceder.");
        await window.AppConfig.auth.signOut();
        return;
      }

      const token = await user.getIdTokenResult();
      const authenticatedAt = Number(token.claims.auth_time) * 1000;
      const remainingSession = authenticatedAt + 6 * 60 * 60 * 1000 - Date.now();
      if (!Number.isFinite(authenticatedAt) || remainingSession <= 0) {
        setAuthError("La sesión ha caducado. Inicia sesión de nuevo.");
        await window.AppConfig.auth.signOut();
        return;
      }

      authExpiryTimer = setTimeout(() => {
        setAuthError("La sesión ha caducado. Inicia sesión de nuevo.");
        window.AppConfig.auth.signOut().catch(error =>
          console.error("No se pudo cerrar la sesión caducada:", error)
        );
      }, remainingSession);

      setAuthError("");
      document.querySelector("#authGate").hidden = true;
      document.querySelector("#appShell").hidden = false;
      document.querySelector("#signOutButton").hidden = false;
      if (!workspaceInitialized) {
        initWorkspace();
        workspaceInitialized = true;
      }
      subscribeToDate();
    } catch (error) {
      console.error("No se pudo validar la sesión:", error);
      setAuthError("No se pudo comprobar la sesión. Comprueba tu conexión e inténtalo de nuevo.");
      await window.AppConfig.auth.signOut();
    }
  }

  function authErrorMessage(error) {
    if (["auth/invalid-credential", "auth/user-not-found", "auth/wrong-password"].includes(error.code)) {
      return "Correo o contraseña incorrectos.";
    }
    if (error.code === "auth/too-many-requests") {
      return "Demasiados intentos. Espera un momento y vuelve a probar.";
    }
    if (error.code === "auth/network-request-failed") {
      return "No hay conexión con Firebase. Comprueba Internet e inténtalo de nuevo.";
    }
    if (error.code === "auth/operation-not-allowed") {
      return "Falta habilitar el acceso por correo y contraseña en Firebase Authentication.";
    }
    return "No se pudo iniciar sesión. Revisa la configuración de Firebase.";
  }

  function init() {
    const auth = window.AppConfig.auth;
    const loginForm = document.querySelector("#loginForm");
    const loginButton = document.querySelector("#loginButton");
    const loginPassword = document.querySelector("#loginPassword");
    const togglePasswordButton = document.querySelector("#togglePasswordButton");
    const setPasswordVisible = visible => {
      loginPassword.type = visible ? "text" : "password";
      togglePasswordButton.textContent = visible ? "Ocultar" : "Mostrar";
      togglePasswordButton.setAttribute("aria-label", visible ? "Ocultar contraseña" : "Mostrar contraseña");
      togglePasswordButton.setAttribute("aria-pressed", String(visible));
    };
    togglePasswordButton.addEventListener("click", () => {
      setPasswordVisible(loginPassword.type === "password");
    });

    if (!auth) {
      setAuthError("No se pudo conectar con Firebase. Recarga la página o revisa la configuración.");
      loginButton.disabled = true;
      return;
    }

    loginForm.addEventListener("submit", async event => {
      event.preventDefault();
      loginButton.disabled = true;
      loginButton.textContent = "Comprobando...";
      setAuthError("");
      try {
        await auth.signInWithEmailAndPassword(
          document.querySelector("#loginEmail").value.trim(),
          loginPassword.value
        );
        loginPassword.value = "";
        setPasswordVisible(false);
      } catch (error) {
        console.error("Error de inicio de sesión:", error);
        setAuthError(authErrorMessage(error));
      } finally {
        loginButton.disabled = false;
        loginButton.textContent = "Iniciar sesión";
      }
    });

    document.querySelector("#signOutButton").addEventListener("click", async () => {
      try {
        await auth.signOut();
        setAuthError("");
      } catch (error) {
        console.error("No se pudo cerrar la sesión:", error);
        showToast("No se pudo cerrar la sesión");
      }
    });

    auth.setPersistence(window.firebase.auth.Auth.Persistence.LOCAL)
      .then(() => auth.onAuthStateChanged(handleAuthState))
      .catch(error => {
        console.error("No se pudo configurar la sesión:", error);
        setAuthError("No se pudo iniciar el sistema de acceso de Firebase.");
        loginButton.disabled = true;
      });
  }

  window.App = {
    getState,
    showToast,
    openMoveDialog,
    openOfficeDetailDialog,
    openDeleteDialog,
    openEditDialog,
    setConnectionStatus
  };

  document.addEventListener("DOMContentLoaded", init);
})();
