import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { deriveKey, encryptJson, decryptJson } from "../src/crypto-box.js";
import { createStore } from "../src/store.js";
import { createAsrStore } from "../src/asr-store.js";
import { createLlmStore } from "../src/llm-store.js";
import { createNicheStore } from "../src/niche-store.js";

describe("crypto-box", () => {
  it("roundtrips json", () => {
    const key = deriveKey("test-encryption-key-32");
    const box = encryptJson(key, { hello: "世界", n: 1 });
    assert.equal(decryptJson(key, box).hello, "世界");
  });
});

describe("store", () => {
  it("put/get with revision", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sync-store-"));
    try {
      const store = createStore({
        dataDir: dir,
        key: deriveKey("test-encryption-key-32"),
        userId: "1",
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
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("llm-store", () => {
  it("put/get by cache key", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "llm-store-"));
    try {
      const store = createLlmStore({
        dataDir: dir,
        key: deriveKey("test-encryption-key-32"),
        userId: "1",
      });
      assert.equal(await store.get("llm:1"), null);
      await store.put("llm:1", { text: "模型原文" });
      const hit = await store.get("llm:1");
      assert.equal(hit.text, "模型原文");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("niche-store", () => {
  it("put/get a niche brief", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "niche-store-"));
    try {
      const store = createNicheStore({
        dataDir: dir,
        key: deriveKey("test-encryption-key-32"),
        userId: "1",
      });
      assert.equal(await store.get("不露脸饮品制作"), null);
      await store.put("不露脸饮品制作", {
        niche: "不露脸饮品制作",
        summary: "## 标题\n先写结果",
        updatedAt: "2026-12-11T00:00:00.000Z",
      });
      const hit = await store.get("不露脸饮品制作");
      assert.match(hit.summary, /先写结果/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("asr-store", () => {
  it("put/get by cache key", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "asr-store-"));
    try {
      const store = createAsrStore({
        dataDir: dir,
        key: deriveKey("test-encryption-key-32"),
        userId: "1",
      });
      assert.equal(await store.get("aweme:1"), null);
      await store.put("aweme:1", { text: "口播ABC", mediaUrl: "https://a" });
      const hit = await store.get("aweme:1");
      assert.equal(hit.text, "口播ABC");
      assert.equal(hit.mediaUrl, "https://a");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
