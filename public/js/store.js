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

  const titleCase = value =>
    String(value || "")
      .trim()
      .replace(/\s+/g, " ")
      .toLocaleLowerCase("es-ES")
      .replace(/(^|[\s'-])([\p{L}\p{N}])/gu, (match, separator, letter) =>
        separator + letter.toLocaleUpperCase("es-ES")
      );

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
      return JSON.parse(localStorage.getItem(DB_KEY)) || { filas: {}, volatiles: {}, historial: {} };
    } catch {
      return { filas: {}, volatiles: {}, historial: {} };
    }
  }

  function writeLocal(data) {
    if (!data.historial) data.historial = {};
    localStorage.setItem(DB_KEY, JSON.stringify(data));
  }

  function normalizePresentations(record, values) {
    const presentations = Array.isArray(record.presentaciones) ? record.presentaciones : [];
    if (values[0] + values[1] > 1 && presentations.length !== values[0] + values[1]) {
      throw new Error("Indique las cajas de cada palé y bulto.");
    }
    const normalized = presentations.map(item => ({
      tipo: item.tipo === "bulto" ? "bulto" : "pale",
      numero: Math.max(1, Number(item.numero) || 1),
      cajas: Number(item.cajas)
    }));
    if (normalized.length) {
      const pales = normalized.filter(item => item.tipo === "pale");
      const bultos = normalized.filter(item => item.tipo === "bulto");
      if (pales.length !== values[0] || bultos.length !== values[1]) {
        throw new Error("El desglose debe incluir cada palé y bulto registrado.");
      }
      if ([pales, bultos].some(group => new Set(group.map(item => item.numero)).size !== group.length)) {
        throw new Error("Cada presentación debe tener un número único.");
      }
      if ([pales, bultos].some(group =>
        group.some((item, index) => !group.some(candidate => candidate.numero === index + 1))
      )) {
        throw new Error("La numeración de las presentaciones debe ser consecutiva.");
      }
    }
    if (normalized.some(item =>
      !Number.isInteger(item.numero) || !Number.isInteger(item.cajas) || item.cajas < 0
    )) {
      throw new Error("Las cajas y el número de cada presentación deben ser enteros válidos.");
    }
    if (normalized.length && normalized.reduce((total, item) => total + item.cajas, 0) !== values[2]) {
      throw new Error("El total de cajas debe coincidir con el desglose por presentación.");
    }
    return normalized;
  }

  function reindexPresentations(presentations) {
    const indexes = { pale: 0, bulto: 0 };
    return presentations.map(item => ({
      ...item,
      numero: ++indexes[item.tipo]
    }));
  }

  function completePresentations(record, values) {
    if (!Array.isArray(record.presentaciones)) return null;
    try {
      const presentations = normalizePresentations(record, values);
      return presentations.length === values[0] + values[1] &&
        presentations.reduce((total, item) => total + item.cajas, 0) === values[2]
        ? presentations
        : null;
    } catch {
      return null;
    }
  }

  function historyIdsFor(row, id) {
    return [...new Set([...(row?.historialIds || []), row?.id || id])];
  }

  function nextLocalHistoryOrder(data) {
    data.secuenciaHistorial = (Number(data.secuenciaHistorial) || 0) + 1;
    return data.secuenciaHistorial;
  }

  function compareHistory(a, b) {
    const first = historyTimeParts(a.registradoEn);
    const second = historyTimeParts(b.registradoEn);
    if (first.seconds !== second.seconds) return second.seconds - first.seconds;
    if (first.nanoseconds !== second.nanoseconds) return second.nanoseconds - first.nanoseconds;
    return (Number(b.orden) || 0) - (Number(a.orden) || 0);
  }

  function historyTimeParts(value) {
    if (value && Number.isFinite(value.seconds)) {
      return { seconds: value.seconds, nanoseconds: Number(value.nanoseconds) || 0 };
    }
    const milliseconds = new Date(value).getTime();
    if (!Number.isFinite(milliseconds)) return { seconds: 0, nanoseconds: 0 };
    const seconds = Math.floor(milliseconds / 1000);
    return { seconds, nanoseconds: (milliseconds - seconds * 1000) * 1000000 };
  }

  function notify() {
    localSubscribers.forEach(subscriber => subscriber());
    if (bc) bc.postMessage({ changed: true });
  }

  async function saveRecord(record) {
    const cliente = titleCase(record.cliente);
    const transporte = titleCase(record.transporte);
    const clienteKey = normalize(cliente);
    if (!record.fechaOperativa || !transporte || !clienteKey) throw new Error("Faltan datos obligatorios.");
    const values = ["pales", "bultos", "cajas"].map(key => Number(record[key]) || 0);
    if (values.some(value => !Number.isInteger(value) || value < 0)) {
      throw new Error("Las cantidades deben ser números enteros iguales o mayores que cero.");
    }
    if (!values.some(value => value > 0)) throw new Error("Introduzca al menos una cantidad.");
    const presentaciones = normalizePresentations(record, values);

    if (db) {
      const ref = db.collection("cargas").doc(documentKey(record.fechaOperativa, transporte, clienteKey));
      const historyRef = db.collection("apuntes").doc();
      const orden = Date.now();
      await db.runTransaction(async transaction => {
        const snap = await transaction.get(ref);
        const existing = snap.exists ? snap.data() : null;
        const historialIds = historyIdsFor(existing, ref.id);
        const historialId = historialIds[0];
        const existingPresentations = existing
          ? completePresentations(existing, [existing.pales || 0, existing.bultos || 0, existing.cajas || 0])
          : [];
        const updatedRecord = {
          fechaOperativa: record.fechaOperativa,
          transporte,
          esVolatil: Boolean(record.esVolatil),
          cliente: titleCase(existing ? existing.cliente : cliente),
          clienteKey,
          pales: (existing?.pales || 0) + values[0],
          bultos: (existing?.bultos || 0) + values[1],
          cajas: (existing?.cajas || 0) + values[2],
          ratificado: false,
          controladoFiltro: false,
          emailEnviado: false,
          emailEnviadoEn: null,
          emailEnviadoPor: null,
          origenMovimiento: existing?.origenMovimiento || null,
          historialIds,
          actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
        };
        if (existingPresentations) {
          updatedRecord.presentaciones = reindexPresentations([...existingPresentations, ...presentaciones]);
        } else if (existing) {
          updatedRecord.presentaciones = null;
        }
        transaction.set(ref, updatedRecord, { merge: true });
        transaction.set(historyRef, {
          historialId,
          fechaOperativa: record.fechaOperativa,
          transporte,
          cliente,
          tipo: "apunte",
          pales: values[0],
          bultos: values[1],
          cajas: values[2],
          presentaciones,
          orden,
          registradoEn: window.firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      return;
    }

    const data = readLocal();
    if (!data.historial) data.historial = {};
    const key = documentKey(record.fechaOperativa, record.transporte, clienteKey);
    const existing = data.filas[key];
    const historialIds = historyIdsFor(existing, key);
    const historialId = historialIds[0];
    const orden = nextLocalHistoryOrder(data);
    const existingPresentations = existing
      ? completePresentations(existing, [existing.pales || 0, existing.bultos || 0, existing.cajas || 0])
      : [];
    data.filas[key] = {
      id: key,
      fechaOperativa: record.fechaOperativa,
      transporte,
      esVolatil: Boolean(record.esVolatil),
      cliente: titleCase(existing ? existing.cliente : cliente),
      clienteKey,
      pales: (existing?.pales || 0) + values[0],
      bultos: (existing?.bultos || 0) + values[1],
      cajas: (existing?.cajas || 0) + values[2],
      ratificado: false,
      controladoFiltro: false,
      emailEnviado: false,
      emailEnviadoEn: null,
      emailEnviadoPor: null,
      origenMovimiento: existing?.origenMovimiento || null,
      historialIds,
      presentaciones: existingPresentations
        ? reindexPresentations([...existingPresentations, ...presentaciones])
        : existing ? null : reindexPresentations(presentaciones),
      actualizadoEn: new Date().toISOString()
    };
    if (!data.historial[historialId]) data.historial[historialId] = [];
    data.historial[historialId].push({
      fechaOperativa: record.fechaOperativa,
      transporte,
      cliente,
      tipo: "apunte",
      pales: values[0],
      bultos: values[1],
      cajas: values[2],
      presentaciones,
      orden,
      registradoEn: new Date().toISOString()
    });
    writeLocal(data);
    notify();
  }

  async function updateRecord(row, changes) {
    if (!row || !row.id) throw new Error("No se encontró el registro que se quiere editar.");
    const cliente = titleCase(changes.cliente);
    const clienteKey = normalize(cliente);
    if (!clienteKey) throw new Error("El nombre del cliente es obligatorio.");
    const values = ["pales", "bultos", "cajas"].map(key => Number(changes[key]));
    if (values.some(value => !Number.isInteger(value) || value < 0)) {
      throw new Error("Las cantidades deben ser números enteros iguales o mayores que cero.");
    }
    if (!values.some(value => value > 0)) throw new Error("Debe quedar al menos una cantidad mayor que cero.");
    const presentaciones = normalizePresentations(changes, values);

    if (db) {
      const sourceRef = db.collection("cargas").doc(row.id);
      const destinationRef = db.collection("cargas").doc(
        documentKey(row.fechaOperativa, row.transporte, clienteKey)
      );
      const historyRef = db.collection("apuntes").doc();
      const orden = Date.now();
      await db.runTransaction(async transaction => {
        const sourceSnap = await transaction.get(sourceRef);
        if (!sourceSnap.exists) throw new Error("Este registro ya no existe.");
        const source = sourceSnap.data();
        const sourceHistoryIds = historyIdsFor(source, sourceRef.id);
        const historyId = sourceHistoryIds[0];
        const updated = {
          ...source,
          cliente,
          clienteKey,
          pales: values[0],
          bultos: values[1],
          cajas: values[2],
          presentaciones,
          historialIds: sourceHistoryIds,
          ratificado: false,
          controladoFiltro: false,
          emailEnviado: false,
          emailEnviadoEn: null,
          emailEnviadoPor: null,
          actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
        };

        if (sourceRef.id === destinationRef.id) {
          transaction.set(sourceRef, updated, { merge: true });
        } else {
          const destinationSnap = await transaction.get(destinationRef);
          if (destinationSnap.exists) {
            const target = destinationSnap.data();
            const targetPresentations = completePresentations(
              target,
              [target.pales || 0, target.bultos || 0, target.cajas || 0]
            );
            transaction.set(destinationRef, {
              ...target,
              cliente: titleCase(target.cliente || cliente),
              transporte: titleCase(target.transporte || row.transporte),
              pales: (target.pales || 0) + values[0],
              bultos: (target.bultos || 0) + values[1],
              cajas: (target.cajas || 0) + values[2],
              presentaciones: targetPresentations
                ? reindexPresentations([...targetPresentations, ...presentaciones])
                : null,
              historialIds: [...new Set([...historyIdsFor(target, destinationRef.id), ...sourceHistoryIds])],
              ratificado: false,
              controladoFiltro: false,
              emailEnviado: false,
              emailEnviadoEn: null,
              emailEnviadoPor: null,
              actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
            });
          } else {
            transaction.set(destinationRef, { ...updated, id: destinationRef.id });
          }
          transaction.delete(sourceRef);
        }
        transaction.set(historyRef, {
          historialId: historyId,
          fechaOperativa: row.fechaOperativa,
          transporte: titleCase(row.transporte),
          cliente,
          tipo: "correccion",
          antes: {
            pales: source.pales || 0,
            bultos: source.bultos || 0,
            cajas: source.cajas || 0,
            presentaciones: completePresentations(
              source,
              [source.pales || 0, source.bultos || 0, source.cajas || 0]
            )
          },
          despues: { pales: values[0], bultos: values[1], cajas: values[2], presentaciones },
          orden,
          registradoEn: window.firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      return;
    }

    const data = readLocal();
    if (!data.historial) data.historial = {};
    const source = data.filas[row.id];
    if (!source) throw new Error("Este registro ya no existe.");
    const destinationKey = documentKey(row.fechaOperativa, row.transporte, clienteKey);
    const target = data.filas[destinationKey];
    const sourceHistoryIds = historyIdsFor(source, row.id);
    const historyId = sourceHistoryIds[0];
    const orden = nextLocalHistoryOrder(data);
    if (destinationKey !== row.id && target) {
      target.cliente = titleCase(target.cliente || cliente);
      target.transporte = titleCase(target.transporte || row.transporte);
      target.pales += values[0];
      target.bultos += values[1];
      target.cajas += values[2];
      const targetPresentations = completePresentations(
        target,
        [target.pales - values[0], target.bultos - values[1], target.cajas - values[2]]
      );
      target.presentaciones = targetPresentations
        ? reindexPresentations([...targetPresentations, ...presentaciones])
        : null;
      target.historialIds = [...new Set([...historyIdsFor(target, destinationKey), ...sourceHistoryIds])];
      target.ratificado = false;
      target.controladoFiltro = false;
      target.emailEnviado = false;
      target.emailEnviadoEn = null;
      target.emailEnviadoPor = null;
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
        presentaciones,
        historialIds: sourceHistoryIds,
        ratificado: false,
        controladoFiltro: false,
        emailEnviado: false,
        emailEnviadoEn: null,
        emailEnviadoPor: null,
        actualizadoEn: new Date().toISOString()
      };
    }
    if (!data.historial[historyId]) data.historial[historyId] = [];
    data.historial[historyId].push({
      fechaOperativa: row.fechaOperativa,
      transporte: titleCase(row.transporte),
      cliente,
      tipo: "correccion",
      antes: {
        pales: source.pales || 0,
        bultos: source.bultos || 0,
        cajas: source.cajas || 0,
        presentaciones: completePresentations(
          source,
          [source.pales || 0, source.bultos || 0, source.cajas || 0]
        )
      },
      despues: { pales: values[0], bultos: values[1], cajas: values[2], presentaciones },
      orden,
      registradoEn: new Date().toISOString()
    });
    writeLocal(data);
    notify();
  }

  async function moveRecord(row, destination) {
    const destinationName = titleCase(destination);
    if (!row || !destinationName || normalize(row.transporte) === normalize(destinationName)) return;

    if (db) {
      const sourceRef = db.collection("cargas").doc(row.id);
      const destinationRef = db.collection("cargas").doc(
        documentKey(row.fechaOperativa, destinationName, row.clienteKey)
      );
      await db.runTransaction(async transaction => {
        const sourceSnap = await transaction.get(sourceRef);
        const source = sourceSnap.exists ? sourceSnap.data() : row;
        const sourceHistoryIds = historyIdsFor(source, sourceRef.id);
        const destinationSnap = await transaction.get(destinationRef);
        if (destinationSnap.exists) {
          const target = destinationSnap.data();
          transaction.set(destinationRef, {
            ...target,
            cliente: titleCase(target.cliente || source.cliente),
            transporte: destinationName,
            pales: (target.pales || 0) + (source.pales || 0),
            bultos: (target.bultos || 0) + (source.bultos || 0),
            cajas: (target.cajas || 0) + (source.cajas || 0),
            historialIds: [...new Set([...historyIdsFor(target, destinationRef.id), ...sourceHistoryIds])],
            ratificado: false,
            controladoFiltro: false,
            emailEnviado: false,
            emailEnviadoEn: null,
            emailEnviadoPor: null,
            origenMovimiento: titleCase(source.transporte),
            actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
          });
          transaction.delete(sourceRef);
        } else {
          transaction.set(destinationRef, {
            ...source,
            id: destinationRef.id,
            cliente: titleCase(source.cliente),
            historialIds: sourceHistoryIds,
            transporte: destinationName,
            ratificado: false,
            controladoFiltro: false,
            emailEnviado: false,
            emailEnviadoEn: null,
            emailEnviadoPor: null,
            origenMovimiento: titleCase(source.transporte),
            actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
          });
          transaction.delete(sourceRef);
        }
      });
      return;
    }

    const data = readLocal();
    const source = data.filas[row.id];
    if (!source) throw new Error("Este registro ya no existe.");
    const destinationKey = documentKey(row.fechaOperativa, destinationName, row.clienteKey);
    const target = data.filas[destinationKey];
    const sourceHistoryIds = historyIdsFor(source, row.id);
    if (target) {
      target.cliente = titleCase(target.cliente || source.cliente);
      target.transporte = destinationName;
      target.pales += source.pales;
      target.bultos += source.bultos;
      target.cajas += source.cajas;
      target.historialIds = [...new Set([...historyIdsFor(target, destinationKey), ...sourceHistoryIds])];
      target.ratificado = false;
      target.controladoFiltro = false;
      target.emailEnviado = false;
      target.emailEnviadoEn = null;
      target.emailEnviadoPor = null;
      target.origenMovimiento = titleCase(source.transporte);
      target.actualizadoEn = new Date().toISOString();
    } else {
      data.filas[destinationKey] = {
        ...source,
        id: destinationKey,
        cliente: titleCase(source.cliente),
        historialIds: sourceHistoryIds,
        transporte: destinationName,
        ratificado: false,
        controladoFiltro: false,
        emailEnviado: false,
        emailEnviadoEn: null,
        emailEnviadoPor: null,
        origenMovimiento: titleCase(source.transporte),
        actualizadoEn: new Date().toISOString()
      };
    }
    delete data.filas[row.id];
    writeLocal(data);
    notify();
  }

  async function setRatificacion(row, ratificado) {
    if (db) {
      const ref = db.collection("cargas").doc(row.id);
      await db.runTransaction(async transaction => {
        const snap = await transaction.get(ref);
        if (!snap.exists) throw new Error("Este registro ya no existe.");
        if (Boolean(snap.data().ratificado) === Boolean(ratificado)) return;
        transaction.update(ref, {
          ratificado: Boolean(ratificado),
          actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      return;
    }
    const data = readLocal();
    if (data.filas[row.id]) {
      data.filas[row.id].ratificado = Boolean(ratificado);
      data.filas[row.id].actualizadoEn = new Date().toISOString();
      writeLocal(data);
      notify();
    } else {
      throw new Error("Este registro ya no existe.");
    }
  }

  async function setControladoFiltro(row, controlado) {
    if (db) {
      const ref = db.collection("cargas").doc(row.id);
      await db.runTransaction(async transaction => {
        const snap = await transaction.get(ref);
        if (!snap.exists) throw new Error("Este registro ya no existe.");
        if (Boolean(snap.data().controladoFiltro) === Boolean(controlado)) return;
        transaction.update(ref, {
          controladoFiltro: Boolean(controlado),
          actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      return;
    }
    const data = readLocal();
    if (!data.filas[row.id]) throw new Error("Este registro ya no existe.");
    data.filas[row.id].controladoFiltro = Boolean(controlado);
    data.filas[row.id].actualizadoEn = new Date().toISOString();
    writeLocal(data);
    notify();
  }

  async function setEmailEnviado(row, enviado) {
    if (db) {
      const ref = db.collection("cargas").doc(row.id);
      await db.runTransaction(async transaction => {
        const snap = await transaction.get(ref);
        if (!snap.exists) throw new Error("Este registro ya no existe.");
        if (Boolean(snap.data().emailEnviado) === Boolean(enviado)) return;
        transaction.update(ref, {
          emailEnviado: Boolean(enviado),
          emailEnviadoEn: enviado ? window.firebase.firestore.FieldValue.serverTimestamp() : null,
          emailEnviadoPor: enviado ? (window.AppConfig.auth.currentUser?.email || null) : null,
          actualizadoEn: window.firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      return;
    }
    const data = readLocal();
    if (!data.filas[row.id]) throw new Error("Este registro ya no existe.");
    data.filas[row.id].emailEnviado = Boolean(enviado);
    data.filas[row.id].emailEnviadoEn = enviado ? new Date().toISOString() : null;
    data.filas[row.id].emailEnviadoPor = enviado ? (window.AppConfig.auth?.currentUser?.email || null) : null;
    data.filas[row.id].actualizadoEn = new Date().toISOString();
    writeLocal(data);
    notify();
  }

  async function createVolatile(fecha, nombre) {
    const transporte = titleCase(nombre);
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

  async function getHistory(row) {
    if (!row || !row.id) return [];
    const ids = historyIdsFor(row, row.id);
    if (db) {
      try {
        const snapshots = await Promise.all(ids.map(historyId =>
          db.collection("apuntes").where("historialId", "==", historyId).get()
        ));
        return snapshots.flatMap(snapshot =>
          snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }))
        ).sort(compareHistory);
      } catch (error) {
        reportFirestoreError(error, "lectura del histórico");
        throw error;
      }
    }

    const data = readLocal();
    return ids.flatMap(historyId => data.historial?.[historyId] || [])
      .sort(compareHistory);
  }

  async function getCurrentPresentations(row, historyEntries) {
    if (!row || !row.id) return null;
    const values = [row.pales || 0, row.bultos || 0, row.cajas || 0];
    const stored = completePresentations(row, values);
    if (stored) return stored;

    const history = historyEntries || await getHistory(row);
    let currentValues = [0, 0, 0];
    let presentations = [];
    let known = true;
    const chronologicalHistory = [...history].reverse();
    for (const entry of chronologicalHistory) {
      if (entry.tipo === "apunte") {
        const addedValues = [entry.pales || 0, entry.bultos || 0, entry.cajas || 0];
        const addedPresentations = completePresentations(entry, addedValues);
        currentValues = currentValues.map((value, index) => value + addedValues[index]);
        if (!known || !addedPresentations) {
          known = false;
          presentations = null;
        } else {
          presentations = reindexPresentations([...presentations, ...addedPresentations]);
        }
        continue;
      }
      if (entry.tipo !== "correccion") continue;

      const before = entry.antes || {};
      const after = entry.despues || {};
      const beforeValues = [before.pales || 0, before.bultos || 0, before.cajas || 0];
      const afterValues = [after.pales || 0, after.bultos || 0, after.cajas || 0];
      const afterPresentations = completePresentations(after, afterValues);
      if (afterPresentations) {
        presentations = afterPresentations;
        known = true;
      } else if (afterValues[0] + afterValues[1] === 1) {
        presentations = [{
          tipo: afterValues[0] ? "pale" : "bulto",
          numero: 1,
          cajas: afterValues[2]
        }];
        known = true;
      } else if (afterValues[0] + afterValues[1] === 0 && afterValues[2] === 0) {
        presentations = [];
        known = true;
      } else if (known && currentValues.every((value, index) => value === beforeValues[index])) {
        const afterCount = afterValues[0] + afterValues[1];
        const currentCount = currentValues[0] + currentValues[1];
        if (
          currentCount === afterCount &&
          currentValues[0] === afterValues[0] &&
          currentValues[1] === afterValues[1] &&
          currentValues[2] === afterValues[2]
        ) {
          presentations = reindexPresentations(presentations);
        } else {
          presentations = null;
          known = false;
        }
      } else {
        presentations = null;
        known = false;
      }
      currentValues = afterValues;
    }
    if (!known || !currentValues.every((value, index) => value === values[index])) return null;
    return completePresentations({ presentaciones: presentations }, values);
  }

  const UI_STATE_KEY = "expediciones-muelle-ui-state-v1";
  const uiStateFields = ["chips", "abiertos"];
  const uiLocalSubscribers = new Set();

  function emptyUiState(data) {
    const state = {};
    uiStateFields.forEach(field => {
      state[field] = Array.isArray(data?.[field]) ? data[field].filter(item => typeof item === "string") : [];
    });
    return state;
  }

  function readLocalUiState(fecha) {
    try {
      return emptyUiState(JSON.parse(localStorage.getItem(UI_STATE_KEY))?.[fecha]);
    } catch {
      return emptyUiState();
    }
  }

  function subscribeUiState(fecha, onChange) {
    if (db) {
      return db.collection("estadoUi").doc(fecha).onSnapshot(
        snap => onChange(emptyUiState(snap.exists ? snap.data() : null)),
        error => console.warn("No se pudo leer el estado de la interfaz:", error)
      );
    }
    const emit = () => onChange(readLocalUiState(fecha));
    uiLocalSubscribers.add(emit);
    window.addEventListener("storage", emit);
    emit();
    return () => {
      uiLocalSubscribers.delete(emit);
      window.removeEventListener("storage", emit);
    };
  }

  async function updateUiState(fecha, field, add, remove) {
    if (!uiStateFields.includes(field) || (!add?.length && !remove?.length)) return;
    if (db) {
      const ref = db.collection("estadoUi").doc(fecha);
      const { FieldValue } = window.firebase.firestore;
      try {
        if (add?.length) await ref.set({ [field]: FieldValue.arrayUnion(...add) }, { merge: true });
        if (remove?.length) await ref.set({ [field]: FieldValue.arrayRemove(...remove) }, { merge: true });
      } catch (error) {
        console.warn("No se pudo guardar el estado de la interfaz:", error);
      }
      return;
    }
    try {
      const all = JSON.parse(localStorage.getItem(UI_STATE_KEY)) || {};
      const current = emptyUiState(all[fecha]);
      const next = new Set(current[field]);
      (remove || []).forEach(item => next.delete(item));
      (add || []).forEach(item => next.add(item));
      all[fecha] = { ...current, [field]: [...next] };
      localStorage.setItem(UI_STATE_KEY, JSON.stringify(all));
    } catch (error) {
      console.warn("No se pudo guardar el estado de la interfaz:", error);
    }
    uiLocalSubscribers.forEach(subscriber => subscriber());
  }

  function getStoredPresentations(row) {
    return row ? completePresentations(row, [row.pales || 0, row.bultos || 0, row.cajas || 0]) : null;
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
    titleCase,
    saveRecord,
    updateRecord,
    moveRecord,
    setRatificacion,
    setControladoFiltro,
    setEmailEnviado,
    deleteRecord,
    createVolatile,
    getHistory,
    getCurrentPresentations,
    getStoredPresentations,
    subscribeUiState,
    updateUiState,
    subscribe
  };
})();
