import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDeskPlanMessages,
  countVoiceChars,
  createDeskPlan,
  estimateVoiceSeconds,
  voiceDurationBudget,
  voiceFitText,
  voiceSyllables,
} from "../shared/desk-plan.js";

function han(n, tail = "！") {
  const base = "这罐苹果汁我是随手拿的倒出来尝一口真有点惊喜配料表就一行苹果喝着清淡不甜这个我会回购闻着是清爽的苹果香入口酸甜不齁";
  let text = "";
  while (countVoiceChars(text) < n) text += base[countVoiceChars(text) % base.length];
  if (!tail.startsWith("plain")) {
    let k = 0;
    text = text.replace(/(.{9})(?=.)/g, (m) => m + (++k % 3 === 0 ? "～" : "，"));
  }
  return text + tail.replace("plain", "");
}

function output(text) {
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

function fakeModel(outputs) {
  const calls = [];
  const fn = async (messages) => {
    calls.push(messages);
    return outputs[Math.min(calls.length - 1, outputs.length - 1)];
  };
  fn.calls = calls;
  return fn;
}

describe("按估算朗读时长判断", () => {
  it("基础速度从 77 字 13 秒里扣掉一般停顿，18 秒允许约 17.5 到 18.5 秒", () => {
    // 没有标点时，77 个字只算念字的时间，比 13 秒短；加上一般停顿后才接近 13 秒。
    assert.ok(estimateVoiceSeconds(han(77, "plain")) < 13);
    assert.ok(Math.abs(estimateVoiceSeconds(han(77, "")) - 13) < 1.5);
    const b = voiceDurationBudget(18);
    assert.equal(b.mode, "duration");
    assert.equal(b.minSec, 17.5);
    assert.equal(b.maxSec, 18.5);
  });

  it("数字和英文按读出来的音节算", () => {
    assert.equal(voiceSyllables("100").syllables, 2);
    assert.equal(voiceSyllables("250").syllables, 4);
    assert.equal(voiceSyllables("NFC").syllables, 3);
    assert.equal(voiceSyllables("苹果").syllables, 2);
  });

  it("逗号、句号、「！」、「～」都计入停顿或拖音", () => {
    assert.equal(voiceSyllables("好喝好喝").pauseSec, 0);
    assert.ok(voiceSyllables("好喝，好喝。").pauseSec > 0);
    assert.ok(voiceSyllables("好喝、好喝？").pauseSec > 0);
    assert.ok(voiceSyllables("好喝！").pauseSec > voiceSyllables("好喝。").pauseSec);
    assert.ok(voiceSyllables("好喝～").pauseSec > voiceSyllables("好喝！").pauseSec);
    assert.equal(voiceSyllables("好喝……").pauseSec, voiceSyllables("好喝…").pauseSec);
    assert.equal(voiceSyllables("好喝3.5").pauseSec, 0);
  });

  it("标点多的稿子估得更长，字数一样也judged不同".replace("judged", "判断"), () => {
    const few = han(100, "plain");
    const many = han(100, "plain").replace(/(.{6})(?=.)/g, "$1，");
    assert.ok(estimateVoiceSeconds(many) > estimateVoiceSeconds(few) + 1);
  });

  it("拖音多的稿子字少一点也合适，不再只卡 105 到 109", async () => {
    const text = han(101, "plain").replace(/(.{10})(?=.)/g, "$1～");
    assert.ok(countVoiceChars(text) < 105);
    const model = fakeModel([output(text)]);
    const plan = await createDeskPlan({ ...base, complete: model });
    assert.equal(model.calls.length, 1);
    assert.equal(plan.voice.fit, "ok");
    assert.equal(plan.voice.budget.mode, "duration");
  });

  it("字数在旧区间里但估时太长，也会改短", async () => {
    const long = han(108, "～") + "～～～～～～～～～～～～～～～～～～～～";
    const model = fakeModel([output(long), output(han(106, "。"))]);
    const plan = await createDeskPlan({ ...base, complete: model });
    assert.equal(model.calls.length, 2);
    assert.match(model.calls[1][1].content, /读完估计要/);
    assert.equal(plan.voice.fit, "ok");
  });

  it("提示词按朗读时长要求，不再要求固定字数区间", () => {
    const text = buildDeskPlanMessages(base).map((m) => m.content).join("\n");
    assert.match(text, /朗读出来要接近 18 秒/);
    assert.doesNotMatch(text, /必须落在 105 到 109/);
  });

  it("结果页显示估计秒数和合适的秒数范围", async () => {
    const plan = await createDeskPlan({ ...base, complete: fakeModel([output(han(106, "。"))]) });
    const hint = voiceFitText(plan.voice);
    assert.match(hint, /估计朗读约 [\d.]+ 秒/);
    assert.match(hint, /18 秒的片子，估计 17.5 到 18.5 秒算合适/);
    assert.doesNotMatch(hint, /105 到 109/);
  });

  it("用户指定 130 个字时仍按字数，不按时长", async () => {
    const model = fakeModel([output(han(130, "～～～～"))]);
    const plan = await createDeskPlan({ ...base, extraPrompt: "增加到130个字", complete: model });
    assert.equal(plan.voice.budget.requested, true);
    assert.equal(plan.voice.budget.mode, undefined);
    assert.equal(plan.voice.fit, "ok");
    assert.match(voiceFitText(plan.voice), /这次要求 130 个字/);
  });

  it("相对加 7 个字仍按原来的字数加 7", async () => {
    const previous = han(99, "～");
    const plan = await createDeskPlan({
      ...base,
      extraPrompt: "现在的基础上再加7个字",
      previousVoice: previous,
      complete: fakeModel([output(han(106, "～"))]),
    });
    assert.equal(plan.voice.budget.target, 106);
    assert.deepEqual(plan.voice.budget.relative, { base: 99, delta: 7 });
    assert.equal(plan.voice.fit, "ok");
  });
});
