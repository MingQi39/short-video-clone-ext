import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { deriveKey, encryptJson, decryptJson } from "../src/crypto-box.js";
import { createStore } from "../src/store.js";
import { createLlmStore } from "../src/llm-store.js";
import { createAsrStore } from "../src/asr-store.js";
import { closeTestDb, openTestDb, seedUser } from "./pg-test-helper.js";

describe("crypto-box", () => {
  it("roundtrips json", () => {
    const key = deriveKey("test-encryption-key-32");
    const box = encryptJson(key, { hello: "世界", n: 1 });
    assert.equal(decryptJson(key, box).hello, "世界");
  });
});

describe("store", () => {
  it("put/get with revision", async () => {
    const { pool } = await openTestDb();
    await seedUser(pool, { id: 1, username: "u1" });
    const store = createStore({
      pool,
      key: deriveKey("test-encryption-key-32"),
      userId: 1,
    });
    const empty = await store.getSnapshot();
    assert.equal(empty.revision, 0);
    assert.equal(empty.payload, null);

    const first = await store.putSnapshot({
      expectedRevision: 0,
      payload: { settings: { apiKey: "sk-1" }, playbookEntries: [] },
    });
    assert.equal(first.revision, 1);

    const got = await store.getSnapshot();
    assert.equal(got.payload.settings.apiKey, "sk-1");

    await assert.rejects(
      () => store.putSnapshot({ expectedRevision: 0, payload: { x: 1 } }),
      (e) => e.code === "CONFLICT"
    );

    const second = await store.putSnapshot({
      expectedRevision: 1,
      payload: { settings: { apiKey: "sk-2" } },
    });
    assert.equal(second.revision, 2);
  });
});

describe("asr-store", () => {
  it("put/get by cache key", async () => {
    const { pool } = await openTestDb();
    await seedUser(pool, { id: 1, username: "u1" });
    const store = createAsrStore({
      pool,
      key: deriveKey("test-encryption-key-32"),
      userId: 1,
    });
    assert.equal(await store.get("aweme:1"), null);
    await store.put("aweme:1", { text: "识别出的脚本", mediaUrl: "https://example.com/a.mp4" });
    const hit = await store.get("aweme:1");
    assert.equal(hit.text, "识别出的脚本");
    assert.equal(hit.mediaUrl, "https://example.com/a.mp4");
  });
});

describe("llm-store", () => {
  it("put/get by cache key", async () => {
    const { pool } = await openTestDb();
    await seedUser(pool, { id: 1, username: "u1" });
    const store = createLlmStore({
      pool,
      key: deriveKey("test-encryption-key-32"),
      userId: 1,
    });
    assert.equal(await store.get("llm:1"), null);
    await store.put("llm:1", { text: "模型原文" });
    const hit = await store.get("llm:1");
    assert.equal(hit.text, "模型原文");
  });
});

after(async () => {
  await closeTestDb();
});
