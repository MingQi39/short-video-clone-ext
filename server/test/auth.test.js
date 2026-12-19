import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { createUserStore } from "../src/users.js";
import { signAccessToken, verifyAccessToken } from "../src/jwt.js";
import { createSessionStore } from "../src/sessions.js";
import { closeTestDb, openTestDb } from "./pg-test-helper.js";

describe("users", () => {
  it("seeds and authenticates", async () => {
    const { pool } = await openTestDb();
    const store = createUserStore({ pool });
    await store.ensureSeedUser({ username: "hmq", password: "qwer.123" });
    assert.equal(await store.authenticate("hmq", "bad"), null);
    const user = await store.authenticate("hmq", "qwer.123");
    assert.equal(user.username, "hmq");
    assert.ok(user.id >= 1);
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
    const { pool } = await openTestDb();
    await pool.query(
      "INSERT INTO users (id, username, password_hash, created_at) VALUES (1,'sess','x',NOW()) ON CONFLICT DO NOTHING"
    );
    const store = createSessionStore({ pool });
    const t1 = await store.issueRefresh(1);
    const hit = await store.consumeRefresh(t1);
    assert.deepEqual(hit, { userId: 1 });
    assert.equal(await store.consumeRefresh(t1), null);
  });
});

after(async () => {
  await closeTestDb();
});
