import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildDeskPlanMessages, countVoiceChars, createDeskPlan } from "../shared/desk-plan.js";

const FORMULA = "我要是不把它卖爆，我都对不起商家给我的价格";
const all = (messages) => messages.map((m) => m.content).join("\n");

const voice = { category: "饮品", name: "阿克苏苹果汁", sellingPoint: "配料只有苹果", durationSec: 18, form: "voice" };
const snack = { category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 18, form: "voice" };
const show = { category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 18, form: "show" };

function han(n) {
  const base = "这罐苹果汁我是随手拿的倒出来尝一口真有点惊喜配料表就一行苹果喝着清淡不甜这个我会回购闻着是清爽的苹果香入口酸甜不齁";
  let text = "";
  while (countVoiceChars(text) < n) text += base[countVoiceChars(text) % base.length];
  let k = 0;
  return text.replace(/(.{9})(?=.)/g, (m) => m + (++k % 3 === 0 ? "～" : "，")) + "。";
}

function voiceOut(text) {
  const half = Math.floor(text.length / 2);
  return [
    "## 画面",
    "- 0–2秒 | 画面 | " + text.slice(0, half),
    "- 2–18秒 | 画面 | " + text.slice(half),
    "",
    "## 配音",
    "全文：" + text,
    "",
    "## 封面",
    "主文案：阿克苏苹果汁",
    "为什么：产品短名称。",
  ].join("\n");
}

function showOut(...times) {
  return ["## 画面", ...times.map((t) => "- " + t + " | 画面"), "", "## 封面", "主文案：小饼干", "为什么：短名称。"].join("\n");
}

function recorder(outputs) {
  const calls = [];
  const fn = async (messages) => {
    calls.push(messages);
    return outputs[Math.min(calls.length - 1, outputs.length - 1)];
  };
  fn.calls = calls;
  return fn;
}

describe("高优先级带货公式", () => {
  it("零食、饮品首次生成的提示词都带公式", () => {
    for (const input of [voice, snack]) {
      const text = all(buildDeskPlanMessages(input));
      assert.ok(text.includes(FORMULA));
      assert.ok(text.includes("跟白给的一样"));
      assert.ok(text.includes("结尾文案公式：产品的使用场景"));
      assert.ok(text.includes("优先级高于其他写法"));
    }
  });

  it("只展示也带公式", () => {
    assert.ok(all(buildDeskPlanMessages(show)).includes(FORMULA));
  });

  it("重新生成、基于历史版本、写了修改要求时仍带公式", () => {
    const regen = all(buildDeskPlanMessages({ ...voice, previousVoice: "上一版配音。" }));
    assert.ok(regen.includes(FORMULA));
    const edit = all(buildDeskPlanMessages({ ...voice, previousVoice: "上一版配音。", extraPrompt: "结尾换一种说法" }));
    assert.ok(edit.includes(FORMULA));
    const based = all(buildDeskPlanMessages({
      ...voice,
      basedOnVersion: true,
      previousPlan: { form: "voice", beats: [{ time: "0–18秒", visual: "画面", spoken: "旧配音" }], voice: { text: "旧配音" }, cover: { line: "苹果汁" } },
    }));
    assert.ok(based.includes(FORMULA));
  });

  it("知识库为空或不带这条笔记时，公式仍在提示词里", () => {
    assert.ok(all(buildDeskPlanMessages({ ...voice, knowledge: "" })).includes(FORMULA));
    assert.ok(all(buildDeskPlanMessages({ ...voice, knowledge: "### 别的笔记\n内容" })).includes(FORMULA));
  });

  it("用户明确要随拍开头时，开头让给随拍，中间和结尾仍按公式", () => {
    const text = all(buildDeskPlanMessages({ ...voice, previousVoice: "上一版。", extraPrompt: "开头用随拍那种低价买来的写法" }));
    assert.ok(text.includes("开头按用户这次写的随拍开头"));
    assert.ok(text.includes("跟白给的一样"));
  });

  it("配音字数不对的改写请求仍带公式", async () => {
    const model = recorder([voiceOut(han(30)), voiceOut(han(106))]);
    await createDeskPlan({ ...voice, complete: model });
    assert.ok(model.calls.length >= 2);
    assert.ok(all(model.calls[1]).includes("朗读时长不对"));
    assert.ok(all(model.calls[1]).includes(FORMULA));
  });

  it("分镜时间不对的改写请求仍带公式，只展示也一样", async () => {
    const model = recorder([showOut("0–6秒", "6–12秒"), showOut("0–6秒", "6–18秒")]);
    await createDeskPlan({ ...show, complete: model });
    assert.ok(model.calls.length >= 2);
    assert.ok(all(model.calls[1]).includes("分镜的时间没有对上"));
    assert.ok(all(model.calls[1]).includes(FORMULA));
  });
});
