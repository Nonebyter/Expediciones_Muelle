const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createLogin(auth) {
  const elements = new Map();
  function element(selector) {
    if (!elements.has(selector)) {
      elements.set(selector, {
        type: "", value: "", textContent: "", attributes: {}, handlers: {},
        addEventListener(event, callback) { this.handlers[event] = callback; },
        setAttribute(name, value) { this.attributes[name] = value; }
      });
    }
    return elements.get(selector);
  }
  element("#loginPassword").type = "password";
  const document = {
    querySelector: element,
    addEventListener(event, callback) {
      if (event === "DOMContentLoaded") this.init = callback;
    }
  };
  const window = {
    AppConfig: { auth },
    firebase: { auth: { Auth: { Persistence: { LOCAL: "local" } } } }
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "..", "public", "js", "app.js"), "utf8"),
    { window, document, console }
  );
  document.init();
  return { element };
}

test("muestra y oculta la contraseña sin modificar su contenido", () => {
  const { element } = createLogin(null);
  const password = element("#loginPassword");
  const toggle = element("#togglePasswordButton");
  password.value = "ejemplo";
  toggle.handlers.click();
  assert.equal(password.type, "text");
  assert.equal(password.value, "ejemplo");
  assert.equal(toggle.textContent, "Ocultar");
  assert.equal(toggle.attributes["aria-pressed"], "true");
  toggle.handlers.click();
  assert.equal(password.type, "password");
  assert.equal(password.value, "ejemplo");
  assert.equal(toggle.attributes["aria-pressed"], "false");
});

test("al iniciar sesión, limpia y vuelve a ocultar la contraseña", async () => {
  const auth = {
    setPersistence: () => new Promise(() => {}),
    signInWithEmailAndPassword: async () => {}
  };
  const { element } = createLogin(auth);
  const password = element("#loginPassword");
  const toggle = element("#togglePasswordButton");
  password.value = "ejemplo";
  toggle.handlers.click();
  await element("#loginForm").handlers.submit({ preventDefault() {} });
  assert.equal(password.type, "password");
  assert.equal(password.value, "");
  assert.equal(toggle.attributes["aria-pressed"], "false");
});
