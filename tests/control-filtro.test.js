const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function createStore(useFirestore) {
  const collections = { cargas: new Map(), apuntes: new Map() };
  const storage = new Map();
  let nextId = 0;
  const db = useFirestore ? {
    collection(name) {
      return {
        doc(id = `generated-${++nextId}`) {
          return { name, id };
        }
      };
    },
    async runTransaction(callback) {
      const transaction = {
        async get(ref) {
          const value = collections[ref.name].get(ref.id);
          return { exists: Boolean(value), data: () => structuredClone(value) };
        },
        set(ref, value, options) {
          const previous = options?.merge ? collections[ref.name].get(ref.id) : null;
          collections[ref.name].set(ref.id, structuredClone({ ...previous, ...value }));
        },
        update(ref, value) {
          const previous = collections[ref.name].get(ref.id);
          collections[ref.name].set(ref.id, structuredClone({ ...previous, ...value }));
        },
        delete(ref) {
          collections[ref.name].delete(ref.id);
        }
      };
      return callback(transaction);
    }
  } : null;
  const localStorage = {
    getItem: key => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value)
  };
  const window = {
    AppConfig: { db },
    firebase: { firestore: { FieldValue: { serverTimestamp: () => "timestamp" } } },
    addEventListener() {},
    removeEventListener() {}
  };
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "js", "store.js"), "utf8");
  vm.runInNewContext(source, { window, localStorage, console });
  const rows = () => useFirestore
    ? [...collections.cargas].map(([id, row]) => ({ ...row, id }))
    : Object.values(JSON.parse(storage.get("expediciones-muelle-v1")).filas);
  return { store: window.AppStore, rows };
}

for (const backend of ["local", "Firestore"]) {
  test(`${backend}: controles independientes y reinicio al añadir, editar y mover`, async () => {
    const { store, rows } = createStore(backend === "Firestore");
    const record = {
      fechaOperativa: "2027-01-01", transporte: "Carvajal", cliente: "Cliente",
      pales: 1, bultos: 0, cajas: 2, presentaciones: [{ tipo: "pale", numero: 1, cajas: 2 }]
    };
    const row = () => rows().find(item => item.cliente === "Cliente");
    const markBoth = async () => {
      await store.setRatificacion(row(), true);
      await store.setControladoFiltro(row(), true);
      assert.equal(row().ratificado, true);
      assert.equal(row().controladoFiltro, true);
    };
    const assertPending = () => {
      assert.equal(row().ratificado, false);
      assert.equal(row().controladoFiltro, false);
    };

    await store.saveRecord(record);
    assertPending();
    await store.setRatificacion(row(), true);
    await store.setControladoFiltro(row(), true);
    await store.setControladoFiltro(row(), false);
    assert.equal(row().ratificado, true);
    await store.setControladoFiltro(row(), true);
    await store.setRatificacion(row(), false);
    assert.equal(row().controladoFiltro, true);

    await markBoth();
    await store.saveRecord(record);
    assertPending();
    await markBoth();
    await store.updateRecord(row(), {
      cliente: "Cliente", pales: 1, bultos: 0, cajas: 2, presentaciones: record.presentaciones
    });
    assertPending();
    await markBoth();
    await store.moveRecord(row(), "Primera Frecuencia");
    assertPending();
    assert.equal(row().transporte, "Primera Frecuencia");
  });

  test(`${backend}: la fusión al editar o mover deja ambos controles pendientes`, async () => {
    const { store, rows } = createStore(backend === "Firestore");
    const record = {
      fechaOperativa: "2027-01-01", transporte: "Carvajal",
      pales: 1, bultos: 0, cajas: 2, presentaciones: [{ tipo: "pale", numero: 1, cajas: 2 }]
    };
    const find = (cliente, transporte) => rows().find(row =>
      row.cliente === cliente && row.transporte === transporte);
    const mark = async row => {
      await store.setRatificacion(row, true);
      await store.setControladoFiltro(row, true);
    };
    await store.saveRecord({ ...record, cliente: "Uno" });
    await store.saveRecord({ ...record, cliente: "Dos" });
    await mark(find("Uno", "Carvajal"));
    await mark(find("Dos", "Carvajal"));
    await store.updateRecord(find("Uno", "Carvajal"), { ...record, cliente: "Dos" });
    assert.equal(find("Dos", "Carvajal").ratificado, false);
    assert.equal(find("Dos", "Carvajal").controladoFiltro, false);

    await store.saveRecord({ ...record, transporte: "Primera Frecuencia", cliente: "Dos" });
    await mark(find("Dos", "Carvajal"));
    await mark(find("Dos", "Primera Frecuencia"));
    await store.moveRecord(find("Dos", "Carvajal"), "Primera Frecuencia");
    assert.equal(find("Dos", "Primera Frecuencia").ratificado, false);
    assert.equal(find("Dos", "Primera Frecuencia").controladoFiltro, false);
  });
}

test("el gesto compartido marca, revierte y respeta cancelación y desplazamiento vertical", () => {
  const timers = new Map();
  let nextTimer = 0;
  const window = {
    setTimeout(callback) { timers.set(++nextTimer, callback); return nextTimer; },
    clearTimeout(id) { timers.delete(id); }
  };
  const localStorage = { getItem: () => null, setItem() {} };
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "js", "ui-history.js"), "utf8");
  vm.runInNewContext(source, { window, localStorage, console });
  const handlers = {};
  const classes = new Set();
  const card = {
    style: {},
    classList: {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      contains: name => classes.has(name),
      toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); }
    },
    addEventListener(name, callback) { handlers[name] = callback; },
    removeEventListener(name) { delete handlers[name]; },
    setPointerCapture() {}
  };
  let selected = false;
  const changes = [];
  window.UiHistory.bindSwipe(card, () => selected, value => {
    selected = value;
    changes.push(value);
  });
  const pointer = (x, y = 0) => ({
    pointerType: "touch", pointerId: 1, clientX: x, clientY: y,
    target: { closest: () => null }
  });
  const complete = () => {
    for (const callback of [...timers.values()]) callback();
    timers.clear();
  };
  handlers.pointerdown(pointer(100));
  handlers.pointerup(pointer(40));
  complete();
  assert.equal(selected, true);
  handlers.pointerdown(pointer(40));
  handlers.pointermove(pointer(100));
  handlers.pointercancel(pointer(100));
  complete();
  assert.equal(selected, true);
  handlers.pointerdown(pointer(40));
  handlers.pointermove(pointer(42, 30));
  handlers.pointerup(pointer(110, 30));
  assert.equal(selected, true);
  handlers.pointerdown(pointer(40));
  handlers.pointerup(pointer(100));
  complete();
  assert.equal(selected, false);
  assert.deepEqual(changes, [true, false]);
});
