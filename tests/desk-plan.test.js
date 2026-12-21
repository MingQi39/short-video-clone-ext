import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDeskPlanMessages,
  createDeskPlan,
  normalizeDeskInput,
  parseDeskPlan,
  voiceBudget,
  voiceTarget,
} from "../shared/desk-plan.js";

const SAMPLE = `## 画面
- 0–2秒 | 撕开包装，碎屑落下 | 酥到掉渣
- 2–6秒 | 断面近景 | 层层断面
- 6–12秒 | 咬下一口 | 一口酥
- 12–15秒 | 手持包装 | 看这包

## 封面
主文案：这包饼干酥到掉渣
为什么：卖点就是掉渣，封面只写这一件。

## 发布
标题：酥到掉渣的饼干
简介：自己回购的小饼干，断面一层一层。
话题：饼干 桌拍 零食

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
    assert.equal(normalizeDeskInput({ category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 13 }).durationSec, 13);
    const shots = normalizeDeskInput({
      category: "零食",
      name: "饼干",
      sellingPoint: "掉渣",
      durationSec: 15,
      shots: ["掰开", "  ", ...Array.from({ length: 14 }, (_, index) => `镜头${index}`)],
    }).shots;
    assert.equal(shots[0], "掰开");
    assert.equal(shots.length, 12);
    assert.throws(() => normalizeDeskInput({ category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 3 }));
    assert.throws(() => normalizeDeskInput({ category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 90 }));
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
    assert.equal(voiceTarget(13), 77);
    assert.equal(voiceTarget(15), 89);
    const budget = voiceBudget(15);
    assert.equal(budget.target, 89);
    assert.equal(budget.min, 87);
    assert.equal(budget.max, 91);
    assert.match(text, /15 秒的片子，配音朗读出来要接近 15 秒/);
    assert.doesNotMatch(text, /必须落在 87 到 91/);
    assert.doesNotMatch(text, /## 封面/);
    assert.doesNotMatch(text, /封面主文案/);
    assert.doesNotMatch(text, /只写这一个卖点/);
    assert.doesNotMatch(text, /这次重写/);
    assert.match(text, /配音/);
    assert.match(text, /用「我」/);
    assert.match(text, /不要把这一镜的动作再念一遍/);
    assert.match(text, /包装上写着/);
    assert.match(text, /不要用这些原话/);
    assert.match(text, /一口就停不下来/);
    assert.doesNotMatch(text, /可以说「好喝得离谱」/);
    assert.doesNotMatch(text, /配音是自己怎么发现的/);
    assert.doesNotMatch(text, /先说一口的感觉/);
    assert.doesNotMatch(text, /标点示范/);
    assert.match(text, /「！」和「～」都要出现/);
    assert.match(text, /不要露脸/);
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

  it("folds a rewrite note into the next voice", () => {
    const messages = buildDeskPlanMessages({
      category: "饮品",
      name: "苹果汁",
      sellingPoint: "NFC",
      durationSec: 15,
      form: "voice",
      extraPrompt: "开头不要说天",
    });
    const text = messages.map((item) => item.content).join("\n");
    assert.match(text, /这次重写/);
    assert.match(text, /开头不要说天/);
  });

  it("follows the user's shots instead of the default order", () => {
    const messages = buildDeskPlanMessages({
      category: "饮品",
      name: "苹果汁",
      sellingPoint: "NFC",
      durationSec: 15,
      form: "voice",
      shots: ["罐口特写，拉环还没开", "  ", "沿杯壁倒进杯子", { text: "手持整箱" }],
    });
    const text = messages.map((item) => item.content).join("\n");
    assert.match(text, /罐口特写，拉环还没开/);
    assert.match(text, /沿杯壁倒进杯子/);
    assert.match(text, /手持整箱/);
    assert.match(text, /不要增删/);
    assert.doesNotMatch(text, /写 4 段/);
    assert.doesNotMatch(text, /短片收成这四拍/);
  });

  it("asks a rewrite to leave the previous wording behind", () => {
    const messages = buildDeskPlanMessages({
      category: "饮品",
      name: "苹果汁",
      sellingPoint: "NFC",
      durationSec: 15,
      form: "voice",
      previousVoice: "天！这个我居然现在才喝到",
    });
    const text = messages.map((item) => item.content).join("\n");
    assert.match(text, /上一版/);
    assert.match(text, /居然现在才喝到/);
    assert.match(text, /说法要换/);
  });

  it("edits the previous voice when the user asks to move one sentence", () => {
    const previous = "这罐土豆卷我随手拆的！咬一口脆得直响，咸香一下就上来了。这么大一桶量足，追剧抱着吃，吃完我还会回购～";
    const messages = buildDeskPlanMessages({
      category: "零食",
      name: "土豆卷",
      sellingPoint: "量足",
      durationSec: 15,
      form: "voice",
      previousVoice: previous,
      extraPrompt: "这么大一桶量足；这句话能往前挪一句吗",
    });
    const text = messages.map((item) => item.content).join("\n");
    assert.match(text, /这么大一桶量足；这句话能往前挪一句吗/);
    assert.match(text, /在上一版原文上改，只动要求里说到的地方/);
    assert.match(text, /以用户这次的要求为准/);
    assert.match(text, /不要为了套公式把那句放回去/);
    assert.match(text, /没提到的开头和句子保留/);
    assert.doesNotMatch(text, /原话和句式每次都要换/);
    assert.doesNotMatch(text, /说法要换/);
    assert.doesNotMatch(text, /不要复述上一版的开头/);
    assert.doesNotMatch(text, /每条都要像换了一个人在说/);
    assert.ok(text.includes(previous));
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


describe("desk plan publish meta", () => {
  it("parses title, brief and topics", () => {
    const plan = parseDeskPlan(SAMPLE, "voice");
    assert.equal(plan.postTitle, "酥到掉渣的饼干");
    assert.match(plan.brief, /回购/);
    assert.match(plan.topics, /饼干/);
  });
});
