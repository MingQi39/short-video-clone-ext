import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDeskPlanMessages,
  countShowCopyChars,
  countVoiceChars,
  createDeskPlan,
  normalizeDeskInput,
  parseDeskPlan,
  showCopyBudget,
  showCopyCharMiss,
  showEmotionMiss,
  showRewriteMiss,
  voiceBudget,
  voiceMarkupParts,
  voiceTarget,
} from "../shared/desk-plan.js";

const SAMPLE = `## 画面
- 0–2秒 | 撕开包装，碎屑落下 | 酥到掉渣
- 2–6秒 | 断面近景 | 层层断面
- 6–12秒 | 咬下一口 | 一口酥
- 12–15秒 | 手持包装 | 看这包

## 封面
主文案：这包饼干一掰开就掉渣，咬一口还是酥的，咸香刚好，追剧的时候正好拿来慢慢吃，越嚼越想再吃。谁懂啊！
为什么：用两句描述这包饼干。
画面：手掰开饼干近景，断面掉渣占满画面，包装只在边上。追剧桌面虚化，主体偏暖偏亮。
大字：追剧就啃这一口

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
    assert.equal(normalizeDeskInput({ category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 13, form: "voice" }).durationSec, 13);
    assert.equal(normalizeDeskInput({ category: "零食", name: "饼干", sellingPoint: "掉渣", form: "show" }).durationSec, 15);
    const shots = normalizeDeskInput({
      category: "零食",
      name: "饼干",
      sellingPoint: "掉渣",
      durationSec: 15,
      shots: ["掰开", "  ", ...Array.from({ length: 14 }, (_, index) => `镜头${index}`)],
    }).shots;
    assert.equal(shots[0], "掰开");
    assert.equal(shots.length, 12);
    assert.throws(() => normalizeDeskInput({ category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 3, form: "voice" }));
    assert.throws(() => normalizeDeskInput({ category: "零食", name: "饼干", sellingPoint: "掉渣", durationSec: 90, form: "voice" }));
    assert.throws(() => normalizeDeskInput({ category: "零食", name: "", sellingPoint: "掉渣", durationSec: 15 }));
  });

  it("accepts a longer selling point and rejects one over 300 characters", () => {
    const longPoint = "包装正面写着云南普洱西盟佤味特色香辣味，一口下去又香又辣，还能看见辣椒和花椒，分量也写在袋子侧面";
    assert.equal(normalizeDeskInput({ category: "零食", name: "佤味辣条", sellingPoint: longPoint, durationSec: 15 }).sellingPoint, longPoint);
    assert.equal(normalizeDeskInput({ category: "零食", name: "饼干", sellingPoint: "酥".repeat(300), durationSec: 15 }).sellingPoint.length, 300);
    assert.throws(() => normalizeDeskInput({ category: "零食", name: "饼干", sellingPoint: "酥".repeat(301), durationSec: 15 }));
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
    assert.match(text, /41 个字左右/);
    assert.match(text, /落在 39 到 43/);
    assert.match(text, /描述这个商品/);
    assert.match(text, /要加一个短情绪词/);
    assert.match(text, /谁懂啊/);
    assert.match(text, /情绪词不算进/);
    assert.deepEqual(showCopyBudget({ form: "show" }), { target: 41, min: 39, max: 43, requested: false });
    const sample = "干爽劲道，越啃越想啃，没有一点腥味和怪味。量大装得满一罐一斤，每一个都很入味。皮贴骨头特别紧。谁懂啊！";
    assert.equal(countVoiceChars(sample), 44);
    assert.equal(countShowCopyChars(sample), 41);
    assert.equal(showCopyCharMiss({ form: "show" }, { cover: { line: sample } }), "");
    assert.equal(showEmotionMiss({ form: "show" }, { cover: { line: sample } }), "");
    assert.match(showEmotionMiss({ form: "show" }, { cover: { line: "干爽劲道，越啃越想啃，没有一点腥味和怪味。量大装得满一罐一斤，每一个都很入味。皮贴骨头特别紧。" } }), /还没有短情绪词/);
    assert.match(text, /细泡挂杯/);
    assert.match(text, /不要写配音/);
    assert.match(text, /这不是封面/);
    assert.doesNotMatch(text, /口播/);
    assert.doesNotMatch(text, /封面主文案写这个产品的短名称/);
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
    assert.match(text, /## 封面/);
    assert.match(text, /大字/);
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

  it("rewrites a pasted script by keeping its order and changing the wording", () => {
    const source = "嘴馋又容易饿的时候是不是只喝寡淡的黑咖啡？这款加了椰子油，没有蔗糖，现在五盒到手才便宜。";
    const text = buildDeskPlanMessages({
      category: "饮品",
      name: "生酮黑咖啡",
      sellingPoint: "无反式脂肪",
      durationSec: 17,
      form: "voice",
      sourceScript: source,
    }).map((item) => item.content).join("\n");
    assert.match(text, /要改写的脚本/);
    assert.match(text, /嘴馋又容易饿的时候是不是只喝寡淡的黑咖啡/);
    assert.match(text, /原句不要照抄/);
    assert.match(text, /按「要改写的脚本」的顺序和意思走/);
    assert.doesNotMatch(text, /开头讲这个价有多好/);
  });

  it("rewrites a pasted script as on-screen copy when the form is show-only", () => {
    const source = "求求商家多做点宣传吧…\n又酥又脆 越嚼越香\n薯条薯片在它面前都是弟弟！";
    const text = buildDeskPlanMessages({
      category: "零食",
      name: "淘味熊卷卷土豆",
      sellingPoint: "又酥又脆",
      durationSec: 15,
      form: "show",
      sourceScript: source,
    }).map((item) => item.content).join("\n");
    assert.equal(normalizeDeskInput({
      category: "零食",
      name: "淘味熊卷卷土豆",
      sellingPoint: "又酥又脆",
      durationSec: 15,
      form: "show",
      sourceScript: source,
    }).form, "show");
    assert.match(text, /要改写的脚本/);
    assert.match(text, /又酥又脆 越嚼越香/);
    assert.match(text, /画面上全程展示的就是这段改写后的文案/);
    assert.match(text, /不要写成产品短名称/);
    assert.match(text, /这条片子没有配音/);
    assert.match(text, /## 全程文案/);
    assert.doesNotMatch(text, /## 配音/);
    assert.doesNotMatch(text, /封面主文案写这个产品的短名称/);
  });

  it("keeps the show rewrite instruction after the short-name knowledge card", () => {
    const text = buildDeskPlanMessages({
      category: "零食",
      name: "卷卷土豆罐",
      sellingPoint: "又酥又脆",
      durationSec: 15,
      form: "show",
      sourceScript: "求求商家多做点宣传吧…\n又酥又脆 越嚼越香\n薯条薯片在它面前都是弟弟！",
      knowledge: "### 画面脚本和封面\n封面只写一句，写这个产品的短名称，4 到 12 个字，像人会怎么叫它。",
    }).map((item) => item.content).join("\n");
    assert.match(text, /封面只写一句，写这个产品的短名称/);
    assert.match(text, /知识库里如果写了封面只写短名称，这次不用/);
    assert.ok(text.lastIndexOf("这次不用") > text.lastIndexOf("封面只写一句"));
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
    assert.match(text, /不要为了套原来的顺序把那句放回去/);
    assert.match(text, /没点到的开头、句子和顺序保留/);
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
画面：手掰开饼干近景，断面掉渣占满画面，包装只在边上。
大字：追剧就啃这一口

## 合规
- 包装上的字够用
`;

describe("voice color markup", () => {
  it("hides paired tags and keeps the words colored", () => {
    assert.deepEqual(voiceMarkupParts("十来块{黄}满满一罐{/黄}，{红}不是闷软{/红}。"), [
      { text: "十来块", color: "" },
      { text: "满满一罐", color: "黄" },
      { text: "，", color: "" },
      { text: "不是闷软", color: "红" },
      { text: "。", color: "" },
    ]);
  });

  it("drops a stray close and still colors the next mark", () => {
    const parts = voiceMarkupParts("又酥又脆{/红}，嚼起来咔嚓，{红}不是闷软那种{/红}～{黄}比锅巴香");
    assert.equal(parts.map((part) => part.text).join(""), "又酥又脆，嚼起来咔嚓，不是闷软那种～比锅巴香");
    assert.equal(parts.find((part) => part.text === "不是闷软那种").color, "红");
    assert.equal(parts.find((part) => part.text === "比锅巴香").color, "黄");
    assert.equal(parts.some((part) => part.text.includes("{")), false);
  });

  it("accepts fullwidth braces and an unclosed color", () => {
    assert.deepEqual(voiceMarkupParts("｛黄｝量是真大，随手抓"), [
      { text: "量是真大，随手抓", color: "黄" },
    ]);
  });
});

describe("parseDeskPlan", () => {
  it("reads beats, cover and compliance", () => {
    const plan = parseDeskPlan(SAMPLE);
    assert.equal(plan.beats.length, 4);
    assert.equal(plan.beats[0].caption, "酥到掉渣");
    assert.equal(plan.beats[0].captionChars, 4);
    assert.equal(plan.cover.line, "这包饼干一掰开就掉渣，咬一口还是酥的，咸香刚好，追剧的时候正好拿来慢慢吃，越嚼越想再吃。谁懂啊！");
    assert.equal(plan.compliance[0], "包装上的字够用");
  });

  it("keeps a rewritten multi-line show copy", () => {
    const plan = parseDeskPlan(`## 画面
- 0–5秒 | 掰开土豆卷
- 5–15秒 | 咬一口

## 封面
主文案：先别划走
又脆又香，越嚼越有味
薯片在它跟前都得往后站！
为什么：按贴来的展示文案改写，画面上就贴这几句。

## 合规
- 包装上的字够用
`, "show");
    assert.equal(plan.form, "show");
    assert.match(plan.cover.line, /先别划走/);
    assert.match(plan.cover.line, /越嚼越有味/);
    assert.match(plan.cover.line, /往后站/);
  });

  it("reads rewritten show copy from the on-screen section", () => {
    const plan = parseDeskPlan(`## 画面
- 0–5秒 | 掰开土豆卷
- 5–15秒 | 咬一口

## 全程文案
文案：先别划走
又脆又香，越嚼越有味
为什么：按贴来的展示文案改写。

## 合规
- 包装上的字够用
`, "show");
    assert.match(plan.cover.line, /先别划走/);
    assert.match(plan.cover.line, /越嚼越有味/);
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

  it("retries a show rewrite that collapsed into a product short name", async () => {
    const source = "求求商家多做点宣传吧…\n又酥又脆 越嚼越香\n薯条薯片在它面前都是弟弟！";
    const short = `## 画面
- 0–5秒 | 打开包装
- 5–15秒 | 咬一口

## 封面
主文案：卷卷土豆罐
为什么：四个字，像人顺口叫的零食名，不堆卖点。
画面：手掰开土豆卷近景，断面占满画面，包装只在边上。
大字：追剧就啃这一口

## 合规
- 包装上的字够用
`;
    const rewritten = `## 画面
- 0–5秒 | 打开包装
- 5–15秒 | 咬一口

## 全程文案
文案：先别急着划走，又脆又香越嚼越停不下来，薯片在它跟前都得往后站，追剧正好抱着慢慢吃一口。谁懂啊！
为什么：按贴来的展示文案改写。

## 封面
画面：手掰开土豆卷近景，断面占满画面，包装只在边上。
大字：追剧就啃这一口
为什么：给追剧场景。

## 合规
- 包装上的字够用
`;
    const calls = [];
    const plan = await createDeskPlan({
      category: "零食",
      name: "卷卷土豆罐",
      sellingPoint: "又酥又脆",
      durationSec: 15,
      form: "show",
      sourceScript: source,
      complete: async (messages) => {
        calls.push(messages);
        return calls.length === 1 ? short : rewritten;
      },
    });
    assert.equal(calls.length, 2);
    assert.match(calls[1][1].content, /产品短名称/);
    assert.match(plan.cover.line, /先别急着划走/);
    assert.match(plan.cover.line, /往后站/);
    assert.equal(showRewriteMiss({ form: "show", name: "卷卷土豆罐", sourceScript: source }, plan), "");
  });

  it("retries a normal show generate that came back as a product title", async () => {
    const title = `## 画面
- 0–5秒 | 打开包装
- 5–15秒 | 咬一口

## 封面
主文案：卷卷土豆罐
为什么：四个字，像人顺口叫的零食名，不堆卖点。
画面：手掰开土豆卷近景，断面占满画面，包装只在边上。
大字：追剧就啃这一口

## 合规
- 包装上的字够用
`;
    const copy = `## 画面
- 0–5秒 | 打开包装
- 5–15秒 | 咬一口

## 全程文案
文案：这罐卷卷土豆一打开就停不下来，咬下去又酥又脆，追剧的时候正好抱着吃，越嚼越香还想再来。谁懂啊！
为什么：用两句描述这个商品。

## 封面
画面：手掰开土豆卷近景，断面占满画面，包装只在边上。
大字：追剧就啃这一口
为什么：给追剧场景。

## 合规
- 包装上的字够用
`;
    const calls = [];
    const plan = await createDeskPlan({
      category: "零食",
      name: "卷卷土豆罐",
      sellingPoint: "又酥又脆",
      durationSec: 15,
      form: "show",
      complete: async (messages) => {
        calls.push(messages);
        return calls.length === 1 ? title : copy;
      },
    });
    assert.equal(calls.length, 2);
    assert.match(calls[0][1].content, /全程文案写 41 个字左右/);
    assert.match(calls[1][1].content, /全程文案写 41 个字左右/);
    assert.match(plan.cover.line, /又酥又脆/);
  });

  it("does not save a show rewrite that stays a product short name", async () => {
    const short = `## 画面
- 0–5秒 | 打开包装
- 5–15秒 | 咬一口

## 封面
主文案：卷卷土豆罐
为什么：四个字，像人顺口叫的零食名，不堆卖点。
画面：手掰开土豆卷近景，断面占满画面，包装只在边上。
大字：追剧就啃这一口

## 合规
- 包装上的字够用
`;
    await assert.rejects(
      () => createDeskPlan({
        category: "零食",
        name: "卷卷土豆罐",
        sellingPoint: "又酥又脆",
        durationSec: 15,
        form: "show",
        sourceScript: "求求商家多做点宣传吧…\n又酥又脆 越嚼越香\n薯条薯片在它面前都是弟弟！",
        complete: async () => short,
      }),
      /没有按贴来的脚本改写.*这次没有保存/,
    );
  });

  it("asks a show plan to follow the requested character count", () => {
    const text = buildDeskPlanMessages({
      category: "零食",
      name: "卷卷土豆",
      sellingPoint: "空心酥脆",
      durationSec: 15,
      form: "show",
      extraPrompt: "生成20字左右的",
      basedOnVersion: true,
      previousPlan: {
        form: "show",
        beats: [{ time: "0-15秒", visual: "打开包装" }],
        cover: { line: "十多块钱两大罐卷卷土豆，空心酥脆，咬一口掉渣。", reason: "描述商品" },
      },
    }).map((item) => item.content).join("\n");
    assert.deepEqual(showCopyBudget({ form: "show", extraPrompt: "生成20字左右的" }), { target: 20, min: 18, max: 22, requested: true });
    assert.deepEqual(showCopyBudget({ form: "show", extraPrompt: "生成30字左右的" }), { target: 30, min: 28, max: 32, requested: true });
    assert.match(text, /生成20字左右的/);
    assert.match(text, /写 20 个字左右/);
    assert.match(text, /落在 18 到 22/);
    assert.match(text, /不要为了把卖点都写全而超出|不要再按 1 到 3 句把卖点写全/);
  });

  it("asks a show plan to shorten the previous copy by a relative character count", () => {
    const previous = "谁懂啊！鸡脚牛皮杂烩倒满一盘，干爽劲道，皮贴骨不软趴，牛皮厚片筋道，干香入味，云南干辣椒香，越啃越想啃。";
    assert.equal(countShowCopyChars(previous), 41);
    const desk = {
      category: "零食",
      name: "鸡脚牛皮杂烩",
      sellingPoint: "干爽劲道",
      durationSec: 15,
      form: "show",
      extraPrompt: "比这再少5个字",
      basedOnVersion: true,
      previousPlan: {
        form: "show",
        beats: [{ time: "0-15秒", visual: "倒出" }],
        cover: { line: previous, reason: "描述商品" },
      },
    };
    assert.deepEqual(showCopyBudget(desk), { target: 36, min: 34, max: 38, requested: true, relative: { base: 41, delta: -5 } });
    const text = buildDeskPlanMessages(desk).map((item) => item.content).join("\n");
    assert.match(text, /比这再少5个字/);
    assert.match(text, /写 36 个字左右/);
    assert.match(text, /落在 34 到 38/);
    assert.match(text, /减 5 个字|少 5 个字/);
    assert.doesNotMatch(text, /仍写 41 个字左右/);
    assert.equal(showCopyCharMiss(desk, { cover: { line: previous } }).length > 0, true);
  });

  it("retries a show plan that missed the requested character count", async () => {
    const long = `## 画面
- 0–5秒 | 打开包装
- 5–15秒 | 咬一口

## 全程文案
文案：十多块钱两大罐卷卷土豆，马铃薯含量超20%，空心酥脆，咬一口掉渣，越嚼越有味儿。追剧泡一罐，手边零食就有了。
为什么：按卖点写全。

## 封面
画面：手掰开土豆卷近景，断面占满画面，包装只在边上。
大字：追剧就啃这一口
为什么：给追剧场景。

## 合规
- 包装上的字够用
`;
    const fitted = `## 画面
- 0–5秒 | 打开包装
- 5–15秒 | 咬一口

## 全程文案
文案：十多块钱两大罐卷卷土豆，空心酥脆咬一口掉渣。谁懂啊！
为什么：按20字左右收短。

## 封面
画面：手掰开土豆卷近景，断面占满画面，包装只在边上。
大字：追剧就啃这一口
为什么：给追剧场景。

## 合规
- 包装上的字够用
`;
    assert.ok(countVoiceChars("十多块钱两大罐卷卷土豆，马铃薯含量超20%，空心酥脆，咬一口掉渣，越嚼越有味儿。追剧泡一罐，手边零食就有了。") > 22);
    assert.ok(countVoiceChars("十多块钱两大罐卷卷土豆，空心酥脆咬一口掉渣。") >= 18);
    assert.ok(countVoiceChars("十多块钱两大罐卷卷土豆，空心酥脆咬一口掉渣。") <= 22);
    const calls = [];
    const plan = await createDeskPlan({
      category: "零食",
      name: "卷卷土豆",
      sellingPoint: "空心酥脆",
      durationSec: 15,
      form: "show",
      extraPrompt: "生成20字左右的",
      basedOnVersion: true,
      previousPlan: {
        form: "show",
        beats: [{ time: "0-15秒", visual: "打开包装" }],
        cover: { line: "十多块钱两大罐卷卷土豆，空心酥脆，咬一口掉渣。", reason: "描述商品" },
      },
      complete: async (messages) => {
        calls.push(messages);
        return calls.length === 1 ? long : fitted;
      },
    });
    assert.equal(calls.length, 2);
    assert.match(calls[1][1].content, /这次要求 20 个字左右/);
    assert.equal(plan.cover.line, "十多块钱两大罐卷卷土豆，空心酥脆咬一口掉渣。谁懂啊！");
  });

  it("retries a show plan that kept the previous length after a relative cut", async () => {
    const previous = "谁懂啊！鸡脚牛皮杂烩倒满一盘，干爽劲道，皮贴骨不软趴，牛皮厚片筋道，干香入味，云南干辣椒香，越啃越想啃。";
    const same = `## 画面
- 0–5秒 | 倒出
- 5–15秒 | 咬一口

## 全程文案
文案：${previous}
为什么：按上一版保留。

## 封面
画面：手抓鸡脚近景，干香入味占满画面，包装只在边上。
大字：追剧越啃越想啃
为什么：给追剧场景。

## 合规
- 包装上的字够用
`;
    const shortened = "谁懂啊！鸡脚牛皮杂烩倒满一盘，干爽劲道，皮贴骨不软趴，牛皮厚片筋道，干香入味，越啃越想啃。";
    const fitted = `## 画面
- 0–5秒 | 倒出
- 5–15秒 | 咬一口

## 全程文案
文案：${shortened}
为什么：按要求少5个字。

## 封面
画面：手抓鸡脚近景，干香入味占满画面，包装只在边上。
大字：追剧越啃越想啃
为什么：给追剧场景。

## 合规
- 包装上的字够用
`;
    assert.equal(countShowCopyChars(previous), 41);
    assert.ok(countShowCopyChars(shortened) >= 34);
    assert.ok(countShowCopyChars(shortened) <= 38);
    const calls = [];
    const plan = await createDeskPlan({
      category: "零食",
      name: "鸡脚牛皮杂烩",
      sellingPoint: "干爽劲道",
      durationSec: 15,
      form: "show",
      extraPrompt: "比这再少5个字",
      basedOnVersion: true,
      previousPlan: {
        form: "show",
        beats: [{ time: "0-15秒", visual: "倒出" }],
        cover: { line: previous, reason: "描述商品" },
      },
      complete: async (messages) => {
        calls.push(messages);
        return calls.length === 1 ? same : fitted;
      },
    });
    assert.equal(calls.length, 2);
    assert.match(calls[1][1].content, /36 个字左右|还是上一版/);
    assert.equal(plan.cover.line, shortened);
  });

  it("does not save a show plan that stays outside the requested character count", async () => {
    const long = `## 画面
- 0–5秒 | 打开包装
- 5–15秒 | 咬一口

## 全程文案
文案：十多块钱两大罐卷卷土豆，马铃薯含量超20%，空心酥脆，咬一口掉渣，越嚼越有味儿。追剧泡一罐，手边零食就有了。
为什么：按卖点写全。

## 封面
画面：手掰开土豆卷近景，断面占满画面，包装只在边上。
大字：追剧就啃这一口
为什么：给追剧场景。

## 合规
- 包装上的字够用
`;
    await assert.rejects(
      () => createDeskPlan({
        category: "零食",
        name: "卷卷土豆",
        sellingPoint: "空心酥脆",
        durationSec: 15,
        form: "show",
        extraPrompt: "生成20字左右的",
        complete: async () => long,
      }),
      /这次没有生成成功，这次没有保存，请再点一次生成/,
    );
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
