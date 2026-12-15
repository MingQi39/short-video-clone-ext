import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { reviseFavoriteFromParts } from "../src/favorite-revise.js";

const settings = {
  apiKey: "sk-test",
  model: "demo",
  apiBaseUrl: "https://example.com/v1",
  defaultNiche: "晚饭",
  defaultDurationSec: 30,
  minViralScore: 60,
};

const item = {
  id: "fav-1",
  niche: "口播",
  platform: "xhs",
  script: {
    index: 1,
    viralScore: 40,
    viralReason: "开头不够具体",
    subtitleScript: "原来的口播会提价格",
    hook: "原来的钩子",
    douyinTitle: "原来的标题",
  },
};

function rewriteText() {
  return `## 文案 1
字幕文案：晚饭只做两道菜，第三天就不想再点外卖
反差钩子：少做一道，反而吃完了
抖音标题：晚饭只做两道菜`;
}

describe("收藏文案改写", () => {
  it("asks for a model before calling upstream", async () => {
    let calls = 0;
    const out = await reviseFavoriteFromParts({
      item,
      settings: {},
      note: "别提价格",
      complete: async () => {
        calls += 1;
        return "{}";
      },
    });
    assert.equal(calls, 0);
    assert.equal(out.status, 400);
    assert.match(out.json.error, /API Key/);
  });

  it("rewrites from the user's note and keeps the higher score", async () => {
    const prompts = [];
    const out = await reviseFavoriteFromParts({
      item,
      settings,
      note: "别提价格",
      complete: async ({ messages }) => {
        const text = messages.map((message) => message.content).join("\n");
        prompts.push(text);
        if (text.includes("待评文案")) {
          return JSON.stringify({
            scripts: [{ index: 1, score: 82, reason: "开头有具体晚饭" }],
          });
        }
        return rewriteText();
      },
    });
    assert.equal(out.status, 200);
    assert.equal(out.json.ok, true);
    assert.equal(out.json.unchanged, false);
    assert.match(prompts[0], /别提价格/);
    assert.equal(out.json.script.viralScore, 82);
    assert.match(out.json.script.subtitleScript, /两道菜/);
    assert.match(out.json.message, /40% → 82%/);
  });

  it("leaves the original when the new score does not win", async () => {
    const out = await reviseFavoriteFromParts({
      item: {
        ...item,
        script: { ...item.script, viralScore: 80 },
      },
      settings,
      note: "",
      complete: async ({ messages }) => {
        const text = messages.map((message) => message.content).join("\n");
        if (text.includes("待评文案")) {
          return JSON.stringify({
            scripts: [{ index: 1, score: 62, reason: "没超过原文" }],
          });
        }
        return rewriteText();
      },
    });
    assert.equal(out.status, 200);
    assert.equal(out.json.unchanged, true);
    assert.match(out.json.message, /没超过/);
  });
});
