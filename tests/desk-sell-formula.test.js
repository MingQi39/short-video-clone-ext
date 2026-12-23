import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildDeskPlanMessages, countVoiceChars, createDeskPlan, writingRequestMiss } from "../shared/desk-plan.js";

const LOCKED_LINE = "我要是不把它卖爆，我都对不起商家给我的价格";
const all = (messages) => messages.map((m) => m.content).join("\n");

function assertFormulaLogic(text) {
  assert.ok(text.includes("高优先级指的是这套结构逻辑"));
  assert.ok(text.includes("开头讲这个价有多好"));
  assert.ok(text.includes("这个价让人觉得便宜"));
  assert.ok(text.includes("这是意思，不是台词") || text.includes("这是要表达的意思，不是台词"));
  assert.equal(text.includes("不把它卖出去就觉得对不起给这个价的人"), false);
  assert.equal(text.includes("价格好到不卖就亏心"), false);
  assert.ok(text.includes("结尾的逻辑"));
  assert.ok(text.includes("每次换说法"));
  assert.ok(text.includes("优先级高于其他写法") || text.includes("结构逻辑优先"));
  assert.equal(text.includes(LOCKED_LINE), false);
  assert.equal(text.includes("意思不能换，也不能换成别的开头"), false);
  assert.equal(text.includes("跟白给的一样"), false);
}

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
  return ["## 画面", ...times.map((t) => "- " + t + " | 画面"), "", "## 全程文案", "文案：这包饼干一掰开就掉渣，咬一口还是酥的。", "为什么：描述这包饼干。"].join("\n");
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
  it("零食、饮品首次生成的提示词带结构逻辑，不锁原话", () => {
    for (const input of [voice, snack]) assertFormulaLogic(all(buildDeskPlanMessages(input)));
  });

  it("只展示也带结构逻辑，不锁原话", () => {
    assertFormulaLogic(all(buildDeskPlanMessages(show)));
  });

  it("重新生成、基于历史版本、写了修改要求时仍带结构逻辑", () => {
    assertFormulaLogic(all(buildDeskPlanMessages({ ...voice, previousVoice: "上一版配音。" })));
    const edit = all(buildDeskPlanMessages({ ...voice, previousVoice: "上一版配音。", extraPrompt: "结尾换一种说法" }));
    assert.ok(edit.includes("高优先级指的是这套结构逻辑"));
    assert.ok(edit.includes("这个价让人觉得便宜"));
    assert.ok(edit.includes("没提到的开头和句子保留"));
    assert.equal(edit.includes(LOCKED_LINE), false);
    assertFormulaLogic(all(buildDeskPlanMessages({
      ...voice,
      basedOnVersion: true,
      previousPlan: { form: "voice", beats: [{ time: "0–18秒", visual: "画面", spoken: "旧配音" }], voice: { text: "旧配音" }, cover: { line: "苹果汁" } },
    })));
  });

  it("知识库为空或不带这条笔记时，结构逻辑仍在提示词里", () => {
    assertFormulaLogic(all(buildDeskPlanMessages({ ...voice, knowledge: "" })));
    assertFormulaLogic(all(buildDeskPlanMessages({ ...voice, knowledge: "### 别的笔记\n内容" })));
  });

  it("事实里要求第一句短、不要逗号、把内容放到前面时，不再锁死原来的开头", () => {
    const request = "第一句短点，就一句不要有逗号，十来块到手十瓶和配料表都放在前面说";
    const text = all(buildDeskPlanMessages({ ...voice, extraPrompt: request }));
    assert.ok(text.includes(request));
    assert.ok(text.includes("开头和顺序按用户这次写的要求"));
    assert.equal(text.includes("意思不能换，也不能换成别的开头"), false);
    assert.equal(
      writingRequestMiss({ ...voice, extraPrompt: request }, "我要是不把它卖爆，都对不起商家给我的价格！十来块到手十瓶，跟白给的一样！"),
      "第一句里还有逗号。你要求第一句就一句，不要逗号。"
    );
    assert.equal(writingRequestMiss({ ...voice, extraPrompt: request }, "十来块到手十瓶！配料表干净，酸甜是凤梨本身的～"), "");
    assert.equal(
      writingRequestMiss({ ...voice, extraPrompt: request }, "十来块到手十瓶！跟白给的一样！配料表干净，酸甜是凤梨本身的～"),
      "「配料表」没有放在前面说。"
    );
  });

  it("要求某句放在第二句、后面再说指定内容时，放在第一句就不算做到", () => {
    const request = "十来块到手十瓶！放在第二句话，然后说一下是100%凤梨汁";
    const text = all(buildDeskPlanMessages({ ...voice, previousVoice: "上一版。", extraPrompt: request }));
    assert.ok(text.includes(request));
    assert.ok(text.includes("开头和顺序按用户这次写的要求"));
    assert.ok(text.includes("第2句必须说到「十来块到手十瓶」"));
    assert.ok(text.includes("第2句的下一句必须接着说「100%凤梨汁」"));
    assert.equal(text.includes("意思不能换，也不能换成别的开头"), false);
    assert.equal(
      writingRequestMiss(
        { ...voice, extraPrompt: request },
        "十来块到手十瓶！配料表也干净。这是100%凤梨汁！我本来随手拿的，喝完还想再买～"
      ),
      "「十来块到手十瓶」没有放在第2句。"
    );
    assert.equal(
      writingRequestMiss(
        { ...voice, extraPrompt: request },
        "这盒我先拆开看看！十来块到手十瓶！这是100%凤梨汁！配料表也干净～"
      ),
      ""
    );
    assert.equal(
      writingRequestMiss(
        { ...voice, extraPrompt: request },
        "这盒我先拆开看看！十来块到手十瓶！配料表也干净。这是100%凤梨汁！"
      ),
      "第2句后面没有接着说「100%凤梨汁」。"
    );
  });

  it("成分放在第二句、价格放在最后时，按这个要求核对", () => {
    const request = "加了MCT椰子油，没有蔗糖；这个成分放在前面第二句话；五盒寸泉生酮速溶黑咖啡，到手才49.9；价格放在最后";
    const desk = { ...voice, previousVoice: "上一版配音。", extraPrompt: request };
    const prompt = all(buildDeskPlanMessages(desk));
    assert.ok(prompt.includes("第2句必须说到「加了MCT椰子油，没有蔗糖」"));
    assert.ok(prompt.includes("最后一句必须说到「五盒寸泉生酮速溶黑咖啡，到手才49.9」"));
    assert.equal(
      writingRequestMiss(desk, "这个价我先说清楚！加了MCT椰子油，没有蔗糖！五盒寸泉生酮速溶黑咖啡，苦香干净～到手才49.9！"),
      ""
    );
    assert.equal(
      writingRequestMiss(desk, "这个价我先说清楚！五盒寸泉生酮速溶黑咖啡苦香干净！加了MCT椰子油，没有蔗糖！到手才49.9！"),
      "「加了MCT椰子油，没有蔗糖」没有放在第2句。"
    );
    assert.equal(
      writingRequestMiss(desk, "到手才49.9！加了MCT椰子油，没有蔗糖！五盒寸泉生酮速溶黑咖啡，苦香干净～你也来一盒！"),
      "「五盒寸泉生酮速溶黑咖啡，到手才49.9」没有放在最后一句。"
    );
  });

  it("用户明确要随拍开头时，开头让给随拍，中间和结尾仍按公式", () => {
    const text = all(buildDeskPlanMessages({ ...voice, previousVoice: "上一版。", extraPrompt: "开头用随拍那种低价买来的写法" }));
    assert.ok(text.includes("开头按用户这次写的随拍开头"));
    assert.ok(text.includes("这个价让人觉得便宜"));
    assert.equal(text.includes(LOCKED_LINE), false);
  });

  it("用户禁止随拍开头时，不改成随拍", () => {
    const text = all(buildDeskPlanMessages({ ...voice, extraPrompt: "不要用随拍开头" }));
    assert.equal(text.includes("开头按用户这次写的随拍开头"), false);
  });

  it("用户禁止价格开头时，不再要求开头先讲价格", () => {
    const text = all(buildDeskPlanMessages({ ...voice, extraPrompt: "不要用价格开头" }));
    assert.equal(text.includes("开头讲这个价有多好"), false);
    assert.ok(text.includes("开头和顺序按用户这次写的要求"));
  });

  it("不要把价格放在第一句时，不把它解析成放置指令", () => {
    const text = all(buildDeskPlanMessages({ ...voice, extraPrompt: "不是不能说价格，只是不要放在第一句" }));
    assert.equal(text.includes("第1句必须说到"), false);
    assert.equal(text.includes("开头讲这个价有多好"), false);
  });

  it("只展示禁止价格开头时，也不再要求开头先讲价格", () => {
    const text = all(buildDeskPlanMessages({ ...show, extraPrompt: "不要用价格开头" }));
    assert.equal(text.includes("开头讲这个价有多好"), false);
  });

  it("结果没按事实里的写法要求时，会再改一次，仍不对就不保存", async () => {
    const request = "第一句短点，就一句不要有逗号，十来块到手十瓶和配料表都放在前面说";
    const ignored = "我要是不把它卖爆，都对不起商家给我的价格！" + han(88);
    const followed = "十来块到手十瓶！配料表干净！" + han(94);
    const model = recorder([voiceOut(ignored), voiceOut(followed)]);
    const plan = await createDeskPlan({ ...voice, extraPrompt: request, complete: model });
    assert.ok(model.calls.length >= 2);
    assert.ok(all(model.calls[1]).includes("没有按用户写的要求生成"));
    assert.equal(plan.voice.text, followed);
    const stuck = recorder([voiceOut(ignored)]);
    await assert.rejects(
      () => createDeskPlan({ ...voice, extraPrompt: request, complete: stuck }),
      /没有按你写的要求生成/
    );
  });

  it("配音字数不对的改写请求仍带公式", async () => {
    const model = recorder([voiceOut(han(30)), voiceOut(han(106))]);
    await createDeskPlan({ ...voice, complete: model });
    assert.ok(model.calls.length >= 2);
    assert.ok(all(model.calls[1]).includes("朗读时长不对"));
    assertFormulaLogic(all(model.calls[1]));
  });

  it("分镜时间不对的改写请求仍带公式，只展示也一样", async () => {
    const model = recorder([showOut("0–6秒", "6–12秒"), showOut("0–6秒", "6–18秒")]);
    await createDeskPlan({ ...show, complete: model });
    assert.ok(model.calls.length >= 2);
    assert.ok(all(model.calls[1]).includes("分镜的时间没有对上"));
    assertFormulaLogic(all(model.calls[1]));
  });
});
