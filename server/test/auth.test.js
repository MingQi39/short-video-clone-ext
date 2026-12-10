import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createUserStore } from "../src/users.js";
import { signAccessToken, verifyAccessToken } from "../src/jwt.js";
import { createSessionStore } from "../src/sessions.js";

describe("users", () => {
  it("seeds and authenticates", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sv-users-"));
    try {
      const store = createUserStore({ dataDir: dir });
      await store.ensureSeedUser({ username: "hmq", password: "qwer.123" });
      assert.equal(await store.authenticate("hmq", "bad"), null);
      const user = await store.authenticate("hmq", "qwer.123");
      assert.equal(user.username, "hmq");
      assert.ok(user.id >= 1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("jwt", () => {
  it("signs and verifies", () => {
    const { token } = signAccessToken({
      secret: "test-jwt-secret-32-chars-xx",
      userId: 2,
      username: "hmq",
      ttlSec: 60,
    });
    const payload = verifyAccessToken(token, "test-jwt-secret-32-chars-xx");
    assert.equal(payload.userId, 2);
    assert.equal(payload.username, "hmq");
    assert.equal(verifyAccessToken(token, "wrong-secret-xxxxxxxxxxxxxx"), null);
  });
});

describe("sessions", () => {
  it("issues and consumes refresh token", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sv-sess-"));
    try {
      const store = createSessionStore({ dataDir: dir });
      const t1 = await store.issueRefresh(1);
      const hit = await store.consumeRefresh(t1);
      assert.deepEqual(hit, { userId: 1 });
      assert.equal(await store.consumeRefresh(t1), null);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});