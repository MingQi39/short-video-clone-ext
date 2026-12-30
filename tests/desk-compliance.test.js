import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDeskPlanMessages,
  createDeskCover,
  createDeskPlan,
  createDeskPublish,
  deskComplianceMiss,
} from "../shared/desk-plan.js";
import { loadKnowledgeCards } from "../server/src/knowledge-files.js";
import { retrieveKnowledge } from "../shared/knowledge.js";

const SHOW = `## 画面
- 0–5秒 | 打开包装
- 5–15秒 | 咬一口

## 全程文案
文案：这包饼干一掰开就掉渣，咬一口还是酥的，咸香刚好，追剧的时候正好拿来慢慢吃，越嚼越想再吃。谁懂啊！
为什么：描述这包饼干。

## 封面
画面：手掰开饼干近景，断面掉渣占满画面，包装只在边上。追剧桌面虚化，主体偏暖偏亮。
大字：追剧就啃这一口
为什么：大字给追剧场景，画面先给掉渣。

## 发布
标题：酥到掉渣
简介：自己回购的小饼干。
话题：饼干 零食

## 合规
- 包装上的字够用
`;

const desk = {
  category: "零食",
  name: "饼干",
  sellingPoint: "掉渣",
  durationSec: 15,
  form: "show",
};

function promptOf(input) {
  return buildDeskPlanMessages(input).map((item) => item.content).join("\n");
}

describe("生成提示词带上合规红线", () => {
  it("只展示、口播、封面和发布都写上广告法、平台和食品要求", async () => {
    const show = promptOf(desk);
    const voice = promptOf({ ...desk, form: "voice" });
    const coverCalls = [];
    await createDeskCover({
      plan: {
        ...desk,
        beats: [{ time: "0–5秒", visual: "打开包装" }, { time: "5–15秒", visual: "咬一口" }],
        cover: { line: "这包饼干一掰开就掉渣。", hook: "", shot: "" },
      },
      complete: async (messages) => {
        coverCalls.push(messages);
        return `## 封面
画面：手掰开饼干近景，断面掉渣占满画面，包装只在边上。追剧桌面虚化，主体偏暖偏亮。
大字：追剧就啃这一口
为什么：大字给追剧场景，画面先给掉渣。`;
      },
    });
    const publishCalls = [];
    await createDeskPublish({
      plan: {
        ...desk,
        beats: [{ time: "0–5秒", visual: "打开包装" }, { time: "5–15秒", visual: "咬一口" }],
        cover: { line: "这包饼干一掰开就掉渣。", hook: "追剧就啃这一口", shot: "手掰开饼干近景，断面掉渣占满画面，包装只在边上。" },
      },
      complete: async (messages) => {
        publishCalls.push(messages);
        return `## 发布
标题：酥到掉渣
简介：自己回购的小饼干。
话题：饼干 零食`;
      },
    });
    const cover = coverCalls[0].map((item) => item.content).join("\n");
    const publish = publishCalls[0].map((item) => item.content).join("\n");
    for (const text of [show, voice, cover, publish]) {
      assert.match(text, /最好/);
      assert.match(text, /全网最低价/);
      assert.match(text, /纯天然/);
      assert.match(text, /零添加/);
      assert.match(text, /无防腐剂|防腐剂/);
      assert.match(text, /无添加剂|添加剂/);
      assert.match(text, /检测报告/);
      assert.match(text, /拉踩/);
      assert.match(text, /医生|厨师/);
      assert.match(text, /私下交易|站外/);
      assert.match(text, /代替正餐/);
      assert.match(text, /产地/);
      assert.match(text, /腐烂|不洁/);
    }
  });
});

describe("生成结果扫描合规红线", () => {
  it("极限词、无检测宣称、拉踩、功效背书、站外导流和食品违规都能扫出来", () => {
    assert.match(deskComplianceMiss({ cover: { line: "这是最好吃的饼干", hook: "追剧就啃这一口", shot: "手掰开饼干近景" } }), /最好/);
    assert.match(deskComplianceMiss({ cover: { hook: "全网最低价", shot: "手掰开饼干近景" } }), /全网最低价/);
    assert.match(deskComplianceMiss({ cover: { line: "纯天然零添加", hook: "追剧就啃这一口", shot: "手掰开饼干近景" } }), /纯天然|零添加/);
    assert.match(deskComplianceMiss({ brief: "无防腐剂无添加剂" }), /防腐剂|添加剂/);
    assert.match(deskComplianceMiss({ brief: "别买别家，他们都是垃圾" }), /拉踩/);
    assert.match(deskComplianceMiss({ voice: { text: "医生推荐这包饼干" } }), /医生/);
    assert.match(deskComplianceMiss({ brief: "想要的加微信私下交易" }), /私下交易|站外|微信/);
    assert.match(deskComplianceMiss({ cover: { line: "一包就能代替正餐", hook: "追剧就啃这一口", shot: "手掰开饼干近景" } }), /代替正餐/);
    assert.match(deskComplianceMiss({ beats: [{ visual: "桌上放着腐烂发霉的饼干" }] }), /腐烂|不洁|发霉/);
    assert.equal(deskComplianceMiss({
      cover: { line: "这包饼干一掰开就掉渣，咬一口还是酥的。谁懂啊！", hook: "追剧就啃这一口", shot: "手掰开饼干近景，断面掉渣占满画面" },
      brief: "自己回购的小饼干。",
      beats: [{ visual: "咬一口" }],
    }), "");
    assert.equal(deskComplianceMiss({ cover: { line: "咬第一口还是酥的", hook: "追剧就啃这一口", shot: "手掰开饼干近景" } }), "");
  });
});

describe("生成时碰到红线会重写", () => {
  it("全程文案写出极限词就再要一次，改掉才保存", async () => {
    const dirty = SHOW.replace("越嚼越想再吃", "最好吃再吃点");
    const calls = [];
    const plan = await createDeskPlan({
      ...desk,
      complete: async (messages) => {
        calls.push(messages);
        return calls.length === 1 ? dirty : SHOW;
      },
    });
    assert.equal(calls.length, 2);
    assert.match(calls[1][1].content, /碰到合规红线/);
    assert.doesNotMatch(plan.cover.line, /最好/);
  });

  it("封面大字宣称无添加就再要一次", async () => {
    const calls = [];
    const next = await createDeskCover({
      plan: {
        ...desk,
        beats: [
          { time: "0–5秒", visual: "打开包装" },
          { time: "5–15秒", visual: "咬一口" },
        ],
        cover: { line: "这包饼干一掰开就掉渣。", hook: "", shot: "" },
        postTitle: "酥到掉渣",
        brief: "自己回购的小饼干。",
        topics: "饼干 零食",
      },
      complete: async (messages) => {
        calls.push(messages);
        if (calls.length === 1) {
          return `## 封面
画面：手掰开饼干近景，断面掉渣占满画面，包装只在边上。
大字：零添加更安心
为什么：写成了无添加。`;
        }
        return `## 封面
画面：手掰开饼干近景，断面掉渣占满画面，包装只在边上。追剧桌面虚化，主体偏暖偏亮。
大字：追剧就啃这一口
为什么：大字给追剧场景，画面先给掉渣。`;
      },
    });
    assert.equal(calls.length, 2);
    assert.equal(next.cover.hook, "追剧就啃这一口");
  });

  it("发布简介引导私下交易就再要一次", async () => {
    const calls = [];
    const next = await createDeskPublish({
      plan: {
        ...desk,
        beats: [
          { time: "0–5秒", visual: "打开包装" },
          { time: "5–15秒", visual: "咬一口" },
        ],
        cover: {
          line: "这包饼干一掰开就掉渣，咬一口还是酥的。",
          hook: "追剧就啃这一口",
          shot: "手掰开饼干近景，断面掉渣占满画面，包装只在边上。",
        },
        postTitle: "酥到掉渣",
        brief: "自己回购的小饼干。",
        topics: "饼干 零食",
      },
      complete: async () => {
        calls.push(1);
        if (calls.length === 1) {
          return `## 发布
标题：酥到掉渣
简介：想便宜的加微信私下交易。
话题：饼干 零食`;
        }
        return `## 发布
标题：酥到掉渣
简介：自己回购的小饼干。追剧的时候正好拿来慢慢吃。
话题：饼干 零食`;
      },
    });
    assert.equal(calls.length, 2);
    assert.doesNotMatch(next.brief, /微信|私下交易/);
  });
});

describe("知识库生成时带上合规原则", () => {
  it("零食生成会选中合规原则", async () => {
    const cards = await loadKnowledgeCards();
    const generated = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    });
    assert.ok(generated.selected.some((card) => card.id === "ad-compliance"));
  });
});
