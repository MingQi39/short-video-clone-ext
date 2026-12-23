import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { VENDOR_FILES, resolveWebPath, tryServeWebApp, webRedirectTarget } from "../src/web-app.js";

const sharedDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../shared");

describe("web app paths", () => {
  it("redirects /app to a relative trailing slash", () => {
    assert.equal(webRedirectTarget("/app", ""), "app/");
    assert.equal(webRedirectTarget("/app", "?x=1"), "app/?x=1");
    assert.equal(webRedirectTarget("/app/", ""), null);
  });

  it("serves the built shell and hashed assets only", () => {
    assert.deepEqual(resolveWebPath("/"), { kind: "web", name: "index.html" });
    assert.deepEqual(resolveWebPath("/manifest.webmanifest"), { kind: "web", name: "manifest.webmanifest" });
    assert.deepEqual(resolveWebPath("/assets/index-abc123.js"), { kind: "asset", name: "assets/index-abc123.js" });
    assert.deepEqual(resolveWebPath("/app/"), { kind: "web", name: "index.html" });
    assert.deepEqual(resolveWebPath("/app/manifest.webmanifest"), { kind: "web", name: "manifest.webmanifest" });
    assert.deepEqual(resolveWebPath("/app/assets/index-abc123.js"), { kind: "asset", name: "assets/index-abc123.js" });
    assert.deepEqual(resolveWebPath("/app/app.js"), { missing: true });
    assert.deepEqual(resolveWebPath("/app/settings-edit.js"), { missing: true });
    assert.deepEqual(resolveWebPath("/app/vendor/desk-plan.js"), { missing: true });
    assert.deepEqual(resolveWebPath("/app/vendor/local-defaults.js"), { missing: true });
    assert.deepEqual(resolveWebPath("/app/vendor/../src/index.js"), { missing: true });
    assert.deepEqual(resolveWebPath("/app/assets/../index.html"), { missing: true });
    assert.equal(resolveWebPath("/v1/snapshot"), null);
    assert.equal(VENDOR_FILES.has("local-defaults.js"), false);
  });

  it("shared modules stay on disk and are bundled instead of served raw", async () => {
    for (const name of VENDOR_FILES) {
      await access(path.join(sharedDir, name));
    }
  });

  it("serves the page and refuses secrets", async () => {
    const page = mockRes();
    assert.equal(await tryServeWebApp({ method: "GET" }, page, "/", ""), true);
    assert.equal(page.status, 200);
    assert.equal(page.headers["Cache-Control"], "no-store");
    const html = page.body.toString("utf8");
    assert.match(html, /零食饮品桌拍/);
    assert.match(html, /id="session-gate"/);
    assert.match(html, /<script type="module"/);

    const asset = html.match(/\.\/assets\/([A-Za-z0-9._-]+\.js)/);
    assert.ok(asset, "built page should reference a hashed script");
    const script = mockRes();
    assert.equal(await tryServeWebApp({ method: "GET" }, script, `/assets/${asset[1]}`, ""), true);
    assert.equal(script.status, 200);
    assert.match(script.headers["Content-Type"], /javascript/);
    assert.match(script.body.toString("utf8"), /知识/);
    assert.match(script.body.toString("utf8"), /选品/);

    const secret = mockRes();
    assert.equal(await tryServeWebApp({ method: "GET" }, secret, "/app/vendor/local-defaults.js", ""), true);
    assert.equal(secret.status, 404);

    const redirect = mockRes();
    assert.equal(await tryServeWebApp({ method: "GET" }, redirect, "/app", "?from=phone"), true);
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.Location, "app/?from=phone");

    const api = mockRes();
    assert.equal(await tryServeWebApp({ method: "GET" }, api, "/v1/snapshot", ""), false);
  });
});

function mockRes() {
  return {
    status: 0,
    headers: {},
    body: Buffer.alloc(0),
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      if (body) this.body = body;
    },
  };
}
