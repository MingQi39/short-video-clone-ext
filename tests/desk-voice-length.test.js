import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDeskPlanMessages,
  countVoiceChars,
  createDeskPlan,
  estimateVoiceSeconds,
  requestedVoiceChars,
  stripVoiceColor,
  voiceBudget,
  voiceBudgetFor,
  voiceFitText,
} from "../shared/desk-plan.js";

/** 造一段正好 n 个字（只数汉字）的配音。 */
function spoken(n, seed = "我") {
  const base = "这罐苹果汁我是随手拿的倒出来尝一口真有点惊喜配料表就一行苹果喝着清淡不甜这个我会回购闻着是清爽的苹果香入口酸甜不齁";
  let text = "";
  while (countVoiceChars(text) < n) text += base[(countVoiceChars(text) + seed.charCodeAt(0)) % base.length];
  // 加上常见的停顿和拖音，接近真实口播的标点密度。
  let k = 0;
  text = text.replace(/(.{9})(?=.)/g, (m) => m + (++k % 3 === 0 ? "～" : "，"));
  return text + "！";
}

function output(n, extra = {}) {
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
    "主文案：" + (extra.cover ?? "阿克苏苹果汁"),
    "为什么：产品短名称。",
    "画面：手拿着倒出苹果汁，果汁占满画面，包装只在边上。桌面虚化，主体偏暖偏亮。",
    "大字：冰一下更好喝",
    "",
    "## 发布",
    "标题：" + (extra.title ?? "随手拿的苹果汁"),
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
    const next = outputs[Math.min(calls.length - 1, outputs.length - 1)];
    return typeof next === "function" ? next(messages) : next;
  };
  fn.calls = calls;
  return fn;
}

describe("配音字数卡进区间", () => {
  it("18 秒的区间是 105 到 109", () => {
    assert.deepEqual(voiceBudget(18), { sec: 18, target: 107, min: 105, max: 109 });
  });

  it("第一次就在区间里，不再多调模型", async () => {
    const model = fakeModel([output(107)]);
    const plan = await createDeskPlan({ ...base, complete: model });
    assert.equal(model.calls.length, 1);
    assert.equal(plan.voice.fit, "ok");
  });

  it("偏短时按区间改写，直到落进区间", async () => {
    const model = fakeModel([output(99), output(101), output(106)]);
    const plan = await createDeskPlan({ ...base, complete: model });
    assert.equal(model.calls.length, 3);
    assert.equal(plan.voice.chars, 106);
    assert.equal(plan.voice.fit, "ok");
    const fix = model.calls[1][1].content;
    assert.match(fix, /现在只有 99 个字/);
    assert.match(fix, /估出来在 17.5 到 18.5 秒之间/);
    assert.match(fix, /读完估计要/);
    assert.match(fix, /不要用「然后、其实、就是」灌字/);
  });

  it("偏长时也会改写", async () => {
    const model = fakeModel([output(125), output(108)]);
    const plan = await createDeskPlan({ ...base, complete: model });
    assert.equal(model.calls.length, 2);
    assert.equal(plan.voice.chars, 108);
    assert.match(model.calls[1][1].content, /现在有 125 个字/);
  });

  it("改写时漏掉的封面和标题沿用上一版", async () => {
    const broken = output(106, { cover: "", title: "" }).replace("主文案：\n", "主文案：阿克苏苹果汁\n");
    const model = fakeModel([output(99), broken]);
    const plan = await createDeskPlan({ ...base, complete: model });
    assert.equal(plan.voice.fit, "ok");
    assert.equal(plan.cover.line, "阿克苏苹果汁");
  });

  it("改了几次时长仍差一点，会收到合适秒数再保存", async () => {
    const model = fakeModel([output(99)]);
    const plan = await createDeskPlan({ ...base, complete: model });
    assert.equal(plan.voice.fit, "ok");
    assert.ok(plan.voice.seconds >= 17.5 && plan.voice.seconds <= 18.5);
    assert.ok(model.calls.length >= 2);
  });

  it("改写返回解析不了的内容时继续改，不直接崩", async () => {
    const model = fakeModel([output(99), "乱七八糟", output(107)]);
    const plan = await createDeskPlan({ ...base, complete: model });
    assert.equal(plan.voice.chars, 107);
  });

  it("只展示的片子不做字数改写", async () => {
    const show = "## 画面\n- 0–2秒 | 撕开\n- 2–18秒 | 手持包装\n\n## 全程文案\n文案：这包饼干一掰开就掉渣，咬一口还是酥的，咸香刚好，追剧的时候正好拿来慢慢吃，越嚼越想再吃。谁懂啊！\n为什么：描述这包饼干。\n\n## 封面\n画面：手掰开饼干近景，断面掉渣占满画面。\n大字：追剧就啃这一口\n为什么：给追剧场景。\n";
    const model = fakeModel([show]);
    await createDeskPlan({ ...base, form: "show", complete: model });
    assert.equal(model.calls.length, 1);
  });
});

describe("重新生成按用户写的字数", () => {
  it("认出用户指定的字数", () => {
    assert.equal(requestedVoiceChars("字太少了现在，增加到130个字"), 130);
    assert.equal(requestedVoiceChars("写到一百三十字"), 130);
    assert.equal(requestedVoiceChars("开头不要说天"), null);
    assert.equal(requestedVoiceChars("130毫升的那瓶"), null);
    assert.equal(requestedVoiceChars("字幕短一点"), null);
  });

  it("用户写了 130 个字，提示词按 130 写，不再按时长的区间", () => {
    const desk = { ...base, extraPrompt: "字太少了现在，增加到130个字", previousVoice: "旧的配音" };
    assert.deepEqual(voiceBudgetFor({ ...desk }), { sec: 18, target: 130, min: 128, max: 132, requested: true });
    const text = buildDeskPlanMessages(desk).map((m) => m.content).join("\n");
    assert.match(text, /用户这次要求配音写 130 个字/);
    assert.match(text, /以这次要求为准/);
    assert.doesNotMatch(text, /18 秒就写 107 个字/);
  });

  it("重新生成的结果按 130 个字的区间检查和改写", async () => {
    const model = fakeModel([output(107), output(129)]);
    const plan = await createDeskPlan({
      ...base,
      extraPrompt: "字太少了现在，增加到130个字",
      previousVoice: "旧的配音",
      complete: model,
    });
    assert.equal(model.calls.length, 2);
    assert.equal(plan.voice.chars, 129);
    assert.equal(plan.voice.budget.requested, true);
    assert.equal(plan.voice.fit, "ok");
    assert.match(model.calls[1][1].content, /用户要求写 130 个字/);
    assert.match(model.calls[1][1].content, /用户这次要改的：字太少了现在，增加到130个字/);
    assert.equal(voiceFitText(plan.voice), "129 个字。这次要求 130 个字，按 128 到 132 个字算。");
  });

  it("字幕颜色标记不算字，也不占朗读时长", () => {
    const plain = "十来块到手十瓶！";
    const marked = "{黄}十来块{/黄}到手{红}十瓶{/红}！";
    assert.equal(stripVoiceColor(marked), plain);
    assert.equal(countVoiceChars(marked), countVoiceChars(plain));
    assert.equal(estimateVoiceSeconds(marked), estimateVoiceSeconds(plain));
    const messages = buildDeskPlanMessages(base);
    assert.match(messages.map((item) => item.content).join("\n"), /\{黄\}/);
  });

  it("用户指定字数但多次改不进去，仍保存最接近的一版", async () => {
    const model = fakeModel([output(107)]);
    const plan = await createDeskPlan({ ...base, extraPrompt: "增加到130个字", complete: model });
    assert.equal(plan.voice.fit, "ok");
    assert.ok(plan.voice.chars >= 128 && plan.voice.chars <= 132);
  });
});
