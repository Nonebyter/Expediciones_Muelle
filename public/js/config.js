(() => {
  "use strict";

  let db = null;
  let auth = null;
  let error = null;

  try {
    if (!window.firebaseConfig || !window.firebase) {
      throw new Error("No se pudo cargar la configuración de Firebase.");
    }
    if (!window.firebase.apps.length) window.firebase.initializeApp(window.firebaseConfig);
    db = window.firebase.firestore();
    auth = window.firebase.auth();
  } catch (initializationError) {
    error = initializationError;
    console.error("No se pudo inicializar Firebase:", initializationError);
  }

  window.AppConfig = {
    db,
    auth,
    error,
    adminEmail: window.adminEmail,
    useFirebase: Boolean(db),
    status: db && auth ? "Firebase disponible" : "Firebase no disponible"
  };
})();
