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
  const previousVoice = String(input.previousVoice || "").trim().slice(0, 1200);
  const shots = normalizeShots(input.shots);
  // 基于某一条历史版本重新生成时，客户端把那一版整版作为底稿送来。
  const basedOnVersion = input.basedOnVersion === true && input.previousPlan && typeof input.previousPlan === "object";
  const previousPlan = basedOnVersion ? normalizePreviousPlan(input.previousPlan) : null;
  return { category, name, sellingPoint, durationSec, form, visibleFacts, extraPrompt, previousVoice, shots, basedOnVersion: Boolean(previousPlan), previousPlan };
}

/** 作为底稿的历史版本：只留分镜、配音、封面、发布信息和合规、引用。 */
function normalizePreviousPlan(value) {
  const beats = (Array.isArray(value.beats) ? value.beats : [])
    .filter((beat) => beat && typeof beat === "object")
    .slice(0, 20)
    .map((beat) => ({
      time: String(beat.time || "").trim().slice(0, 40),
      visual: String(beat.visual || "").trim().slice(0, 300),
      spoken: String(beat.spoken || "").trim().slice(0, 600),
    }));
  const cover = value.cover && typeof value.cover === "object" ? value.cover : {};
  const voiceText = value.voice && typeof value.voice === "object" ? value.voice.text : value.voice;
  return {
    form: value.form === "voice" ? "voice" : value.form === "show" ? "show" : "",
    beats,
    voice: { text: String(voiceText || "").trim().slice(0, 1200) },
    cover: {
      line: String(cover.line || "").trim().slice(0, 80),
      reason: String(cover.reason || "").trim().slice(0, 300),
    },
    postTitle: String(value.postTitle || "").trim().slice(0, 80),
    brief: String(value.brief || "").trim().slice(0, 500),
    topics: String(value.topics || "").trim().slice(0, 200),
    compliance: (Array.isArray(value.compliance) ? value.compliance : []).map((item) => String(item || "").trim()).filter(Boolean).slice(0, 10),
  };
}

/** 基于历史版本时，把那一版完整写进提示词，并说明在它的基础上改。 */
function baseVersionBlock(desk) {
  if (!desk?.basedOnVersion || !desk.previousPlan) return "";
  const prev = desk.previousPlan;
  const voice = desk.form === "voice";
  const note = String(desk.extraPrompt || "").trim();
  const lines = ["## 所选历史版本（这次的底稿）", "## 画面", beatsText(prev, voice)];
  if (voice) lines.push("", "## 配音", "全文：" + (prev.voice?.text || ""));
  lines.push("", planTail({ ...prev, compliance: prev.compliance }));
  const how = note
    ? "用户在「这次要改的」里写了要求。只改要求里说到的地方，要求里没提到的分镜、画面、配音、封面、标题、简介和话题，尽量保留这一版原来的写法，不要整条换成另一种说法。"
    : "用户这次没有写修改要求。可以在这一版的基础上重写，但底稿必须是上面这一版，不要拿别的版本当底稿。";
  return lines.join("\n") + "\n\n这次生成是在上面这一版历史版本的基础上，按「这次要改的」来修改。" + how + "字数、时长和分镜时间仍按上面的规定。";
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

/**
 * 估算朗读时长用的参数。都是约定值，不是逐项实测。
 * - 实读：77 个字用了 13 秒，约每个字 0.169 秒。这次实读没有留下原文和标点，
 *   这里把它当作「念字 + 一般停顿」的平均速度。
 * - 停顿单独计时：逗号、顿号等短停 0.15 秒，句号、问号、分号、冒号等 0.25 秒，
 *   「！」加重 0.3 秒，「～」拖音 0.4 秒，省略号 0.4 秒。
 * - 避免重复计算：基础音节速度 = 0.169 秒 减去「一般停顿」平均每个音节摊到的停顿。
 *   一般停顿按桌拍口播常见写法估：大约每 9 个音节一个逗号类停顿、每 25 个音节一个句末停顿。
 *   这样标点密度一般的稿子，估出来和按 77 字 / 13 秒差不多；停顿多的稿子估得更长，停顿少的估得更短。
 */
export const VOICE_TIMING = {
  averageSecPerSyllable: SPOKEN_PACE.sec / SPOKEN_PACE.chars,
  pauseSec: {
    "，": 0.15, ",": 0.15, "、": 0.15,
    "。": 0.25, "．": 0.25, ".": 0.25, "？": 0.25, "?": 0.25, "；": 0.25, ";": 0.25, "：": 0.25, ":": 0.25,
    "！": 0.3, "!": 0.3,
    "～": 0.4, "~": 0.4,
    "…": 0.4,
  },
  typicalShortPauseEvery: 9,
  typicalEndPauseEvery: 25,
  toleranceRatio: 2 / 77,
};

VOICE_TIMING.secPerSyllable =
  VOICE_TIMING.averageSecPerSyllable -
  0.15 / VOICE_TIMING.typicalShortPauseEvery -
  0.25 / VOICE_TIMING.typicalEndPauseEvery;
const CN_NUM = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
const CN_UNIT = ["", "十", "百", "千"];
const CN_BIG = ["", "万", "亿", "兆"];

function readIntegerCn(digits) {
  const d = digits.replace(/^0+(?=\d)/, "");
  if (d.length > 16) return d.split("").map((x) => CN_NUM[Number(x)]).join("");
  if (d === "0") return "零";
  const groups = [];
  for (let end = d.length; end > 0; end -= 4) groups.unshift(d.slice(Math.max(0, end - 4), end));
  let out = "";
  groups.forEach((group, gi) => {
    const big = CN_BIG[groups.length - 1 - gi] || "";
    let part = "";
    let zeroPending = false;
    const len = group.length;
    for (let i = 0; i < len; i += 1) {
      const n = Number(group[i]);
      const unit = CN_UNIT[len - 1 - i];
      if (n === 0) {
        zeroPending = part.length > 0;
        continue;
      }
      if (zeroPending) part += "零";
      zeroPending = false;
      part += CN_NUM[n] + unit;
    }
    if (!part) {
      if (out && !out.endsWith("零")) out += "零";
      return;
    }
    if (out && group.length === 4 && group[0] === "0" && !out.endsWith("零")) out += "零";
    out += part + big;
  });
  out = out.replace(/零+$/, "");
  if (out.startsWith("一十")) out = out.slice(1);
  return out;
}

function readNumberCn(token) {
  const [intPart, decPart] = String(token).split(".");
  let out;
  if (intPart.length > 1 && intPart.startsWith("0")) {
    out = intPart.split("").map((x) => CN_NUM[Number(x)]).join("");
  } else {
    out = readIntegerCn(intPart || "0");
  }
  if (decPart != null) out += "点" + decPart.split("").map((x) => CN_NUM[Number(x)]).join("");
  return out;
}

function latinSyllables(word) {
  if (word.length > 1 && word === word.toUpperCase() && /^[A-Z]+$/.test(word)) return word.length;
  const lower = word.toLowerCase();
  const trimmed = /[^aeiouy]e$/.test(lower) && !/[^aeiouy]le$/.test(lower) ? lower.slice(0, -1) : lower;
  const groups = trimmed.match(/[aeiouy]+/g);
  return Math.max(1, groups ? groups.length : 1);
}

/** 把配音按读出来的样子算音节数，并累计标点的停顿或拖音秒数。 */
export function voiceSyllables(text) {
  const src = String(text || "");
  let syllables = 0;
  let pauseSec = 0;
  const han = /\p{Script=Han}/u;
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (han.test(ch)) {
      syllables += 1;
      i += 1;
      continue;
    }
    const num = src.slice(i).match(/^\d+(?:\.\d+)?/);
    if (num) {
      syllables += (readNumberCn(num[0]).match(/\p{Script=Han}/gu) || []).length;
      i += num[0].length;
      continue;
    }
    const latin = src.slice(i).match(/^[A-Za-z]+/);
    if (latin) {
      syllables += latinSyllables(latin[0]);
      i += latin[0].length;
      continue;
    }
    if (ch === "%") syllables += 3;
    if (ch === "…") {
      // 连续的省略号只算一次停顿。
      if (src[i - 1] !== "…") pauseSec += VOICE_TIMING.pauseSec["…"];
    } else {
      pauseSec += VOICE_TIMING.pauseSec[ch] || 0;
    }
    i += 1;
  }
  return { syllables, pauseSec };
}

/** 估算这条配音朗读要多少秒。 */
export function estimateVoiceSeconds(text) {
  const { syllables, pauseSec } = voiceSyllables(text);
  return syllables * VOICE_TIMING.secPerSyllable + pauseSec;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/**
 * 按时长判断的区间。目标是成片时长，允许上下浮动原来「上下 2 个字」对应的比例（2/77，约 2.6%）。
 * target/min/max 是按平均速度折算的参考字数，只用于提示，不作为判断标准。
 */
export function voiceDurationBudget(durationSec) {
  const sec = Math.round(Number(durationSec));
  if (!Number.isInteger(sec) || sec < 1) return null;
  // 估算本身有误差。窗口至少留 0.5 秒，避免 16.5 对 16.4 这种差 0.1 秒就整单作废。
  const tol = Math.max(0.5, sec * VOICE_TIMING.toleranceRatio);
  const ref = voiceBudget(sec);
  return {
    sec,
    mode: "duration",
    target: ref.target,
    min: ref.min,
    max: ref.max,
    targetSec: sec,
    minSec: round1(sec - tol),
    maxSec: round1(sec + tol),
  };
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

const RELATIVE_MORE = /(?:再|多|额外|另外)?(?:加上|加|增加|增多|添加|添|补充|补|扩写|扩充|扩展|多写|多说)(?:上)?$/;
const RELATIVE_LESS = /(?:再|多)?(?:减少|减掉|减去|减|删掉|删去|删除|删|去掉|去除|缩短|压缩|少写|少说|少)(?:掉)?$/;
const ABSOLUTE_TO = /(?:到|至|成|为|在)$/;

/**
 * 用户在「这次要改的」里写的配音字数要求。
 * 绝对：「增加到130个字」「写到一百三十字」，target 就是这个数。
 * 相对：「现在的基础上再加7个字」「减少五个字」，delta 是要加或减的字数，以重新生成前那条配音为准。
 * 只认紧跟在「字」前面的数字；「130毫升」这类不算。多个时取最后一个。
 */
export function requestedVoiceChange(note) {
  const text = String(note || "");
  const re = /([0-9]+|[零〇一二两三四五六七八九十百]+)\s*(?:个|来|多)?\s*字(?![幕样号体眼段条句])/g;
  let found = null;
  for (const m of text.matchAll(re)) {
    const n = readCount(m[1]);
    if (!Number.isInteger(n) || n < 1 || n > 600) continue;
    const before = text.slice(Math.max(0, m.index - 8), m.index).replace(/\s+/g, "");
    if (!ABSOLUTE_TO.test(before)) {
      if (RELATIVE_LESS.test(before)) {
        found = { kind: "relative", delta: -n };
        continue;
      }
      if (RELATIVE_MORE.test(before)) {
        found = { kind: "relative", delta: n };
        continue;
      }
    }
    if (n >= 10) found = { kind: "absolute", target: n };
  }
  return found;
}

/**
 * 用户指定的绝对目标字数，例如「增加到130个字」。相对说法（再加7个字）不算。
 */
export function requestedVoiceChars(note) {
  const change = requestedVoiceChange(note);
  return change?.kind === "absolute" ? change.target : null;
}

/**
 * 这次配音该落在的字数区间。
 * 用户在修改要求里写了字数，就按用户写的，上下留 2 个字；否则按时长算。
 */
export function voiceBudgetFor(desk) {
  const change = desk?.form === "voice" ? requestedVoiceChange(desk?.extraPrompt) : null;
  const prev = String(desk?.previousVoice || "").trim();
  if (change?.kind === "relative" && prev) {
    const base = countVoiceChars(prev);
    const target = Math.max(1, base + change.delta);
    return {
      sec: Math.round(Number(desk.durationSec)),
      target,
      min: Math.max(1, target - 2),
      max: target + 2,
      requested: true,
      relative: { base, delta: change.delta },
    };
  }
  const asked = change?.kind === "absolute" ? change.target : null;
  if (asked) {
    return {
      sec: Math.round(Number(desk.durationSec)),
      target: asked,
      min: Math.max(1, asked - 2),
      max: asked + 2,
      requested: true,
    };
  }
  return voiceDurationBudget(desk?.durationSec);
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

function revisionNote(desk) {
  return String(desk?.extraPrompt || "").trim();
}

/** 用户写了修改要求，并且手里有上一版配音或历史底稿。 */
function editingPrevious(desk) {
  if (!revisionNote(desk)) return false;
  if (desk?.basedOnVersion && desk.previousPlan) return true;
  return desk?.form === "voice" && Boolean(String(desk.previousVoice || "").trim());
}

function revisionBlock(desk) {
  const note = revisionNote(desk);
  const budget = desk.form === "voice" ? voiceBudgetFor(desk) : null;
  const asked = budget?.requested && !budget.relative ? budget.target : null;
  const relative = budget?.relative || null;
  if (!note) return "";
  const countNote = `${relative ? `\n这次要求是在上一版配音（${relative.base} 个字）的基础上${relative.delta > 0 ? `加 ${relative.delta}` : `减 ${-relative.delta}`} 个字，配音要写成 ${budget.target} 个字，落在 ${budget.min} 到 ${budget.max}。在上一版原文上${relative.delta > 0 ? "补" : "删"}，其他句子尽量不动，不要换一种说法重写，也不要再按时长算的字数。` : ""}${asked ? `\n这次要求里写了配音字数，配音就按 ${asked} 个字写，以这次要求为准，不要再按时长算的字数。` : ""}`;
  if (editingPrevious(desk)) {
    return `
## 这次要改的
下面是用户对当前这一版的修改要求。只改要求里说到的地方。要求里没提到的分镜、画面、配音、封面、标题、简介和话题，尽量保留原来的写法，不要整条换成另一种说法。
${note}
用户要求和上面的默认配音顺序、换说法规则冲突时，以用户这次的要求为准。没写到的部分，仍按上面的口气、字数和格式。${countNote}包装上没有的配料、功效、价格、销量，不要因为这段就编出来。`;
  }
  return `
## 这次重写
下面是用户刚刚写的要求，和上面的产品事实一起用。画面和配音都要体现。
${note}
没写到的部分，仍按上面的口气、字数和格式。${countNote}包装上没有的配料、功效、价格、销量，不要因为这段就编出来。`;
}

function variationBlock(desk) {
  const prev = String(desk.previousVoice || "").trim();
  const onVersion = Boolean(desk.basedOnVersion && desk.previousPlan);
  const keepBase = prev && desk.form === "voice" && Boolean(voiceBudgetFor(desk)?.relative);
  if (onVersion && !keepBase) {
    return "用「我」，口语自然，事实只用上面这个产品的。底稿是用户选定的那一版历史版本，见下面的「所选历史版本」，在它的基础上改，不要为了换说法而离开那一版。";
  }
  if (editingPrevious(desk) && !keepBase && prev) {
    return `用「我」，口语自然，事实只用上面这个产品的。
## 上一版
${prev}
用户这次写了修改要求。在上一版原文上改，只动要求里说到的地方。要求里没提到的句子、开头、比喻和结尾尽量保留，不要为了换说法而重写。`;
  }
  const previous = keepBase
    ? `
## 上一版
${prev}
这一版要在上一版原文的基础上改字数，原来的句子、开头、比喻和结尾尽量保留，只补或删需要的那几个字。`
    : prev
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

/**
 * 用户指定的高优先级带货公式。首次生成、重新生成、只展示、基于历史版本，
 * 以及改字数、改分镜时间的重试，都直接写进提示词，不依赖知识库按话题检索。
 */
function wantsSuipaiOpening(desk) {
  const note = String(desk?.extraPrompt || "");
  return /随拍|低价买来|很便宜买|没抱多大希望/.test(note);
}

function sellingFormulaBlock(desk) {
  const show = desk.form !== "voice";
  const opening = wantsSuipaiOpening(desk)
    ? "用户这次明确要随拍的开头（低价买来，加上超预期的结果）。只有这一次，开头按用户这次写的随拍开头，不要改成下面这句。中间和结尾仍按下面的公式。"
    : "开头文案公式：我要是不把它卖爆，我都对不起商家给我的价格。可以带口语语气词，也可以把「商家」换成材料里出现的具体称呼，但意思不能换，也不能换成别的开头。";
  const where = show
    ? "只展示没有配音。封面主文案仍只写产品短名称，不要把这套公式整句写进封面。这条片子的画面顺序和发布里的简介要按这套公式过一遍：开头对应不卖爆就对不起价格的意思，中间是数量、跟白给的一样、卖点和体验，结尾落到使用场景。"
    : "这套公式写进配音，从开头到结尾按这个顺序走。每一段配音按它在这条口播里的位置接着说。";
  return `## 高优先级带货公式
以后生成的脚本都要先过这套公式。它的优先级高于其他写法，包括上面的默认配音顺序、开头换说法，以及「低价买来加超预期的结果」那条随拍开头。两套开头冲突时，用这套公式，除非用户在这次修改要求里明确要随拍开头。用户这次写了修改要求时，要求里没说到的部分仍按这套公式。
${opening}
中间按公式：多少数量的产品，加上「跟白给的一样」，再加上产品的卖点，再加上产品的使用体验。数量只写材料里有的规格或数量；材料没写数量时，用「这一箱」「这一包」这类看得见的说法，不要编数量。卖点和体验只用材料里有的。
结尾文案公式：产品的使用场景。可以说平时什么时候、怎么用这个产品。
例子里的乌龙茶、抽纸、百福园是别的品类，只学结构，不要把这些品名写进零食或饮品脚本，除非这个产品本身就是它。
${where}
为了凑字数、凑时长或改分镜时间，也不要删掉这个开头、中间的顺序或结尾的使用场景。`;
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
${baseVersionBlock(desk)}

${sellingFormulaBlock(desk)}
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
  const countLine = budget.relative
    ? `用户要求在上一版配音（${budget.relative.base} 个字）的基础上${budget.relative.delta > 0 ? `加 ${budget.relative.delta}` : `减 ${-budget.relative.delta}`} 个字，所以写 ${budget.target} 个字，必须落在 ${budget.min} 到 ${budget.max}。这是用户指定的字数，不要改回按时长算的字数。`
    : budget.requested
    ? `用户这次要求配音写 ${budget.target} 个字，就写 ${budget.target} 个字，必须落在 ${budget.min} 到 ${budget.max}。这是用户指定的字数，不要改回按时长算的字数。`
    : budget.mode === "duration"
    ? `${budget.sec} 秒的片子，配音朗读出来要接近 ${budget.sec} 秒，估出来在 ${budget.minSec} 到 ${budget.maxSec} 秒之间才算合适。按平均速度大约是 ${budget.target} 个字；逗号、句号有停顿，「！」会加重，「～」是拖音，数字和英文按读出来的长度算，这些多的时候字可以少一点，停顿少的时候字可以多一点，不要只凑字数。`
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

${desk.shots?.length ? "配音一段接一段，连起来是一条口播，不要每镜各讲各的。" : `配音顺序就这一条：先发现有多好喝或多好吃，再说自己还会不会买，再把产地、做法、配料嵌进嘴里的感觉，最后叫人试。${desk.durationSec <= 18 ? "短片收成这四拍。" : "长一点只把产地、配料和活动展开，还是这一条，不要改成报步骤。"}`}${revisionNote(desk) ? "用户在「这次要改的」里如果要求挪动某句、调整顺序或改某一处，按用户的要求改，不要为了套上面的默认顺序把那句放回去。" : ""}

不要写「如果你是某类人」。不要报幕，这些说法都不要出现：拉环一开、气泡先冒出来、包装上写着、镜头停在、冰块打底、搅一搅、并排展示。回购可以说。涨价、羊毛、尝鲜价、冲销量，只有材料里写了才说。不要用「最、第一、保证、头一个」。

不好的配音：拉环一开，气泡先冒出来。包装上写着配料很干净。倒进杯子，搅一搅更顺口。
标点示范：好喝！不涨价我还回购～入口像刚咬开，汁一下就出来了～
这句只说明「！」和「～」怎么放，不学它的用词。${budget.mode === "duration" ? `时长只按上面的 ${budget.sec} 秒` : `字数只按上面的 ${budget.target} 个字`}。不要用「然后、其实、就是」灌字。事实换成上面这个产品。材料里没有的价格和功效，不要借这个句式编出来。

${variationBlock(desk)}

${coverRule()}
${revisionBlock(desk)}
${baseVersionBlock(desk)}

${sellingFormulaBlock(desk)}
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
  if (budget.mode === "duration") {
    const seconds = round1(estimateVoiceSeconds(plan.voice.text));
    plan.voice.seconds = seconds;
    plan.voice.fit = seconds < budget.minSec ? "short" : seconds > budget.maxSec ? "long" : "ok";
    return plan;
  }
  delete plan.voice.seconds;
  const chars = plan.voice.chars;
  plan.voice.fit = chars < budget.min ? "short" : chars > budget.max ? "long" : "ok";
  return plan;
}

/** 第一次请求里附上的总结和知识库（## 知识库 一段和引用格式），改写请求也沿用。 */
function referenceAppendix(messages) {
  const content = String(messages?.[1]?.content || "");
  const at = content.indexOf("\n\n## 知识库\n");
  return at < 0 ? "" : content.slice(at);
}

function withAppendix(content, messages) {
  return content + referenceAppendix(messages);
}

function beatsText(plan, voice) {
  return (plan.beats || [])
    .map((beat) => (voice ? "- " + beat.time + " | " + beat.visual + " | " + beat.spoken : "- " + beat.time + " | " + beat.visual))
    .join("\n");
}

function planTail(plan) {
  return [
    "## 封面",
    "主文案：" + (plan.cover?.line || ""),
    "为什么：" + (plan.cover?.reason || ""),
    "## 发布",
    "标题：" + (plan.postTitle || ""),
    "简介：" + (plan.brief || ""),
    "话题：" + (plan.topics || ""),
    "## 合规",
    (plan.compliance || []).map((item) => "- " + item).join("\n") || "- 包装上的字够用",
  ].join("\n");
}

/** 一段分镜时间里的起止秒数。认不出两个数就返回空。 */
function beatRange(time) {
  const text = String(time || "").replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  const nums = (text.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  if (nums.length < 2) return null;
  return { start: nums[0], end: nums[1] };
}

/**
 * 分镜时间要从 0 秒开始，一段接一段不留空、不重叠，最后一段结束在所选秒数。
 * 返回空字符串表示对得上，否则返回哪里对不上。
 */
export function beatTimelineProblem(beats, durationSec) {
  const sec = Math.round(Number(durationSec));
  const list = Array.isArray(beats) ? beats : [];
  if (!list.length) return "没有分镜";
  const near = (a, b) => Math.abs(a - b) < 0.05;
  let cursor = 0;
  for (let i = 0; i < list.length; i += 1) {
    const range = beatRange(list[i]?.time);
    if (!range) return "第 " + (i + 1) + " 段的时间「" + (list[i]?.time || "") + "」看不出起止秒数";
    if (range.end <= range.start) return "第 " + (i + 1) + " 段「" + list[i].time + "」结束不晚于开始";
    if (!near(range.start, cursor)) {
      return i === 0
        ? "第一段从 " + range.start + " 秒开始，不是从 0 秒开始"
        : "第 " + (i + 1) + " 段从 " + range.start + " 秒开始，上一段结束在 " + cursor + " 秒，没有接上";
    }
    cursor = range.end;
  }
  if (!near(cursor, sec)) return "最后一段结束在 " + cursor + " 秒，不是所选的 " + sec + " 秒";
  return "";
}

function timelineFixMessages(desk, messages, plan, problem, budget, attempt) {
  const voice = desk.form === "voice";
  const voiceBad = Boolean(voice && plan.voice && budget && plan.voice.fit !== "ok");
  let voiceNote = "";
  if (voiceBad) {
    const want = budget.relative
      ? "配音要在重新生成前那条配音（" + budget.relative.base + " 个字）的基础上改成 " + budget.target + " 个字"
      : budget.requested
        ? "配音要写 " + budget.target + " 个字"
        : budget.mode === "duration"
          ? "配音朗读要接近 " + budget.sec + " 秒，估出来在 " + budget.minSec + " 到 " + budget.maxSec + " 秒之间"
          : "配音要写 " + budget.target + " 个字";
    const range = budget.mode === "duration" ? "" : "，落在 " + budget.min + " 到 " + budget.max;
    const now = "现在 " + plan.voice.chars + " 个字" + (budget.mode === "duration" ? "，估计要读 " + plan.voice.seconds + " 秒" : "");
    voiceNote = "\n配音也不合格：" + now + "。" + want + range + "，顺便一起改好。";
  } else if (voice) {
    voiceNote = "\n配音内容和字数不要改。";
  }
  const lines = [
    "下面这条分镜的时间没有对上所选的 " + desk.durationSec + " 秒，用不了：" + problem + "。请重写，让分镜从 0 秒开始，一段接一段连续铺到 " + desk.durationSec + " 秒，最后一段正好结束在 " + desk.durationSec + " 秒。画面内容和镜头顺序尽量不动，只调整时间；时间不够分就按原来的镜头重新分配。",
    "",
    "产品：" + desk.name + "（" + desk.category + "）",
    "成片时长：" + desk.durationSec + " 秒",
    "",
    "## 画面",
    beatsText(plan, voice),
  ];
  if (voice) lines.push("", "## 配音", "全文：" + (plan.voice?.text || ""));
  lines.push(voiceNote, "封面、发布、合规照原样保留。\n\n" + sellingFormulaBlock(desk) + "\n这是第 " + attempt + " 次改分镜时间。", "", "输出格式必须是：", "## 画面");
  lines.push(voice ? "- 0–2秒 | 画面动作 | 这一段配音" : "- 0–2秒 | 画面动作");
  if (voice) lines.push("## 配音", "全文：");
  lines.push(planTail(plan));
  return [messages[0], { role: "user", content: withAppendix(lines.join("\n"), messages) }];
}

function voiceFixMessages(desk, messages, plan, budget, attempt) {
  const chars = plan.voice.chars;
  const byTime = budget.mode === "duration";
  const seconds = byTime ? round1(estimateVoiceSeconds(plan.voice.text)) : 0;
  const short = byTime ? seconds < budget.minSec : chars < budget.min;
  const diff = byTime
    ? Math.max(1, Math.round(Math.abs(budget.targetSec - seconds) / VOICE_TIMING.secPerSyllable))
    : short
      ? budget.target - chars
      : chars - budget.target;
  const timeNote = byTime ? `读完估计要 ${seconds} 秒，目标是 ${budget.targetSec} 秒。` : "";
  const how = short
    ? `${timeNote}现在只有 ${chars} 个字，少了大约 ${diff} 个字。在原来的内容上补：把已经说到的发现、回购、味道、产地配料或收尾说得更具体一点，或者补一句同一条口播里接得上的感受。不要另起一条，不要重复前面的句子。`
    : byTime
      ? `${timeNote}现在有 ${chars} 个字，多了大约 ${diff} 个字。先看是不是「！」「～」和逗号停顿太多：去掉多余的拖音和加重，留下至少一处「！」和一处「～」。还长就删重复的意思和可有可无的话，留下原来的口气和顺序。`
      : `${timeNote}现在有 ${chars} 个字，多了大约 ${diff} 个字。在原来的内容上删：去掉重复的意思和可有可无的话，留下原来的口气和顺序。`;
  const beats = (plan.beats || [])
    .map((beat) => `- ${beat.time} | ${beat.visual} | ${beat.spoken}`)
    .join("\n");
  const note = String(desk.extraPrompt || "").trim();
  return [
    messages[0],
    {
      role: "user",
      content: withAppendix(`${byTime ? "下面这条配音朗读时长不对，用不了。请把朗读时长改到合适范围，内容和写法尽量不动。" : "下面这条配音字数不对，用不了。请只改字数，内容和写法尽量不动。"}

产品：${desk.name}（${desk.category}）
卖点：${desk.sellingPoint}

## 画面
${beats}

## 配音
全文：${plan.voice.text}

## 字数
只数汉字和数字，标点不算。${budget.relative ? `用户要求在重新生成前那条配音（${budget.relative.base} 个字）的基础上${budget.relative.delta > 0 ? `加 ${budget.relative.delta}` : `减 ${-budget.relative.delta}`} 个字，也就是 ${budget.target} 个字` : budget.requested ? `用户要求写 ${budget.target} 个字` : byTime ? `${budget.sec} 秒的片子，朗读要接近 ${budget.sec} 秒，估出来在 ${budget.minSec} 到 ${budget.maxSec} 秒之间` : `${budget.sec} 秒要写 ${budget.target} 个字`}${byTime ? "" : `，必须落在 ${budget.min} 到 ${budget.max}`}。
${how}
不要用「然后、其实、就是」灌字。材料里没有的配料、功效、价格、销量、活动不要编。
保留原来的口播写法和口气：用「我」，「！」和「～」都要留着${byTime ? (short ? "" : "，但不要堆太多。可以去掉多余的「～」「！」和逗号，把停顿减下来") : "，标点不要删"}。画面、时间和镜头顺序不要改，只把每一段配音跟着改。封面、发布、合规照原样保留。${note ? `\n用户这次要改的：${note}` : ""}

${sellingFormulaBlock(desk)}
${byTime ? `写完自己估一遍朗读时长，逗号、句号、「！」、「～」的停顿和拖音要算进去，不在 ${budget.minSec} 到 ${budget.maxSec} 秒之间就再改。` : `写完自己数一遍全文的字数，不在区间里就再改，直到落在 ${budget.min} 到 ${budget.max}。`}这是第 ${attempt} 次改字数。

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
${(plan.compliance || []).map((item) => `- ${item}`).join("\n") || "- 包装上的字够用"}`, messages),
    },
  ];
}

function voiceMissDistance(plan, budget) {
  if (budget.mode === "duration") {
    const seconds = round1(estimateVoiceSeconds(plan.voice.text));
    if (seconds < budget.minSec) return budget.minSec - seconds;
    if (seconds > budget.maxSec) return seconds - budget.maxSec;
    return 0;
  }
  const chars = plan.voice.chars;
  if (chars < budget.min) return budget.min - chars;
  if (chars > budget.max) return chars - budget.max;
  return 0;
}

function timelineMiss(beats, durationSec) {
  const list = Array.isArray(beats) ? beats : [];
  const last = beatRange(list[list.length - 1]?.time);
  const endGap = last ? Math.abs(last.end - Math.round(Number(durationSec))) : Math.round(Number(durationSec));
  return (beatTimelineProblem(list, durationSec) ? 1000 : 0) + endGap;
}

function carryOver(next, prev) {
  // 改写时模型偶尔漏掉封面或发布信息，沿用上一版的。
  if (!next.cover?.line) next.cover = prev.cover;
  for (const key of ["postTitle", "brief", "topics"]) {
    if (!next[key]) next[key] = prev[key];
  }
}

export async function createDeskPlan({ complete, ...input }) {
  if (typeof complete !== "function") fail("缺少生成函数");
  const desk = normalizeDeskInput(input);
  const messages = buildDeskPlanMessages(input);
  let raw = await complete(messages);
  let plan = parseDeskPlan(raw, desk.form);
  const voice = desk.form === "voice";
  const budget = voice ? voiceBudgetFor(desk) : null;
  if (voice && plan.voice) applyVoiceBudget(plan, budget);
  const voiceOk = (p) => !voice || !p.voice || p.voice.fit === "ok";
  const timeProblem = (p) => beatTimelineProblem(p.beats, desk.durationSec);
  const score = (p) => ({
    bad: (timeProblem(p) ? 1 : 0) + (voiceOk(p) ? 0 : 1),
    time: timelineMiss(p.beats, desk.durationSec),
    voiceDist: voice && p.voice ? voiceMissDistance(p, budget) : 0,
  });
  const better = (a, b) =>
    a.bad !== b.bad ? a.bad < b.bad : a.time !== b.time ? a.time < b.time : a.voiceDist < b.voiceDist;
  let best = { plan, raw, score: score(plan) };
  for (let attempt = 1; attempt <= VOICE_FIX_ATTEMPTS; attempt += 1) {
    if (!timeProblem(best.plan) && voiceOk(best.plan)) break;
    const problem = timeProblem(best.plan);
    let nextRaw;
    let next;
    try {
      const fix = problem
        ? timelineFixMessages(desk, messages, best.plan, problem, budget, attempt)
        : voiceFixMessages(desk, messages, best.plan, budget, attempt);
      nextRaw = await complete(fix);
      next = parseDeskPlan(nextRaw, desk.form);
    } catch (error) {
      if (error?.code === "BAD_OUTPUT") continue;
      throw error;
    }
    if (voice && !next.voice) continue;
    if (voice) applyVoiceBudget(next, budget);
    carryOver(next, best.plan);
    const nextScore = score(next);
    if (better(nextScore, best.score)) best = { plan: next, raw: nextRaw, score: nextScore };
    plan = next;
  }
  const finalProblem = timeProblem(best.plan);
  if (finalProblem) {
    fail(
      "分镜时间改了 " + VOICE_FIX_ATTEMPTS + " 次，仍没有从 0 秒连续铺到所选的 " + desk.durationSec + " 秒（" + finalProblem + "）。这次没有保存，请再点一次生成。",
      "BAD_OUTPUT"
    );
  }
  if (voice && best.plan.voice && best.plan.voice.fit !== "ok") {
    const v = best.plan.voice;
    const gap = v.fit === "short" ? "偏短" : "偏长";
    const want = budget.relative
      ? "你要求的字数（原来 " + budget.relative.base + " 个字" + (budget.relative.delta > 0 ? "加 " + budget.relative.delta : "减 " + -budget.relative.delta) + "，即 " + budget.target + " 个字）"
      : budget.requested ? "你要求的 " + budget.target + " 个字" : budget.sec + " 秒规定的字数";
    const range = budget.mode === "duration"
      ? budget.sec + " 秒的时长（估计 " + budget.minSec + " 到 " + budget.maxSec + " 秒算合适），估计要读 " + v.seconds + " 秒"
      : want + "（" + budget.min + " 到 " + budget.max + " 个字）";
    fail(
      "配音改了 " + VOICE_FIX_ATTEMPTS + " 次，仍是 " + v.chars + " 个字，没" + (budget.mode === "duration" ? "达到" : "落在") + range + "，" + gap + "。这次没有保存，请再点一次生成。",
      "BAD_OUTPUT"
    );
  }
  plan = best.plan;
  raw = best.raw;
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
  if (voice.budget.relative) {
    const gap = voice.fit === "short" ? "，偏短。" : voice.fit === "long" ? "，偏长。" : "。";
    const rel = voice.budget.relative;
    return `${voice.chars} 个字。这次要求在原来 ${rel.base} 个字的基础上${rel.delta > 0 ? `加 ${rel.delta}` : `减 ${-rel.delta}`} 个字，按 ${voice.budget.min} 到 ${voice.budget.max} 个字算${gap}`;
  }
  if (voice.budget.requested) {
    const gap = voice.fit === "short" ? "，偏短。" : voice.fit === "long" ? "，偏长。" : "。";
    return `${voice.chars} 个字。这次要求 ${voice.budget.target} 个字，按 ${voice.budget.min} 到 ${voice.budget.max} 个字算${gap}`;
  }
  // 没指定字数时按时长判断。旧方案存的是按字数的区间，这里按同一套估时重新算，显示和现在的判断一致。
  const budget = voice.budget.mode === "duration" ? voice.budget : voiceDurationBudget(voice.budget.sec);
  if (!budget) return "";
  const seconds = round1(estimateVoiceSeconds(voice.text));
  const fit = seconds < budget.minSec ? "short" : seconds > budget.maxSec ? "long" : "ok";
  const gap = fit === "short" ? "，偏短。" : fit === "long" ? "，偏长。" : "，合适。";
  return `${voice.chars} 个字，估计朗读约 ${seconds} 秒。${budget.sec} 秒的片子，估计 ${budget.minSec} 到 ${budget.maxSec} 秒算合适${gap}估算时按读出来的音节算，逗号、句号、「！」、「～」都另加停顿或拖音，所以合适的字数会随稿子变化。`;
}

/** 一条脚本里，每次生成结果可单独存成历史版本的字段。 */
export const DESK_PLAN_VERSION_FIELDS = [
  "form",
  "durationSec",
  "category",
  "name",
  "sellingPoint",
  "visibleFacts",
  "shots",
  "extraPrompt",
  "beats",
  "cover",
  "voice",
  "compliance",
  "citations",
  "postTitle",
  "brief",
  "topics",
];

function cloneJson(value) {
  if (value == null) return value;
  return JSON.parse(JSON.stringify(value));
}

function newVersionId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "ver-" + Date.now().toString(36) + "-" + Math.random().toString(16).slice(2, 10);
}

/** 旧脚本没有 versions 时当作空列表，打开不会坏。 */
export function deskPlanVersions(plan) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.versions)) return [];
  return plan.versions.filter((item) => item && typeof item === "object");
}

/** 把当前这一版的生成内容打成一条历史版本快照（深拷贝）。 */
export function snapshotDeskPlanVersion(plan, at = new Date().toISOString()) {
  const snap = {
    id: newVersionId(),
    savedAt: plan && plan.savedAt ? String(plan.savedAt) : String(at),
  };
  for (const key of DESK_PLAN_VERSION_FIELDS) {
    if (plan && Object.prototype.hasOwnProperty.call(plan, key)) {
      snap[key] = cloneJson(plan[key]);
    }
  }
  return snap;
}

/**
 * 重新生成前：把当前内容推进 versions（新的在前），其它字段先不动。
 * 已有 versions 会一起保留，不会因为脚本条数上限丢掉。
 */
export function archiveCurrentDeskPlanVersion(plan, at = new Date().toISOString()) {
  if (!plan || typeof plan !== "object") return plan;
  const version = snapshotDeskPlanVersion(plan, at);
  return {
    ...plan,
    versions: [version, ...deskPlanVersions(plan)],
  };
}

/**
 * 用新的生成结果替换当前内容，并先把旧的当前版归档。
 * 同一条脚本 id 不变；published 标记保留。
 */
export function applyDeskPlanRegeneration(plan, nextFields = {}, at = new Date().toISOString()) {
  if (!plan || typeof plan !== "object") {
    return { ...(nextFields && typeof nextFields === "object" ? nextFields : {}), savedAt: at, versions: [] };
  }
  const archived = archiveCurrentDeskPlanVersion(plan, at);
  const next = {
    ...archived,
    ...(nextFields && typeof nextFields === "object" ? nextFields : {}),
    id: plan.id,
    savedAt: at,
    versions: archived.versions,
  };
  if (Object.prototype.hasOwnProperty.call(plan, "published")) next.published = plan.published;
  if (Object.prototype.hasOwnProperty.call(plan, "publishedAt")) next.publishedAt = plan.publishedAt;
  return next;
}

/**
 * 把某一条历史版本恢复成当前版：当前版先归档，再把所选版本的内容铺到当前。
 * 所选历史版本仍留在列表里，方便以后再看。
 */
export function restoreDeskPlanVersion(plan, versionId, at = new Date().toISOString()) {
  const key = String(versionId ?? "");
  const versions = deskPlanVersions(plan);
  const found = versions.find((item) => item && String(item.id) === key);
  if (!found) return { plan, found: false };
  const archived = archiveCurrentDeskPlanVersion(plan, at);
  const next = {
    ...archived,
    id: plan.id,
    savedAt: at,
    versions: archived.versions,
  };
  for (const field of DESK_PLAN_VERSION_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(found, field)) {
      next[field] = cloneJson(found[field]);
    } else {
      // 历史版本里没有的字段，不留下当前版的旧值。
      delete next[field];
    }
  }
  if (Object.prototype.hasOwnProperty.call(plan, "published")) next.published = plan.published;
  if (Object.prototype.hasOwnProperty.call(plan, "publishedAt")) next.publishedAt = plan.publishedAt;
  return { plan: next, found: true };
}

/**
 * 重新生成后要保存的标题、简介、话题。
 * 新结果里有的用新结果；没有的沿用底稿（普通重新生成是当前版，基于历史版本时是所选历史版本）。
 */
export function publishFieldsAfterRegeneration(result, fallback) {
  const out = {};
  for (const key of ["postTitle", "brief", "topics"]) {
    const got = result && result[key] != null ? String(result[key]).trim() : "";
    out[key] = got || String(fallback?.[key] ?? "").trim();
  }
  return out;
}

/** 把一条历史版本当成单独的一版来展示，不混进当前版的字段。 */
export function deskPlanVersionAsPlan(plan, version) {
  const view = { id: plan?.id };
  for (const key of DESK_PLAN_VERSION_FIELDS) {
    if (version && Object.prototype.hasOwnProperty.call(version, key)) view[key] = version[key];
  }
  return view;
}

/** 删掉某一条历史版本（不改当前内容）。 */
export function removeDeskPlanVersion(plan, versionId) {
  if (!plan || typeof plan !== "object") return { plan, found: false };
  const key = String(versionId ?? "");
  const versions = deskPlanVersions(plan);
  const nextVersions = versions.filter((item) => item && String(item.id) !== key);
  if (nextVersions.length === versions.length) return { plan, found: false };
  return { plan: { ...plan, versions: nextVersions }, found: true };
}

/** 历史版本列表用的短说明。 */
export function deskPlanVersionLabel(version) {
  if (!version || typeof version !== "object") return "";
  const form = version.form === "voice" ? "口播" : version.form === "show" ? "只展示" : "";
  const chars = version.form === "voice" && version.voice && version.voice.chars != null
    ? version.voice.chars + "字"
    : "";
  const line = version.cover && version.cover.line ? String(version.cover.line) : "";
  return [form, chars, line].filter(Boolean).join(" · ");
}

/** 历史记录最多留这么多条脚本。已发布的不因为超出条数被挤掉。嵌在脚本里的生成历史版本不占用这个条数。 */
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
