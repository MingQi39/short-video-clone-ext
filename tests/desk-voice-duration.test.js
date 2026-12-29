import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDeskPlanMessages,
  countVoiceChars,
  createDeskPlan,
  estimateVoiceSeconds,
  tightenVoiceEmphasis,
  voiceDurationBudget,
  voiceFitParts,
  voiceFitText,
  voicePunctuationMiss,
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
    // 缺标点时仍按一般停顿估，不能比正常断句估得更短。
    assert.ok(Math.abs(estimateVoiceSeconds(han(77, "plain")) - 13) < 1.5);
    assert.ok(Math.abs(estimateVoiceSeconds(han(77, "")) - 13) < 1.5);
    assert.ok(estimateVoiceSeconds(han(77, "plain")) >= estimateVoiceSeconds(han(77, "plain").replace(/(.{9})(?=.)/g, "$1，")) - 0.2);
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
    const many = han(100, "plain").replace(/(.{3})(?=.)/g, "$1，");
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
    assert.equal(model.calls.length, 1);
    assert.equal(plan.voice.fit, "ok");
    assert.ok((plan.voice.text.match(/～/g) || []).length < 10);
    assert.equal(countVoiceChars(plan.voice.text), 108);
    assert.ok(plan.voice.seconds >= 17.5 && plan.voice.seconds <= 18.5);
  });

  it("差到 2 秒以上时，改写要求整句删，不只删一两个字", async () => {
    const long = "啊，".repeat(80) + "啊！～";
    assert.ok(Math.round(estimateVoiceSeconds(long) * 10) / 10 - 18 >= 2);
    const model = fakeModel([output(long), output(han(106, "。"))]);
    await createDeskPlan({ ...base, complete: model });
    assert.ok(model.calls.length >= 2);
    assert.match(model.calls[1][1].content, /读完比片子长了太多/);
    assert.match(model.calls[1][1].content, /整句删/);
    assert.doesNotMatch(model.calls[1][1].content, /内容和写法尽量不动/);
  });

  it("改上一版时，差距大也不要求整句删掉没点名的话", async () => {
    const long = "啊，".repeat(80) + "啊！～";
    const model = fakeModel([output(long)]);
    const plan = await createDeskPlan({
      ...base,
      previousVoice: "上一版的配音原文！～",
      extraPrompt: "味道再说具体一点",
      complete: model,
    });
    assert.ok(model.calls.length >= 2);
    assert.match(model.calls[1][1].content, /内容和写法尽量不动/);
    assert.doesNotMatch(model.calls[1][1].content, /整句删/);
    assert.equal(plan.voice.fit, "ok");
  });

  it("收拖音时留下颜色标记和前两处重音", () => {
    assert.equal(
      tightenVoiceEmphasis("先说！再说！再喊！拖一下～再拖～还拖～{黄}20%{/黄}！", 2),
      "先说！再说！再喊，拖一下～再拖～还拖，{黄}20%{/黄}",
    );
    assert.equal(voicePunctuationMiss(tightenVoiceEmphasis("先说！再说！再喊！拖一下～再拖～还拖～{黄}20%{/黄}！", 2)), "");
  });

  it("提示词按朗读时长要求，不再要求固定字数区间", () => {
    const text = buildDeskPlanMessages(base).map((m) => m.content).join("\n");
    assert.match(text, /朗读出来要接近 18 秒/);
    assert.doesNotMatch(text, /必须落在 105 到 109/);
  });

  it("朗读和成片相差达到 2 秒时，把两处秒数标出来", () => {
    const long = "啊".repeat(180) + "～".repeat(12);
    const seconds = Math.round(estimateVoiceSeconds(long) * 10) / 10;
    assert.ok(Math.abs(seconds - 20) >= 2);
    const parts = voiceFitParts({ chars: 180, text: long, budget: voiceDurationBudget(20) });
    const warned = parts.filter((part) => part.warn).map((part) => part.text).join("");
    assert.equal(warned, `${seconds} 秒。20 秒的片子`);
    assert.equal(voiceFitText({ chars: 180, text: long, budget: voiceDurationBudget(20) }), parts.map((part) => part.text).join(""));

    let close = "";
    while (Math.round(estimateVoiceSeconds(close) * 10) / 10 < 20.6) close += "啊";
    const closeSec = Math.round(estimateVoiceSeconds(close) * 10) / 10;
    assert.ok(closeSec > 20.5 && closeSec < 22);
    const mild = voiceFitParts({ chars: close.length, text: close, budget: voiceDurationBudget(20) });
    assert.equal(mild.some((part) => part.warn), false);
    assert.match(mild.map((part) => part.text).join(""), /偏长/);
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
    assert.match(fix, /逗号、句号要留着/);
    assert.doesNotMatch(fix, /可以去掉多余的「～」「！」和逗号/);
  });

  it("只补逗号句号时，估计时长不能因此变长", () => {
    const generated = "6.99到手三包！这个价我先囤了～平时嘴馋来一包，真不心疼嗨吃酥这个红薯脆片，我是真没想到能这么酥一撕开那股红薯香就飘出来了原切的薯片，片片都能看到红薯本身的纹路不是碎渣压出来的，吃着才有意思配料我特意翻过来看了，配料红薯含量90%以上别的乱七八糟的没往里加咬下去是那种香甜酥脆的劲儿甜味是红薯自己带的，越嚼越香你看这断面，酥得直掉渣嚼起来不齁不腻，嘴里全是红薯的香气办公室抽屉里塞几包，想吃就撕一包，解馋又方便爱吃红薯干的别错过";
    const edited = "6.99到手三包！这个价我先囤了～平时嘴馋来一包，真不心疼。嗨吃酥这个红薯脆片，我是真没想到能这么酥，一撕开那股红薯香就飘出来了，原切的薯片，片片都能看到红薯本身的纹路，不是碎渣压出来的，吃着才有意思，配料我特意翻过来看了，配料红薯含量90%以上，别的乱七八糟的没往里加。咬下去是那种香甜酥脆的劲儿，甜味是红薯自己带的，越嚼越香，你看这断面，酥得直掉渣，嚼起来不齁不腻，嘴里全是红薯的香气，办公室抽屉里塞几包，想吃就撕一包，解馋又方便，爱吃红薯干的别错过。";
    assert.equal(countVoiceChars(generated), countVoiceChars(edited));
    assert.ok(Math.abs(estimateVoiceSeconds(edited) - estimateVoiceSeconds(generated)) < 0.3);
    assert.match(voicePunctuationMiss(generated), /逗号或句号/);
    assert.equal(voicePunctuationMiss(edited), "");
  });

  it("配音断句缺失时会再改一次，补上逗号句号才保存", async () => {
    const broken = "6.99到手三包！" + han(80, "plain") + "配料红薯含量90%以上别的没往里加";
    const fixed = "6.99到手三包！" + han(80, "。") + "配料红薯含量90%以上，别的没往里加。";
    const model = fakeModel([output(broken), output(fixed)]);
    const plan = await createDeskPlan({ ...base, complete: model });
    assert.ok(model.calls.length >= 2);
    assert.match(model.calls[1][1].content, /断句不对/);
    assert.equal(voicePunctuationMiss(plan.voice.text), "");
    const stuck = fakeModel([output(broken)]);
    const repaired = await createDeskPlan({ ...base, complete: stuck });
    assert.equal(voicePunctuationMiss(repaired.voice.text), "");
    assert.equal(repaired.voice.fit, "ok");
  });

  it("要求生成31秒时，不能留下超时的上一版，要换说法收到合适秒数", async () => {
    const previous = "6.99到手三包！这个价我先囤了～平时嘴馋来一包，真不心疼。嗨吃酥这个红薯脆片，我是真没想到能这么酥，一撕开那股红薯香就飘出来了，原切的薯片，片片都能看到红薯本身的纹路，不是碎渣压出来的，吃着才有意思，配料我特意翻过来看了，配料红薯含量90%以上，别的乱七八糟的没往里加。咬下去是那种香甜酥脆的劲儿，甜味是红薯自己带的，越嚼越香，你看这断面，酥得直掉渣，嚼起来不齁不腻，嘴里全是红薯的香气，办公室抽屉里塞几包，想吃就撕一包，解馋又方便，爱吃红薯干的别错过。";
    assert.ok(estimateVoiceSeconds(previous) > 31.8);
    const ok = (() => {
      const baseText = "这包红薯脆片我是拆开才发现原切的纹路还在嘴里是香甜酥脆的越嚼越有味配料表也干净办公室抽屉里放几包正好";
      let text = "";
      while (countVoiceChars(text) < 175) text += baseText[countVoiceChars(text) % baseText.length];
      let k = 0;
      text = text.replace(/(.{9})(?=.)/g, (m) => m + (++k % 3 === 0 ? "～" : "，"));
      return "换一种说法先讲价格！" + text + "。";
    })();
    assert.equal(voicePunctuationMiss(ok), "");
    assert.ok(estimateVoiceSeconds(ok) >= 30.2 && estimateVoiceSeconds(ok) <= 31.8);
    const longOut = output31(previous);
    const okOut = output31(ok);
    const model = fakeModel([longOut, okOut]);
    const desk = {
      category: "零食",
      name: "嗨吃酥红薯脆片",
      sellingPoint: "香甜酥脆",
      durationSec: 31,
      form: "voice",
      previousVoice: previous,
      extraPrompt: "时间不是31秒，生成31秒的",
      basedOnVersion: true,
      previousPlan: {
        form: "voice",
        beats: [
          { time: "0–2秒", visual: "撕开包装", spoken: previous.slice(0, 40) },
          { time: "2–31秒", visual: "手持包装", spoken: previous.slice(40) },
        ],
        voice: { text: previous },
        postTitle: "红薯脆片",
        brief: "原切的薯片。",
        topics: "红薯 零食",
      },
    };
    const prompt = buildDeskPlanMessages(desk).map((item) => item.content).join("\n");
    assert.match(prompt, /生成31秒的/);
    assert.match(prompt, /换一种句式|不要整条沿用/);
    assert.doesNotMatch(prompt, /只动要求里说到的地方/);
    assert.doesNotMatch(prompt, /只改要求里说到的地方/);
    assert.doesNotMatch(prompt, /不要为了换说法而离开那一版/);
    const plan = await createDeskPlan({ ...desk, complete: model });
    assert.equal(plan.voice.fit, "ok");
    assert.ok(plan.voice.seconds >= 30.2 && plan.voice.seconds <= 31.8);
    assert.notEqual(plan.voice.text, previous);
    const rewritten = "{黄}6.99到手三包{/黄}！这价格我直接囤了一箱～嗨吃酥红薯脆片，{红}拆开那一下我就知道没买错{/红}！那股红薯香，闻着就舒服～{黄}原切{/黄}的薯片，一片一片都能看到红薯纹路！{红}不是碎渣压出来的{/红}，嚼着才有意思～翻到背面配料表看一眼，{黄}配料红薯含量90%以上{/黄}！{红}没加那些乱七八糟的{/红}～咬一口，{黄}香甜酥脆{/黄}的！那股甜是红薯自己带的，越嚼越有味儿～凑近看这断面，{红}酥得直掉渣{/红}～不齁不腻，满嘴都是红薯香！办公室抽屉里塞几包，嘴馋了撕一包，{黄}解馋又方便{/黄}～爱吃红薯干的，{红}这个别错过{/红}！";
    assert.ok(estimateVoiceSeconds(rewritten) > 31.8);
    const stuck = fakeModel([output31(rewritten)]);
    const fitted = await createDeskPlan({
      ...desk,
      visibleFacts: "先说6.99到手三包，中间说配料红薯含量90%以上",
      complete: stuck,
    });
    assert.equal(fitted.voice.fit, "ok");
    assert.ok(fitted.voice.seconds >= 30.2 && fitted.voice.seconds <= 31.8);
    assert.equal(voicePunctuationMiss(fitted.voice.text), "");
    assert.notEqual(fitted.voice.text, previous);
    assert.match(fitted.voice.text, /6\.99到手三包/);
    assert.match(fitted.voice.text, /配料红薯含量90%以上/);
    assert.ok(fitted.voice.text.indexOf("6.99") < fitted.voice.text.indexOf("配料红薯含量90%以上"));
  });

  it("第一次没解析出画面和配音时会再要一次，不直接留下旧稿", async () => {
    const ok = (() => {
      const baseText = "这包红薯脆片我是拆开才发现原切的纹路还在嘴里是香甜酥脆的越嚼越有味配料表也干净办公室抽屉里放几包正好";
      let text = "";
      while (countVoiceChars(text) < 175) text += baseText[countVoiceChars(text) % baseText.length];
      let k = 0;
      text = text.replace(/(.{9})(?=.)/g, (m) => m + (++k % 3 === 0 ? "～" : "，"));
      return "换一种说法先讲价格！" + text + "。";
    })();
    const model = fakeModel(["这次先随便写一段，没有按格式。", output31(ok)]);
    const plan = await createDeskPlan({
      category: "零食",
      name: "嗨吃酥红薯脆片",
      sellingPoint: "香甜酥脆",
      durationSec: 31,
      form: "voice",
      complete: model,
    });
    assert.ok(model.calls.length >= 2);
    assert.equal(plan.voice.fit, "ok");
  });

  it("为了收到时长删掉最后半句时，配音要说完，不能停在逗号上", async () => {
    const finished = "这罐佤味混装，我一拆开就是干香！干爽劲道，越啃越想啃～鸡脚混着装，满满一罐一斤，量真足，没有一点腥味怪味，干香干香的，很筋道，嚼着有劲儿，皮贴骨头特别紧，不是软趴趴那种，每个都入味，干辣椒的香味，好香好脆，咬下去干香带辣，越嚼越有味道，真的只有0次和无数次，这罐佤味混装，我劝你直接拿下！";
    assert.ok(estimateVoiceSeconds(finished) > 20.5);
    const model = fakeModel([output20(finished)]);
    const plan = await createDeskPlan({
      category: "零食",
      name: "佤味鸡脚牛皮杂烩",
      sellingPoint: "干爽劲道",
      durationSec: 20,
      form: "voice",
      complete: model,
    });
    assert.equal(plan.voice.fit, "ok");
    assert.ok(plan.voice.seconds >= 19.5 && plan.voice.seconds <= 20.5);
    assert.doesNotMatch(plan.voice.text, /[，,、]$/);
    assert.match(plan.voice.text, /[。！？!?～]$/);
    assert.doesNotMatch(plan.voice.text, /这罐佤味混装，$/);
  });

  it("模型自己把配音停在逗号上时，保存前要补成说完的一句", async () => {
    const hanging = "这罐佤味混装，我一拆开就是干香！干爽劲道，越啃越想啃～鸡脚混着装，满满一罐一斤，量真足，没有一点腥味怪味，干香干香的，很筋道，嚼着有劲儿，皮贴骨头特别紧，不是软趴趴那种，每个都入味，干辣椒的香味，好香好脆，咬下去干香带辣，越嚼越有味道，真的只有0次和无数次，这罐佤味混装，";
    assert.ok(estimateVoiceSeconds(hanging) >= 19.5 && estimateVoiceSeconds(hanging) <= 20.5);
    const model = fakeModel([output20(hanging)]);
    const plan = await createDeskPlan({
      category: "零食",
      name: "佤味鸡脚牛皮杂烩",
      sellingPoint: "干爽劲道",
      durationSec: 20,
      form: "voice",
      complete: model,
    });
    assert.equal(plan.voice.fit, "ok");
    assert.doesNotMatch(plan.voice.text, /[，,、]$/);
    assert.match(plan.voice.text, /[。！？!?～]$/);
  });

  it("只改顺序或换说法时，收时长不能删掉上一版已经说过的数量", async () => {
    const previousVoice = "我跟你讲，这罐佤味鸡脚一打开，香得我直咽口水！满满一罐一斤，量大得过分～云南那边的佤味，干香干香，一点不腥，混着装，每个都入味，越啃越想啃。你瞧这皮，贴骨头特别紧，不是软趴趴那种！好香好脆，干辣椒的香味，嚼着真筋道，反正只有0次和无数次！";
    const moved = "我跟你讲，这罐佤味鸡脚一打开，香得我直咽口水！云南那边的佤味，干香干香，一点不腥，混着装，每个都入味，越啃越想啃，你瞧这皮，贴骨头特别紧，不是软趴趴那种！好香好脆，干辣椒的香味，嚼着真筋道，反正只有0次和无数次！满满一罐一斤，量大得过分～我平时追剧就爱抱着这罐啃，越啃越停不下来，真的只有0次和无数次！";
    assert.equal(countVoiceChars(previousVoice), 101);
    assert.ok(estimateVoiceSeconds(moved) > 20.5);
    const model = fakeModel([output20(moved)]);
    const plan = await createDeskPlan({
      category: "零食",
      name: "佤味鸡脚牛皮杂烩",
      sellingPoint: "干爽劲道",
      durationSec: 20,
      form: "voice",
      extraPrompt: "修改语言顺序，换个描述方法",
      previousVoice,
      complete: model,
    });
    assert.equal(plan.voice.fit, "ok");
    assert.match(plan.voice.text, /一斤/);
    assert.match(plan.voice.text, /量大/);
    assert.match(plan.voice.text, /干辣椒/);
    assert.match(plan.voice.text, /贴骨头/);
  });

  it("换个描述方法时，收时长也不能把上一版的卖点事实删掉", async () => {
    const previousVoice = "我跟你讲，这罐佤味鸡脚一打开，香得我直咽口水！满满一罐一斤，量大得过分～云南那边的佤味，干香干香，一点不腥，混着装，每个都入味，越啃越想啃。你瞧这皮，贴骨头特别紧，不是软趴趴那种！好香好脆，干辣椒的香味，嚼着真筋道，反正只有0次和无数次！";
    const rephrase = "我跟你讲啊，这罐佤味鸡脚一打开，那个香味直接冲出来，香得我直咽口水！满满一罐整整一斤，量大得有点过分～这是云南那边的佤味，干香干香的，一点都不腥，混着装，每一个都很入味，越啃越想啃。你瞧这皮，贴骨头特别紧，不是那种软趴趴的！好香好脆，还有干辣椒的香味，嚼着真的很筋道，反正就是只有0次和无数次！";
    assert.ok(estimateVoiceSeconds(rephrase) > 20.5);
    const model = fakeModel([output20(rephrase)]);
    const plan = await createDeskPlan({
      category: "零食",
      name: "佤味鸡脚牛皮杂烩",
      sellingPoint: "干爽劲道",
      durationSec: 20,
      form: "voice",
      extraPrompt: "修改语言顺序，换个描述方法",
      previousVoice,
      complete: model,
    });
    assert.equal(plan.voice.fit, "ok");
    assert.match(plan.voice.text, /一斤/);
    assert.match(plan.voice.text, /干辣椒/);
    assert.match(plan.voice.text, /贴骨头/);
    assert.match(plan.voice.text, /不腥/);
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

function output31(text) {
  const half = Math.floor(text.length / 2);
  return [
    "## 画面",
    "- 0–2秒 | 撕开包装 | " + text.slice(0, half),
    "- 2–31秒 | 手持包装 | " + text.slice(half),
    "",
    "## 配音",
    "全文：" + text,
    "",
    "## 封面",
    "画面：手掰开薯片近景，酥脆断面占满画面，包装只在边上。",
    "大字：追剧就啃这一口",
    "为什么：给追剧场景。",
    "",
    "## 发布",
    "标题：红薯脆片",
    "简介：原切的薯片。",
    "话题：红薯 零食",
  ].join("\n");
}

function output20(text) {
  const half = Math.floor(text.length / 2);
  return [
    "## 画面",
    "- 0–2秒 | 撕开罐口 | " + text.slice(0, half),
    "- 2–20秒 | 手持整罐 | " + text.slice(half),
    "",
    "## 配音",
    "全文：" + text,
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
    "画面：手掰开土豆卷近景，断面占满画面，包装只在边上。",
    "大字：追剧就啃这一口",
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
