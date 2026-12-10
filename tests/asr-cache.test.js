import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { asrCacheKey, getAsrCache, setAsrCache, resolveAsrCache } from "../shared/asr-cache.js";
import { mergeAsrMaps } from "../shared/sync.js";

function memoryStorage() {
  const bag = {};
  return {
    async get(keys) {
      if (typeof keys === "string") return { [keys]: bag[keys] };
      const out = {};
      for (const k of keys) out[k] = bag[k];
      return out;
    },
    async set(obj) {
      Object.assign(bag, obj);
    },
  };
}

describe("asrCacheKey", () => {
  it("prefers aweme id from page url", () => {
    assert.equal(
      asrCacheKey({
        pageUrl: "https://www.douyin.com/video/712345?x=1",
        mediaUrl: "https://cdn.example/a.mp4",
      }),
      "aweme:712345"
    );
  });

  it("strips media query for stable key", () => {
    assert.equal(
      asrCacheKey({
        pageUrl: "https://www.douyin.com/",
        mediaUrl: "https://cdn.example/path/v?sign=1&t=2",
      }),
      "media:https://cdn.example/path/v"
    );
  });
});

describe("asr cache roundtrip", () => {
  it("stores and returns text", async () => {
    const storage = memoryStorage();
    const key = "aweme:1";
    assert.equal(await getAsrCache(key, storage), null);
    await setAsrCache(key, { text: "你好口播", mediaUrl: "https://a" }, storage);
    const hit = await getAsrCache(key, storage);
    assert.equal(hit.text, "你好口播");
    assert.equal(hit.mediaUrl, "https://a");
  });

  it("resolve prefers local without cloud settings", async () => {
    const storage = memoryStorage();
    await setAsrCache("aweme:2", { text: "本地口播" }, storage);
    const hit = await resolveAsrCache("aweme:2", { syncEnabled: false }, storage);
    assert.equal(hit.text, "本地口播");
    assert.equal(hit.source, "local");
  });
});

describe("mergeAsrMaps", () => {
  it("keeps newer by at", () => {
    const merged = mergeAsrMaps(
      { "aweme:1": { text: "old", at: 1 } },
      { "aweme:1": { text: "new", at: 2 }, "aweme:2": { text: "b", at: 3 } }
    );
    assert.equal(merged["aweme:1"].text, "new");
    assert.equal(merged["aweme:2"].text, "b");
  });
});
