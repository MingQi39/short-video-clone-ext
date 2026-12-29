import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDeskPlanMessages,
  countVoiceChars,
  createDeskPlan,
  requestedVoiceChange,
  voiceBudgetFor,
  voiceFitText,
} from "../shared/desk-plan.js";

function spoken(n) {
  const base = "这罐苹果汁我是随手拿的倒出来尝一口真有点惊喜配料表就一行苹果喝着清淡不甜这个我会回购闻着是清爽的苹果香入口酸甜不齁";
  let text = "";
  while (countVoiceChars(text) < n) text += base[countVoiceChars(text) % base.length];
  let k = 0;
  return text.replace(/(.{9})(?=.)/g, (m) => m + (++k % 3 === 0 ? "～" : "，")) + "！";
}

function output(n) {
  const text = spoken(n);
  const half = Math.floor(text.length / 2);
  return [
    "## 画面",
    "- 0–2秒 | 倒出苹果汁 | " + text.slice(0, half),
    "- 2–18秒 | 手持整箱 | " + text.slice(half),
    "",
    "## 配音",
    "全文：" + text,
    "",
    "## 封面",
    "主文案：阿克苏苹果汁",
    "为什么：产品短名称。",
    "画面：手拿着倒出苹果汁，果汁占满画面，包装只在边上。桌面虚化，主体偏暖偏亮。",
    "大字：冰一下更好喝",
    "",
    "## 发布",
    "标题：随手拿的苹果汁",
    "简介：喝着清淡不甜。",
    "话题：苹果汁 饮品",
    "",
    "## 合规",
    "- 包装上的字够用",
  ].join("\n");
}

const base = { category: "饮品", name: "阿克苏苹果汁", sellingPoint: "配料只有苹果", durationSec: 18, form: "voice" };
const previous = spoken(99) + "～";

function fakeModel(outputs) {
  const calls = [];
  const fn = async (messages) => {
    calls.push(messages);
    return outputs[Math.min(calls.length - 1, outputs.length - 1)];
  };
  fn.calls = calls;
  return fn;
}

describe("相对字数调整", () => {
  it("认出相对说法，不把加的字数当成目标总字数", () => {
    assert.deepEqual(requestedVoiceChange("现在的基础上再加7个字"), { kind: "relative", delta: 7 });
    assert.deepEqual(requestedVoiceChange("再加七个字"), { kind: "relative", delta: 7 });
    assert.deepEqual(requestedVoiceChange("多写10个字"), { kind: "relative", delta: 10 });
    assert.deepEqual(requestedVoiceChange("减少5个字"), { kind: "relative", delta: -5 });
    assert.deepEqual(requestedVoiceChange("减掉三个字"), { kind: "relative", delta: -3 });
    assert.deepEqual(requestedVoiceChange("增加到130个字"), { kind: "absolute", target: 130 });
    assert.deepEqual(requestedVoiceChange("字太少了现在，增加到130个字"), { kind: "absolute", target: 130 });
    assert.equal(requestedVoiceChange("开头不要说天"), null);
  });

  it("目标是重新生成前那条配音的字数加 7", () => {
    assert.equal(countVoiceChars(previous), 99);
    const budget = voiceBudgetFor({ ...base, extraPrompt: "现在的基础上再加7个字", previousVoice: previous });
    assert.equal(budget.target, 106);
    assert.equal(budget.min, 104);
    assert.equal(budget.max, 108);
    assert.deepEqual(budget.relative, { base: 99, delta: 7 });
  });

  it("提示词写明在上一版基础上加 7 个字，并保留上一版原文", () => {
    const text = buildDeskPlanMessages({ ...base, extraPrompt: "现在的基础上再加7个字", previousVoice: previous })
      .map((m) => m.content)
      .join("\n");
    assert.match(text, /在上一版配音（99 个字）的基础上加 7 个字，所以写 106 个字/);
    assert.match(text, /在上一版原文的基础上改字数/);
    assert.doesNotMatch(text, /说法要换/);
    assert.doesNotMatch(text, /18 秒就写 107 个字/);
  });

  it("模型仍停在原来的 99 个字时，会按 106 个字改写", async () => {
    const model = fakeModel([output(99), output(106)]);
    const plan = await createDeskPlan({
      ...base,
      extraPrompt: "现在的基础上再加7个字",
      previousVoice: previous,
      complete: model,
    });
    assert.equal(model.calls.length, 2);
    assert.equal(plan.voice.chars, 106);
    assert.equal(plan.voice.fit, "ok");
    assert.match(model.calls[1][1].content, /基础上加 7 个字，也就是 106 个字/);
    assert.equal(voiceFitText(plan.voice), "106 个字。这次要求在原来 99 个字的基础上加 7 个字，按 104 到 108 个字算。");
  });

  it("减少若干字也按原来的字数减", async () => {
    const model = fakeModel([output(91)]);
    const plan = await createDeskPlan({
      ...base,
      extraPrompt: "在现在的基础上减少八个字",
      previousVoice: previous,
      complete: model,
    });
    assert.equal(plan.voice.budget.target, 91);
    assert.equal(plan.voice.chars, 91);
    assert.equal(model.calls.length, 1);
  });

  it("相对调整多次仍不到位，仍保存最接近的一版", async () => {
    const model = fakeModel([output(99)]);
    const plan = await createDeskPlan({ ...base, extraPrompt: "现在的基础上再加7个字", previousVoice: previous, complete: model });
    assert.equal(plan.voice.fit, "ok");
    assert.ok(plan.voice.chars >= 104 && plan.voice.chars <= 108);
    assert.notEqual(plan.voice.chars, 99);
  });

  it("在现在的基础上减少5个字时，不能把原来的108个字原样存下来", async () => {
    const previousVoice = "我跟你讲，这罐佤味鸡脚一打开，香得我直咽口水！满满一罐一斤，量大得过分～云南那边的佤味，干香干香，一点不腥，混着装，每一个都入味，越啃越想啃。你瞧这皮，贴骨头特别紧，不是软趴趴那种！好香好脆，干辣椒的香味，嚼着真筋道，反正只有0次和无数次，嘴馋就来一罐！";
    assert.equal(countVoiceChars(previousVoice), 108);
    const same = [
      "## 画面",
      "- 0–2秒 | 打开罐子 | 我跟你讲，这罐佤味鸡脚一打开，香得我直咽口水！",
      "- 2–20秒 | 手持整罐 | 满满一罐一斤，量大得过分～云南那边的佤味，干香干香，一点不腥，混着装，每一个都入味，越啃越想啃。你瞧这皮，贴骨头特别紧，不是软趴趴那种！好香好脆，干辣椒的香味，嚼着真筋道，反正只有0次和无数次，嘴馋就来一罐！",
      "",
      "## 配音",
      "全文：" + previousVoice,
      "",
      "## 封面",
      "画面：手抓鸡脚近景，干香入味占满画面，包装只在边上。",
      "大字：追剧越啃越想啃",
      "为什么：给追剧场景。",
      "",
      "## 发布",
      "标题：佤味鸡脚",
      "简介：干香干香的。",
      "话题：佤味 鸡脚",
    ].join("\n");
    const model = fakeModel([same]);
    const plan = await createDeskPlan({
      category: "零食",
      name: "佤味鸡脚牛皮杂烩",
      sellingPoint: "干爽劲道",
      durationSec: 20,
      form: "voice",
      extraPrompt: "在现在的基础上减少5个字",
      previousVoice,
      complete: model,
    });
    assert.ok(model.calls.length >= 2);
    assert.equal(plan.voice.budget.relative.base, 108);
    assert.equal(plan.voice.budget.relative.delta, -5);
    assert.equal(plan.voice.fit, "ok");
    assert.ok(plan.voice.chars >= 101 && plan.voice.chars <= 105);
    assert.notEqual(plan.voice.text, previousVoice);
    assert.doesNotMatch(plan.voice.text, /[，,、]$/);
    assert.match(plan.voice.text, /[。！？!?～]$/);
  });

  it("没有上一版配音时，相对说法不生效，仍按时长区间", () => {
    const budget = voiceBudgetFor({ ...base, extraPrompt: "现在的基础上再加7个字" });
    assert.equal(budget.target, 107);
    assert.equal(budget.relative, undefined);
  });

  it("绝对目标 130 个字不受影响", async () => {
    const model = fakeModel([output(130)]);
    const plan = await createDeskPlan({
      ...base,
      extraPrompt: "字太少了现在，增加到130个字",
      previousVoice: previous,
      complete: model,
    });
    assert.equal(plan.voice.budget.target, 130);
    assert.equal(plan.voice.budget.relative, undefined);
    assert.equal(plan.voice.chars, 130);
  });

  it("上一版配音超过 400 字也不会被截断后算少", () => {
    const long = spoken(420);
    const budget = voiceBudgetFor({ ...base, extraPrompt: "再加7个字", previousVoice: long });
    assert.equal(budget.relative.base, 420);
  });
});
