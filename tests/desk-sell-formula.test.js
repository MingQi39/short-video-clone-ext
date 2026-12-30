import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildDeskPlanMessages, countVoiceChars, createDeskPlan, writingRequestMiss } from "../shared/desk-plan.js";
import { pickLibraryScript } from "../shared/exemplars.js";

const LOCKED_LINE = "我要是不把它卖爆，我都对不起商家给我的价格";
const all = (messages) => messages.map((m) => m.content).join("\n");

const library = [
  { id: "a", category: "饮品", title: "甲", script: "这一口清爽得不像话，配料就一行，我还会再买一罐～" },
  { id: "b", category: "饮品", title: "乙", script: "拆开才发现量这么足，入口是本身的甜，晚上冰一下更好喝！" },
  { id: "c", category: "零食", title: "丙", script: "一掰开就掉渣，咬一口还是酥的，我自己会回购。" },
];

function assertNoFixedFormula(text) {
  assert.equal(text.includes("高优先级带货公式"), false);
  assert.equal(text.includes("开头讲这个价有多好"), false);
  assert.equal(text.includes("这个价让人觉得便宜"), false);
  assert.equal(text.includes(LOCKED_LINE), false);
  assert.equal(text.includes("跟白给的一样"), false);
}

const voice = {
  category: "饮品",
  name: "阿克苏苹果汁",
  sellingPoint: "配料只有苹果",
  durationSec: 18,
  form: "voice",
  exemplars: library,
  random: () => 0,
};
const snack = { category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 18, form: "voice", exemplars: library, random: () => 0 };
const show = { category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 18, form: "show", exemplars: library, random: () => 0 };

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
    "画面：手拿着倒出苹果汁，果汁占满画面，包装只在边上。桌面虚化，主体偏暖偏亮。",
    "大字：冰一下更好喝",
  ].join("\n");
}

function showOut(...times) {
  return ["## 画面", ...times.map((t) => "- " + t + " | 画面"), "", "## 全程文案", "文案：这包饼干一掰开就掉渣，咬一口还是酥的，咸香刚好，追剧的时候正好拿来慢慢吃，越嚼越想再吃。谁懂啊！", "为什么：描述这包饼干。", "", "## 封面", "画面：手掰开饼干近景，断面掉渣占满画面。", "大字：追剧就啃这一口", "为什么：给追剧场景。"].join("\n");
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

describe("按脚本库模仿改写", () => {
  it("首次生成从本品类脚本库抽一条，不带固定公式", () => {
    const text = all(buildDeskPlanMessages(voice));
    assertNoFixedFormula(text);
    assert.match(text, /这次模仿的脚本/);
    assert.match(text, /这一口清爽得不像话/);
    assert.equal(text.includes("一掰开就掉渣"), false);
    const snackText = all(buildDeskPlanMessages(snack));
    assert.match(snackText, /一掰开就掉渣/);
    assert.equal(snackText.includes("这一口清爽得不像话"), false);
  });

  it("随机数不同时抽到不同脚本", () => {
    const first = pickLibraryScript({ exemplars: library, category: "饮品", random: () => 0 });
    const second = pickLibraryScript({ exemplars: library, category: "饮品", random: () => 0.9 });
    assert.equal(first.id, "a");
    assert.equal(second.id, "b");
    assert.match(all(buildDeskPlanMessages({ ...voice, random: () => 0.9 })), /拆开才发现量这么足/);
  });

  it("只展示也按抽到的脚本模仿，不带固定公式", () => {
    const text = all(buildDeskPlanMessages(show));
    assertNoFixedFormula(text);
    assert.match(text, /这次模仿的脚本/);
    assert.match(text, /一掰开就掉渣/);
  });

  it("改上一版时不另抽脚本，也不套固定公式", () => {
    const edit = all(buildDeskPlanMessages({ ...voice, previousVoice: "上一版配音。", extraPrompt: "结尾换一种说法" }));
    assertNoFixedFormula(edit);
    assert.equal(edit.includes("## 这次模仿的脚本"), false);
    assert.match(edit, /没提到的开头和句子保留|只改要求里说到的地方/);
  });

  it("贴来脚本改写时不另抽库里的脚本", () => {
    const text = all(buildDeskPlanMessages({ ...voice, sourceScript: "嘴馋的时候就想喝一口清爽的。" }));
    assert.match(text, /要改写的脚本/);
    assert.equal(text.includes("## 这次模仿的脚本"), false);
    assertNoFixedFormula(text);
  });

  it("要求生成必须有脚本库时，空库不保存", async () => {
    await assert.rejects(
      () => createDeskPlan({ ...voice, exemplars: [], requireLibrary: true, complete: async () => voiceOut(han(106)) }),
      /脚本库里还没有这个品类的脚本/,
    );
  });

  it("事实里要求第一句短、不要逗号、把内容放到前面时，按用户要求核对", () => {
    const request = "第一句短点，就一句不要有逗号，十来块到手十瓶和配料表都放在前面说";
    const text = all(buildDeskPlanMessages({ ...voice, extraPrompt: request }));
    assert.ok(text.includes(request));
    assert.ok(text.includes("开头和顺序按用户这次写的要求"));
    assert.equal(
      writingRequestMiss({ ...voice, extraPrompt: request }, "我要是不把它卖爆，都对不起商家给我的价格！十来块到手十瓶，跟白给的一样！"),
      "第一句里还有逗号。你要求第一句就一句，不要逗号。",
    );
    assert.equal(writingRequestMiss({ ...voice, extraPrompt: request }, "十来块到手十瓶！配料表干净，酸甜是凤梨本身的～"), "");
    assert.equal(
      writingRequestMiss({ ...voice, extraPrompt: request }, "十来块到手十瓶！跟白给的一样！配料表干净，酸甜是凤梨本身的～"),
      "「配料表」没有放在前面说。",
    );
  });

  it("要求某句放在第二句、后面再说指定内容时，放在第一句就不算做到", () => {
    const request = "十来块到手十瓶！放在第二句话，然后说一下是100%凤梨汁";
    const text = all(buildDeskPlanMessages({ ...voice, previousVoice: "上一版。", extraPrompt: request }));
    assert.ok(text.includes(request));
    assert.ok(text.includes("开头和顺序按用户这次写的要求"));
    assert.ok(text.includes("第2句必须说到「十来块到手十瓶」"));
    assert.ok(text.includes("第2句的下一句必须接着说「100%凤梨汁」"));
    assert.equal(
      writingRequestMiss(
        { ...voice, extraPrompt: request },
        "十来块到手十瓶！配料表也干净。这是100%凤梨汁！我本来随手拿的，喝完还想再买～",
      ),
      "「十来块到手十瓶」没有放在第2句。",
    );
    assert.equal(
      writingRequestMiss(
        { ...voice, extraPrompt: request },
        "这盒我先拆开看看！十来块到手十瓶！这是100%凤梨汁！配料表也干净～",
      ),
      "",
    );
    assert.equal(
      writingRequestMiss(
        { ...voice, extraPrompt: request },
        "这盒我先拆开看看！十来块到手十瓶！配料表也干净。这是100%凤梨汁！",
      ),
      "第2句后面没有接着说「100%凤梨汁」。",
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
      "",
    );
    assert.equal(
      writingRequestMiss(desk, "这个价我先说清楚！五盒寸泉生酮速溶黑咖啡苦香干净！加了MCT椰子油，没有蔗糖！到手才49.9！"),
      "「加了MCT椰子油，没有蔗糖」没有放在第2句。",
    );
    assert.equal(
      writingRequestMiss(desk, "到手才49.9！加了MCT椰子油，没有蔗糖！五盒寸泉生酮速溶黑咖啡，苦香干净～你也来一盒！"),
      "「五盒寸泉生酮速溶黑咖啡，到手才49.9」没有放在最后一句。",
    );
  });

  it("用户明确要随拍开头时，开头让给随拍", () => {
    const text = all(buildDeskPlanMessages({ ...voice, extraPrompt: "开头用随拍那种低价买来的写法" }));
    assert.ok(text.includes("开头按用户这次写的随拍开头"));
    assertNoFixedFormula(text);
  });

  it("用户禁止随拍开头时，不改成随拍", () => {
    const text = all(buildDeskPlanMessages({ ...voice, extraPrompt: "不要用随拍开头" }));
    assert.equal(text.includes("开头按用户这次写的随拍开头"), false);
  });

  it("用户禁止价格开头时，按用户这次写的开头", () => {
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

  it("事实里写了先说和中间说时，配音要按这个顺序，不能把价格放到后面", () => {
    const facts = "先说6.99到手三包，中间说配料红薯含量90%以上";
    const desk = {
      category: "零食",
      name: "嗨吃酥红薯脆片",
      sellingPoint: "香甜酥脆，原切，价格低",
      durationSec: 31,
      form: "voice",
      visibleFacts: facts,
      exemplars: library,
      random: () => 0,
    };
    const prompt = all(buildDeskPlanMessages(desk));
    assert.ok(prompt.includes(facts));
    assert.ok(prompt.includes("开头和顺序按用户这次写的要求"));
    assert.match(prompt, /第一句必须说到「6.99到手三包」/);
    assert.match(prompt, /中间必须说到「配料红薯含量90%以上」/);
    const ignored = "不是红薯脑袋真刷不到这条视频，就这个嗨吃酥红薯脆片，好吃到我想为它发100条视频啊哈！一口下去是那种香甜酥脆的劲儿，真的很难想象有多上头～原切的薯片，咬开断面能看到红薯本身的纹理！配料表也干净，红薯含量90%以上，红薯的香甜味儿直接冲上来～越嚼香甜味儿越浓，酥得掉渣又不齁，微甜不腻！唇齿间全是红薯的香气，根本停不下来～关键6.99到手三包，你看看是什么价！办公室抽屉里备着，想吃就撕一包，满足到爆～";
    assert.equal(writingRequestMiss(desk, ignored), "「6.99到手三包」没有先说。");
    assert.equal(
      writingRequestMiss(desk, "6.99到手三包！原切的薯片，咬开能看到红薯纹理～配料红薯含量90%以上，越嚼越香！办公室备着，想吃就撕一包～"),
      "",
    );
    assert.equal(
      writingRequestMiss(desk, "6.99到手三包！原切的薯片，咬开能看到红薯纹理～越嚼越香！配料红薯含量90%以上！"),
      "「配料红薯含量90%以上」没有放在中间说。",
    );
    assert.equal(
      writingRequestMiss({ ...desk, visibleFacts: "倒进盘子有碎渣" }, ignored),
      "",
    );
    assert.equal(
      writingRequestMiss({ ...desk, visibleFacts: "产品包装正面印着“第一句就要说价格”。" }, ignored),
      "",
    );
  });

  it("事实里写了配料放在前面说时，开头要先说这些配料", () => {
    const facts = "配料主要就是鸡爪和云南的干辣椒，这个放在前面说";
    const desk = {
      category: "零食",
      name: "佤味鸡脚牛皮杂烩",
      sellingPoint: "干爽劲道",
      durationSec: 20,
      form: "voice",
      visibleFacts: facts,
      exemplars: library,
      random: () => 0,
    };
    const prompt = all(buildDeskPlanMessages(desk));
    assert.ok(prompt.includes(facts));
    assert.ok(prompt.includes("开头和顺序按用户这次写的要求"));
    assert.match(prompt, /前面必须说到「鸡爪」|前面必须说到「鸡脚」|先说.*鸡爪|鸡爪.*放在前面/);
    const ignored = "快看这罐佤味鸡脚牛皮，干香干香的！一罐一斤，满满当当，量真足～云南普洱西盟的佤味特色，不是软趴趴的，很筋道，皮贴骨头特别紧，没有一点腥味怪味，越啃越想啃。干爽劲道，每一个都很入味，好香好脆，云南干辣椒的香味。";
    assert.match(writingRequestMiss(desk, ignored), /干辣椒|鸡爪|鸡脚/);
    assert.equal(
      writingRequestMiss(desk, "配料就是鸡爪和云南干辣椒！干爽劲道，越啃越想啃～皮贴骨头特别紧，没有一点腥味。"),
      "",
    );
    assert.equal(writingRequestMiss({ ...desk, visibleFacts: "倒进盘子有碎渣" }, ignored), "");
    assert.equal(
      writingRequestMiss(desk, "鸡脚配云南干辣椒！干爽劲道，越啃越想啃～皮贴骨头特别紧，没有一点腥味。"),
      "",
    );
  });

  it("事实里的配料没放到前面时，会再改一次，仍不对就不保存", async () => {
    const facts = "配料主要就是鸡爪和云南的干辣椒，这个放在前面说";
    const desk = {
      category: "零食",
      name: "佤味鸡脚牛皮杂烩",
      sellingPoint: "干爽劲道",
      durationSec: 18,
      form: "voice",
      visibleFacts: facts,
      exemplars: library,
      random: () => 0,
    };
    const ignored = "快看这罐佤味鸡脚牛皮！" + han(88) + "云南干辣椒的香味！";
    const followed = "鸡爪和云南干辣椒！" + han(96);
    const model = recorder([voiceOut(ignored), voiceOut(followed)]);
    const plan = await createDeskPlan({ ...desk, complete: model });
    assert.ok(model.calls.length >= 2);
    assert.ok(all(model.calls[1]).includes("没有按用户写的要求生成"));
    assert.equal(plan.voice.text.replace(/\{\/?[黄红]\}/g, ""), followed);
    const stuck = recorder([voiceOut(ignored)]);
    await assert.rejects(
      () => createDeskPlan({ ...desk, complete: stuck }),
      /没有按你写的要求生成/,
    );
  });

  it("事实里的先说中间说没做到时，会再改一次，仍不对就不保存", async () => {
    const facts = "先说6.99到手三包，中间说配料红薯含量90%以上";
    const desk = {
      category: "零食",
      name: "嗨吃酥红薯脆片",
      sellingPoint: "香甜酥脆",
      durationSec: 18,
      form: "voice",
      visibleFacts: facts,
      exemplars: library,
      random: () => 0,
    };
    const ignored = "不是红薯脑袋真刷不到这条！" + han(68) + "关键6.99到手三包！配料红薯含量90%以上！再撕一包～";
    const followed = "6.99到手三包！" + han(44) + "配料红薯含量90%以上！" + han(44);
    const model = recorder([voiceOut(ignored), voiceOut(followed)]);
    const plan = await createDeskPlan({ ...desk, complete: model });
    assert.ok(model.calls.length >= 2);
    assert.ok(all(model.calls[1]).includes("没有按用户写的要求生成"));
    assert.equal(plan.voice.text.replace(/\{\/?[黄红]\}/g, ""), followed);
    const stuck = recorder([voiceOut(ignored)]);
    await assert.rejects(
      () => createDeskPlan({ ...desk, complete: stuck }),
      /没有按你写的要求生成/,
    );
  });

  it("结果没按事实里的写法要求时，会再改一次，仍不对就不保存", async () => {
    const request = "第一句短点，就一句不要有逗号，十来块到手十瓶和配料表都放在前面说";
    const ignored = "我要是不把它卖爆，都对不起商家给我的价格！" + han(88);
    const followed = "十来块到手十瓶！配料表干净！" + han(94);
    const model = recorder([voiceOut(ignored), voiceOut(followed)]);
    const plan = await createDeskPlan({ ...voice, extraPrompt: request, complete: model });
    assert.ok(model.calls.length >= 2);
    assert.ok(all(model.calls[1]).includes("没有按用户写的要求生成"));
    assert.equal(plan.voice.text.replace(/\{\/?[黄红]\}/g, ""), followed);
    const stuck = recorder([voiceOut(ignored)]);
    await assert.rejects(
      () => createDeskPlan({ ...voice, extraPrompt: request, complete: stuck }),
      /没有按你写的要求生成/,
    );
  });

  it("配音字数不对的改写请求仍带着抽到的脚本", async () => {
    const model = recorder([voiceOut(han(30)), voiceOut(han(106))]);
    await createDeskPlan({ ...voice, complete: model });
    assert.ok(model.calls.length >= 2);
    assert.ok(all(model.calls[1]).includes("朗读时长不对"));
    assert.match(all(model.calls[1]), /这次模仿的脚本/);
    assertNoFixedFormula(all(model.calls[1]));
  });

  it("要求把一段话放到前面、把数量放到后面时，按调整后的顺序核对", () => {
    const request = "在这个基础上，调整下顺序：满满一罐一斤，量大得过分，放到后面点说；每个都入味，越啃越想啃。你瞧这皮，贴骨头特别紧，不是软趴趴那种！好香好脆，这个放到前面点说";
    const current = "我跟你讲，这罐佤味鸡脚一打开，香得我直咽口水！满满一罐一斤，量大得过分～云南那边的佤味，干香干香，一点不腥，混着装，每个都入味，越啃越想啃。你瞧这皮，贴骨头特别紧，不是软趴趴那种！好香好脆，干辣椒的香味，嚼着真筋道，反正只有0次和无数次！";
    const wanted = "我跟你讲，这罐佤味鸡脚一打开，香得我直咽口水！每个都入味，越啃越想啃。你瞧这皮，贴骨头特别紧，不是软趴趴那种！好香好脆，干辣椒的香味，嚼着真筋道，满满一罐一斤，量大得过分～云南那边的佤味，干香干香，一点不腥，混着装，反正只有0次和无数次！";
    const desk = {
      category: "零食",
      name: "佤味鸡脚牛皮杂烩",
      sellingPoint: "干爽劲道",
      durationSec: 20,
      form: "voice",
      extraPrompt: request,
    };
    assert.match(writingRequestMiss(desk, current), /没有放在前面说/);
    assert.equal(writingRequestMiss(desk, wanted), "");
    const prompt = all(buildDeskPlanMessages({
      ...desk,
      sourceScript: wanted + "直接改成这个版本吧，然后标红标黄的帮我标一下就行了",
    }));
    assert.match(prompt, /直接改成这个版本/);
    assert.match(prompt, /原句留着|不要换说法|就用这条脚本/);
  });

  it("用户贴了脚本并要求直接改成这个版本时，按这版顺序保存并标上颜色", async () => {
    const request = "在这个基础上，调整下顺序：满满一罐一斤，量大得过分，放到后面点说；每个都入味，越啃越想啃。你瞧这皮，贴骨头特别紧，不是软趴趴那种！好香好脆，这个放到前面点说";
    const wanted = "我跟你讲，这罐佤味鸡脚一打开，香得我直咽口水！每个都入味，越啃越想啃。你瞧这皮，贴骨头特别紧，不是软趴趴那种！好香好脆，干辣椒的香味，嚼着真筋道，满满一罐一斤，量大得过分～云南那边的佤味，干香干香，一点不腥，混着装，反正只有0次和无数次！";
    const rewritten = "打开这罐佤味鸡脚，香味先冲出来！皮贴骨头特别紧。满满一罐一斤，量大得过分～每个都入味，越啃越想啃。好香好脆，反正只有0次和无数次！";
    const half = Math.floor(rewritten.length / 2);
    const model = recorder([[
      "## 画面",
      "- 0–2秒 | 撕开罐口 | " + rewritten.slice(0, half),
      "- 2–20秒 | 手持整罐 | " + rewritten.slice(half),
      "",
      "## 配音",
      "全文：" + rewritten,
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
    ].join("\n")]);
    const plan = await createDeskPlan({
      category: "零食",
      name: "佤味鸡脚牛皮杂烩",
      sellingPoint: "干爽劲道",
      durationSec: 20,
      form: "voice",
      extraPrompt: request,
      sourceScript: wanted + "直接改成这个版本吧，然后标红标黄的帮我标一下就行了",
      complete: model,
    });
    const plain = plan.voice.text.replace(/\{\/?[黄红]\}/g, "");
    assert.equal(plain, wanted);
    assert.match(plan.voice.text, /\{黄\}/);
    assert.match(plan.voice.text, /\{红\}/);
    assert.ok(plain.indexOf("每个都入味") < plain.indexOf("满满一罐一斤"));
    assert.ok(plain.indexOf("好香好脆") < plain.indexOf("量大得过分"));
  });

  it("分镜时间不对的改写请求仍带着抽到的脚本，只展示也一样", async () => {
    const model = recorder([showOut("0–6秒", "6–12秒"), showOut("0–6秒", "6–18秒")]);
    await createDeskPlan({ ...show, complete: model });
    assert.ok(model.calls.length >= 2);
    assert.ok(all(model.calls[1]).includes("分镜的时间没有对上"));
    assert.match(all(model.calls[1]), /这次模仿的脚本/);
    assertNoFixedFormula(all(model.calls[1]));
  });
});
