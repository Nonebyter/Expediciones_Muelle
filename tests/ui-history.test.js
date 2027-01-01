const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createUiHistory(storage, updates) {
  const chip = { dataset: { presentationChipToggle: "row:current:pale-1" } };
  const attributes = { "aria-pressed": "false" };
  chip.setAttribute = (name, value) => { attributes[name] = value; };
  chip.getAttribute = name => attributes[name];
  chip.classList = { toggle() {} };
  class FakeElement {
    closest() { return chip; }
  }
  const window = {
    AppStore: {
      getHistory: async () => [],
      getCurrentPresentations: async () => [
        { tipo: "pale", numero: 1, cajas: 2 },
        { tipo: "pale", numero: 2, cajas: 3 }
      ],
      titleCase: value => value,
      subscribeUiState(fecha, callback) {
        callback({ chips: [], abiertos: [] });
        return () => {};
      },
      updateUiState(...args) { updates.push(args); }
    }
  };
  const localStorage = {
    getItem: key => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value)
  };
  const document = {
    createElement() {
      return {
        set textContent(value) { this.innerHTML = String(value); },
        innerHTML: ""
      };
    }
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "..", "public", "js", "ui-history.js"), "utf8"),
    { window, document, localStorage, Element: FakeElement, console }
  );
  const listeners = {};
  const panel = {
    dataset: { historyPanel: "row" },
    hidden: false,
    isConnected: true,
    innerHTML: "",
    addEventListener(name, listener) { listeners[name] = listener; },
    contains() { return true; },
    querySelectorAll() { return [chip]; }
  };
  const row = { id: "row", cliente: "Cliente", pales: 2, bultos: 0, cajas: 5 };

  return {
    chip,
    panel,
    row,
    uiHistory: window.UiHistory,
    clickChip() { listeners.click({ target: new FakeElement() }); }
  };
}

test("guarda localmente los cambios de selección del histórico y los restaura al recargar", async () => {
  const storage = new Map();
  const updates = [];
  const first = createUiHistory(storage, updates);
  first.uiHistory.sync("2027-01-01", [first.row]);
  await first.uiHistory.showHistory(first.panel, first.row);
  first.clickChip();

  const saved = JSON.parse(storage.get("expediciones-muelle-selected-presentation-chips-v1"));
  assert.deepEqual(Array.from(saved["2027-01-01"]), ["row:current:pale-1"]);
  assert.equal(first.chip.getAttribute("aria-pressed"), "true");

  const reloaded = createUiHistory(storage, updates);
  reloaded.uiHistory.sync("2027-01-01", [reloaded.row]);
  await reloaded.uiHistory.showHistory(reloaded.panel, reloaded.row);
  assert.equal(reloaded.chip.getAttribute("aria-pressed"), "true");
  reloaded.clickChip();

  const deselected = JSON.parse(storage.get("expediciones-muelle-selected-presentation-chips-v1"));
  assert.equal(deselected["2027-01-01"], undefined);
  assert.equal(reloaded.chip.getAttribute("aria-pressed"), "false");
  assert.equal(updates.some(([, field]) => field === "chips"), false);
});
