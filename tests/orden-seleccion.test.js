const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createFiltro() {
  const state = { fecha: "2027-01-01", filas: [], volatiles: [] };
  const elements = new Map();
  const document = {
    createElement() {
      return {
        set textContent(value) { this.innerHTML = String(value); }
      };
    },
    querySelector(selector) {
      if (!elements.has(selector)) {
        elements.set(selector, { innerHTML: "", textContent: "", value: "", querySelectorAll: () => [] });
      }
      return elements.get(selector);
    },
    querySelectorAll: () => []
  };
  const window = {
    App: { getState: () => state },
    AppStore: {
      normalize: value => String(value || "").trim().toUpperCase(),
      titleCase: value => value
    },
    UiHistory: { bind() {} }
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "..", "public", "js", "ui-filtro.js"), "utf8"),
    { window, document }
  );
  return { state, filtro: window.UiFiltro, document };
}

test("selecciona la orden creada incluso antes de recibir la actualización", () => {
  const { state, filtro, document } = createFiltro();
  const order = { nombre: "Ruta Nueva", key: "RUTA NUEVA" };
  filtro.renderTransportSelector();
  filtro.selectCreatedTransport(order, state.fecha);
  assert.equal(document.querySelector("#transportSelect").value, order.key);
  assert.equal(document.querySelector("#activeTransportTitle").textContent, order.nombre);
  assert.equal(document.querySelector("#activeTransportKind").textContent, "Carga extraordinaria");

  filtro.renderTransportSelector();
  assert.equal(document.querySelector("#transportSelect").value, order.key);
  state.volatiles = [{ nombre: order.nombre, nombreKey: order.key }];
  filtro.renderTransportSelector();
  assert.equal(document.querySelector("#transportSelect").value, order.key);
});

test("no selecciona ni muestra la nueva orden si se cambia de jornada", () => {
  const { state, filtro, document } = createFiltro();
  const order = { nombre: "Ruta Nueva", key: "RUTA NUEVA" };
  filtro.selectCreatedTransport(order, state.fecha);
  state.fecha = "2027-01-02";
  filtro.renderTransportSelector();
  assert.equal(document.querySelector("#transportSelect").value, "PRIMERA FRECUENCIA");
  assert.doesNotMatch(document.querySelector("#transportSelect").innerHTML, /RUTA NUEVA/);

  filtro.selectCreatedTransport(order, "2027-01-01");
  assert.equal(document.querySelector("#transportSelect").value, "PRIMERA FRECUENCIA");
});
