(() => {
  "use strict";

  const canUseFirebase = () =>
    typeof window.firebase !== "undefined" &&
    typeof window.firebase.firestore === "function";

  let db = null;
  if (canUseFirebase()) {
    try {
      if (!window.firebase.apps.length) window.firebase.initializeApp(window.firebaseConfig || {});
      db = window.firebase.firestore();
    } catch (error) {
      console.warn("Firebase no disponible; usando almacenamiento local.", error);
    }
  }

  window.AppConfig = {
    db,
    useFirebase: Boolean(db),
    status: db ? "Conectado en tiempo real" : "Modo local · sin base remota"
  };
})();
