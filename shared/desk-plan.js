import { displayTopics } from "./exemplars.js";
/**
 * 零食、饮品桌拍：画面脚本和封面。
 * 只展示时一条文案全程贴着。口播时人在说感受，画面负责证明。
 */

import { citationLabel, parseCitations } from "./knowledge.js";

export const DESK_CATEGORIES = ["零食", "饮品"];
export const DESK_DURATIONS = [15, 28];
export const DESK_FORMS = [
  { id: "show", label: "只展示" },
  { id: "voice", label: "口播+展示" },
];

function fail(message, code = "BAD_INPUT") {
  const error = new Error(message);
  error.code = code;
  throw error;
}

export function normalizeDeskInput(input = {}) {
  const category = String(input.category || "").trim();
  if (!DESK_CATEGORIES.includes(category)) fail("品类只能是零食或饮品");
  const name = String(input.name || "").trim();
  if (!name) fail("请填写产品名");
  if (name.length > 40) fail("产品名太长");
  const sellingPoint = String(input.sellingPoint || "").trim();
  if (!sellingPoint) fail("请填写包装上看得见的一个卖点");
  if (sellingPoint.length > 40) fail("卖点写短一点，一条片子只讲一个");
  const durationSec = Math.round(Number(input.durationSec));
  if (!Number.isInteger(durationSec) || durationSec < 5 || durationSec > 60) fail("时长请填 5 到 60 秒");
  const requested = String(input.form || "show").trim();
  const form = DESK_FORMS.some((item) => item.id === requested) ? requested : "";
  if (!form) fail("成片只能是只展示，或口播加展示");
  const visibleFacts = String(input.visibleFacts || "").trim().slice(0, 300);
  const extraPrompt = String(input.extraPrompt || "").trim().slice(0, 500);
  const previousVoice = String(input.previousVoice || "").trim().slice(0, 400);
  const shots = normalizeShots(input.shots);
  return { category, name, sellingPoint, durationSec, form, visibleFacts, extraPrompt, previousVoice, shots };
}

/** 用户自己排的镜头。空行丢掉，最多 12 镜。 */
export function normalizeShots(value) {
  const list = Array.isArray(value) ? value : [];
  const shots = [];
  for (const item of list) {
    const text = String(item?.text ?? item ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
    if (!text) continue;
    shots.push(text);
    if (shots.length >= 12) break;
  }
  return shots;
}

/** 实读：77 个字用了 13 秒。以后任何时长都按这个速度算字数。 */
export const SPOKEN_PACE = { sec: 13, chars: 77 };

export function voiceTarget(durationSec) {
  const sec = Math.round(Number(durationSec));
  if (!Number.isInteger(sec) || sec < 1) return null;
  return Math.round((sec * SPOKEN_PACE.chars) / SPOKEN_PACE.sec);
}

/**
 * 口播字数。只展示的片子不用这条。
 * 目标是实读速度乘时长，上下只留 2 个字。
 */
export function voiceBudget(durationSec) {
  const sec = Math.round(Number(durationSec));
  const target = voiceTarget(sec);
  if (!target) return null;
  return { sec, target, min: Math.max(1, target - 2), max: target + 2 };
}

export function countVoiceChars(text) {
  const matched = String(text || "").match(/[\p{Script=Han}\p{N}]/gu);
  return matched ? matched.length : 0;
}

const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function readCount(token) {
  const t = String(token || "");
  if (/^\d+$/.test(t)) return Number(t);
  if (!t || ![...t].every((ch) => ch in CN_DIGITS || ch === "十" || ch === "百")) return null;
  let total = 0;
  let current = 0;
  for (const ch of t) {
    if (ch in CN_DIGITS) current = CN_DIGITS[ch];
    else if (ch === "十") {
      total += (current || 1) * 10;
      current = 0;
    } else if (ch === "百") {
      total += (current || 1) * 100;
      current = 0;
    }
  }
  return total + current;
}

/**
 * 用户在「这次要改的」里指定的配音字数，例如「增加到130个字」「写到一百三十字」。
 * 只认紧跟在「字」前面的数字；「130毫升」这类不算。多个时取最后一个。
 */
export function requestedVoiceChars(note) {
  const text = String(note || "");
  const re = /([0-9]+|[零〇一二两三四五六七八九十百]+)\s*(?:个|来|多)?\s*字(?![幕样号体眼段条句])/g;
  let found = null;
  for (const m of text.matchAll(re)) {
    const n = readCount(m[1]);
    if (Number.isInteger(n) && n >= 10 && n <= 600) found = n;
  }
  return found;
}

/**
 * 这次配音该落在的字数区间。
 * 用户在修改要求里写了字数，就按用户写的，上下留 2 个字；否则按时长算。
 */
export function voiceBudgetFor(desk) {
  const asked = desk?.form === "voice" ? requestedVoiceChars(desk?.extraPrompt) : null;
  if (asked) {
    return {
      sec: Math.round(Number(desk.durationSec)),
      target: asked,
      min: Math.max(1, asked - 2),
      max: asked + 2,
      requested: true,
    };
  }
  return voiceBudget(desk?.durationSec);
}

function shotOrder(desk) {
  if (desk.shots?.length) return customShotList(desk);
  const taste = desk.category === "饮品" ? "倒进杯子、液面、气泡或杯壁" : "掰开、断面、入口或掉渣";
  const count = desk.durationSec <= 18 ? "4 段" : "6 到 8 段";
  return `按这个顺序写 ${count} 画面，时间要铺满 ${desk.durationSec} 秒：
1. 0–2 秒：撕开、倒出、拉丝、冒气、掉渣或气泡，要看得见。
2. 质感：断面、厚度、颗粒、色泽、液面或杯壁。
3. ${taste}。
4. 手持包装收尾。`;
}

function customShotList(desk) {
  const lines = desk.shots.map((text, index) => `${index + 1}. ${text}`).join("\n");
  return `用户已经定了镜头，就按这 ${desk.shots.length} 镜写，一段一镜，不要增删，也不要改回默认顺序。时间铺满 ${desk.durationSec} 秒。画面用用户写的，可以写顺，拍的东西不能换。
${lines}`;
}

function voiceShotOrder(desk) {
  if (desk.shots?.length) {
    return `${customShotList(desk)}
画面证明配音，配音不要把这一镜的动作再念一遍。不要写人脸、出镜、对镜头说话。手可以入画。
配音跟着这些镜头往下说，连成一条安利。哪一镜适合说发现、回购、味道或收尾，就在那一镜说，不要为了套固定四拍而改镜头。`;
  }
  const drink = desk.category === "饮品";
  const open = drink ? "拉开、倒出，或罐口、瓶口冒泡" : "撕开、拉丝或掉渣";
  const taste = drink ? "沿杯壁倒入，液面升起、气泡或杯壁水珠" : "断面、颗粒，或咬下一口";
  const hold = drink ? "手扶这一罐、这一袋或整箱" : "手持这一包";
  const shared = "画面证明配音，配音不要把这一镜的动作再念一遍。不要写人脸、出镜、对镜头说话。手可以入画。";
  const sec = desk.durationSec;
  if (sec <= 18) {
    return `写 4 段，时间铺满 ${sec} 秒。${shared}
1. 0–2秒：${open}。配音是自己怎么发现的，加上一句好不好喝、好不好吃。
2. 卖点：包装上的字、配料或产地停够看清。配音说自己还会不会再买。
3. 味道：${taste}。配音说闻起来、入口、像在吃什么。
4. 收尾：${hold}。配音叫没喝过的人试一次。`;
  }
  return `写 6 到 8 段，时间铺满 ${sec} 秒。${shared}
1. 0–2秒：${open}。配音是自己怎么发现的，加上一句好不好喝、好不好吃。
2. 产品在手里转一下，或整箱、整包露出来。配音说自己会不会继续买。
3. 产地或做法：包装上相应的字停清楚。配音把这件事说进味道里。
4. 配料或数量：配料表或规格停清楚。只说材料里有的。
5. 味道：${taste}。配音说气味和入口。
6. 再近一点看液面、断面、挂壁或果肉感。配音用一个比喻把味道说完。
7. 收尾：${hold}。材料里有价格或活动才说抓紧，没有就收到再买一份。`;
}

function revisionBlock(desk) {
  const note = String(desk.extraPrompt || "").trim();
  const asked = desk.form === "voice" ? requestedVoiceChars(note) : null;
  if (!note) return "";
  return `
## 这次重写
下面是用户刚刚写的要求，和上面的产品事实一起用。画面和配音都要体现。
${note}
没写到的部分，仍按上面的口气、字数和格式。${asked ? `\n这次要求里写了配音字数，配音就按 ${asked} 个字写，以这次要求为准，不要再按时长算的字数。` : ""}包装上没有的配料、功效、价格、销量，不要因为这段就编出来。`;
}

function variationBlock(desk) {
  const prev = String(desk.previousVoice || "").trim();
  const previous = prev
    ? `
## 上一版
${prev}
这一版不要复述上一版的开头、比喻和最后一句。事实可以还在，说法要换。`
    : "";
  return `每条都要像换了一个人在说。顺序可以是发现、回购、味道、叫人试，但句子不能套同一套。
不要用这些原话：居然现在才喝到、好喝得离谱、像生啃、没喝过的先试试、这个味道我记住了、天啊、天！
开头从这几样里挑一种，而且不要总挑同一种：先骂自己发现得晚、先说一口的感觉、先说配料干净、先说价格或数量。结尾换一种收法，不要每条都叫人试一罐。
示范句只说明一口气和标点，禁止把示范句换个产品再写一遍。${previous}`;
}

function coverRule() {
  return "封面主文案写这个产品的短名称，4 到 12 个字，就像人会怎么叫它。产品名很长时只留产地和品类，例如写成「阿克苏苹果汁」，不要照抄整段商品标题，不要写整箱、毫升、规格。不要写成卖点句。不写人群，不写人。";
}

function sharedFacts(desk) {
  return `品类：${desk.category}
产品名：${desk.name}
这一个卖点（包装上看得见）：${desk.sellingPoint}
成片时长：${desk.durationSec} 秒
其他看得见的事实：${desk.visibleFacts || "无"}`;
}

function referenceTail(hasKnowledge) {
  if (!hasKnowledge) return "";
  return ["## 引用", "- 来自知识库：标题", "只用到的才写。标题必须和上面 ### 后面的字一样。没用到就不要写这一段。"].join("\n");
}

function withReferences(messages, knowledge) {
  const known = String(knowledge || "").trim().slice(0, 6400);
  if (!known) return messages;
  const content = [
    messages[1].content,
    `## 知识库\n${known}\n用得上就用。用到了哪一条，引用里写来自知识库和它的标题。`,
    referenceTail(true),
  ].join("\n\n");
  return [messages[0], { ...messages[1], content }];
}

export function buildDeskPlanMessages(input) {
  const desk = normalizeDeskInput(input);
  const messages = desk.form === "voice" ? voiceMessages(desk) : showMessages(desk);
  return withReferences(messages, input?.knowledge);
}

function showMessages(desk) {
  return [
    {
      role: "system",
      content:
        "你为零食和饮品桌拍写一条全程贴在画面上的封面文案，并列出拍摄画面。这条片子没有配音。不要写配音、旁白、念白、对白，也不要写让人读出来的句子。材料里没有的配料、功效、价格、销量不要编。只按指定格式输出。",
    },
    {
      role: "user",
      content: `${sharedFacts(desk)}

${shotOrder(desk)}

画面上从头到尾只显示一条文案，不要给每一段再写脚本。${coverRule()}
${revisionBlock(desk)}
发布信息也要写：标题像会点进来的短句，简介两到四句口语，话题三到六个、用空格分开。没有依据就写短一点，不要编功效和销量。
输出格式必须是：
## 画面
- 0–2秒 | 画面动作
## 封面
主文案：
为什么：
## 发布
标题：
简介：
话题：
## 合规
- 一条一个需要核对包装的点；没有就写：包装上的字够用`,
    },
  ];
}

function voiceMessages(desk) {
  const budget = voiceBudgetFor(desk) || voiceBudget(desk.durationSec);
  const countLine = budget.requested
    ? `用户这次要求配音写 ${budget.target} 个字，就写 ${budget.target} 个字，必须落在 ${budget.min} 到 ${budget.max}。这是用户指定的字数，不要改回按时长算的字数。`
    : `${budget.sec} 秒就写 ${budget.target} 个字，必须落在 ${budget.min} 到 ${budget.max}。`;
  return [
    {
      role: "system",
      content:
        "你为零食和饮品桌拍写配音，并列出这句话在说的时候该拍什么。配音是喝过或吃过的人在跟朋友安利，用「我」，口语可以松一点。不要写成镜头说明。配音必须留下「！」和「～」，这是录音时的重音和拖音，不要省成只剩句号。画面只有桌子、手和产品，不要露脸。不要在画面上再叠短脚本。材料里没有的配料、功效、价格、销量、活动不要编。只按指定格式输出。",
    },
    {
      role: "user",
      content: `${sharedFacts(desk)}

${voiceShotOrder(desk)}

每一段写这一镜里接着说的那句，连起来是一条口播，不要各讲各的。只数汉字和数字，标点不算。${countLine}少了不算写完，多了就删。不能只在第一段把话说完。

标点是给配音看的，必须写进每一段配音和全文，不要生成完再删掉。「！」是加重、上扬，用在发现和叫人试。「～」是拖一下、语气软下来，用在还会买和味道说完的地方。逗号、句号照常用。一条里「！」和「～」都要出现。不要写成没有标点的一长串，也不要每一句都用句号收死。封面不要加这些符号。

${desk.shots?.length ? "配音一段接一段，连起来是一条口播，不要每镜各讲各的。" : `配音顺序就这一条：先发现有多好喝或多好吃，再说自己还会不会买，再把产地、做法、配料嵌进嘴里的感觉，最后叫人试。${desk.durationSec <= 18 ? "短片收成这四拍。" : "长一点只把产地、配料和活动展开，还是这一条，不要改成报步骤。"}`}

不要写「如果你是某类人」。不要报幕，这些说法都不要出现：拉环一开、气泡先冒出来、包装上写着、镜头停在、冰块打底、搅一搅、并排展示。回购可以说。涨价、羊毛、尝鲜价、冲销量，只有材料里写了才说。不要用「最、第一、保证、头一个」。

不好的配音：拉环一开，气泡先冒出来。包装上写着配料很干净。倒进杯子，搅一搅更顺口。
标点示范：好喝！不涨价我还回购～入口像刚咬开，汁一下就出来了～
这句只说明「！」和「～」怎么放，不学它的用词。字数只按上面的 ${budget.target} 个字。不要用「然后、其实、就是」灌字。事实换成上面这个产品。材料里没有的价格和功效，不要借这个句式编出来。

${variationBlock(desk)}

${coverRule()}
${revisionBlock(desk)}
发布信息也要写：标题像会点进来的短句，简介两到四句口语，话题三到六个、用空格分开。没有依据就写短一点，不要编功效和销量。
输出格式必须是：
## 画面
- 0–2秒 | 画面动作 | 这一段配音
## 配音
全文：
## 封面
主文案：
为什么：
## 发布
标题：
简介：
话题：
## 合规
- 一条一个需要核对包装的点；没有就写：包装上的字够用`,
    },
  ];
}

function section(raw, title) {
  const text = String(raw || "").replace(/\r\n/g, "\n");
  const re = new RegExp(`(?:^|\\n)##\\s*${title}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`);
  return (text.match(re)?.[1] || "").trim();
}

function hanCount(value) {
  const matched = String(value || "").match(/\p{Script=Han}/gu);
  return matched ? matched.length : 0;
}

export function parseDeskPlan(raw, form) {
  const mode = form === "voice" ? "voice" : form === "show" ? "show" : "legacy";
  const text = String(raw || "").trim();
  if (!text) fail("没有生成结果", "BAD_OUTPUT");
  const beats = [];
  for (const line of section(text, "画面").split("\n")) {
    const cleaned = line.replace(/^[-*•]\s*/, "").trim();
    if (!cleaned || !cleaned.includes("|")) continue;
    const parts = cleaned.split("|").map((part) => part.trim());
    const time = parts[0] || "";
    const visual = parts[1] || "";
    const third = parts[2] || "";
    if (!time || !visual) continue;
    if (mode === "legacy" && !third) continue;
    if (mode === "voice" && !third) continue;
    const spoken = mode === "voice" ? third : "";
    const caption = mode === "voice" || mode === "show" ? "" : third;
    beats.push({
      time,
      visual,
      caption,
      captionChars: hanCount(caption),
      spoken,
      spokenChars: countVoiceChars(spoken),
    });
  }
  if (!beats.length) fail(mode === "voice" ? "没有解析出画面和配音" : "没有解析出画面", "BAD_OUTPUT");
  const coverBlock = section(text, "封面");
  const line = coverBlock.match(/主文案\s*[:：]\s*(.+)/)?.[1]?.trim() || "";
  const reason = coverBlock.match(/为什么\s*[:：]\s*(.+)/)?.[1]?.trim() || "";
  if (!line) fail("没有封面主文案", "BAD_OUTPUT");
  const compliance = section(text, "合规")
    .split("\n")
    .map((item) => item.replace(/^[-*•]\s*/, "").trim())
    .filter(Boolean);
  const spokenText =
    mode === "voice"
      ? section(text, "配音").match(/全文\s*[:：]\s*([\s\S]+)/)?.[1]?.trim() ||
        beats.map((beat) => beat.spoken).filter(Boolean).join("")
      : "";
  const publishBlock = section(text, "发布");
  const postTitle = publishBlock.match(/标题\s*[:：]\s*(.+)/)?.[1]?.trim() || "";
  const brief = publishBlock.match(/简介\s*[:：]\s*([\s\S]*?)(?=\n话题\s*[:：]|$)/)?.[1]?.trim() || "";
  const topics = publishBlock.match(/话题\s*[:：]\s*(.+)/)?.[1]?.trim() || "";
  return {
    form: mode === "legacy" ? "show" : mode,
    beats,
    cover: { line, reason, chars: hanCount(line), persistent: mode !== "voice" },
    voice: mode === "voice" ? summarizeVoice(spokenText, beats) : null,
    postTitle: postTitle.slice(0, 80),
    brief: brief.slice(0, 500),
    topics: topics.slice(0, 200),
    compliance,
    citations: parseCitations(text),
  };
}

function summarizeVoice(text, beats) {
  const spoken = String(text || "").trim() || beats.map((beat) => beat.spoken).filter(Boolean).join("");
  const chars = countVoiceChars(spoken);
  const sec = inferDuration(beats);
  const budget = voiceBudget(sec);
  let fit = "ok";
  if (budget && chars < budget.min) fit = "short";
  else if (budget && chars > budget.max) fit = "long";
  return { text: spoken, chars, budget, fit };
}

function inferDuration(beats) {
  const last = String(beats[beats.length - 1]?.time || "");
  const nums = last.match(/\d+/g)?.map(Number) || [];
  const end = nums.length ? Math.max(...nums) : 0;
  return end > 0 ? end : 15;
}

/** 配音字数不对时，最多再让模型按区间改几次。 */
export const VOICE_FIX_ATTEMPTS = 3;

function applyVoiceBudget(plan, budget) {
  if (!plan.voice || !budget) return plan;
  plan.voice.budget = budget;
  const chars = plan.voice.chars;
  plan.voice.fit = chars < budget.min ? "short" : chars > budget.max ? "long" : "ok";
  return plan;
}

function voiceFixMessages(desk, messages, plan, budget, attempt) {
  const chars = plan.voice.chars;
  const short = chars < budget.min;
  const diff = short ? budget.target - chars : chars - budget.target;
  const how = short
    ? `现在只有 ${chars} 个字，少了大约 ${diff} 个字。在原来的内容上补：把已经说到的发现、回购、味道、产地配料或收尾说得更具体一点，或者补一句同一条口播里接得上的感受。不要另起一条，不要重复前面的句子。`
    : `现在有 ${chars} 个字，多了大约 ${diff} 个字。在原来的内容上删：去掉重复的意思和可有可无的话，留下原来的口气和顺序。`;
  const beats = (plan.beats || [])
    .map((beat) => `- ${beat.time} | ${beat.visual} | ${beat.spoken}`)
    .join("\n");
  const note = String(desk.extraPrompt || "").trim();
  return [
    messages[0],
    {
      role: "user",
      content: `下面这条配音字数不对，用不了。请只改字数，内容和写法尽量不动。

产品：${desk.name}（${desk.category}）
卖点：${desk.sellingPoint}

## 画面
${beats}

## 配音
全文：${plan.voice.text}

## 字数
只数汉字和数字，标点不算。${budget.requested ? `用户要求写 ${budget.target} 个字` : `${budget.sec} 秒要写 ${budget.target} 个字`}，必须落在 ${budget.min} 到 ${budget.max}。
${how}
不要用「然后、其实、就是」灌字。材料里没有的配料、功效、价格、销量、活动不要编。
保留原来的口播写法和口气：用「我」，「！」和「～」都要留着，标点不要删。画面、时间和镜头顺序不要改，只把每一段配音跟着改。封面、发布、合规照原样保留。${note ? `\n用户这次要改的：${note}` : ""}
写完自己数一遍全文的字数，不在区间里就再改，直到落在 ${budget.min} 到 ${budget.max}。这是第 ${attempt} 次改字数。

输出格式必须是：
## 画面
- 0–2秒 | 画面动作 | 这一段配音
## 配音
全文：
## 封面
主文案：${plan.cover?.line || ""}
为什么：${plan.cover?.reason || ""}
## 发布
标题：${plan.postTitle || ""}
简介：${plan.brief || ""}
话题：${plan.topics || ""}
## 合规
${(plan.compliance || []).map((item) => `- ${item}`).join("\n") || "- 包装上的字够用"}`,
    },
  ];
}

function voiceMissDistance(plan, budget) {
  const chars = plan.voice.chars;
  if (chars < budget.min) return budget.min - chars;
  if (chars > budget.max) return chars - budget.max;
  return 0;
}

export async function createDeskPlan({ complete, ...input }) {
  if (typeof complete !== "function") fail("缺少生成函数");
  const desk = normalizeDeskInput(input);
  const messages = buildDeskPlanMessages(input);
  let raw = await complete(messages);
  let plan = parseDeskPlan(raw, desk.form);
  if (desk.form === "voice" && plan.voice) {
    const budget = voiceBudgetFor(desk);
    applyVoiceBudget(plan, budget);
    let best = { plan, raw, distance: voiceMissDistance(plan, budget) };
    for (let attempt = 1; attempt <= VOICE_FIX_ATTEMPTS && plan.voice.fit !== "ok"; attempt += 1) {
      let nextRaw;
      let next;
      try {
        nextRaw = await complete(voiceFixMessages(desk, messages, best.plan, budget, attempt));
        next = parseDeskPlan(nextRaw, "voice");
      } catch (error) {
        if (error?.code === "BAD_OUTPUT") continue;
        throw error;
      }
      if (!next.voice) continue;
      applyVoiceBudget(next, budget);
      // 改字数时模型偶尔漏掉封面或发布信息，沿用上一版的。
      if (!next.cover?.line) next.cover = best.plan.cover;
      for (const key of ["postTitle", "brief", "topics"]) {
        if (!next[key]) next[key] = best.plan[key];
      }
      const distance = voiceMissDistance(next, budget);
      if (next.voice.fit === "ok" || distance < best.distance) best = { plan: next, raw: nextRaw, distance };
      plan = next;
    }
    if (best.plan.voice.fit !== "ok") {
      const voice = best.plan.voice;
      const gap = voice.fit === "short" ? "偏短" : "偏长";
      const want = budget.requested ? `你要求的 ${budget.target} 个字` : `${budget.sec} 秒规定的字数`;
      fail(
        `配音改了 ${VOICE_FIX_ATTEMPTS} 次，仍是 ${voice.chars} 个字，没落在${want}（${budget.min} 到 ${budget.max} 个字）里，${gap}。这次没有保存，请再点一次生成。`,
        "BAD_OUTPUT"
      );
    }
    plan = best.plan;
    raw = best.raw;
  }
  return { ...plan, form: desk.form, raw: String(raw || "").trim() };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderDeskPlanText(plan) {
  const voice = plan?.form === "voice";
  const beats = (plan?.beats || [])
    .map((beat) => (voice ? `${beat.time}｜${beat.visual}｜${beat.spoken}` : `${beat.time}｜${beat.visual}`))
    .join("\n");
  const spoken = voice ? `\n\n配音\n${plan?.voice?.text || ""}` : "";
  const compliance = (plan?.compliance || []).map((item) => `- ${item}`).join("\n");
  const citations = (plan?.citations || []).map((item) => citationLabel(item)).join("\n");
  const cited = citations ? `\n\n引用\n${citations}` : "";
  const coverLabel = voice ? "封面" : "全程文案";
  const publish = [plan?.postTitle, plan?.brief, plan?.topics].some(Boolean)
    ? `\n\n发布\n标题：${plan?.postTitle || ""}\n简介：${plan?.brief || ""}\n话题：${displayTopics(plan?.topics)}`
    : "";
  return `${voice ? "画面和配音" : "画面"}\n${beats}${spoken}\n\n${coverLabel}\n${plan?.cover?.line || ""}\n${plan?.cover?.reason || ""}${publish}\n\n合规\n${compliance}${cited}`.trim();
}

export function voiceFitText(voice) {
  if (!voice?.budget) return "";
  const gap = voice.fit === "short" ? "，偏短。" : voice.fit === "long" ? "，偏长。" : "。";
  if (voice.budget.requested) {
    return `${voice.chars} 个字。这次要求 ${voice.budget.target} 个字，按 ${voice.budget.min} 到 ${voice.budget.max} 个字算${gap}`;
  }
  return `${voice.chars} 个字。${voice.budget.sec} 秒大约要 ${voice.budget.min} 到 ${voice.budget.max} 个字${gap}`;
}

/** 历史记录最多留这么多条。已发布的不因为超出条数被挤掉。 */
export const DESK_PLAN_HISTORY_LIMIT = 30;

/** 旧方案没有 published 字段，一律当作未发布。 */
export function isDeskPlanPublished(plan) {
  return Boolean(plan && typeof plan === 'object' && plan.published === true);
}

/** 之后上传截图时，从这里读已发布的脚本。顺序和历史记录一致，新的在前。 */
export function publishedDeskPlans(plans) {
  return (Array.isArray(plans) ? plans : []).filter(isDeskPlanPublished);
}

/** 把一条方案标成已发布，或取消已发布。不改动方案的其他内容，也不改原数组。 */
export function setDeskPlanPublished(plans, id, published, at = new Date().toISOString()) {
  const list = Array.isArray(plans) ? plans : [];
  const key = String(id ?? '');
  let found = false;
  const next = list.map((item) => {
    if (!item || typeof item !== 'object' || item.id == null || String(item.id) !== key) return item;
    found = true;
    if (published) {
      return { ...item, published: true, publishedAt: item.publishedAt || at };
    }
    const copy = { ...item, published: false };
    delete copy.publishedAt;
    return copy;
  });
  return { plans: next, found };
}

/** 只留最新的 limit 条，但已发布的即使更早也保留。 */
export function trimDeskPlans(plans, limit = DESK_PLAN_HISTORY_LIMIT) {
  const list = Array.isArray(plans) ? plans : [];
  return list.filter((item, index) => index < limit || isDeskPlanPublished(item));
}

export function renderDeskPlanHtml(plan) {
  const voice = plan?.form === "voice";
  const rows = (plan?.beats || [])
    .map((beat) =>
      voice
        ? `<tr><td>${escapeHtml(beat.time)}</td><td>${escapeHtml(beat.visual)}</td><td><b>${escapeHtml(beat.spoken)}</b></td></tr>`
        : `<tr><td>${escapeHtml(beat.time)}</td><td>${escapeHtml(beat.visual)}</td></tr>`
    )
    .join("");
  const head = voice ? "<th>时间</th><th>画面</th><th>配音</th>" : "<th>时间</th><th>画面</th>";
  const spoken = voice
    ? `<h3>配音</h3><p class="desk-cover">${escapeHtml(plan?.voice?.text || "")}</p><p class="hint">${escapeHtml(voiceFitText(plan?.voice))}</p>`
    : "";
  const notes = (plan?.compliance || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  const citations = (plan?.citations || []).map((item) => `<li>${escapeHtml(citationLabel(item))}</li>`).join("");
  const cited = citations ? `<h3>引用</h3><ul>${citations}</ul>` : "";
  return `<section class="desk-plan">
    <h3>${voice ? "画面和配音" : "画面"}</h3>
    <table class="desk-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
    ${spoken}
    <h3>${voice ? "封面" : "全程文案"}</h3>
    <p class="desk-cover">${escapeHtml(plan?.cover?.line || "")}</p>
    <p class="hint">${escapeHtml(plan?.cover?.reason || "")}</p>
    ${plan?.postTitle || plan?.brief || plan?.topics ? `<h3>发布</h3><p>标题：${escapeHtml(plan?.postTitle || "")}</p><p>简介：${escapeHtml(plan?.brief || "")}</p><p>话题：${escapeHtml(displayTopics(plan?.topics))}</p>` : ""}
    <h3>合规</h3>
    <ul>${notes}</ul>
    ${cited}
  </section>`;
}
