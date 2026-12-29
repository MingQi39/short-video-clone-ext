import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  beatTimelineProblem,
  buildDeskPlanMessages,
  countVoiceChars,
  createDeskPlan,
} from "../shared/desk-plan.js";

const beats = (...times) => times.map((time) => ({ time }));

describe("分镜时间对上所选秒数", () => {
  it("从 0 连续铺到所选秒数才算对", () => {
    assert.equal(beatTimelineProblem(beats("0–2秒", "2–6秒", "6–15秒"), 15), "");
    assert.equal(beatTimelineProblem(beats("0-2 秒", "2~18秒"), 18), "");
    assert.match(beatTimelineProblem(beats("0–2秒", "2–15秒"), 18), /结束在 15 秒/);
    assert.match(beatTimelineProblem(beats("0–2秒", "3–18秒"), 18), /没有接上/);
    assert.match(beatTimelineProblem(beats("1–18秒"), 18), /不是从 0 秒开始/);
    assert.match(beatTimelineProblem(beats("开头"), 18), /看不出起止秒数/);
  });
});

function showOut(...times) {
  return ["## 画面", ...times.map((t) => "- " + t + " | 画面"), "", "## 全程文案", "文案：这包饼干一掰开就掉渣，咬一口还是酥的，咸香刚好，追剧的时候正好拿来慢慢吃，越嚼越想再吃。谁懂啊！", "为什么：描述这包饼干。", "", "## 封面", "画面：手掰开饼干近景，断面掉渣占满画面。", "大字：追剧就啃这一口", "为什么：给追剧场景。"].join("\n");
}

function han(n) {
  const base = "这罐苹果汁我是随手拿的倒出来尝一口真有点惊喜配料表就一行苹果喝着清淡不甜这个我会回购闻着是清爽的苹果香入口酸甜不齁";
  let text = "";
  while (countVoiceChars(text) < n) text += base[countVoiceChars(text) % base.length];
  let k = 0;
  return text.replace(/(.{9})(?=.)/g, (m) => m + (++k % 3 === 0 ? "～" : "，")) + "。";
}

function voiceOut(text, times) {
  return [
    "## 画面",
    ...times.map((t, i) => "- " + t + " | 画面 | " + (i === 0 ? text.slice(0, 40) : text.slice(40))),
    "",
    "## 配音",
    "全文：" + text,
    "",
    "## 封面",
    "主文案：阿克苏苹果汁",
    "为什么：产品短名称。",
    "画面：手拿着倒出苹果汁，果汁占满画面，包装只在边上。",
    "大字：冰一下更好喝",
  ].join("\n");
}

function fakeModel(outputs) {
  const calls = [];
  const fn = async (messages) => {
    calls.push(messages);
    return outputs[Math.min(calls.length - 1, outputs.length - 1)];
  };
  fn.calls = calls;
  return fn;
}

const show = { category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 18, form: "show" };
const voice = { category: "饮品", name: "阿克苏苹果汁", sellingPoint: "配料只有苹果", durationSec: 18, form: "voice" };
const knowledge = "### 优秀口播写法\n骨架：先说这一口。\n\n### 桌拍结构\n开头要看得见。";

describe("生成后校验分镜时间", () => {
  it("只展示分镜没铺到所选秒数，会让模型重写，改好后保存", async () => {
    const model = fakeModel([showOut("0–2秒", "2–15秒"), showOut("0–2秒", "2–18秒")]);
    const plan = await createDeskPlan({ ...show, complete: model });
    assert.equal(model.calls.length, 2);
    assert.match(model.calls[1][1].content, /分镜的时间没有对上所选的 18 秒/);
    assert.equal(plan.beats.at(-1).time, "2–18秒");
  });

  it("重写 3 次仍对不上，不保存", async () => {
    const model = fakeModel([showOut("0–2秒", "2–15秒")]);
    await assert.rejects(createDeskPlan({ ...show, complete: model }), /分镜时间改了 3 次.*这次没有保存/);
    assert.equal(model.calls.length, 4);
  });

  it("口播分镜中间断开也会重写", async () => {
    const text = han(106);
    const model = fakeModel([voiceOut(text, ["0–2秒", "3–18秒"]), voiceOut(text, ["0–2秒", "2–18秒"])]);
    const plan = await createDeskPlan({ ...voice, complete: model });
    assert.equal(model.calls.length, 2);
    assert.equal(plan.voice.fit, "ok");
  });

  it("用户指定字数时，分镜时间仍要对上所选秒数，字数仍按用户写的", async () => {
    const model = fakeModel([voiceOut(han(130), ["0–2秒", "2–15秒"]), voiceOut(han(130), ["0–2秒", "2–18秒"])]);
    const plan = await createDeskPlan({ ...voice, extraPrompt: "增加到130个字", complete: model });
    assert.equal(model.calls.length, 2);
    assert.equal(plan.voice.budget.requested, true);
    assert.equal(plan.voice.budget.target, 130);
    assert.match(model.calls[1][1].content, /配音内容和字数不要改/);
  });
});

describe("改写请求沿用第一次请求里的总结和知识库", () => {
  it("配音不合格后的改字数请求带上总结和知识库", async () => {
    const model = fakeModel([voiceOut(han(60), ["0–2秒", "2–18秒"]), voiceOut(han(106), ["0–2秒", "2–18秒"])]);
    await createDeskPlan({ ...voice, knowledge, complete: model });
    assert.equal(model.calls.length, 2);
    assert.match(model.calls[0][1].content, /优秀口播写法/);
    assert.match(model.calls[1][1].content, /朗读时长不对/);
    assert.match(model.calls[1][1].content, /优秀口播写法/);
    assert.match(model.calls[1][1].content, /桌拍结构/);
  });

  it("分镜时间改写请求也带上总结和知识库", async () => {
    const model = fakeModel([showOut("0–2秒", "2–15秒"), showOut("0–2秒", "2–18秒")]);
    await createDeskPlan({ ...show, knowledge, complete: model });
    assert.match(model.calls[1][1].content, /优秀口播写法/);
    assert.match(model.calls[1][1].content, /桌拍结构/);
  });

  it("没有知识库时改写请求不多出知识库一段", async () => {
    const messages = buildDeskPlanMessages(voice);
    assert.doesNotMatch(messages[1].content, /## 知识库/);
  });
});
