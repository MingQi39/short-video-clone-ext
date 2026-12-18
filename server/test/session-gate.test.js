import { readFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

const htmlPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/index.html");

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key, value) {
      data[key] = String(value);
    },
    removeItem(key) {
      delete data[key];
    },
  };
}

function page() {
  const nodes = {
    login: { id: "login", hidden: false },
    app: { id: "app", hidden: true },
    "sync-meta": { id: "sync-meta", textContent: "" },
    panel: { id: "panel", textContent: "", innerHTML: "" },
  };
  return {
    nodes,
    document: {
      getElementById(id) {
        return nodes[id] || null;
      },
    },
  };
}

async function gateSource() {
  const html = await readFile(htmlPath, "utf8");
  const match = html.match(/<script id="session-gate">([\s\S]*?)<\/script>/);
  assert.ok(match, "index.html 应包含 id=session-gate 的脚本");
  const moduleAt = html.indexOf('type="module"');
  assert.ok(moduleAt > html.indexOf('id="session-gate"'), "会话门闩必须在模块脚本之前执行");
  return match[1];
}

async function runGate(storage) {
  const source = await gateSource();
  const ui = page();
  vm.runInNewContext(source, {
    localStorage: storage,
    document: ui.document,
  });
  return ui.nodes;
}

describe("session gate", () => {
  it("shows the app shell before any network call when a session is stored", async () => {
    const nodes = await runGate(
      memoryStorage({
        "sv-web-auth": JSON.stringify({
          accessToken: "access",
          refreshToken: "refresh",
          expiresAt: Date.now() + 60_000,
          userName: "hmq",
        }),
      })
    );
    assert.equal(nodes.login.hidden, true);
    assert.equal(nodes.app.hidden, false);
    assert.match(nodes["sync-meta"].textContent, /正在同步/);
    assert.match(nodes.panel.innerHTML, /正在同步/);
  });

  it("leaves the login screen when nothing usable is stored", async () => {
    const empty = await runGate(memoryStorage());
    assert.equal(empty.login.hidden, false);
    assert.equal(empty.app.hidden, true);

    const partial = await runGate(
      memoryStorage({ "sv-web-auth": JSON.stringify({ accessToken: "only-access" }) })
    );
    assert.equal(partial.login.hidden, false);
    assert.equal(partial.app.hidden, true);

    const broken = await runGate(memoryStorage({ "sv-web-auth": "{not-json" }));
    assert.equal(broken.login.hidden, false);
    assert.equal(broken.app.hidden, true);
  });
});
