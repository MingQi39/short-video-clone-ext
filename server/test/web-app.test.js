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

  it("serves the shell and allowlisted modules only", () => {
    assert.deepEqual(resolveWebPath("/app/"), { kind: "web", name: "index.html" });
    assert.deepEqual(resolveWebPath("/app/app.js"), { kind: "web", name: "app.js" });
    assert.deepEqual(resolveWebPath("/app/settings-edit.js"), { kind: "web", name: "settings-edit.js" });
    assert.deepEqual(resolveWebPath("/app/session-policy.js"), { kind: "web", name: "session-policy.js" });
    assert.deepEqual(resolveWebPath("/app/vendor/favorites.js"), {
      kind: "vendor",
      name: "favorites.js",
    });
    assert.deepEqual(resolveWebPath("/app/vendor/local-defaults.js"), { missing: true });
    assert.deepEqual(resolveWebPath("/app/vendor/../src/index.js"), { missing: true });
    assert.equal(resolveWebPath("/v1/snapshot"), null);
    assert.equal(VENDOR_FILES.has("local-defaults.js"), false);
  });

  it("allowlisted modules exist beside the extension", async () => {
    for (const name of VENDOR_FILES) {
      await access(path.join(sharedDir, name));
    }
  });

  it("serves the page and refuses secrets", async () => {
    const page = mockRes();
    assert.equal(await tryServeWebApp({ method: "GET" }, page, "/app/", ""), true);
    assert.equal(page.status, 200);
    assert.equal(page.headers["Cache-Control"], "no-store");
    assert.match(page.body.toString("utf8"), /短视频爆款工坊/);
    assert.match(page.body.toString("utf8"), /data-tab="pick"/);

    const script = mockRes();
    assert.equal(await tryServeWebApp({ method: "GET" }, script, "/app/vendor/favorites.js", ""), true);
    assert.match(script.body.toString("utf8"), /favoriteTitle/);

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
