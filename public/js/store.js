(() => {
  "use strict";

  const DB_KEY = "expediciones-muelle-v1";
  const db = window.AppConfig.db;
  const bc = "BroadcastChannel" in window ? new BroadcastChannel("expediciones-muelle") : null;
  const localSubscribers = new Set();

  const normalize = value =>
    String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .replace(/\s+/g, " ")
      .toUpperCase();

  const documentKey = (fecha, transporte, clienteKey) =>
    [fecha, normalize(transporte), clienteKey].map(part => encodeURIComponent(part)).join("__");

  function reportFirestoreError(error, operation) {
    console.error(`Error de Firestore (${operation}):`, error);
    if (window.App && typeof window.App.setConnectionStatus === "function") {
      window.App.setConnectionStatus("Error de sincronización", false);
    }
    if (window.App && typeof window.App.showToast === "function") {
      window.App.showToast("Firebase rechazó o no pudo completar la operación.");
    }
  }

  function readLocal() {
    try {
      return JSON.parse(localStorage.getItem(DB_KEY)) || { filas: {}, volatiles: {} };
    } catch {
      return { filas: {}, volatiles: {} };
    }
  }

  function writeLocal(data) {
    localStorage.setItem(DB_KEY, JSON.stringify(data));
  }

  function notify() {
    localSubscribers.forEach(subscriber => subscriber());
    if (bc) bc.postMessage({ changed: true });
  }

  async function saveRecord(record) {
    const clienteKey = normalize(record.cliente);
    if (!record.fechaOperativa || !record.transporte || !clienteKey) throw new Error("Faltan datos obligatorios.");
    const values = ["pales", "bultos", "cajas"].map(key => Math.max(0, Number(record[key]) || 0));
    if (!values.some(value => value > 0)) throw new Error("Introduzca al menos una cantidad.");

    if (db) {
      const ref = db.collection("cargas").doc(documentKey(record.fechaOperativa, record.transporte, clienteKey));
      await db.runTransaction(async transaction => {
        const snap = await transaction.get(ref);
        const existing = snap.exists ? snap.data() : null;
        transaction.set(ref, {
          fechaOperativa: record.fechaOperativa,
          transporte: record.transporte,
          esVolatil: Boolean(record.esVolatil),
          cliente: existing ? existing.cliente : record.cliente.trim(),
          clienteKey,
          pales: (existing?.pales || 0) + values[0],
          bultos: (existing?.bultos || 0) + values[1],
          cajas: (existing?.cajas || 0) + values[2],
          ratificado: false,
          origenMovimiento: existing?.origenMovimiento || null,
          actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
      });
      return;
    }

    const data = readLocal();
    const key = documentKey(record.fechaOperativa, record.transporte, clienteKey);
    const existing = data.filas[key];
    data.filas[key] = {
      id: key,
      fechaOperativa: record.fechaOperativa,
      transporte: record.transporte,
      esVolatil: Boolean(record.esVolatil),
      cliente: existing ? existing.cliente : record.cliente.trim(),
      clienteKey,
      pales: (existing?.pales || 0) + values[0],
      bultos: (existing?.bultos || 0) + values[1],
      cajas: (existing?.cajas || 0) + values[2],
      ratificado: false,
      origenMovimiento: existing?.origenMovimiento || null,
      actualizadoEn: new Date().toISOString()
    };
    writeLocal(data);
    notify();
  }

  async function updateRecord(row, changes) {
    if (!row || !row.id) throw new Error("No se encontró el registro que se quiere editar.");
    const cliente = String(changes.cliente || "").trim();
    const clienteKey = normalize(cliente);
    if (!clienteKey) throw new Error("El nombre del cliente es obligatorio.");
    const values = ["pales", "bultos", "cajas"].map(key => Number(changes[key]));
    if (values.some(value => !Number.isInteger(value) || value < 0)) {
      throw new Error("Las cantidades deben ser números enteros iguales o mayores que cero.");
    }
    if (!values.some(value => value > 0)) throw new Error("Debe quedar al menos una cantidad mayor que cero.");

    if (db) {
      const sourceRef = db.collection("cargas").doc(row.id);
      const destinationRef = db.collection("cargas").doc(
        documentKey(row.fechaOperativa, row.transporte, clienteKey)
      );
      await db.runTransaction(async transaction => {
        const sourceSnap = await transaction.get(sourceRef);
        if (!sourceSnap.exists) throw new Error("Este registro ya no existe.");
        const source = sourceSnap.data();
        const updated = {
          ...source,
          cliente,
          clienteKey,
          pales: values[0],
          bultos: values[1],
          cajas: values[2],
          ratificado: false,
          actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
        };

        if (sourceRef.id === destinationRef.id) {
          transaction.set(sourceRef, updated, { merge: true });
          return;
        }

        const destinationSnap = await transaction.get(destinationRef);
        if (destinationSnap.exists) {
          const target = destinationSnap.data();
          transaction.set(destinationRef, {
            ...target,
            pales: (target.pales || 0) + values[0],
            bultos: (target.bultos || 0) + values[1],
            cajas: (target.cajas || 0) + values[2],
            ratificado: false,
            actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
          });
        } else {
          transaction.set(destinationRef, { ...updated, id: destinationRef.id });
        }
        transaction.delete(sourceRef);
      });
      return;
    }

    const data = readLocal();
    const source = data.filas[row.id];
    if (!source) throw new Error("Este registro ya no existe.");
    const destinationKey = documentKey(row.fechaOperativa, row.transporte, clienteKey);
    const target = data.filas[destinationKey];
    if (destinationKey !== row.id && target) {
      target.pales += values[0];
      target.bultos += values[1];
      target.cajas += values[2];
      target.ratificado = false;
      target.actualizadoEn = new Date().toISOString();
      delete data.filas[row.id];
    } else {
      if (destinationKey !== row.id) delete data.filas[row.id];
      data.filas[destinationKey] = {
        ...source,
        id: destinationKey,
        cliente,
        clienteKey,
        pales: values[0],
        bultos: values[1],
        cajas: values[2],
        ratificado: false,
        actualizadoEn: new Date().toISOString()
      };
    }
    writeLocal(data);
    notify();
  }

  async function moveRecord(row, destination) {
    if (!row || !destination || row.transporte === destination) return;

    if (db) {
      const sourceRef = db.collection("cargas").doc(row.id);
      const destinationRef = db.collection("cargas").doc(
        documentKey(row.fechaOperativa, destination, row.clienteKey)
      );
      await db.runTransaction(async transaction => {
        const sourceSnap = await transaction.get(sourceRef);
        const source = sourceSnap.exists ? sourceSnap.data() : row;
        const destinationSnap = await transaction.get(destinationRef);
        if (destinationSnap.exists) {
          const target = destinationSnap.data();
          transaction.set(destinationRef, {
            ...target,
            pales: (target.pales || 0) + (source.pales || 0),
            bultos: (target.bultos || 0) + (source.bultos || 0),
            cajas: (target.cajas || 0) + (source.cajas || 0),
            ratificado: false,
            origenMovimiento: source.transporte,
            actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
          });
          transaction.delete(sourceRef);
        } else {
          transaction.set(destinationRef, {
            ...source,
            id: destinationRef.id,
            transporte: destination,
            ratificado: false,
            origenMovimiento: source.transporte,
            actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
          });
          transaction.delete(sourceRef);
        }
      });
      return;
    }

    const data = readLocal();
    const source = data.filas[row.id];
    const destinationKey = documentKey(row.fechaOperativa, destination, row.clienteKey);
    const target = data.filas[destinationKey];
    if (target) {
      target.pales += source.pales;
      target.bultos += source.bultos;
      target.cajas += source.cajas;
      target.ratificado = false;
      target.origenMovimiento = source.transporte;
      target.actualizadoEn = new Date().toISOString();
    } else {
      data.filas[destinationKey] = {
        ...source,
        id: destinationKey,
        transporte: destination,
        ratificado: false,
        origenMovimiento: source.transporte,
        actualizadoEn: new Date().toISOString()
      };
    }
    delete data.filas[row.id];
    writeLocal(data);
    notify();
  }

  async function toggleRatificacion(row) {
    if (db) {
      const ref = db.collection("cargas").doc(row.id);
      await db.runTransaction(async transaction => {
        const snap = await transaction.get(ref);
        if (!snap.exists) return;
        transaction.update(ref, {
          ratificado: !Boolean(snap.data().ratificado),
          actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      return;
    }
    const data = readLocal();
    if (data.filas[row.id]) {
      data.filas[row.id].ratificado = !Boolean(data.filas[row.id].ratificado);
      data.filas[row.id].actualizadoEn = new Date().toISOString();
      writeLocal(data);
      notify();
    }
  }

  async function deleteRecord(row) {
    if (!row || !row.id) throw new Error("No se encontró el registro que se quiere eliminar.");
    if (db) {
      await db.collection("cargas").doc(row.id).delete();
      return;
    }

    const data = readLocal();
    if (!data.filas[row.id]) return;
    delete data.filas[row.id];
    writeLocal(data);
    notify();
  }

  async function createVolatile(fecha, nombre) {
    const transporte = nombre.trim().replace(/\s+/g, " ");
    if (!transporte) throw new Error("Introduzca el nombre del transporte.");
    const key = normalize(transporte);
    if (db) {
      await db.collection("transportesVolatiles").doc(`${fecha}__${encodeURIComponent(key)}`).set({
        fechaOperativa: fecha,
        nombre: transporte,
        nombreKey: key,
        actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
      });
      return { nombre: transporte, key };
    }
    const data = readLocal();
    data.volatiles[`${fecha}__${key}`] = { fechaOperativa: fecha, nombre: transporte, nombreKey: key };
    writeLocal(data);
    notify();
    return { nombre: transporte, key };
  }

  function subscribe(fecha, onChange) {
    let unsubscribeFirestore = null;
    if (db) {
      const cargasQuery = db.collection("cargas").where("fechaOperativa", "==", fecha);
      const volatilesQuery = db.collection("transportesVolatiles").where("fechaOperativa", "==", fecha);
      let filas = [];
      let volatiles = [];
      const emit = () => onChange({ filas, volatiles });
      const unsubFilas = cargasQuery.onSnapshot(snap => {
        filas = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        emit();
      }, error => reportFirestoreError(error, "lectura de cargas"));
      const unsubVolatiles = volatilesQuery.onSnapshot(snap => {
        volatiles = snap.docs.map(doc => doc.data());
        emit();
      }, error => reportFirestoreError(error, "lectura de transportes"));
      unsubscribeFirestore = () => { unsubFilas(); unsubVolatiles(); };
    } else {
      const emit = () => {
        const data = readLocal();
        const filas = Object.values(data.filas).filter(row => row.fechaOperativa === fecha);
        const volatiles = Object.values(data.volatiles).filter(row => row.fechaOperativa === fecha);
        onChange({ filas, volatiles });
      };
      localSubscribers.add(emit);
      emit();
      if (bc) bc.addEventListener("message", emit);
      window.addEventListener("storage", emit);
      unsubscribeFirestore = () => {
        localSubscribers.delete(emit);
        if (bc) bc.removeEventListener("message", emit);
        window.removeEventListener("storage", emit);
      };
    }
    return unsubscribeFirestore;
  }

  window.AppStore = {
    normalize,
    saveRecord,
    updateRecord,
    moveRecord,
    toggleRatificacion,
    deleteRecord,
    createVolatile,
    subscribe
  };
})();
