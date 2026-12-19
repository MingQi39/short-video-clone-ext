import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDeskPlanMessages,
  createDeskPlan,
  normalizeDeskInput,
  parseDeskPlan,
  voiceBudget,
} from "../shared/desk-plan.js";

const SAMPLE = `## 画面
- 0–2秒 | 撕开包装，碎屑落下 | 酥到掉渣
- 2–6秒 | 断面近景 | 层层断面
- 6–12秒 | 咬下一口 | 一口酥
- 12–15秒 | 手持包装 | 看这包

## 封面
主文案：这包饼干酥到掉渣
为什么：卖点就是掉渣，封面只写这一件。

## 合规
- 包装上的字够用
`;

describe("normalizeDeskInput", () => {
  it("accepts snack and drink durations", () => {
    assert.equal(normalizeDeskInput({ category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 15 }).category, "零食");
    assert.equal(normalizeDeskInput({ category: "饮品", name: "气泡水", sellingPoint: "细泡", durationSec: 28 }).durationSec, 28);
  });

  it("rejects other categories and durations", () => {
    assert.throws(() => normalizeDeskInput({ category: "教程", name: "饼干", sellingPoint: "掉渣", durationSec: 15 }));
    assert.throws(() => normalizeDeskInput({ category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 60 }));
    assert.throws(() => normalizeDeskInput({ category: "零食", name: "", sellingPoint: "掉渣", durationSec: 15 }));
  });
});

describe("buildDeskPlanMessages", () => {
  it("asks for one cover line and no voice when the video only shows the product", () => {
    const messages = buildDeskPlanMessages({
      category: "饮品",
      name: "气泡水",
      sellingPoint: "细泡挂杯",
      durationSec: 28,
      form: "show",
      visibleFacts: "倒进杯子有细泡",
    });
    const text = messages.map((item) => item.content).join("\n");
    assert.match(text, /从头到尾只显示一条文案/);
    assert.match(text, /细泡挂杯/);
    assert.match(text, /不要写配音/);
    assert.doesNotMatch(text, /口播/);
  });

  it("asks for a spoken script sized to the duration when voice is on", () => {
    const messages = buildDeskPlanMessages({
      category: "零食",
      name: "饼干",
      sellingPoint: "掉渣",
      durationSec: 15,
      form: "voice",
    });
    const text = messages.map((item) => item.content).join("\n");
    const budget = voiceBudget(15);
    assert.match(text, new RegExp(`${budget.min} 到 ${budget.max}`));
    assert.match(text, /配音/);
    assert.match(text, /用「我」/);
    assert.match(text, /不要把这一镜的动作再念一遍/);
    assert.match(text, /包装上写着/);
    assert.match(text, /好喝得离谱！/);
    assert.match(text, /回购～/);
    assert.match(text, /「！」和「～」都要出现/);
    assert.match(text, /不写人/);
    assert.doesNotMatch(text, /不要写配音/);
  });

  it("keeps a longer voice on the same pitch instead of narrating each shot", () => {
    const messages = buildDeskPlanMessages({
      category: "饮品",
      name: "苹果汁",
      sellingPoint: "NFC",
      durationSec: 28,
      form: "voice",
      visibleFacts: "阿克苏糖心苹果，配料只有苹果汁",
    });
    const text = messages.map((item) => item.content).join("\n");
    assert.match(text, /28 秒/);
    assert.match(text, /产地或做法/);
    assert.match(text, /尝鲜价、冲销量，只有材料里写了才说/);
    assert.doesNotMatch(text, /每一段画面写一句配音/);
  });
});

const VOICE = `## 画面
- 0–2秒 | 撕开包装 | 你听这声
- 2–8秒 | 断面近景 | 是一层一层的
- 8–15秒 | 手持包装 | 就这一包

## 配音
全文：你听这声，是一层一层的，就这一包。

## 封面
主文案：这包饼干酥到掉渣
为什么：封面只写掉渣。

## 合规
- 包装上的字够用
`;

describe("parseDeskPlan", () => {
  it("reads beats, cover and compliance", () => {
    const plan = parseDeskPlan(SAMPLE);
    assert.equal(plan.beats.length, 4);
    assert.equal(plan.beats[0].caption, "酥到掉渣");
    assert.equal(plan.beats[0].captionChars, 4);
    assert.equal(plan.cover.line, "这包饼干酥到掉渣");
    assert.equal(plan.compliance[0], "包装上的字够用");
  });

  it("keeps one cover line and drops per-shot captions for a silent video", () => {
    const plan = parseDeskPlan(SAMPLE, "show");
    assert.equal(plan.form, "show");
    assert.equal(plan.beats[0].caption, "");
    assert.equal(plan.beats[0].visual, "撕开包装，碎屑落下");
    assert.equal(plan.voice, null);
    assert.equal(plan.cover.persistent, true);
  });

  it("reads the spoken lines for a voiceover video", () => {
    const plan = parseDeskPlan(VOICE, "voice");
    assert.equal(plan.form, "voice");
    assert.equal(plan.beats[0].spoken, "你听这声");
    assert.match(plan.voice.text, /就这一包/);
    assert.equal(plan.voice.fit, "short");
  });
});

describe("createDeskPlan", () => {
  it("sends the prompt and parses the model text", async () => {
    let seen = "";
    const plan = await createDeskPlan({
      category: "零食",
      name: "饼干",
      sellingPoint: "掉渣",
      durationSec: 15,
      complete: async (messages) => {
        seen = messages[1].content;
        return SAMPLE;
      },
    });
    assert.match(seen, /饼干/);
    assert.equal(plan.beats.length, 4);
  });
});
