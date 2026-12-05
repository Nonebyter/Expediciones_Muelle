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

  function openEditDialog(row) {
    if (!row) return;
    editingRow = row;
    document.querySelector("#editClient").value = window.AppStore.titleCase(row.cliente || "");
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
    document.querySelector("#editClient").addEventListener("blur", event => {
      event.target.value = window.AppStore.titleCase(event.target.value);
    });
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
          document.querySelector("#loginPassword").value
        );
        document.querySelector("#loginPassword").value = "";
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
