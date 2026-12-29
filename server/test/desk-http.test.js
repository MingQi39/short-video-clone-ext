import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runDeskFromBody } from "../src/desk-http.js";
import { countVoiceChars, estimateVoiceSeconds } from "../../shared/desk-plan.js";

function memoryStore() {
  const entries = new Map();
  return {
    entries,
    async get(key) {
      return entries.get(key) || null;
    },
    async put(key, value) {
      entries.set(key, value);
    },
  };
}

function spoken(chars) {
  const base = "这罐土豆我是拆开才发现的一大桶罐量很足吃起来酥脆咸香脆脆的很入味儿";
  let text = "";
  while (countVoiceChars(text) < chars) text += base[countVoiceChars(text) % base.length];
  let k = 0;
  return text.replace(/(.{9})(?=.)/g, (m) => m + (++k % 3 === 0 ? "～" : "，")) + "。";
}

function planText(text, endSec) {
  const half = Math.floor(text.length / 2);
  return [
    "## 画面",
    "- 0–2秒 | 撕开倒出 | " + text.slice(0, half),
    "- 2–" + endSec + "秒 | 手持这一罐 | " + text.slice(half),
    "",
    "## 配音",
    "全文：" + text,
    "",
    "## 封面",
    "主文案：卷卷土豆",
    "为什么：产品短名称。",
    "画面：手掰开土豆卷近景，断面占满画面，包装只在边上。",
    "大字：追剧就啃这一口",
    "",
    "## 发布",
    "标题：一大桶土豆",
    "简介：吃起来酥脆。",
    "话题：土豆 零食",
    "",
    "## 合规",
    "- 包装上的字够用",
  ].join("\n");
}

const settings = {
  providerId: "custom",
  apiBaseUrl: "https://example.test/v1",
  apiKey: "test-key",
  model: "test-model",
};

const body = {
  category: "零食",
  name: "淘味熊卷卷土豆",
  sellingPoint: "一大桶罐，量很足",
  durationSec: 16,
  form: "voice",
  knowledge: "",
};

describe("脚本生成失败不锁死下一次", () => {
  it("配音秒数不对时收到合适秒数再保存", async () => {
    const short = spoken(40);
    assert.equal(countVoiceChars(short), 40);
    assert.ok(estimateVoiceSeconds(short) < 15.5);
    const output = planText(short, 16);
    const store = memoryStore();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: output } }] }),
      text: async () => "",
    });
    try {
      const first = await runDeskFromBody({ body, settings, llmStore: store });
      assert.equal(first.status, 200);
      assert.equal(first.json.result.voice.fit, "ok");
      assert.ok(first.json.result.voice.seconds >= 15.5 && first.json.result.voice.seconds <= 16.5);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("分镜时间始终不合格时不写入缓存，再点生成会重新请求模型", async () => {
    const text = spoken(90);
    const output = planText(text, 10);
    const store = memoryStore();
    let calls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      calls += 1;
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: output } }] }),
        text: async () => "",
      };
    };
    try {
      const first = await runDeskFromBody({ body, settings, llmStore: store });
      assert.equal(first.status, 400);
      assert.match(first.json.error, /这次没有保存/);
      const firstCalls = calls;
      assert.ok(firstCalls >= 1);
      assert.equal(store.entries.size, 0);

      const second = await runDeskFromBody({ body, settings, llmStore: store });
      assert.equal(second.status, 400);
      assert.ok(calls > firstCalls);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
