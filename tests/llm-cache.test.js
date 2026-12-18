import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  llmCacheKey,
  getLlmCache,
  setLlmCache,
  resolveLlmCache,
} from "../shared/llm-cache.js";
import { chatCompletions } from "../shared/llm.js";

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

describe("llmCacheKey", () => {
  it("is stable for same messages and model", async () => {
    const params = {
      model: "gpt-4o-mini",
      temperature: 0.8,
      messages: [
        { role: "system", content: "hi" },
        { role: "user", content: "prompt" },
      ],
    };
    const a = await llmCacheKey(params);
    const b = await llmCacheKey(params);
    assert.equal(a, b);
    assert.match(a, /^llm:[a-f0-9]{64}$/);
  });

  it("changes when user content changes", async () => {
    const base = {
      model: "m",
      temperature: 0.1,
      messages: [{ role: "user", content: "a" }],
    };
    const a = await llmCacheKey(base);
    const b = await llmCacheKey({
      ...base,
      messages: [{ role: "user", content: "b" }],
    });
    assert.notEqual(a, b);
  });
});

describe("chat cache store", () => {
  it("returns the stored reply and skips the model", async () => {
    const text = await chatCompletions({
      apiBaseUrl: "https://invalid.example",
      apiKey: "x",
      model: "deepseek-flash",
      temperature: 0.2,
      maxTokens: 1200,
      messages: [{ role: "user", content: "同一段脚本" }],
      cache: {
        store: {
          async get() {
            return { text: "已缓存的回复" };
          },
          async put() {
            throw new Error("不应该再写");
          },
        },
      },
    });
    assert.equal(text, "已缓存的回复");
  });
});

describe("llm cache roundtrip", () => {
  it("stores and returns model text", async () => {
    const storage = memoryStorage();
    const key = "llm:abc";
    assert.equal(await getLlmCache(key, storage), null);
    await setLlmCache(key, { text: "## 拆解\n内容" }, storage);
    const hit = await getLlmCache(key, storage);
    assert.equal(hit.text, "## 拆解\n内容");
  });

  it("resolve prefers local without cloud settings", async () => {
    const storage = memoryStorage();
    await setLlmCache("llm:1", { text: "本地模型输出" }, storage);
    const hit = await resolveLlmCache("llm:1", { syncEnabled: false }, storage);
    assert.equal(hit.text, "本地模型输出");
    assert.equal(hit.source, "local");
  });
});