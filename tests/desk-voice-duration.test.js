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

  it("16 秒至少允许到估计 16.5 秒，避免差 0.1 秒就整单作废", () => {
    const b = voiceDurationBudget(16);
    assert.equal(b.minSec, 15.5);
    assert.equal(b.maxSec, 16.5);
  });

  it("判断和页面显示用同一位小数，估出来 16.5 秒的 16 秒口播直接通过", async () => {
    const text = nearSeconds(85, 16.5);
    assert.equal(countVoiceChars(text), 85);
    assert.equal(Math.round(estimateVoiceSeconds(text) * 10) / 10, 16.5);
    const model = fakeModel([output16(text)]);
    const plan = await createDeskPlan({
      category: "零食",
      name: "淘味熊卷卷土豆",
      sellingPoint: "一大桶罐，量很足",
      durationSec: 16,
      form: "voice",
      complete: model,
    });
    assert.equal(model.calls.length, 1);
    assert.equal(plan.voice.fit, "ok");
    assert.equal(plan.voice.seconds, 16.5);
    assert.match(voiceFitText(plan.voice), /估计 15.5 到 16.5 秒算合适，合适/);
  });

  it("偏长时改写可以减停顿，不再要求标点一律不删", async () => {
    const long = nearSeconds(85, 17.2);
    const ok = nearSeconds(85, 16.5);
    const model = fakeModel([output16(long), output16(ok)]);
    const plan = await createDeskPlan({
      category: "零食",
      name: "淘味熊卷卷土豆",
      sellingPoint: "一大桶罐，量很足",
      durationSec: 16,
      form: "voice",
      complete: model,
    });
    assert.equal(model.calls.length, 2);
    assert.equal(plan.voice.fit, "ok");
    const fix = model.calls[1][1].content;
    assert.match(fix, /朗读时长不对/);
    assert.match(fix, /停顿|拖音|「～」|「！」/);
    assert.doesNotMatch(fix, /标点不要删/);
  });
});

function nearSeconds(chars, target) {
  const base = "这罐土豆我是拆开才发现的一大桶罐量很足吃起来酥脆咸香脆脆的很入味儿马铃薯含量超二十空心酥脆追剧来一罐我还会再买没吃过的也拆一罐试试这个味道真的可以啊朋友们再来一份也行啊再拆一罐";
  let han = "";
  for (const ch of base) {
    if (countVoiceChars(han) >= chars) break;
    han += ch;
  }
  while (countVoiceChars(han) < chars) han += "啊";
  let best = han + "！";
  let bestGap = Math.abs((Math.round(estimateVoiceSeconds(best) * 10) / 10) - target);
  for (let every = 3; every <= 12; every += 1) {
    for (const marks of [["，"], ["！"], ["～"], ["，", "～"], ["，", "！"], ["！", "～"], ["，", "。", "～"]]) {
      for (let extra = 0; extra <= 8; extra += 1) {
        let i = 0;
        let m = 0;
        const text = han.replace(/.(?=.)/g, (ch) => {
          i += 1;
          if (i % every !== 0) return ch;
          const mark = marks[m % marks.length];
          m += 1;
          return ch + mark;
        }) + "！" + "～".repeat(extra);
        const shown = Math.round(estimateVoiceSeconds(text) * 10) / 10;
        const gap = Math.abs(shown - target);
        if (gap < bestGap || (gap === bestGap && shown === target)) {
          best = text;
          bestGap = gap;
        }
      }
    }
  }
  return best;
}

function output16(text) {
  const half = Math.floor(text.length / 2);
  return [
    "## 画面",
    "- 0–2秒 | 撕开倒出 | " + text.slice(0, half),
    "- 2–16秒 | 手持这一罐 | " + text.slice(half),
    "",
    "## 配音",
    "全文：" + text,
    "",
    "## 封面",
    "主文案：卷卷土豆",
    "为什么：产品短名称。",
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
