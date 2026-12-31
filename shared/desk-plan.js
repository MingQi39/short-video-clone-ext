import { displayTopics, libraryImitationText, libraryScripts, pickLibraryScript } from "./exemplars.js";
/**
 * 零食、饮品桌拍：画面脚本和封面。
 * 只展示时全程贴着一段大约 41 个字的展示文案。口播时人在说感受，画面负责证明。
 */

import { auditCitations, buildQueryPlan, citationLabel, detectRestatement, evaluateKnowledgeUse, parseCitations, parseCitationsRaw, parseIntentInstructions, resolveCitations } from "./knowledge.js";
import { PROMPT_MANIFEST } from "./prompt-manifest.js";
import { COMPLIANCE_RULE, deskComplianceMiss } from "./desk-compliance.js";

export { PROMPT_MANIFEST };
export { deskComplianceMiss };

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
  if (sellingPoint.length > 300) fail("卖点太长");
  const requested = String(input.form || "show").trim();
  const form = DESK_FORMS.some((item) => item.id === requested) ? requested : "";
  if (!form) fail("成片只能是只展示，或口播加展示");
  let durationSec = Math.round(Number(input.durationSec));
  if (form === "show") {
    if (!Number.isInteger(durationSec) || durationSec < 5 || durationSec > 60) durationSec = 15;
  } else if (!Number.isInteger(durationSec) || durationSec < 5 || durationSec > 60) {
    fail("时长请填 5 到 60 秒");
  }
  const visibleFacts = String(input.visibleFacts || "").trim().slice(0, 300);
  const extraPrompt = String(input.extraPrompt || "").trim().slice(0, 500);
  const sourceScript = String(input.sourceScript || "").trim().slice(0, 2000);
  const previousVoice = String(input.previousVoice || "").trim().slice(0, 1200);
  const shots = normalizeShots(input.shots);
  // 基于某一条历史版本重新生成时，客户端把那一版整版作为底稿送来。
  const basedOnVersion = input.basedOnVersion === true && input.previousPlan && typeof input.previousPlan === "object";
  const previousPlan = basedOnVersion ? normalizePreviousPlan(input.previousPlan) : null;
  return { category, name, sellingPoint, durationSec, form, visibleFacts, extraPrompt, sourceScript, previousVoice, shots, basedOnVersion: Boolean(previousPlan), previousPlan };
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
      line: String(cover.line || "").trim().slice(0, 500),
      reason: String(cover.reason || "").trim().slice(0, 300),
      hook: String(cover.hook || "").trim().slice(0, 40),
      shot: String(cover.shot || "").trim().slice(0, 300),
      hookReason: String(cover.hookReason || "").trim().slice(0, 300),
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
  lines.push("", planTail({ ...prev, compliance: prev.compliance }, { cover: !voice }));
  const kept = voice
    ? "分镜、画面、配音、封面、标题、简介和话题"
    : showCopyBudget(desk)?.requested
      ? "分镜、画面、封面、标题、简介和话题"
      : "分镜、画面、全程文案、封面、标题、简介和话题";
  const how = wantsSpokenDurationFix(desk)
    ? "用户这次要求把朗读收到所选成片的秒数。上一版如果超时或不够，就换一种句式和说法重写，事实和先说、中间说的顺序留着，不要整条沿用这一版，也不要只改几个字。"
    : note
    ? "用户在「这次要改的」里写了要求。只改要求里说到的地方，要求里没提到的" + kept + "，尽量保留这一版原来的写法，不要整条换成另一种说法。"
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

/** 字幕换色标记。念的时候没有这些字，字数和时长都不算进去。 */
const voiceColorTag = /\{\s*(\/?)\s*(黄|红)\s*\}/g;

function normalizeVoiceMarkup(text) {
  return String(text || "")
    .replace(/｛/g, "{")
    .replace(/｝/g, "}")
    .replace(/[／＼]/g, "/");
}

/** 把配音里的换色标记拆成一段段文字。标记本身不出现，没合上的颜色延续到下一个标记。 */
export function voiceMarkupParts(text) {
  const source = normalizeVoiceMarkup(text);
  const parts = [];
  let last = 0;
  let color = "";
  let buf = "";
  const flush = () => {
    if (!buf) return;
    const prev = parts[parts.length - 1];
    if (prev && prev.color === color) prev.text += buf;
    else parts.push({ text: buf, color });
    buf = "";
  };
  voiceColorTag.lastIndex = 0;
  let mark;
  while ((mark = voiceColorTag.exec(source))) {
    buf += source.slice(last, mark.index);
    flush();
    color = mark[1] ? "" : mark[2];
    last = mark.index + mark[0].length;
  }
  buf += source.slice(last);
  flush();
  return parts;
}

export function stripVoiceColor(text) {
  return voiceMarkupParts(text).map((part) => part.text).join("");
}

function voiceMarkupHtml(text) {
  return voiceMarkupParts(text).map((part) => {
    const body = escapeHtml(part.text);
    if (part.color === "红") return `<span class="sub-red">${body}</span>`;
    if (part.color === "黄") return `<span class="sub-yellow">${body}</span>`;
    return body;
  }).join("");
}

export function countVoiceChars(text) {
  const matched = stripVoiceColor(text).match(/[\p{Script=Han}\p{N}]/gu);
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
  const src = stripVoiceColor(text);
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

function typicalPauseSec(syllables) {
  return syllables * (
    VOICE_TIMING.pauseSec["，"] / VOICE_TIMING.typicalShortPauseEvery
    + VOICE_TIMING.pauseSec["。"] / VOICE_TIMING.typicalEndPauseEvery
  );
}

/** 估算这条配音朗读要多少秒。缺逗号、句号时仍按一般停顿算，避免少标点反而估得更短。 */
export function estimateVoiceSeconds(text) {
  const { syllables, pauseSec } = voiceSyllables(text);
  return syllables * VOICE_TIMING.secPerSyllable + Math.max(pauseSec, typicalPauseSec(syllables));
}

const VOICE_RUN_LIMIT = 16;

/** 配音里有没有一口气念太长、中间不断句的地方。 */
export function voicePunctuationMiss(text) {
  const src = stripVoiceColor(text);
  const parts = String(src || "").split(/[，,。．.！!？?；;：:、～~…\n]/);
  const long = parts.find((part) => countVoiceChars(part) >= VOICE_RUN_LIMIT);
  if (!long) return "";
  return "有的句子太长，中间没有逗号或句号断开。";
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

/** 只展示全程文案的默认字数。按「干爽劲道…皮贴骨头特别紧。」这段，只数汉字和数字。 */
export const SHOW_COPY_CHARS = 41;

/** 脚本库里常见的短情绪词。长的放前面，避免「妈呀」先吃掉「妈呀太香了」。 */
export const SHOW_EMOTION_PHRASES = ["妈呀太香了", "谁懂啊", "好上头", "卷疯了", "太香了", "哇塞", "哎呦", "哎哟", "哎呀", "妈呀"];

const SHOW_EMOTION_RULE = "要加一个短情绪词，一条只加一个，放在开头或结尾，从脚本库里常见的这些里挑：谁懂啊、妈呀、哇塞、哎呦、哎呀、好上头、卷疯了、太香了。可以带「！」。情绪词不算进上面的字数。不要连加好几个，也不要再写别的描述，也不要写成配音。";

function previousShowCopy(desk) {
  return String(desk?.previousPlan?.cover?.line || "").trim();
}

/** 只展示全程文案的字数。用户写了「20字左右」这类要求时按用户的；写了「再少5个字」就以上一版去掉情绪词后的字数为准。否则按默认 41 个字，上下留 2 个字。 */
export function showCopyBudget(desk) {
  if (desk?.form === "voice") return null;
  const change = requestedVoiceChange(desk?.extraPrompt);
  const prev = previousShowCopy(desk);
  if (change?.kind === "relative" && prev) {
    const base = countShowCopyChars(prev);
    if (base > 0) {
      const target = Math.max(1, base + change.delta);
      return { target, min: Math.max(1, target - 2), max: target + 2, requested: true, relative: { base, delta: change.delta } };
    }
  }
  const asked = requestedVoiceChars(desk?.extraPrompt);
  const target = asked || SHOW_COPY_CHARS;
  return { target, min: Math.max(1, target - 2), max: target + 2, requested: Boolean(asked) };
}

/** 去掉一条只展示文案里最多一个短情绪词，剩下的才拿去对字数。 */
export function stripShowEmotion(text) {
  let line = String(text || "");
  for (const phrase of SHOW_EMOTION_PHRASES) {
    if (!line.includes(phrase)) continue;
    return line.replace(phrase, "");
  }
  return line;
}

export function countShowCopyChars(text) {
  return countVoiceChars(stripShowEmotion(text));
}

export function showCopyCharMiss(desk, plan) {
  const budget = showCopyBudget(desk);
  if (!budget) return "";
  const chars = countShowCopyChars(plan?.cover?.line);
  if (budget.relative?.delta && chars === budget.relative.base) {
    const delta = budget.relative.delta;
    return "全程文案还是上一版的 " + chars + " 个字，这次要求在上一版基础上" + (delta > 0 ? "加 " + delta : "减 " + (-delta)) + " 个字，要写成 " + budget.target + " 个字左右，落在 " + budget.min + " 到 " + budget.max;
  }
  if (chars >= budget.min && chars <= budget.max) return "";
  return "全程文案现在 " + chars + " 个字，这次要求 " + budget.target + " 个字左右，要落在 " + budget.min + " 到 " + budget.max;
}

export function showEmotionMiss(desk, plan) {
  if (!showCopyBudget(desk)) return "";
  const line = String(plan?.cover?.line || "");
  if (!line.trim()) return "";
  if (SHOW_EMOTION_PHRASES.some((phrase) => line.includes(phrase))) return "";
  return "全程文案还没有短情绪词。补一个：谁懂啊、妈呀、哇塞、哎呦、哎呀、好上头、卷疯了、太香了。只补这一个，不要再写别的描述";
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
配音跟着这些镜头往下说，连成一条。说什么按这次模仿的脚本，不要为了套「发现、回购、叫人试」而改镜头。`;
  }
  const drink = desk.category === "饮品";
  const open = drink ? "拉开、倒出，或罐口、瓶口冒泡" : "撕开、拉丝或掉渣";
  const taste = drink ? "沿杯壁倒入，液面升起、气泡或杯壁水珠" : "断面、颗粒，或咬下一口";
  const hold = drink ? "手扶这一罐、这一袋或整箱" : "手持这一包";
  const shared = "画面证明配音，配音不要把这一镜的动作再念一遍。不要写人脸、出镜、对镜头说话。手可以入画。配音连成一条，说什么按这次模仿的脚本。";
  const sec = desk.durationSec;
  if (sec <= 18) {
    return `写 4 段，时间铺满 ${sec} 秒。${shared}
1. 0–2秒：${open}。
2. 卖点：包装上的字、配料或产地停够看清。
3. 味道：${taste}。
4. 收尾：${hold}。`;
  }
  return `写 6 到 8 段，时间铺满 ${sec} 秒。${shared}
1. 0–2秒：${open}。
2. 产品在手里转一下，或整箱、整包露出来。
3. 产地或做法：包装上相应的字停清楚。
4. 配料或数量：配料表或规格停清楚。只说材料里有的。
5. 味道：${taste}。
6. 再近一点看液面、断面、挂壁或果肉感。
7. 收尾：${hold}。材料里有价格或活动，画面可以停在价格上；没有就停在使用场景。`;
}

function revisionNote(desk) {
  return String(desk?.extraPrompt || "").trim();
}

/** 用户这次是在要求把朗读秒数改到成片时长。 */
export function wantsSpokenDurationFix(desk) {
  const note = revisionNote(desk);
  if (!note) return false;
  return /秒/.test(note) && /(生成|时间|时长|秒数|不是|不对|改成|收到|缩短|加长|合适)/.test(note);
}

/** 用户写了修改要求，并且手里有上一版配音或历史底稿。秒数不对时要重写到合适时长，不按局部修改处理。 */
function editingPrevious(desk) {
  if (!revisionNote(desk)) return false;
  if (wantsSpokenDurationFix(desk)) return false;
  if (desk?.basedOnVersion && desk.previousPlan) return true;
  return desk?.form === "voice" && Boolean(String(desk.previousVoice || "").trim());
}

function previousSpokenText(desk) {
  return String(desk?.previousVoice || desk?.previousPlan?.voice?.text || "").trim();
}

function wantsSpokenCut(desk) {
  const note = revisionNote(desk);
  const change = requestedVoiceChange(note);
  if (change?.kind === "relative" && change.delta < 0) return true;
  return /删掉|删除|去掉|不要说|别再说|别提|拿掉|少写|短一点|缩短|压缩/.test(note);
}

/** 用户只改顺序或换说法时，上一版已经说过的内容要留着。 */
function keepsPreviousSpoken(desk) {
  return editingPrevious(desk) && !wantsSpokenCut(desk) && Boolean(previousSpokenText(desk));
}

function spokenPlain(text) {
  return plainSpoken(stripVoiceColor(text)).replace(/[～~]/g, "");
}

function spokenFromPrevious(piece, desk) {
  const prev = spokenPlain(previousSpokenText(desk));
  const got = spokenPlain(piece);
  if (!prev || !got) return false;
  if (got.length < 4) return prev.includes(got);
  let hit = 0;
  let total = 0;
  for (let i = 0; i <= got.length - 4; i += 1) {
    total += 1;
    if (prev.includes(got.slice(i, i + 4))) hit += 1;
  }
  return total > 0 && hit / total >= 0.35;
}

const PREVIOUS_FACT_STOP = /^(我跟|跟你|你讲|这个|那个|就是|不是|那种|一个|一下|还是|然后|因为|所以|我们|你们|他们|自己|可以|没有|什么)$/;

function previousKeepFacts(desk) {
  const prev = spokenPlain(previousSpokenText(desk));
  const facts = [];
  for (const match of prev.match(/[一二三四五六七八九十两\d]+(?:\.\d+)?[斤包罐盒瓶袋克]/g) || []) {
    facts.push(match);
  }
  for (let i = 0; i <= prev.length - 2; i += 1) {
    const gram = prev.slice(i, i + 2);
    if (!/^[\p{Script=Han}]{2}$/u.test(gram)) continue;
    if (PREVIOUS_FACT_STOP.test(gram)) continue;
    facts.push(gram);
  }
  return [...new Set(facts)];
}

function losesPreviousFacts(desk, nextText, currentText) {
  if (!keepsPreviousSpoken(desk)) return false;
  const current = spokenPlain(currentText);
  const got = spokenPlain(nextText);
  return previousKeepFacts(desk).some((fact) => current.includes(fact) && !got.includes(fact) && !factSpoken(got, fact));
}

function rewriteBlock(desk) {
  const source = String(desk?.sourceScript || "").trim();
  if (!source) return "";
  const show = desk.form !== "voice";
  if (wantsDirectSourceScript(desk)) {
    const spoken = sourceSpokenScript(desk) || source;
    return `
## 要改写的脚本
用户要求直接改成这个版本。配音就用下面这条脚本的原句，原句留着，不要换说法，也不要增删句子。只把标红标黄补上。
${spoken}
这条脚本里写到的配料、数量、价格、活动都留着。开头和先后按这条脚本，不要改回别的开头。`;
  }
  return `
## 要改写的脚本
下面是用户贴来的原文。先看它怎么开头留人、中间按什么顺序讲卖点、结尾怎么收。拆出来的顺序和转化意思留着，原句不要照抄，也不要只换两三个字。用新的说法重写，像同一个人换了一次嘴在说。拆解过程不要写进输出。
${source}
这条脚本里写到的配料、数量、价格、活动，可以写进新稿。脚本和上面材料都没有的，不要编。用户是按这条脚本改写，开头和先后按这条脚本的意思走，不要改回别的开头。时长仍按上面选的秒数，原文太长就收短，意思留着。${show ? (showCopyBudget(desk) ? "\n这是只展示。画面上全程展示的就是这段改写后的文案，写 " + showCopyBudget(desk).target + " 个字左右，落在 " + showCopyBudget(desk).min + " 到 " + showCopyBudget(desk).max + "，按原文的句子顺序写出来。这不是封面，不要写成产品短名称。" + SHOW_EMOTION_RULE : "\n这是只展示。画面上全程展示的就是这段改写后的文案，写成 1 到 3 句，按原文的句子顺序写出来。这不是封面，不要写成产品短名称，也不要收成四到十二个字的品名。" + SHOW_EMOTION_RULE) : ""}`;
}

function showCopyOverride(desk) {
  if (desk?.form === "voice") return "";
  const budget = showCopyBudget(desk);
  const countLine = (budget
    ? (budget.requested
      ? "全程文案按用户这次写的字数来，写 " + budget.target + " 个字左右，只数汉字和数字，标点不算，落在 " + budget.min + " 到 " + budget.max + "。字数以这次要求为准，不要为了把卖点都写全而超出。"
      : "全程文案写 " + budget.target + " 个字左右，只数汉字和数字，标点不算，落在 " + budget.min + " 到 " + budget.max + "。不要为了把卖点都写全而超出。")
    : "") + SHOW_EMOTION_RULE;
  if (String(desk?.sourceScript || "").trim()) {
    return "这次是按贴来的脚本改写只展示。全程文案就是改写后的展示文案，按原文顺序写，说法另写。这不是封面，不要写成产品短名称，也不要只写四到十二个字的品名。知识库里如果写了封面只写短名称，这次不用。" + countLine;
  }
  if (editingPrevious(desk)) {
    if (budget?.requested) {
      const relativeLine = budget.relative
        ? "用户这次要求在上一版全程文案（" + budget.relative.base + " 个字，情绪词不算）的基础上" + (budget.relative.delta > 0 ? "加 " + budget.relative.delta : "减 " + (-budget.relative.delta)) + " 个字，在上一版原文上改，不要原样交回上一版。"
        : "用户这次要求改全程文案的字数，按这个字数收短或补上，不要保留超长的原句。";
      return "这次是在当前这一版上改只展示。" + relativeLine + "不要收成产品短名称。知识库里如果写了封面只写短名称，这次不用。" + countLine;
    }
    return "这次是在当前这一版上改只展示。只改用户点到的地方，没点到的句子保留。如果还没有短情绪词，就补上一个，不要为了补它再写新的卖点。全程文案仍写 " + (budget?.target || SHOW_COPY_CHARS) + " 个字左右。不要整条重写，也不要收成产品短名称。知识库里如果写了封面只写短名称，这次不用。" + SHOW_EMOTION_RULE;
  }
  return "只展示的全程文案写 " + (budget?.target || SHOW_COPY_CHARS) + " 个字左右，描述这个商品。这不是封面，不要写成产品短名称或标题。知识库里如果写了封面只写短名称，这次不用。" + countLine;
}

function compactText(value) {
  return String(value || "").replace(/\s+/g, "");
}

function showSentences(line) {
  return String(line || "")
    .split(/[\n。！？!?]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function looksLikeProductTitle(desk, plan) {
  const line = String(plan?.cover?.line || "").trim();
  const reason = String(plan?.cover?.reason || "");
  const lineHan = hanCount(line);
  const name = compactText(desk?.name);
  const compactLine = compactText(line);
  if (!(lineHan > 0 && lineHan <= 12 && showSentences(line).length <= 1)) return false;
  if (/短名称|顺口叫|产品名|品名|不堆卖点/.test(reason)) return true;
  if (!name || !compactLine) return false;
  return compactLine === name || name.includes(compactLine);
}

/** 只展示的全程文案要写成描述商品的句子，不能收成产品短名称。 */
export function showRewriteMiss(desk, plan) {
  if (desk?.form === "voice") return "";
  const source = String(desk?.sourceScript || "").trim();
  const line = String(plan?.cover?.line || "").trim();
  const lineHan = hanCount(line);
  const sentences = showSentences(line);
  if (looksLikeProductTitle(desk, plan)) {
    return source ? "全程文案还是产品短名称，没有按贴来的脚本改写" : "全程文案写成了产品短名称，没有写成描述商品的句子";
  }
  if (showCopyBudget(desk)) return "";
  if (source) {
    const sourceHan = hanCount(source);
    if (sourceHan >= 16 && lineHan <= 12 && sentences.length <= 1) return "全程文案太短，没有按贴来的脚本改写";
    if (sentences.length > 3) return "全程文案超过了 3 句";
    return "";
  }
  if (!line) return "没有全程文案";
  if (sentences.length > 3) return "全程文案超过了 3 句";
  if (lineHan <= 12 && sentences.length <= 1 && !/[。！？!?]/.test(line)) return "全程文案太短，要写成 1 到 3 句描述商品";
  return "";
}

function revisionBlock(desk) {
  const note = revisionNote(desk);
  const budget = desk.form === "voice" ? voiceBudgetFor(desk) : null;
  const showBudget = showCopyBudget(desk);
  const asked = budget?.requested && !budget.relative ? budget.target : null;
  const relative = budget?.relative || null;
  const showRelative = showBudget?.relative || null;
  if (!note) return "";
  const countNote = `${relative ? `\n这次要求是在上一版配音（${relative.base} 个字）的基础上${relative.delta > 0 ? `加 ${relative.delta}` : `减 ${-relative.delta}`} 个字，配音要写成 ${budget.target} 个字，落在 ${budget.min} 到 ${budget.max}。在上一版原文上${relative.delta > 0 ? "补" : "删"}，其他句子尽量不动，不要换一种说法重写，也不要再按时长算的字数。` : ""}${asked ? `\n这次要求里写了配音字数，配音就按 ${asked} 个字写，以这次要求为准，不要再按时长算的字数。` : ""}${showRelative ? `\n这次要求是在上一版全程文案（${showRelative.base} 个字，情绪词不算）的基础上${showRelative.delta > 0 ? `加 ${showRelative.delta}` : `减 ${-showRelative.delta}`} 个字，全程文案要写成 ${showBudget.target} 个字，落在 ${showBudget.min} 到 ${showBudget.max}。在上一版原文上${showRelative.delta > 0 ? "补" : "删"}，其他句子尽量不动，不要原样交回上一版。${SHOW_EMOTION_RULE}` : showBudget ? `\n这次要求全程文案写 ${showBudget.target} 个字左右，只数汉字和数字，标点不算，落在 ${showBudget.min} 到 ${showBudget.max}。以这个字数为准，不要再按 1 到 3 句把卖点写全。${SHOW_EMOTION_RULE}` : ""}`;
  if (editingPrevious(desk)) {
    const kept = desk.form === "voice"
      ? "分镜、画面、配音、标题、简介和话题"
      : showBudget
        ? "分镜、画面、标题、简介和话题"
        : "分镜、画面、全程文案、标题、简介和话题";
    return `
## 这次要改的
下面是用户对当前这一版的修改要求。只改要求里说到的地方。要求里没提到的${kept}，尽量保留原来的写法，不要整条换成另一种说法。
${note}
用户要求和模仿的脚本冲突时，以用户这次的要求为准。没写到的部分，仍按上面的口气、字数和格式。${countNote}包装上没有的配料、功效、价格、销量，不要因为这段就编出来。`;
  }
  const durationNote = wantsSpokenDurationFix(desk)
    ? "\n这次要把朗读收到所选成片的秒数。上一版如果超时或不够，就换一种句式和说法重写，不要整条沿用上一版，也不要只改几个字。事实和先说、中间说的顺序留着，秒数必须落在合适范围。"
    : "";
  return `
## 这次重写
下面是用户刚刚写的要求，和上面的产品事实一起用。画面和配音都要体现。
${note}${durationNote}
没写到的部分，仍按上面的口气、字数和格式。${countNote}包装上没有的配料、功效、价格、销量，不要因为这段就编出来。`;
}

function variationBlock(desk) {
  const prev = String(desk.previousVoice || "").trim();
  const onVersion = Boolean(desk.basedOnVersion && desk.previousPlan);
  const keepBase = prev && desk.form === "voice" && Boolean(voiceBudgetFor(desk)?.relative);
  if (onVersion && !keepBase && !wantsSpokenDurationFix(desk)) {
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
    : prev && wantsSpokenDurationFix(desk)
    ? `
## 上一版
${prev}
上一版的朗读秒数不对。这一版要换一种句式和说法重写，收到所选成片的秒数，不要整条沿用上一版，也不要只改几个字。`
    : prev
    ? `
## 上一版
${prev}
这一版不要复述上一版的开头、比喻和最后一句。事实可以还在，说法要换。`
    : "";
  return `每条都要像换了一个人在说。句子不能套同一套，开头、便宜的感觉和收尾都换说法。不要从固定的几种开头里挑。
不要用这些原话：居然现在才喝到、好喝得离谱、像生啃、没喝过的先试试、这个味道我记住了、天啊、天！、随手拆了一罐、一口就停不下来、我随手拆的。${previous}`;
}

function suipaiOpeningMode(desk) {
  const note = userWritingRequest(desk);
  const intents = parseIntentInstructions({ requirements: note ? [note] : [] });
  if (intents.some((item) => item.intent === "opening.casual_surprise" && item.mode === "forbidden")) return "";
  const hit = intents.find((item) => item.intent === "opening.casual_surprise" && item.polarity === "positive" && !item.ambiguous);
  return hit?.mode || "";
}

function wantsSuipaiOpening(desk) {
  return suipaiOpeningMode(desk) === "required";
}

/** 事实栏里如果写的是先说、中间说、放在前面这类顺序，按写法要求用；包装引文和普通事实不升级。 */
function factsSpeakingOrderNote(desk) {
  const facts = String(desk?.visibleFacts || "").trim();
  if (!facts) return "";
  if (/包装.{0,16}(印着|写着|写了)|[“"「][^”"」]{0,24}(先说|先讲|第一句|中间说|最后说|放在前面|放到前面)/.test(facts)) return "";
  const cue = /先说|先讲|开头说|开头讲|中间说|中间讲|最后说|最后讲|结尾说|结尾讲|放在前面|放到前面|放前面/;
  if (!cue.test(facts)) return "";
  return facts;
}

/** 「这次要改的」有写作指令权限。事实栏里写明的先说、中间说也按这次的顺序要求核对。 */
export function userWritingRequest(desk) {
  const extra = String(desk?.extraPrompt || desk?.explicitInstruction || "").trim();
  const facts = factsSpeakingOrderNote(desk);
  if (extra && facts && extra !== facts) return extra + "。" + facts;
  return extra || facts;
}

function userOverridesOpening(desk) {
  const note = userWritingRequest(desk);
  if (!note) return false;
  const intents = parseIntentInstructions({ requirements: [note] });
  if (intents.some((item) => item.intent === "opening.price" && item.mode === "forbidden")) return true;
  if (/不要|别用|禁止|勿/.test(note) && !/第一句|第[一二三四五六七八九十两\d]+句|放在前面|短点|短一点|不要有逗号|不要逗号|就一句|变成一句话|价格开头|报价格|先说|先讲|中间说|中间讲|最后说|开头说/.test(note)) {
    return false;
  }
  return /第一句|第[一二三四五六七八九十两\d]+句|开头|短点|短一点|不要有逗号|不要逗号|就一句|变成一句话|放在前面|放在第|这一句|然后说|接着说|先说|先讲|中间说|中间讲|最后说|最后讲|开头说|开头讲|结尾说/.test(note);
}

function firstSpokenSentence(text) {
  return spokenSentences(text)[0] || "";
}

function spokenSentences(text) {
  return String(text || "")
    .split(/[！!。？?\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function plainSpoken(text) {
  return String(text || "").replace(/[！!。？?，,、\s]/g, "");
}

function sentenceNumber(raw) {
  const map = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  if (/^\d+$/.test(raw)) return Number(raw);
  return map[raw] || 0;
}

const PLACEMENT_POINTER = /^(这个成分|这些成分|这个|这些|它|它们|价格|价钱|这个价|这个价格)$/;

function cleanPlacementSubject(value) {
  return String(value || "")
    .replace(/^[把将]\s*/, "")
    .replace(/[！!。；;，,\s]+$/g, "")
    .trim();
}

function resolvePlacementSubject(subject, previous) {
  const line = cleanPlacementSubject(subject).split(/[，,。]/).pop().trim();
  if (!line) return cleanPlacementSubject(previous);
  if (PLACEMENT_POINTER.test(line)) return cleanPlacementSubject(previous) || line;
  return line;
}

function placementFacts(text, priceOnly = false) {
  const src = String(text || "");
  const facts = [];
  for (const item of src.match(/[A-Za-z][A-Za-z0-9]*/g) || []) facts.push(item.toUpperCase());
  for (const item of src.match(/\d+(?:\.\d+)?/g) || []) facts.push(item);
  if (priceOnly) return facts;
  const stop = /^(加了|没有|没加|这个|这些|成分|到手才|到手|价格|价钱|放在|前面|最后|五盒)$/;
  for (const part of src.split(/[，,、；;\s]+/)) {
    const word = part.replace(/[A-Za-z0-9.]+/g, "").replace(/加了|没有|没加|到手才/g, "").trim();
    if (word.length >= 2 && word.length <= 12 && !stop.test(word)) facts.push(word);
  }
  if (/五盒|5盒/.test(src)) facts.push("五盒");
  return [...new Set(facts)];
}

function factSpoken(text, fact) {
  const got = plainSpoken(stripVoiceColor(text));
  const want = String(fact || "");
  if (!want) return true;
  if (/^[A-Z0-9]+$/.test(want)) return got.toUpperCase().includes(want);
  if (/^\d+(?:\.\d+)?$/.test(want)) {
    if (got.includes(want)) return true;
    const [yuan, fen] = want.split(".");
    return Boolean(fen) && got.includes(yuan) && got.includes(fen);
  }
  if (want === "五盒") return /五盒|5盒/.test(got);
  if (want === "蔗糖") return /蔗糖|糖/.test(got);
  if (want === "鸡爪" || want === "鸡脚") return /鸡爪|鸡脚/.test(got);
  return got.includes(want);
}

function frontPlacementCue(text) {
  return /放在前面|放到前面|放前面/.test(String(text || "")) && !/放在前面第|放到前面第/.test(String(text || ""));
}

function resolveFrontSubject(raw, previous) {
  const line = cleanPlacementSubject(raw);
  const chunks = line.split(/[，,。]/).map((item) => item.trim()).filter(Boolean);
  if (!chunks.length) return cleanPlacementSubject(previous);
  const last = chunks[chunks.length - 1].replace(/都$/, "");
  if (PLACEMENT_POINTER.test(last) || last === "这个" || last === "这些") {
    return cleanPlacementSubject(chunks.slice(0, -1).join("，") || previous);
  }
  return last;
}

function resolveMoveSubject(raw, previous) {
  const line = cleanPlacementSubject(String(raw || "").replace(/^.*?调整下?顺序[:：]/, ""));
  const chunks = line.split(/[，,。]/).map((item) => item.trim()).filter(Boolean);
  if (!chunks.length) return cleanPlacementSubject(previous);
  const last = chunks[chunks.length - 1].replace(/都$/, "");
  if (PLACEMENT_POINTER.test(last) || last === "这个" || last === "这些") {
    return cleanPlacementSubject(chunks.slice(0, -1).join("，") || previous);
  }
  if (chunks.length > 1) return chunks.join("，");
  return last;
}

function frontPlacementFacts(subject) {
  const src = String(subject || "").replace(/都$/, "").trim();
  if (!src) return [];
  const clauses = src.split(/[，,。！!？?；;]/).map((item) => item.trim()).filter((item) => item.length >= 2);
  if (clauses.length > 1) return [...new Set(clauses.flatMap((clause) => frontPlacementFacts(clause)))];
  const stripped = src.replace(/^(配料主要就是|配料就是|主要就是|主要是|配料是)/, "");
  const facts = [];
  for (const part of stripped.split(/和|、|与/)) {
    const word = part.replace(/的/g, "").replace(/都$/, "").trim();
    if (word.length < 2) continue;
    facts.push(word);
    const key = (word.match(/鸡爪|鸡脚|干辣椒|配料表/) || [])[0];
    if (key) facts.push(key);
  }
  return [...new Set(facts)];
}

function backPlacementCue(text) {
  return /放到后面|放在后面|放后面/.test(String(text || ""));
}

/** 「满满一罐一斤，量大得过分，放到后面点说」。 */
function backPlacementRequests(note) {
  const text = String(note || "").trim();
  if (!backPlacementCue(text)) return [];
  const parts = text.split(/[；;]/).map((item) => item.trim()).filter(Boolean);
  const out = [];
  const take = (part, previous) => {
    const match = String(part || "").match(/^(.*?)(?:都)?(?:放到后面|放在后面|放后面)/);
    if (!match) return;
    const subject = resolveMoveSubject(match[1], previous);
    const facts = frontPlacementFacts(subject);
    if (facts.length) out.push({ line: subject, facts });
  };
  for (let i = 0; i < parts.length; i += 1) take(parts[i], i > 0 ? parts[i - 1] : "");
  if (!out.length) take(text, "");
  return out;
}

function wantsDirectSourceScript(desk) {
  const text = `${desk?.sourceScript || ""}\n${desk?.extraPrompt || ""}`;
  return Boolean(String(desk?.sourceScript || "").trim()) && /直接改成这个版本|就用这个版本|按这个版本|原句不要改|不要改字/.test(text);
}

function sourceSpokenScript(desk) {
  return String(desk?.sourceScript || "")
    .replace(/直接改成这个版本吧?[，,。!！]?[\s\S]*$/, "")
    .replace(/然后标红标黄[\s\S]*$/, "")
    .trim();
}

function voiceHasColors(text) {
  const src = String(text || "");
  return /\{黄\}/.test(src) && /\{红\}/.test(src);
}

function voiceColorMiss(text) {
  return voiceHasColors(text) ? "" : "配音还没有标上黄字和红字。";
}

function markDeskVoiceColors(text, desk) {
  let out = stripVoiceColor(String(text || ""));
  const yellow = [];
  const red = [];
  for (const match of out.match(/满满一?[罐包盒瓶][^，。！？～]{0,6}|[一二三四五六七八九十两\d]+(?:盒|瓶|罐|包|袋|毫升|ml|斤|克)/gi) || []) yellow.push(match);
  for (const part of String(desk?.sellingPoint || "").split(/[，,。；;、]/)) {
    const word = part.trim();
    if (word.length >= 2 && word.length <= 8 && out.includes(word)) yellow.push(word);
  }
  for (const word of ["每个都入味", "好香好脆", "干香干香", "贴骨头特别紧", "只有0次和无数次"]) {
    if (!out.includes(word)) continue;
    if (word === "干香干香" || word === "贴骨头特别紧" || word === "只有0次和无数次") red.push(word);
    else yellow.push(word);
  }
  for (const match of out.match(/不是[^，。！？～]{1,12}|干净得[^，。！？～]{0,8}/g) || []) red.push(match);
  const paint = (phrase, color) => {
    if (!phrase || out.includes(`{${color}}${phrase}{/${color}}`)) return;
    const at = out.indexOf(phrase);
    if (at < 0) return;
    out = out.slice(0, at) + `{${color}}${phrase}{/${color}}` + out.slice(at + phrase.length);
  };
  for (const phrase of [...new Set(yellow)].sort((a, b) => b.length - a.length).slice(0, 4)) paint(phrase, "黄");
  for (const phrase of [...new Set(red)].sort((a, b) => b.length - a.length).slice(0, 3)) paint(phrase, "红");
  return out;
}

function restoreVoiceColors(plan, prev) {
  if (!plan?.voice || !prev?.voice) return false;
  if (voiceHasColors(plan.voice.text)) return false;
  if (!voiceHasColors(prev.voice.text)) return false;
  if (stripVoiceColor(plan.voice.text) !== stripVoiceColor(prev.voice.text)) return false;
  plan.voice.text = prev.voice.text;
  plan.voice.chars = countVoiceChars(plan.voice.text);
  syncBeatSpoken(plan);
  return true;
}

function ensureVoiceColors(plan, desk) {
  if (!plan?.voice || desk?.form !== "voice") return false;
  if (voiceHasColors(plan.voice.text)) return false;
  plan.voice.text = markDeskVoiceColors(plan.voice.text, desk);
  plan.voice.chars = countVoiceChars(plan.voice.text);
  syncBeatSpoken(plan);
  return true;
}

/** 「配料是鸡爪和干辣椒，这个放在前面说」。 */
function frontPlacementRequests(note) {
  const text = String(note || "").trim();
  if (!frontPlacementCue(text)) return [];
  const parts = text.split(/[；;]/).map((item) => item.trim()).filter(Boolean);
  const out = [];
  const take = (part, previous) => {
    const match = String(part || "").match(/^(.*?)(?:都)?(?:放在前面|放到前面|放前面)/);
    if (!match) return;
    const subject = resolveFrontSubject(match[1], previous);
    const facts = frontPlacementFacts(subject);
    if (facts.length) out.push({ line: subject, facts });
  };
  for (let i = 0; i < parts.length; i += 1) take(parts[i], i > 0 ? parts[i - 1] : "");
  if (!out.length) take(text, "");
  return out;
}

function frontSpokenWindow(text) {
  const sentences = spokenSentences(text);
  if (sentences.length >= 2) return sentences.slice(0, 2).join("！");
  const only = sentences[0] || String(text || "");
  if (countVoiceChars(only) <= 24) return only;
  const plain = plainSpoken(only);
  return plain.slice(0, Math.max(12, Math.ceil(plain.length / 2)));
}

function frontCheckWindow(text, note, fronts) {
  const backs = backPlacementRequests(note);
  const plain = plainSpoken(stripVoiceColor(text));
  if (backs.length) {
    let cut = plain.length;
    for (const back of backs) {
      for (const fact of back.facts) {
        const at = plain.indexOf(plainSpoken(fact));
        if (at >= 0 && at < cut) cut = at;
      }
    }
    if (cut > 0 && cut < plain.length) return plain.slice(0, cut);
  }
  const multi = (fronts || []).some((front) => /[，,。！!]/.test(front.line));
  if (multi) return spokenSentences(text).slice(0, 4).join("！");
  return frontSpokenWindow(text);
}

function applyDirectSourceScript(plan, desk) {
  if (!wantsDirectSourceScript(desk) || desk?.form !== "voice" || !plan?.voice) return false;
  const spoken = sourceSpokenScript(desk);
  if (!spoken) return false;
  plan.voice.text = markDeskVoiceColors(spoken, desk);
  plan.voice.chars = countVoiceChars(plan.voice.text);
  syncBeatSpoken(plan);
  return true;
}

/** 用户写的先后顺序：第几句、放在前面、价格放在最后。 */
function placementRequests(note) {
  const text = String(note || "").trim();
  if (!text) return [];
  const parts = text.split(/[；;]/).map((item) => item.trim()).filter(Boolean);
  const out = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const previous = i > 0 ? parts[i - 1] : "";
    if (/不要|别把|别放|禁止/.test(part) && /放在第|放到第|放在最后/.test(part)) continue;
    const nth = part.match(/^(.*?)(?:放在前面第|放到前面第|放在第|放到第)([一二三四五六七八九十两\d]+)句话?/);
    const last = !nth && part.match(/^(.*?)(?:放在最后|放到最后|放最后)/);
    if (!nth && !last) continue;
    const subject = resolvePlacementSubject(nth ? nth[1] : last[1], previous);
    const priceOnly = /价格|价钱|这个价/.test(cleanPlacementSubject(nth ? nth[1] : last[1]));
    const facts = placementFacts(subject, priceOnly);
    if (!facts.length && !subject) continue;
    const afterMatch = part.match(/(?:然后说|接着说)(?:一下)?(.+)$/) || (i === parts.length - 1 ? text.match(/(?:然后说|接着说)(?:一下)?(.+)$/) : null);
    out.push({
      kind: nth ? "sentence" : "last",
      index: nth ? sentenceNumber(nth[2]) : 0,
      line: subject,
      facts: facts.length ? facts : [subject],
      after: afterMatch ? afterMatch[1].replace(/^[是的\s]+/, "").split(/[；;]/)[0].trim() : "",
    });
  }
  return out.filter((item) => item.kind === "last" || item.index > 0);
}

/** 「某句放在第二句话，然后说一下……」 */
function placedSentenceRequest(note) {
  const found = placementRequests(note).find((item) => item.kind === "sentence");
  if (found) return { line: found.line, index: found.index, after: found.after };
  if (/不要放在第|别放在第|不要把.+放在第/.test(String(note || ""))) return null;
  const match = String(note || "").match(/(.+?)[！!。]?\s*放在第([一二三四五六七八九十两\d]+)句话?/);
  if (!match) return null;
  const line = match[1].replace(/^[把将]\s*/, "").split(/[，,。]/).pop().trim();
  const index = sentenceNumber(match[2]);
  if (!line || !index) return null;
  const afterMatch = String(note || "").match(/(?:然后说|接着说)(?:一下)?(.+)$/);
  const after = afterMatch ? afterMatch[1].replace(/^[是的\s]+/, "").trim() : "";
  return { line, index, after };
}

function mentionsFollowup(sentence, after) {
  const want = plainSpoken(after);
  const got = plainSpoken(sentence);
  if (!want || !got) return false;
  if (got.includes(want)) return true;
  const juice = want.match(/100[%％]?(.+汁)|百分之?百(.+汁)/);
  if (juice) {
    const name = juice[1] || juice[2] || "";
    const hasJuice = name ? got.includes(name) : /汁/.test(got);
    const hasFull = /100|百分之?百|百分百/.test(got);
    return hasJuice && hasFull;
  }
  return false;
}

function speakingOrderFacts(line) {
  const src = String(line || "").trim();
  const facts = [];
  for (const item of src.match(/\d+(?:\.\d+)?/g) || []) facts.push(item);
  for (const part of src.split(/\d+(?:\.\d+)?%?|[%％]|[，,、；;\s]+/)) {
    const word = part.replace(/以上|以下|左右/g, "").trim();
    if (word.length >= 2 && word.length <= 12) facts.push(word);
  }
  return [...new Set(facts)];
}

function speakingOrderSpoken(text, line) {
  const facts = speakingOrderFacts(line);
  if (!facts.length) return plainSpoken(text).includes(plainSpoken(line));
  return facts.every((fact) => factSpoken(text, fact));
}

function speakingOrderIndex(text, line) {
  const got = plainSpoken(text);
  const facts = speakingOrderFacts(line);
  let found = -1;
  for (const fact of facts) {
    const needle = /^\d+(?:\.\d+)?$/.test(fact) ? fact : plainSpoken(fact);
    const at = needle ? got.toUpperCase().indexOf(String(needle).toUpperCase()) : -1;
    if (at < 0) continue;
    if (found < 0 || at < found) found = at;
  }
  return found;
}

/** 用户写的先说、中间说、最后说。 */
function speakingOrderRequests(note) {
  const text = String(note || "").trim();
  if (!text) return [];
  const out = [];
  const re = /(先说|先讲|开头说|开头讲|中间说|中间讲|最后说|最后讲|结尾说|结尾讲)\s*([^，,。；;]+)/g;
  let match;
  while ((match = re.exec(text))) {
    const cue = match[1];
    const line = String(match[2] || "").replace(/^[的了\s]+/, "").trim();
    if (!line) continue;
    const kind = /先|开头/.test(cue) ? "first" : /中间/.test(cue) ? "middle" : "last";
    out.push({ kind, line, facts: speakingOrderFacts(line) });
  }
  return out;
}

function speakingOrderMiss(note, voiceText) {
  const orders = speakingOrderRequests(note);
  if (!orders.length) return "";
  const text = String(voiceText || "").trim();
  const sentences = spokenSentences(text);
  if (!sentences.length) return "";
  for (const order of orders) {
    if (!speakingOrderSpoken(text, order.line)) return "「" + order.line + "」没有写进配音。";
    if (order.kind === "first" && !speakingOrderSpoken(sentences[0] || "", order.line)) {
      return "「" + order.line + "」没有先说。";
    }
    if (order.kind === "last" && !speakingOrderSpoken(sentences[sentences.length - 1] || "", order.line)) {
      return "「" + order.line + "」没有放在最后说。";
    }
    if (order.kind === "middle") {
      const middle = sentences.length >= 3 ? sentences.slice(1, -1).join("！") : sentences.slice(1).join("！");
      if (!middle || !speakingOrderSpoken(middle, order.line)) {
        return "「" + order.line + "」没有放在中间说。";
      }
    }
  }
  const first = orders.find((item) => item.kind === "first");
  const middle = orders.find((item) => item.kind === "middle");
  if (first && middle) {
    const firstAt = speakingOrderIndex(text, first.line);
    const middleAt = speakingOrderIndex(text, middle.line);
    if (firstAt >= 0 && middleAt >= 0 && middleAt < firstAt) {
      return "「" + middle.line + "」没有放在中间说。";
    }
  }
  return "";
}

/** 这次有没有写下要核对的开头、逗号或先后顺序。 */
export function writingRequestChecked(desk) {
  return userOverridesOpening(desk);
}

/** 用户写了开头、逗号或先后顺序时，结果有没有照做。没写这类要求就返回空。 */
export function writingRequestMiss(desk, voiceText) {
  const note = userWritingRequest(desk);
  const text = stripVoiceColor(String(voiceText || "")).trim();
  if (!note || !text) return "";
  const first = firstSpokenSentence(text);
  if (/不要有逗号|不要逗号|就一句/.test(note) && /[，,]/.test(first)) {
    return "第一句里还有逗号。你要求第一句就一句，不要逗号。";
  }
  if (/短点|短一点|变成一句话/.test(note) && /我要是不把它卖爆/.test(first)) {
    return "第一句还是原来那句长开头。你要求第一句短一点。";
  }
  if (/放在前面/.test(note) && /^我要是不把它卖爆/.test(text)) {
    return "开头还是原来那句，你要求放到前面的内容没有先说。";
  }
  const placements = placementRequests(note);
  const fronts = frontPlacementRequests(note);
  const backs = backPlacementRequests(note);
  if (fronts.length) {
    const head = frontCheckWindow(text, note, fronts);
    for (const front of fronts) {
      const late = front.facts.find((fact) => !factSpoken(head, fact) && !(fact.includes("配料") && head.includes("配料")));
      if (late) return "「" + late + "」没有放在前面说。";
    }
  } else if (/放在前面/.test(note) && !/放在前面第/.test(note)) {
    const named = note.split(/放在前面/)[0].split(/[，,。]/).pop() || "";
    const items = named
      .replace(/都$/, "")
      .split(/和|、/)
      .map((item) => item.trim())
      .filter((item) => item.length >= 2 && item.length <= 16);
    const head = text.split(/[！!。？?\n]/).slice(0, 2).join("！");
    const late = items.find((item) => !head.includes(item) && !(item.includes("配料") && head.includes("配料")));
    if (late) return "「" + late + "」没有放在前面说。";
  }
  const sentences = spokenSentences(text);
  for (const placed of placements) {
    const target = placed.kind === "last" ? (sentences[sentences.length - 1] || "") : (sentences[placed.index - 1] || "");
    const missing = placed.facts.find((fact) => !factSpoken(target, fact));
    if (missing) {
      return placed.kind === "last"
        ? "「" + placed.line + "」没有放在最后一句。"
        : "「" + placed.line + "」没有放在第" + placed.index + "句。";
    }
    if (placed.kind === "last") {
      const absent = placementFacts(placed.line).find((fact) => !factSpoken(text, fact));
      if (absent) return "「" + absent + "」没有写进配音。";
    }
    if (placed.after) {
      const next = sentences[placed.index] || "";
      if (!mentionsFollowup(next, placed.after)) {
        return "第" + placed.index + "句后面没有接着说「" + placed.after + "」。";
      }
    }
  }
  if (backs.length) {
    const plain = plainSpoken(stripVoiceColor(text));
    for (const back of backs) {
      const missing = back.facts.find((fact) => !factSpoken(text, fact));
      if (missing) return "「" + missing + "」没有写进配音。";
      const frontAt = fronts.length
        ? Math.min(...fronts.flatMap((front) => front.facts.map((fact) => plain.indexOf(plainSpoken(fact))).filter((at) => at >= 0)))
        : 0;
      const backAt = Math.min(...back.facts.map((fact) => plain.indexOf(plainSpoken(fact))).filter((at) => at >= 0));
      if (Number.isFinite(backAt) && backAt <= frontAt) return "「" + back.line + "」没有放到后面说。";
    }
  }
  const spokenMiss = speakingOrderMiss(note, text);
  if (spokenMiss) return spokenMiss;
  if (!placements.length) {
    const placed = placedSentenceRequest(note);
    if (placed) {
      const target = sentences[placed.index - 1] || "";
      if (!plainSpoken(target).includes(plainSpoken(placed.line))) {
        return "「" + placed.line + "」没有放在第" + placed.index + "句。";
      }
      if (placed.after) {
        const next = sentences[placed.index] || "";
        if (!mentionsFollowup(next, placed.after)) {
          return "第" + placed.index + "句后面没有接着说「" + placed.after + "」。";
        }
      }
    }
  }
  return "";
}

function writingRequestBlock(desk) {
  const note = userWritingRequest(desk);
  if (!note) return "";
  const placements = placementRequests(note);
  const order = placements.map((placed) => {
    if (placed.kind === "last") return `\n最后一句必须说到「${placed.line}」，不要把价格放到前面。`;
    return `\n第${placed.index}句必须说到「${placed.line}」，不要把这句提前到第${placed.index}句前面，也不要推后。${placed.after ? `第${placed.index}句的下一句必须接着说「${placed.after}」。` : ""}`;
  }).join("");
  const spoken = speakingOrderRequests(note).map((item) => {
    if (item.kind === "first") return `\n第一句必须说到「${item.line}」，不要先说别的再补这句，也不要把这句放到后面。`;
    if (item.kind === "middle") return `\n中间必须说到「${item.line}」，不要放到第一句，也不要放到最后一句。`;
    return `\n最后一句必须说到「${item.line}」。`;
  }).join("");
  const front = frontPlacementRequests(note).map((item) => `\n前面必须说到「${item.facts.join("、")}」，不要放到后面。`).join("");
  const back = backPlacementRequests(note).map((item) => `\n「${item.facts.join("、")}」放到后面说，不要放在前面那段之前。`).join("");
  return `## 这次的写法要求
${note}
这段是用户对这条脚本怎么写的要求。和模仿的脚本冲突时，按这段要求写，不要改回去。${order}${spoken}${front}${back}`;
}

function libraryPool(input = {}) {
  if (Array.isArray(input.exemplars)) return input.exemplars;
  if (Array.isArray(input.libraryScripts)) return input.libraryScripts;
  if (Array.isArray(input.exemplarScripts)) return input.exemplarScripts;
  return [];
}

function needsLibraryImitation(desk) {
  if (String(desk?.sourceScript || "").trim()) return false;
  if (editingPrevious(desk)) return false;
  return true;
}

function attachLibraryImitation(desk, input = {}) {
  const pool = libraryPool(input);
  desk.libraryScripts = libraryScripts(pool, desk.category);
  if (!needsLibraryImitation(desk)) {
    desk.imitation = null;
    return desk;
  }
  if (input.imitation?.script) {
    desk.imitation = input.imitation;
    return desk;
  }
  desk.imitation = pickLibraryScript({
    exemplars: pool,
    category: desk.category,
    random: typeof input.random === "function" ? input.random : Math.random,
  });
  return desk;
}

function writingGuideBlock(desk) {
  if (desk.sourceScript) {
    if (wantsDirectSourceScript(desk)) {
      return `## 这次按用户贴的脚本改写
用户要求直接改成这个版本。配音就用这条脚本的原句，原句留着，不要换说法。开头、中间、结尾按这条脚本的顺序。只补标红标黄。`;
    }
    return `## 这次按用户贴的脚本改写
开头、中间、结尾按「要改写的脚本」的顺序和意思走，说法另写。不要改成别的开头，也不要为了套别的顺序重排。凑时长时也保持这条脚本的顺序和意思。`;
  }
  const opening = wantsSuipaiOpening(desk)
    ? "用户这次明确要随拍的开头（低价买来，加上超预期的结果）。只有这一次，开头按用户这次写的随拍开头。中间和结尾仍按抽到的脚本往下走，说法另写。"
    : suipaiOpeningMode(desk) === "preferred"
      ? "用户这次倾向随拍开头。可以按低价买来加超预期的结果来写开头，但不要写成用户强制要求。其余仍按抽到的脚本模仿改写。"
      : userOverridesOpening(desk)
        ? "用户这次写了第一句、第几句、开头或先后顺序。开头和顺序按用户这次写的要求。没写到的部分仍按抽到的脚本模仿改写。"
        : "";
  if (editingPrevious(desk)) {
    return [`## 这次在上一版上改
只改用户点到的地方。没点到的开头、句子和顺序保留，不要整条换成另一种说法，也不要改去套固定公式。`, opening].filter(Boolean).join("\n");
  }
  const imitation = libraryImitationText(desk.imitation, { form: desk.form });
  if (!imitation) {
    return opening ? `## 这次的开头\n${opening}` : "";
  }
  return [imitation, opening].filter(Boolean).join("\n");
}

const COVER_RULE = `封面和成片文案分开写。封面不是产品短名称，也不是品牌全称。
画面：食物本身占满画面，包装只做背书。按这个产品能拍到的状态写近景特写，用手拿着、掰开、夹起或倒出来，能看到油亮、酥脆、流心、果肉或调料。人手要出现，用来增加真实感和尺寸参照。不要只拍包装正面，也不要让包装正面朝镜头当主角。主打一个明确场景，比如办公室解馋、追剧、送礼或家里囤货。色彩偏暖、偏亮、偏高饱和，红黄橙更有食欲。背景可以留桌拍，但要虚化、压暗或提亮主体，不要让电脑、台灯、深色环境抢戏。
大字写购买理由，给价格或囤货理由、给场景，或制造好奇和情绪。不要写成商品名，也不要只写品牌名，也不要写成这一个卖点。材料里没有的价格、活动和功效不要编。`;

function coverRule() {
  return COVER_RULE;
}

function coverFormat() {
  return `## 封面
画面：
大字：
为什么：`;
}

function posterTail(plan) {
  return [
    "## 封面",
    "画面：" + (plan?.cover?.shot || ""),
    "大字：" + (plan?.cover?.hook || ""),
    "为什么：" + (plan?.cover?.hookReason || ""),
  ].join("\n");
}

function labeledField(block, names) {
  const label = names.join("|");
  const stop = "画面|大字|主文案|文案|为什么";
  const matched = String(block || "").match(new RegExp(`(?:^|\\n)\\s*(?:${label})\\s*[:：]\\s*([\\s\\S]*?)(?=\\n\\s*(?:${stop})\\s*[:：]|$)`));
  return matched?.[1]?.trim() || "";
}

function parsePoster(block) {
  const hook = labeledField(block, ["大字"]).split("\n")[0].trim().slice(0, 40);
  const shot = labeledField(block, ["画面"]).slice(0, 300);
  const hookReason = hook ? labeledField(block, ["为什么"]).split("\n")[0].trim().slice(0, 300) : "";
  return { hook, shot, hookReason };
}

function sameCoverLabel(hook, label) {
  const compactHook = compactText(hook);
  const compactLabel = compactText(label);
  if (!compactHook || !compactLabel) return false;
  return compactHook === compactLabel || (compactHook.length <= compactLabel.length + 2 && (compactHook.includes(compactLabel) || compactLabel.includes(compactHook)));
}

function coverShotMiss(shot) {
  const text = String(shot || "");
  const foodClose = /近景|特写|掰开|夹起|夹着|倒出|倒出来|咬开|捏起|捏着|油亮|酥脆|流心|果肉|调料|断面|拉丝|切开|掉渣/.test(text);
  const packagingHero = /包装正面|正面朝镜头|包装盒端正|端正对着镜头|包装对着镜头/.test(text);
  if (packagingHero && !foodClose) return "封面画面还是包装对着镜头，要让食物占满，包装只做背书";
  if (!/手|手指/.test(text)) return "封面画面还没有人手，要拿着、掰开、夹起或倒出来";
  if (!foodClose) return "封面画面还没有食物近景，要让食物占满，包装只做背书";
  return "";
}

/** 封面要有画面和大字。大字写成商品名或卖点、画面只拍包装，都不算写完。 */
export function coverMiss(desk, plan) {
  const hook = String(plan?.cover?.hook || "").trim();
  const shot = String(plan?.cover?.shot || "").trim();
  if (!hook) return "封面还没有大字";
  if (!shot) return "封面还没有画面";
  if (sameCoverLabel(hook, desk?.name)) return "封面大字写成了商品名，要改成购买理由";
  if (sameCoverLabel(hook, desk?.sellingPoint)) return "封面大字写成了这一个卖点，要改成购买理由";
  return coverShotMiss(shot);
}

/** 存量脚本还没有封面大字或画面时，需要补封面。 */
export function planNeedsCover(plan) {
  return !String(plan?.cover?.hook || "").trim() || !String(plan?.cover?.shot || "").trim();
}

function coverDeskFromPlan(plan = {}) {
  const category = String(plan.category || "").trim();
  if (!DESK_CATEGORIES.includes(category)) fail("品类只能是零食或饮品");
  const name = String(plan.name || "").trim();
  if (!name) fail("请填写产品名");
  const sellingPoint = String(plan.sellingPoint || "").trim();
  if (!sellingPoint) fail("请填写包装上看得见的一个卖点");
  const form = plan.form === "voice" ? "voice" : "show";
  let durationSec = Math.round(Number(plan.durationSec));
  if (!Number.isInteger(durationSec) || durationSec < 5 || durationSec > 60) durationSec = form === "show" ? 15 : 28;
  return {
    category,
    name,
    sellingPoint,
    durationSec,
    form,
    visibleFacts: String(plan.visibleFacts || "").trim().slice(0, 300),
    extraPrompt: String(plan.extraPrompt || "").trim().slice(0, 500),
  };
}

function partPlanScript(desk, plan) {
  const voice = desk.form === "voice";
  const beats = (plan.beats || [])
    .map((beat) => (voice ? `- ${beat.time} | ${beat.visual} | ${beat.spoken || ""}` : `- ${beat.time} | ${beat.visual}`))
    .join("\n");
  const current = voice
    ? `## 配音\n全文：${plan.voice?.text || plan.voice || ""}`
    : `## 全程文案\n文案：${plan.cover?.line || ""}\n为什么：${plan.cover?.reason || ""}`;
  return { beats, current };
}

function coverRewriteNote(desk, plan) {
  const extra = String(desk.extraPrompt || "").trim();
  const hasCover = Boolean(String(plan?.cover?.hook || "").trim() || String(plan?.cover?.shot || "").trim());
  if (extra) {
    return `这次只改封面。用户写了要求：${extra}
只改要求里说到的地方。没提到的大字和画面尽量保留。不要改分镜、配音、全程文案或发布信息。`;
  }
  if (hasCover) {
    return "这次重新写封面。不要沿用上一版的大字和画面说法，换一种购买理由和拍法。不要改分镜、配音、全程文案或发布信息。";
  }
  return "只补封面，不要改这些内容。";
}

const OVERLAP_FILLER = /[的了着过地得这那就也都很真挺啊呀吧呢嘛哦啦哈]/g;

function overlapChars(value) {
  return String(value || "").toLowerCase().replace(/[^\p{Script=Han}\p{L}\p{N}]/gu, "");
}

/** 去掉和产品名相同的部分，两边都提到产品名不算重复。 */
function withoutProductName(text, name) {
  const product = overlapChars(name);
  // 很长的商品标题里常带着卖点，不能整段排除。
  if (product.length < 2 || product.length > 12) return text;
  let out = "";
  let i = 0;
  while (i < text.length) {
    let len = 0;
    while (i + len < text.length && product.includes(text.slice(i, i + len + 1))) len += 1;
    if (len >= 2) {
      i += len;
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}

function overlapCore(value, name) {
  return Array.from(withoutProductName(overlapChars(value), name).replace(OVERLAP_FILLER, ""));
}

function overlapClauses(value, name) {
  return String(value || "")
    .split(/[，,。！!？?；;、：:\s～~…|｜/]+/)
    .map((part) => ({ part: part.trim(), core: overlapCore(part, name) }))
    .filter((item) => item.core.length >= 2);
}

/** 按顺序相同的字数，以及连续相同的最长一段。 */
function sharedChars(a, b) {
  let prev = new Array(b.length + 1).fill(0);
  let run = new Array(b.length + 1).fill(0);
  let longest = 0;
  for (let i = 1; i <= a.length; i += 1) {
    const row = new Array(b.length + 1).fill(0);
    const nextRun = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j += 1) {
      if (a[i - 1] === b[j - 1]) {
        row[j] = prev[j - 1] + 1;
        nextRun[j] = run[j - 1] + 1;
        longest = Math.max(longest, nextRun[j]);
      } else {
        row[j] = Math.max(prev[j], row[j - 1]);
      }
    }
    prev = row;
    run = nextRun;
  }
  return { ordered: prev[b.length], longest };
}

function sameAngle(a, b) {
  if (a.length < 3 || b.length < 3) return a.length >= 2 && a.join("") === b.join("");
  const { ordered, longest } = sharedChars(a, b);
  if (longest >= 4) return true;
  const shorter = Math.min(a.length, b.length);
  if (Math.max(a.length, b.length) > shorter * 3) return false;
  if (ordered >= 3 && ordered / shorter >= 0.75) return true;
  // 前后调换了顺序的同一句话。
  const setA = new Set(a);
  const setB = new Set(b);
  const common = [...setA].filter((ch) => setB.has(ch)).length;
  return common >= 4 && common / Math.max(setA.size, setB.size) >= 0.75;
}

function repeatedHookPart(hook, other, name) {
  const whole = overlapCore(hook, name);
  const target = overlapCore(other, name);
  if (!whole.length || !target.length) return "";
  const others = overlapClauses(other, name);
  for (const clause of overlapClauses(hook, name)) {
    if (others.some((item) => sameAngle(clause.core, item.core))) return clause.part;
  }
  return sharedChars(whole, target).longest >= 4 ? String(hook).trim() : "";
}

function publishOverlaps(desk, plan) {
  const hook = String(plan?.cover?.hook || "").trim();
  if (!hook) return [];
  const out = [];
  const title = repeatedHookPart(hook, plan?.postTitle, desk?.name);
  if (title) out.push({ key: "postTitle", text: `发布标题和封面大字「${title}」重复了` });
  const brief = repeatedHookPart(hook, plan?.brief, desk?.name);
  if (brief) out.push({ key: "brief", text: `发布简介和封面大字「${brief}」重复了` });
  return out;
}

/** 发布标题或简介照搬、改写了封面大字时，返回哪里重复。 */
export function publishOverlapMiss(desk, plan) {
  return publishOverlaps(desk, plan).map((item) => item.text).join("；");
}

function coverOnlyMessages(desk, plan) {
  const { beats, current } = partPlanScript(desk, plan);
  const hasCover = Boolean(String(plan?.cover?.hook || "").trim() || String(plan?.cover?.shot || "").trim());
  const hasPublish = Boolean(String(plan?.postTitle || "").trim() || String(plan?.brief || "").trim());
  const apart = hasPublish
    ? `\n封面大字要和下面已有的发布标题、简介错开，换一个角度写购买理由，不要照搬，也不要只改一两个字。产品名可以照常用。${desk.extraPrompt ? "用户这次的要求优先。" : ""}`
    : "";
  return [
    {
      role: "system",
      content: "你为零食和饮品桌拍写封面。只写封面，不要改分镜、配音、全程文案或发布信息。材料里没有的配料、功效、价格、销量不要编。不要碰合规红线。只按指定格式输出。",
    },
    {
      role: "user",
      content: `${sharedFacts(desk)}

下面是已经写好的脚本。${coverRewriteNote(desk, plan)}
${coverRule()}${apart}

## 画面
${beats}

${current}
${hasCover ? `\n${posterTail(plan)}\n` : ""}${hasPublish ? `\n${publishTail(plan)}\n` : ""}
输出格式必须是：
${coverFormat()}`,
    },
  ];
}

function readCoverPoster(raw) {
  const text = String(raw || "").trim();
  if (!text) fail("没有生成结果", "BAD_OUTPUT");
  const block = section(text, "封面") || text;
  return parsePoster(block);
}

/** 给已有脚本只生成或重写封面大字和画面。 */
export async function createDeskCover({ complete, plan, extraPrompt } = {}) {
  if (typeof complete !== "function") fail("缺少生成函数");
  if (!plan || typeof plan !== "object") fail("缺少要补封面的脚本");
  const desk = coverDeskFromPlan({ ...plan, extraPrompt: extraPrompt ?? plan.extraPrompt });
  const messages = coverOnlyMessages(desk, plan);
  let lastMiss = "封面还没有写完";
  let fallback = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const raw = await complete(attempt === 1 ? messages : [
      messages[0],
      {
        role: "user",
        content: `${messages[1].content}

上一次封面不合格：${lastMiss}
再写一次，只输出封面。`,
      },
    ]);
    let poster;
    try {
      poster = readCoverPoster(raw);
    } catch (error) {
      if (error?.code !== "BAD_OUTPUT") throw error;
      lastMiss = error.message || "没有解析出封面";
      continue;
    }
    const next = {
      ...plan,
      cover: {
        ...(plan.cover && typeof plan.cover === "object" ? plan.cover : {}),
        hook: poster.hook,
        shot: poster.shot,
        hookReason: poster.hookReason,
      },
    };
    lastMiss = coverMiss(desk, next) || deskComplianceMiss(next);
    if (lastMiss) continue;
    const overlaps = desk.extraPrompt ? 0 : publishOverlaps(desk, next).length;
    if (!overlaps) return next;
    if (!fallback || overlaps < fallback.overlaps) fallback = { next, overlaps };
    lastMiss = publishOverlapMiss(desk, next) + "。大字换一个角度写";
  }
  if (fallback) return fallback.next;
  fail("这次封面没有写完：" + lastMiss + "。这次没有保存，请再点一次生成。", "BAD_OUTPUT");
}

const PUBLISH_RULE = "发布信息也要写：标题控制在10个字以内，不要加标点符号，简介两到四句口语，话题三到六个、用空格分开。没有依据就写短一点，不要编功效和销量。";
const PUBLISH_APART_RULE = "发布标题、简介要和封面大字错开，换一个角度写。封面大字用过的卖点、场景、情绪和说法，标题和简介都不要再写，也不要只换一两个字。标题从规格、配料、口感、用法、场景这些角度里另挑一个封面没用过的，简介补充封面没说到的内容。产品名可以照常用，仍然只用材料里有的事实。";

function publishFormat() {
  return `## 发布
标题：
简介：
话题：`;
}

function publishTail(plan) {
  return [
    "## 发布",
    "标题：" + (plan?.postTitle || ""),
    "简介：" + (plan?.brief || ""),
    "话题：" + (plan?.topics || ""),
  ].join("\n");
}

function publishMiss(plan) {
  if (!String(plan?.postTitle || "").trim()) return "发布还没有标题";
  if (!String(plan?.brief || "").trim()) return "发布还没有简介";
  if (!String(plan?.topics || "").trim()) return "发布还没有话题";
  return "";
}

function latestProductTitleRule(desk) {
  return `当前产品名是用户确认的最新标题：${desk.name}
标题、简介、话题都按这个最新产品名来写。旧的发布标题、简介、配音或脚本里如果还有和这个产品名对不上的旧叫法，不要再写回去。`;
}

function publishRewriteNote(desk, plan) {
  const extra = String(desk.extraPrompt || "").trim();
  const hasPublish = Boolean(String(plan?.postTitle || "").trim() || String(plan?.brief || "").trim() || String(plan?.topics || "").trim());
  const titleRule = latestProductTitleRule(desk);
  if (extra) {
    return `这次只改发布信息。用户写了要求：${extra}
只改要求里说到的地方。没提到的标题、简介和话题尽量保留。不要改分镜、配音、全程文案或封面。
${titleRule}`;
  }
  if (hasPublish) {
    return `这次重新写发布信息。不要沿用上一版的标题、简介和话题说法。不要改分镜、配音、全程文案或封面。
${titleRule}`;
  }
  return `只补发布信息，不要改这些内容。
${titleRule}`;
}

function publishOnlyMessages(desk, plan) {
  const { beats, current } = partPlanScript(desk, plan);
  return [
    {
      role: "system",
      content: "你为零食和饮品桌拍写发布信息。只写标题、简介和话题，不要改分镜、配音、全程文案或封面。材料里没有的配料、功效、价格、销量不要编。不要碰合规红线。只按指定格式输出。",
    },
    {
      role: "user",
      content: `${sharedFacts(desk)}

下面是已经写好的脚本。${publishRewriteNote(desk, plan)}
${PUBLISH_RULE}
${PUBLISH_APART_RULE}${desk.extraPrompt ? "用户这次的要求优先。" : ""}

## 画面
${beats}

${current}

${posterTail(plan)}

${publishTail(plan)}

输出格式必须是：
${publishFormat()}`,
    },
  ];
}

function readPublish(raw) {
  const text = String(raw || "").trim();
  if (!text) fail("没有生成结果", "BAD_OUTPUT");
  const block = section(text, "发布") || text;
  return {
    postTitle: normalizeGeneratedPostTitle(block.match(/标题[ \t]*[:：][ \t]*([^\n]*)/)?.[1] || ""),
    brief: (block.match(/简介\s*[:：]\s*([\s\S]*?)(?=\n话题\s*[:：]|$)/)?.[1] || "").trim().slice(0, 500),
    topics: (block.match(/话题\s*[:：]\s*(.+)/)?.[1] || "").trim().slice(0, 200),
  };
}

/** 给已有脚本只生成或重写标题、简介和话题。 */
export async function createDeskPublish({ complete, plan, extraPrompt } = {}) {
  if (typeof complete !== "function") fail("缺少生成函数");
  if (!plan || typeof plan !== "object") fail("缺少要补发布信息的脚本");
  const desk = coverDeskFromPlan({ ...plan, extraPrompt: extraPrompt ?? plan.extraPrompt });
  const messages = publishOnlyMessages(desk, plan);
  let lastMiss = "发布还没有写完";
  let fallback = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const raw = await complete(attempt === 1 ? messages : [
      messages[0],
      {
        role: "user",
        content: `${messages[1].content}

上一次发布不合格：${lastMiss}
再写一次，只输出发布信息。`,
      },
    ]);
    let published;
    try {
      published = readPublish(raw);
    } catch (error) {
      if (error?.code !== "BAD_OUTPUT") throw error;
      lastMiss = error.message || "没有解析出发布信息";
      continue;
    }
    const next = { ...plan, ...published };
    lastMiss = publishMiss(next) || deskComplianceMiss(next);
    if (lastMiss) continue;
    const overlaps = desk.extraPrompt ? 0 : publishOverlaps(desk, next).length;
    if (!overlaps) return next;
    if (!fallback || overlaps < fallback.overlaps) fallback = { next, overlaps };
    lastMiss = publishOverlapMiss(desk, next) + "。换一个角度写";
  }
  if (fallback) return fallback.next;
  fail("这次发布没有写完：" + lastMiss + "。这次没有保存，请再点一次生成。", "BAD_OUTPUT");
}

/** 整条生成完以后，发布标题或简介还在重复封面大字，就只重写重复的那一项。改不开时保留原样。 */
async function separatePublishFromCover({ complete, desk, plan, messages }) {
  if (/标题|简介|发布/.test(String(desk.extraPrompt || ""))) return;
  const { beats, current } = partPlanScript(desk, plan);
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const overlaps = publishOverlaps(desk, plan);
    if (!overlaps.length) return;
    const keys = overlaps.map((item) => item.key);
    const fields = keys.map((key) => (key === "postTitle" ? "标题" : "简介")).join("和");
    try {
      const raw = await complete([
        {
          role: "system",
          content: "你为零食和饮品桌拍写发布信息。只写标题、简介和话题，不要改分镜、配音、全程文案或封面。材料里没有的配料、功效、价格、销量不要编。不要碰合规红线。只按指定格式输出。",
        },
        {
          role: "user",
          content: withAppendix(`${sharedFacts(desk)}

${overlaps.map((item) => item.text).join("；")}。只重写${fields}，其他内容照原样保留。
${PUBLISH_RULE}
${PUBLISH_APART_RULE}

## 画面
${beats}

${current}

${posterTail(plan)}

${publishTail(plan)}

这是第 ${attempt} 次把发布信息和封面大字错开。

输出格式必须是：
${publishFormat()}`, messages),
        },
      ]);
      const published = readPublish(raw);
      for (const key of keys) {
        if (!published[key]) continue;
        const next = { ...plan, [key]: published[key] };
        if (deskComplianceMiss(next) || publishOverlaps(desk, next).some((item) => item.key === key)) continue;
        plan[key] = published[key];
      }
    } catch {
      // 这一步只是把内容错开，失败时不丢掉已经合格的脚本。
      return;
    }
  }
}

function showCopyRule(desk) {
  const budget = showCopyBudget(desk);
  if (budget) {
    return "全程文案写 " + budget.target + " 个字左右，只数汉字和数字，标点不算，落在 " + budget.min + " 到 " + budget.max + "。描述这个商品。用包装上看得见的卖点，放不下就收短，不要超出字数。这不是封面，不要写成产品短名称，不要只写一个标题。" + SHOW_EMOTION_RULE;
  }
  return "全程文案写 1 到 3 句，描述这个商品。用包装上看得见的卖点，以及其他看得见的事实。这不是封面，不要写成产品短名称，不要只写一个标题。" + SHOW_EMOTION_RULE;
}

function sharedFacts(desk) {
  return `品类：${desk.category}
产品名：${desk.name}
这一个卖点（包装上看得见）：${desk.sellingPoint}
成片时长：${desk.durationSec} 秒
其他看得见的事实：${desk.visibleFacts || "无"}

${COMPLIANCE_RULE}`;
}

function referenceTail(hasKnowledge) {
  if (!hasKnowledge) return "";
  return ["## 引用", "- 来自知识库：卡片id", "只用到的才写。id 必须和上面 id: 后面的字一样。没用到就不要写这一段。"].join("\n");
}

function withReferences(messages, knowledge) {
  const known = String(knowledge || "").trim();
  if (!known) return messages;
  const content = [
    messages[1].content,
    `## 知识库\n${known}\n必须遵守的先照做。写作原则和推荐结构用来指导写法。可选经验只在确实适用时用。用到了哪一条，引用里写来自知识库和它的 id。`,
    referenceTail(true),
  ].join("\n\n");
  return [messages[0], { ...messages[1], content }];
}

export function buildDeskPlanMessages(input) {
  const desk = attachLibraryImitation(normalizeDeskInput(input), input);
  const messages = desk.form === "voice" ? voiceMessages(desk) : showMessages(desk);
  const withKnown = withReferences(messages, input?.knowledge);
  if (desk.form !== "voice") {
    return [withKnown[0], { ...withKnown[1], content: `${withKnown[1].content}\n\n${showCopyOverride(desk)}` }];
  }
  return withKnown;
}

function showMessages(desk) {
  const rewriting = Boolean(String(desk.sourceScript || "").trim());
  const budget = showCopyBudget(desk);
  const copyAsk = budget
    ? "全程文案写 " + budget.target + " 个字左右，落在 " + budget.min + " 到 " + budget.max + "，只数汉字和数字"
    : "1 到 3 句全程贴在画面上的展示文案";
  return [
    {
      role: "system",
      content: rewriting
        ? "你为零食和饮品桌拍改写一条贴在画面上的展示文案，并列出拍摄画面。这条片子没有配音。画面上全程展示的就是改写后的文案，" + (budget ? copyAsk : "写成 1 到 3 句") + "，这不是封面，不要写成产品短名称，也不要另写配音。材料里没有的配料、功效、价格、销量不要编。不要碰合规红线。只按指定格式输出。"
        : "你为零食和饮品桌拍写" + copyAsk + "，并列出拍摄画面。这条片子没有配音。这不是封面，不要写成产品短名称或标题。不要写配音、旁白、念白、对白。材料里没有的配料、功效、价格、销量不要编。不要碰合规红线。只按指定格式输出。",
    },
    {
      role: "user",
      content: `${sharedFacts(desk)}

${shotOrder(desk)}

${rewriting ? "画面上全程展示的文案按「要改写的脚本」改写，" + (budget ? "写 " + budget.target + " 个字左右，落在 " + budget.min + " 到 " + budget.max : "写成 1 到 3 句") + "。顺序和意思留着，说法另写。这不是封面，不要写成产品短名称，也不要给每一段再写另一套脚本。" : `画面上从头到尾显示这段展示文案，不要给每一段再写脚本。${showCopyRule(desk)}`}
${rewriteBlock(desk)}
${revisionBlock(desk)}
${baseVersionBlock(desk)}
${writingRequestBlock(desk)}

${writingGuideBlock(desk)}
${coverRule()}
${PUBLISH_RULE}
${PUBLISH_APART_RULE}
输出格式必须是：
## 画面
- 0–2秒 | 画面动作
## 全程文案
文案：
为什么：
${coverFormat()}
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
        "你为零食和饮品桌拍写配音，并列出这句话在说的时候该拍什么。配音是喝过或吃过的人在跟朋友安利，用「我」，口语可以松一点。不要写成镜头说明。配音必须留下「！」和「～」，这是录音时的重音和拖音，不要省成只剩句号。画面只有桌子、手和产品，不要露脸。不要在画面上再叠短脚本。材料里没有的配料、功效、价格、销量、活动不要编。不要碰合规红线。只按指定格式输出。",
    },
    {
      role: "user",
      content: `${sharedFacts(desk)}

${voiceShotOrder(desk)}

每一段写这一镜里接着说的那句，连起来是一条口播，不要各讲各的。只数汉字和数字，标点不算。${countLine}少了不算写完，多了就删。不能只在第一段把话说完。

标点是给配音看的，必须写进每一段配音和全文，不要生成完再删掉。「！」是加重、上扬，「～」是拖一下、语气软下来。放在这句真正想强调的地方，不要每条都放在同样的意思上。逗号、句号照常用，一句里该停的地方就断开，不要一口气写下超过十五个字还不加逗号或句号。不要为了凑时长删掉逗号、句号。一条里「！」和「～」都要出现。不要写成没有标点的一长串，也不要每一句都用句号收死。标题和简介不要加这些符号。

字幕颜色也写进每一段配音和全文，给剪字幕的人看哪里要换颜色。没包起来的是白字。只用这两种：{黄}价格、数量、规格、卖点词{/黄}，{红}反差、否定、最想让人记住的那一下{/红}。只包短词，不要整句涂色，每句最多两处，一条里黄和红都要有。标记不念出来，不算字。全文里某几个字是什么颜色，对应那一段配音里也是同样的颜色。标题、简介不要加这些标记。

配音一段接一段，连起来是一条，不要每镜各讲各的。说的顺序按这次模仿的脚本。${revisionNote(desk) || factsSpeakingOrderNote(desk) ? "用户这次如果要求先说、中间说、挪动某句、调整顺序或改某一处，按用户的要求改，不要为了套原来的顺序把那句放回去。" : ""}

不要写「如果你是某类人」。不要报幕，这些说法都不要出现：拉环一开、气泡先冒出来、包装上写着、镜头停在、冰块打底、搅一搅、并排展示。涨价、羊毛、尝鲜价、冲销量，只有材料里写了才说。不要用「最、第一、保证、头一个」。

不好的配音：拉环一开，气泡先冒出来。包装上写着配料很干净。倒进杯子，搅一搅更顺口。这些是报幕，不要学。${budget.mode === "duration" ? `时长只按上面的 ${budget.sec} 秒` : `字数只按上面的 ${budget.target} 个字`}。不要用「然后、其实、就是」灌字。事实换成上面这个产品。材料里没有的价格和功效，不要借句式编出来。

${variationBlock(desk)}
${rewriteBlock(desk)}
${revisionBlock(desk)}
${baseVersionBlock(desk)}
${writingRequestBlock(desk)}

${writingGuideBlock(desk)}
${coverRule()}
${PUBLISH_RULE}
${PUBLISH_APART_RULE}
输出格式必须是：
## 画面
- 0–2秒 | 画面动作 | 这一段配音
## 配音
全文：
${coverFormat()}
## 发布
标题：
简介：
话题：`,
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

/** 生成出来的发布标题：去掉标点和空白，最多留 10 个字。用户后来手改的标题不走这里。 */
export function normalizeGeneratedPostTitle(value) {
  const cleaned = String(value || "").replace(/[\p{P}\p{S}\s]/gu, "");
  return Array.from(cleaned).slice(0, 10).join("");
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
  const showCopyBlock = section(text, "全程文案");
  const posterBlock = section(text, "封面");
  const poster = parsePoster(posterBlock);
  const coverBlock = showCopyBlock || posterBlock;
  const labeled = coverBlock.match(/(?:主文案|文案)\s*[:：]\s*([\s\S]*?)(?=\n\s*为什么\s*[:：]|$)/)?.[1]?.trim() || "";
  const line = labeled || (showCopyBlock ? showCopyBlock.replace(/\n\s*为什么\s*[:：][\s\S]*$/, "").trim() : "");
  const reason = coverBlock.match(/为什么\s*[:：]\s*(.+)/)?.[1]?.trim() || "";
  if (!line && mode !== "voice") fail("没有全程文案", "BAD_OUTPUT");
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
  const postTitle = normalizeGeneratedPostTitle(publishBlock.match(/标题[ \t]*[:：][ \t]*([^\n]*)/)?.[1] || "");
  const brief = publishBlock.match(/简介\s*[:：]\s*([\s\S]*?)(?=\n话题\s*[:：]|$)/)?.[1]?.trim() || "";
  const topics = publishBlock.match(/话题\s*[:：]\s*(.+)/)?.[1]?.trim() || "";
  return {
    form: mode === "legacy" ? "show" : mode,
    beats,
    cover: { line, reason, chars: hanCount(line), persistent: mode !== "voice", hook: poster.hook, shot: poster.shot, hookReason: poster.hookReason },
    voice: mode === "voice" ? summarizeVoice(spokenText, beats) : null,
    postTitle,
    brief: brief.slice(0, 500),
    topics: topics.slice(0, 200),
    compliance,
    citations: parseCitations(text),
    citationsRaw: parseCitationsRaw(text),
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

/** 估计朗读和成片时长相差达到这个秒数，就按大差距处理。 */
const VOICE_GAP_WARN_SEC = 2;

/**
 * 朗读明显偏长时，先收掉多余的「！」「～」。字不动，只减停顿。
 * 每种至少留 1 处，避免把重音和拖音删光。
 */
export function tightenVoiceEmphasis(text, keep = 2) {
  const src = normalizeVoiceMarkup(text);
  const limits = { "！": keep, "!": keep, "～": keep, "~": keep };
  const seen = { "！": 0, "!": 0, "～": 0, "~": 0 };
  const tag = /\{\s*\/?\s*(?:黄|红)\s*\}/y;
  let out = "";
  let i = 0;
  while (i < src.length) {
    tag.lastIndex = i;
    const mark = tag.exec(src);
    if (mark && mark.index === i) {
      out += mark[0];
      i += mark[0].length;
      continue;
    }
    const ch = src[i];
    if (ch in seen) {
      if (seen[ch] < limits[ch]) {
        out += ch;
        seen[ch] += 1;
      } else {
        const next = src[i + 1] || "";
        if (next && !/[，,。．.！!？?；;：:、～~…\s]/.test(next)) out += "，";
      }
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function relaxLongVoice(plan, budget) {
  if (!plan?.voice || budget?.mode !== "duration") return false;
  const before = round1(estimateVoiceSeconds(plan.voice.text));
  if (before <= budget.maxSec || before - budget.sec < VOICE_GAP_WARN_SEC) return false;
  let chosen = null;
  for (let keep = 6; keep >= 1; keep -= 1) {
    const nextText = tightenVoiceEmphasis(plan.voice.text, keep);
    if (nextText === normalizeVoiceMarkup(plan.voice.text)) continue;
    const after = round1(estimateVoiceSeconds(nextText));
    if (after < budget.minSec || after >= before) continue;
    if (voicePunctuationMiss(nextText)) continue;
    const dist = Math.abs(after - budget.sec);
    if (!chosen || dist < chosen.dist) chosen = { nextText, after, dist, keep };
    if (after <= budget.maxSec) break;
  }
  if (!chosen) return false;
  plan.voice.text = chosen.nextText;
  plan.voice.chars = countVoiceChars(chosen.nextText);
  for (const beat of plan.beats || []) {
    if (!beat.spoken) continue;
    beat.spoken = tightenVoiceEmphasis(beat.spoken, chosen.keep);
    beat.spokenChars = countVoiceChars(beat.spoken);
  }
  applyVoiceBudget(plan, budget);
  return true;
}

function splitSpokenChunks(text) {
  const src = String(text || "");
  const chunks = [];
  let buf = "";
  for (const ch of src) {
    buf += ch;
    if (/[。！？!?～]/.test(ch)) {
      chunks.push(buf);
      buf = "";
    }
  }
  if (buf.trim()) chunks.push(buf);
  return chunks.filter((item) => item.trim());
}

function repairVoicePunctuation(text) {
  const src = String(text || "");
  if (!voicePunctuationMiss(src)) return src;
  let out = "";
  let run = 0;
  for (const ch of src) {
    out += ch;
    if (/[\p{Script=Han}\p{N}]/u.test(ch)) {
      run += 1;
      if (run >= 10) {
        out += "，";
        run = 0;
      }
    } else if (/[，,。．.！!？?；;：:、～~…\n]/.test(ch)) {
      run = 0;
    }
  }
  return out;
}

function chunkProtected(chunk, index, chunks, desk) {
  if (index === 0) return true;
  if (keepsPreviousSpoken(desk) && spokenFromPrevious(chunk, desk)) return true;
  const orders = speakingOrderRequests(userWritingRequest(desk));
  if (orders.some((order) => speakingOrderSpoken(chunk, order.line))) return true;
  const middle = orders.find((order) => order.kind === "middle");
  if (middle && index === chunks.length - 1 && chunks.length >= 2 && speakingOrderSpoken(chunks[index - 1], middle.line)) {
    return true;
  }
  return false;
}

function trimOptionalClause(text, desk) {
  const chunks = splitSpokenChunks(text);
  const ranked = [];
  for (let i = 0; i < chunks.length; i += 1) {
    if (!keepsPreviousSpoken(desk) && i > 0 && chunkProtected(chunks[i], i, chunks, desk)) continue;
    if (countVoiceChars(chunks[i]) < (keepsPreviousSpoken(desk) ? 8 : 12)) continue;
    ranked.push(i);
  }
  ranked.sort((a, b) => countVoiceChars(chunks[b]) - countVoiceChars(chunks[a]));
  for (const longest of ranked) {
    const parts = chunks[longest].split(/(?<=[，,])/);
    if (parts.length < 2) continue;
    const indexes = keepsPreviousSpoken(desk)
      ? parts.map((_, index) => index).reverse()
      : [parts.length - 1];
    for (const partIndex of indexes) {
      const dropped = parts[partIndex];
      const kept = parts.filter((_, index) => index !== partIndex).join("");
      if (!kept.trim()) continue;
      const nextChunks = chunks.slice();
      nextChunks[longest] = closeSpokenChunk(kept, dropped);
      const next = nextChunks.join("");
      if (losesPreviousFacts(desk, next, text)) continue;
      if (countVoiceChars(next) >= countVoiceChars(text)) continue;
      return next;
    }
  }
  return "";
}

function closeSpokenChunk(chunk, dropped = "") {
  let kept = String(chunk || "").replace(/[，,、]+((?:\{\/[^}]+\})?)$/g, "$1");
  const plain = stripVoiceColor(kept).trim();
  if (!plain || /[。！？!?～]$/.test(plain)) return kept;
  const closer = (String(dropped || "").match(/[。！？!?～]/g) || []).pop() || "！";
  return kept + closer;
}

function closeVoiceEnding(text) {
  return closeSpokenChunk(String(text || "").trim());
}

function dropOptionalChunk(text, desk) {
  const chunks = splitSpokenChunks(text);
  for (let i = chunks.length - 1; i >= 1; i -= 1) {
    if (chunkProtected(chunks[i], i, chunks, desk)) continue;
    const next = chunks.filter((_, index) => index !== i).join("");
    if (!next.trim() || losesPreviousFacts(desk, next, text)) continue;
    return next;
  }
  return "";
}

function lengthenVoiceText(text, desk, step = 0) {
  const point = String(desk?.sellingPoint || "").trim() || "这个味道";
  const pieces = [
    "我还会再拿～",
    `还是${point}～`,
    `咬一口还是${point}，我还会再拿！`,
  ];
  const piece = pieces[Math.min(step, pieces.length - 1)];
  const base = String(text || "");
  return /[。！？!?～]$/.test(base) ? base + piece : base + "，" + piece;
}

function dropOneSpokenChar(text) {
  const src = String(text || "");
  const total = countVoiceChars(src);
  if (total <= 2) return "";
  let seen = 0;
  let cutAt = -1;
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] === "{") {
      const close = src.indexOf("}", i);
      if (close < 0) break;
      i = close;
      continue;
    }
    if (/[\p{Script=Han}\p{N}]/u.test(src[i])) {
      seen += 1;
      if (seen <= total - 2) cutAt = i;
    }
  }
  if (cutAt < 0) return "";
  return src.slice(0, cutAt) + src.slice(cutAt + 1);
}

/** 用户指定了字数时，模型没收进区间就按句删补，收到目标字数。 */
function fitVoiceToChars(plan, budget, desk) {
  if (!plan?.voice || !budget?.requested || budget.mode === "duration") return false;
  let text = closeVoiceEnding(repairVoicePunctuation(plan.voice.text));
  let chars = countVoiceChars(text);
  let guard = 0;
  while (chars > budget.max && guard < 36) {
    guard += 1;
    const dropped = dropOptionalChunk(text, desk);
    const trimmed = trimOptionalClause(text, desk);
    const candidates = [dropped, trimmed]
      .map((item) => closeVoiceEnding(item))
      .filter((item) => item && countVoiceChars(item) >= budget.min && countVoiceChars(item) < chars);
    const next = candidates.sort((a, b) => countVoiceChars(b) - countVoiceChars(a))[0] || closeVoiceEnding(dropOneSpokenChar(text));
    if (!next || next === text || countVoiceChars(next) >= chars) break;
    text = next;
    chars = countVoiceChars(text);
  }
  while (chars < budget.min && guard < 48) {
    guard += 1;
    let chosen = "";
    for (let step = 0; step <= 2; step += 1) {
      const grown = closeVoiceEnding(lengthenVoiceText(text, desk, step));
      const nextChars = countVoiceChars(grown);
      if (nextChars <= chars || nextChars > budget.max) continue;
      if (!chosen || Math.abs(nextChars - budget.target) < Math.abs(countVoiceChars(chosen) - budget.target)) chosen = grown;
    }
    if (!chosen) break;
    text = chosen;
    chars = countVoiceChars(text);
  }
  text = closeVoiceEnding(keepMiddleFact(repairVoicePunctuation(text), desk));
  chars = countVoiceChars(text);
  if (text === plan.voice.text && chars === plan.voice.chars) return false;
  plan.voice.text = text;
  plan.voice.chars = chars;
  syncBeatSpoken(plan);
  applyVoiceBudget(plan, budget);
  return plan.voice.fit === "ok" && !voicePunctuationMiss(plan.voice.text);
}

function keepMiddleFact(text, desk) {
  const middle = speakingOrderRequests(userWritingRequest(desk)).find((order) => order.kind === "middle");
  if (!middle) return text;
  const sentences = spokenSentences(text);
  if (sentences.length < 2) return text;
  const last = sentences[sentences.length - 1] || "";
  if (!speakingOrderSpoken(last, middle.line)) return text;
  const fact = [middle.line, ...middle.facts.slice().sort((a, b) => b.length - a.length)].find((item) => last.includes(item));
  if (!fact) return text;
  const at = String(text).lastIndexOf(fact);
  if (at < 0) return text;
  let pos = at + fact.length;
  const close = String(text).slice(pos).match(/^\{\/[^}]+\}/);
  if (close) pos += close[0].length;
  if (/[！!]/.test(String(text)[pos] || "")) return text;
  return String(text).slice(0, pos) + "！" + String(text).slice(pos);
}

function syncBeatSpoken(plan) {
  const chunks = splitSpokenChunks(plan?.voice?.text);
  const beats = Array.isArray(plan?.beats) ? plan.beats : [];
  if (!chunks.length || !beats.length) return;
  let cursor = 0;
  for (let i = 0; i < beats.length; i += 1) {
    const remainBeats = beats.length - i;
    const remainChunks = chunks.length - cursor;
    const take = Math.max(1, Math.round(remainChunks / remainBeats));
    const spoken = chunks.slice(cursor, cursor + take).join("") || chunks[chunks.length - 1];
    beats[i].spoken = spoken;
    beats[i].spokenChars = countVoiceChars(spoken);
    cursor += take;
  }
}

/** 模型没收进合适秒数时，按句删补，收到所选成片的朗读区间。 */
function fitVoiceToDuration(plan, budget, desk) {
  if (!plan?.voice || budget?.mode !== "duration") return false;
  let text = closeVoiceEnding(repairVoicePunctuation(plan.voice.text));
  let seconds = round1(estimateVoiceSeconds(text));
  let guard = 0;
  while (seconds > budget.maxSec && guard < 24) {
    guard += 1;
    const dropped = dropOptionalChunk(text, desk) || trimOptionalClause(text, desk);
    if (!dropped) break;
    const closed = closeVoiceEnding(dropped);
    const nextSec = round1(estimateVoiceSeconds(closed));
    if (nextSec < budget.minSec) {
      if (keepsPreviousSpoken(desk) && !losesPreviousFacts(desk, closed, text) && nextSec < seconds) {
        text = closed;
        seconds = nextSec;
        break;
      }
      const trimmed = closeVoiceEnding(trimOptionalClause(text, desk));
      if (!trimmed) break;
      const trimSec = round1(estimateVoiceSeconds(trimmed));
      if (trimSec < budget.minSec || trimSec >= seconds) break;
      text = trimmed;
      seconds = trimSec;
      continue;
    }
    text = closed;
    seconds = nextSec;
  }
  if (seconds > budget.maxSec && keepsPreviousSpoken(desk)) {
    for (let keep = 1; keep >= 0 && seconds > budget.maxSec; keep -= 1) {
      const tightened = closeVoiceEnding(tightenVoiceEmphasis(text, keep));
      const nextSec = round1(estimateVoiceSeconds(tightened));
      if (nextSec < seconds && nextSec >= budget.minSec && !losesPreviousFacts(desk, tightened, text)) {
        text = tightened;
        seconds = nextSec;
      }
    }
  }
  while (seconds < budget.minSec && guard < 36) {
    guard += 1;
    let chosen = "";
    let chosenSec = seconds;
    for (let step = 0; step <= 2; step += 1) {
      const grown = lengthenVoiceText(text, desk, step);
      const nextSec = round1(estimateVoiceSeconds(grown));
      if (nextSec <= seconds || nextSec > budget.maxSec) continue;
      if (!chosen || Math.abs(nextSec - budget.sec) < Math.abs(chosenSec - budget.sec)) {
        chosen = grown;
        chosenSec = nextSec;
      }
    }
    if (!chosen) break;
    text = chosen;
    seconds = chosenSec;
  }
  text = closeVoiceEnding(keepMiddleFact(repairVoicePunctuation(text), desk));
  seconds = round1(estimateVoiceSeconds(text));
  if (seconds > budget.maxSec) {
    const trimmed = closeVoiceEnding(trimOptionalClause(text, desk));
    if (trimmed) {
      text = closeVoiceEnding(keepMiddleFact(trimmed, desk));
      seconds = round1(estimateVoiceSeconds(text));
    }
  }
  if (text === plan.voice.text && seconds === plan.voice.seconds) return false;
  plan.voice.text = text;
  plan.voice.chars = countVoiceChars(text);
  syncBeatSpoken(plan);
  applyVoiceBudget(plan, budget);
  return plan.voice.fit === "ok" && !voicePunctuationMiss(plan.voice.text);
}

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
  return content + "\n\n" + COMPLIANCE_RULE + referenceAppendix(messages);
}

function beatsText(plan, voice) {
  return (plan.beats || [])
    .map((beat) => (voice ? "- " + beat.time + " | " + beat.visual + " | " + beat.spoken : "- " + beat.time + " | " + beat.visual))
    .join("\n");
}

function planTail(plan, options = {}) {
  const cover = options.cover !== false;
  const lines = [];
  if (cover) {
    lines.push(
      "## 全程文案",
      "文案：" + (plan.cover?.line || ""),
      "为什么：" + (plan.cover?.reason || ""),
    );
  }
  lines.push(posterTail(plan));
  lines.push(
    "## 发布",
    "标题：" + (plan.postTitle || ""),
    "简介：" + (plan.brief || ""),
    "话题：" + (plan.topics || ""),
  );
  if (cover) {
    lines.push(
      "## 合规",
      (plan.compliance || []).map((item) => "- " + item).join("\n") || "- 包装上的字够用",
    );
  }
  return lines.join("\n");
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
  lines.push("", posterTail(plan));
  const showBudget = showCopyBudget(desk);
  const keepCopy = voice
    ? "封面和发布照原样保留。"
    : showBudget
      ? "全程文案保持 " + showBudget.target + " 个字左右，落在 " + showBudget.min + " 到 " + showBudget.max + "，不要收成产品短名称。" + SHOW_EMOTION_RULE + "封面、发布、合规照原样保留。"
      : desk.sourceScript
        ? "全程文案按贴来的脚本改写，写成 1 到 3 句，不要收成产品短名称。封面、发布、合规照原样保留。"
        : "全程文案保持 1 到 3 句描述商品，不要收成产品短名称。封面、发布、合规照原样保留。";
  lines.push(voiceNote, keepCopy + "\n\n" + writingRequestBlock(desk) + "\n\n" + writingGuideBlock(desk) + "\n这是第 " + attempt + " 次改分镜时间。", "", "输出格式必须是：", "## 画面");
  lines.push(voice ? "- 0–2秒 | 画面动作 | 这一段配音" : "- 0–2秒 | 画面动作");
  if (voice) lines.push("## 配音", "全文：");
  lines.push(planTail(plan, { cover: !voice }));
  return [messages[0], { role: "user", content: withAppendix(lines.join("\n"), messages) }];
}

function showRewriteFixMessages(desk, messages, plan, miss, attempt) {
  const beats = (plan.beats || [])
    .map((beat) => `- ${beat.time} | ${beat.visual}`)
    .join("\n");
  const source = String(desk.sourceScript || "").trim();
  const task = source
    ? `下面这条只展示没有按贴来的脚本改写，用不了。${miss}
画面上的全程文案要按下面原文改写，写 ${showCopyBudget(desk)?.target || SHOW_COPY_CHARS} 个字左右：顺序和意思留着，说法另写。这不是封面，不要写成产品短名称，不要只写四到十二个字的品名。${SHOW_EMOTION_RULE}
原文：
${source}`
    : `下面这条只展示的全程文案不合格，用不了。${miss}
${showCopyBudget(desk) ? "全程文案写 " + showCopyBudget(desk).target + " 个字左右，只数汉字和数字，标点不算，落在 " + showCopyBudget(desk).min + " 到 " + showCopyBudget(desk).max + "。" : "全程文案写 1 到 3 句，描述这个商品。"}${SHOW_EMOTION_RULE}这不是封面，不要写成产品短名称，不要只写一个标题。用包装上看得见的卖点，以及其他看得见的事实。`;
  return [
    messages[0],
    {
      role: "user",
      content: withAppendix(`${task}

产品：${desk.name}（${desk.category}）
卖点：${desk.sellingPoint}
成片时长：${desk.durationSec} 秒
其他看得见的事实：${desk.visibleFacts || "无"}

## 画面
${beats}

分镜时间保持能用。发布照原样保留。
${writingGuideBlock(desk)}
这是第 ${attempt} 次改全程文案。

输出格式必须是：
## 画面
- 0–2秒 | 画面动作
## 全程文案
文案：
为什么：
${coverFormat()}
## 发布
标题：${plan.postTitle || ""}
简介：${plan.brief || ""}
话题：${plan.topics || ""}
## 合规
- 包装上的字够用`, messages),
    },
  ];
}

function requestFixMessages(desk, messages, plan, miss, attempt) {
  const voice = desk.form === "voice";
  const beats = (plan.beats || [])
    .map((beat) => (voice ? `- ${beat.time} | ${beat.visual} | ${beat.spoken}` : `- ${beat.time} | ${beat.visual}`))
    .join("\n");
  const current = voice
    ? `## 配音\n全文：${plan.voice?.text || ""}\n\n${posterTail(plan)}`
    : `## 全程文案\n文案：${plan.cover?.line || ""}\n为什么：${plan.cover?.reason || ""}\n\n${posterTail(plan)}`;
  const format = voice
    ? `## 画面\n- 0–2秒 | 画面动作 | 这一段配音\n## 配音\n全文：\n${coverFormat()}`
    : `## 画面\n- 0–2秒 | 画面动作\n## 全程文案\n文案：\n为什么：\n${coverFormat()}`;
  return [
    messages[0],
    {
      role: "user",
      content: withAppendix(`下面这条没有按用户写的要求生成，用不了。${miss}
只改要求里说到的地方。用户要求第一句短、不要逗号，第一句就写成一句，句子里不要逗号。用户要求把某些内容放到前面，就先说那些，不要先说原来的固定开头。用户要求某句放在第几句，就只放在那一句，不要提前，也不要推后。用户要求这句后面接着说什么，下一句就说那件事。改完以后，后面的句子补回朗读时长，整条仍要落在所选秒数的合适范围。分镜时间保持能用。

产品：${desk.name}（${desk.category}）

## 画面
${beats}

${current}

${writingRequestBlock(desk)}

${writingGuideBlock(desk)}
这是第 ${attempt} 次按用户的要求改。

输出格式必须是：
${format}
## 发布
标题：${plan.postTitle || ""}
简介：${plan.brief || ""}
话题：${plan.topics || ""}`, messages),
    },
  ];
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
  const largeCut = byTime && !short && seconds - budget.targetSec >= VOICE_GAP_WARN_SEC && !editingPrevious(desk);
  const how = short
    ? `${timeNote}现在只有 ${chars} 个字，少了大约 ${diff} 个字。换一种句式把已经说到的数量、便宜感、卖点、体验或使用场景说得更具体一点，或者补一句同一条里接得上的感受。不要另起一条，不要重复前面的句子，也不要补进禁掉的原话。秒数必须落在合适范围。`
    : largeCut
      ? `${timeNote}现在有 ${chars} 个字，大约多了 ${diff} 个字。这不是删一两个字能收住的。换一种句式和说法重写，收到目标秒数。先把多余的「！」「～」收掉，一条里各留一两处。还长就删掉重复的数量、重复的卖点和重复的感受，整句删，不要每句都只删一两个字。开头的价格、中间的数量和便宜感、结尾的使用场景各留一遍。`
      : byTime
        ? `${timeNote}现在有 ${chars} 个字，多了大约 ${diff} 个字。换一种句式和说法，把朗读收到目标秒数。先看是不是「！」「～」太多：去掉多余的拖音和加重，留下至少一处「！」和一处「～」。逗号、句号要留着，用来断句。还长就删重复的意思和可有可无的话。`
        : `${timeNote}现在有 ${chars} 个字，多了大约 ${diff} 个字。在原来的内容上删：去掉重复的意思和可有可无的话，留下原来的口气和顺序。`;
  const beats = (plan.beats || [])
    .map((beat) => `- ${beat.time} | ${beat.visual} | ${beat.spoken}`)
    .join("\n");
  const note = String(desk.extraPrompt || "").trim();
  return [
    messages[0],
    {
      role: "user",
      content: withAppendix(`${largeCut ? "下面这条配音读完比片子长了太多，用不了。换一种句式和说法，把朗读时长收到合适范围。" : byTime && !editingPrevious(desk) ? "下面这条配音朗读时长不对，用不了。请换一种句式和说法，把朗读时长改到合适范围。" : byTime ? "下面这条配音朗读时长不对，用不了。请把朗读时长改到合适范围，内容和写法尽量不动。" : "下面这条配音字数不对，用不了。请只改字数，内容和写法尽量不动。"}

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
字幕颜色标记 {黄}{/黄}、{红}{/红} 要留着。改字时标记不算字，也不要整句涂色。保留原来的口播写法和口气：用「我」，「！」和「～」都要留着${byTime ? (short ? "" : "，但不要堆太多。可以去掉多余的「～」「！」") : ""}。逗号、句号要留着，用来断句，不要靠删标点把时长收下来。画面、时间和镜头顺序不要改，只把每一段配音跟着改。发布照原样保留。${String(desk.extraPrompt || "").trim() ? `\n用户这次要改的：${String(desk.extraPrompt).trim()}` : ""}${userWritingRequest(desk) ? `\n用户这次的写法要求：${userWritingRequest(desk)}\n没做到的地方按这个要求改，不要改回固定开头，也不要把用户要求放到前面的内容挪回去。补时长或补字数时，用户指定的句子和位置保持不动，在其他句子里补。` : ""}

${writingGuideBlock(desk)}
${byTime ? `写完自己估一遍朗读时长，逗号、句号、「！」、「～」的停顿和拖音要算进去，不在 ${budget.minSec} 到 ${budget.maxSec} 秒之间就再改。` : `写完自己数一遍全文的字数，不在区间里就再改，直到落在 ${budget.min} 到 ${budget.max}。`}这是第 ${attempt} 次改字数。

输出格式必须是：
## 画面
- 0–2秒 | 画面动作 | 这一段配音
## 配音
全文：
${coverFormat()}
## 发布
标题：${plan.postTitle || ""}
简介：${plan.brief || ""}
话题：${plan.topics || ""}`, messages),
    },
  ];
}

function voicePunctuationFixMessages(desk, messages, plan, miss, attempt) {
  const beats = (plan.beats || [])
    .map((beat) => `- ${beat.time} | ${beat.visual} | ${beat.spoken}`)
    .join("\n");
  return [
    messages[0],
    {
      role: "user",
      content: withAppendix(`下面这条配音断句不对，用不了。${miss}
请只补逗号、句号，把该停的地方断开。字和顺序尽量不动，不要为了凑时长删掉标点。每一段配音和全文都要补上。「！」和「～」留着。

产品：${desk.name}（${desk.category}）

## 画面
${beats}

## 配音
全文：${plan.voice?.text || ""}

${writingRequestBlock(desk)}
${writingGuideBlock(desk)}
这是第 ${attempt} 次补断句。

输出格式必须是：
## 画面
- 0–2秒 | 画面动作 | 这一段配音
## 配音
全文：
${coverFormat()}
## 发布
标题：${plan.postTitle || ""}
简介：${plan.brief || ""}
话题：${plan.topics || ""}`, messages),
    },
  ];
}

function coverFixMessages(desk, messages, plan, miss, attempt) {
  const voice = desk.form === "voice";
  const beats = (plan.beats || [])
    .map((beat) => (voice ? `- ${beat.time} | ${beat.visual} | ${beat.spoken}` : `- ${beat.time} | ${beat.visual}`))
    .join("\n");
  const current = voice
    ? `## 配音\n全文：${plan.voice?.text || ""}`
    : `## 全程文案\n文案：${plan.cover?.line || ""}\n为什么：${plan.cover?.reason || ""}`;
  const format = voice
    ? `## 画面\n- 0–2秒 | 画面动作 | 这一段配音\n## 配音\n全文：\n${coverFormat()}`
    : `## 画面\n- 0–2秒 | 画面动作\n## 全程文案\n文案：\n为什么：\n${coverFormat()}`;
  return [
    messages[0],
    {
      role: "user",
      content: withAppendix(`下面这条封面不合格，用不了。${miss}
只改封面。画面、${voice ? "配音" : "全程文案"}、发布保持能用。${voice ? "配音里的{黄}{/黄}、{红}{/红}标记留着，不要删掉。" : ""}
${coverRule()}
封面大字要和下面的发布标题、简介错开，换一个角度写。

产品：${desk.name}（${desk.category}）
卖点：${desk.sellingPoint}

## 画面
${beats}

${current}

${posterTail(plan)}

${writingGuideBlock(desk)}
这是第 ${attempt} 次改封面。

输出格式必须是：
${format}
## 发布
标题：${plan.postTitle || ""}
简介：${plan.brief || ""}
话题：${plan.topics || ""}${voice ? "" : "\n## 合规\n- 包装上的字够用"}`, messages),
    },
  ];
}

function complianceFixMessages(desk, messages, plan, miss, attempt) {
  const voice = desk.form === "voice";
  const beats = (plan.beats || [])
    .map((beat) => (voice ? `- ${beat.time} | ${beat.visual} | ${beat.spoken}` : `- ${beat.time} | ${beat.visual}`))
    .join("\n");
  const current = voice
    ? `## 配音\n全文：${plan.voice?.text || ""}`
    : `## 全程文案\n文案：${plan.cover?.line || ""}\n为什么：${plan.cover?.reason || ""}`;
  const format = voice
    ? `## 画面\n- 0–2秒 | 画面动作 | 这一段配音\n## 配音\n全文：\n${coverFormat()}`
    : `## 画面\n- 0–2秒 | 画面动作\n## 全程文案\n文案：\n为什么：\n${coverFormat()}`;
  return [
    messages[0],
    {
      role: "user",
      content: withAppendix(`下面这条碰到合规红线，用不了。${miss}
只改碰到红线的文案、封面、画面、标题、简介或话题。没碰到的句子、分镜时间和顺序尽量保留。不要再用极限词，不要宣称无防腐剂或无添加剂，不要拉踩竞品，不要用医生厨师做背书，不要引导私下交易或站外，不要说代替正餐，不要编产地工艺，不要拍腐烂或不洁食材。

产品：${desk.name}（${desk.category}）
卖点：${desk.sellingPoint}

## 画面
${beats}

${current}

${posterTail(plan)}

${writingGuideBlock(desk)}
这是第 ${attempt} 次按合规红线改。

输出格式必须是：
${format}
## 发布
标题：
简介：
话题：${voice ? "" : "\n## 合规\n- 包装上的字够用"}`, messages),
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
  const prevCover = prev?.cover && typeof prev.cover === "object" ? prev.cover : {};
  const nextCover = next?.cover && typeof next.cover === "object" ? { ...next.cover } : {};
  if (!nextCover.line && prevCover.line) {
    nextCover.line = prevCover.line;
    nextCover.reason = nextCover.reason || prevCover.reason || "";
    nextCover.chars = nextCover.chars || prevCover.chars;
    nextCover.persistent = nextCover.persistent ?? prevCover.persistent;
  }
  if (!nextCover.hook && prevCover.hook) nextCover.hook = prevCover.hook;
  if (!nextCover.shot && prevCover.shot) nextCover.shot = prevCover.shot;
  if (!nextCover.hookReason && prevCover.hookReason) nextCover.hookReason = prevCover.hookReason;
  next.cover = nextCover;
  for (const key of ["postTitle", "brief", "topics"]) {
    if (!next[key]) next[key] = prev[key];
  }
}

export async function createDeskPlan({ complete, ...input }) {
  if (typeof complete !== "function") fail("缺少生成函数");
  const desk = attachLibraryImitation(normalizeDeskInput(input), input);
  if (input.requireLibrary === true && needsLibraryImitation(desk) && !desk.imitation) {
    fail("脚本库里还没有这个品类的脚本，先去字幕脚本页贴几条再生成");
  }
  const messages = buildDeskPlanMessages({ ...input, imitation: desk.imitation });
  let raw = "";
  let plan = null;
  let parseError = null;
  for (let parseAttempt = 0; parseAttempt < 3; parseAttempt += 1) {
    raw = await complete(messages);
    try {
      plan = parseDeskPlan(raw, desk.form);
      applyDirectSourceScript(plan, desk);
      parseError = null;
      break;
    } catch (error) {
      parseError = error;
      if (error?.code !== "BAD_OUTPUT") throw error;
    }
  }
  if (!plan) throw parseError;
  const voice = desk.form === "voice";
  const budget = voice ? voiceBudgetFor(desk) : null;
  if (voice && plan.voice) {
    applyVoiceBudget(plan, budget);
    relaxLongVoice(plan, budget);
  }
  const voiceOk = (p) => !voice || !p.voice || p.voice.fit === "ok";
  const timeProblem = (p) => beatTimelineProblem(p.beats, desk.durationSec);
  const punctMiss = (p) => (voice ? voicePunctuationMiss(p.voice?.text) : "");
  const requestMiss = (p) => writingRequestMiss(desk, voice ? p.voice?.text : p.cover?.line);
  const rewriteMiss = (p) => showRewriteMiss(desk, p);
  const copyMiss = (p) => [showCopyCharMiss(desk, p), showEmotionMiss(desk, p)].filter(Boolean).join("。");
  const posterMiss = (p) => coverMiss(desk, p);
  const complianceMiss = (p) => deskComplianceMiss(p);
  const colorMiss = (p) => (voice ? voiceColorMiss(p.voice?.text) : "");
  const score = (p) => ({
    bad: (timeProblem(p) ? 1 : 0) + (voiceOk(p) ? 0 : 1) + (punctMiss(p) ? 1 : 0) + (requestMiss(p) ? 1 : 0) + (rewriteMiss(p) ? 1 : 0) + (copyMiss(p) ? 1 : 0) + (posterMiss(p) ? 1 : 0) + (complianceMiss(p) ? 1 : 0) + (colorMiss(p) ? 1 : 0),
    time: timelineMiss(p.beats, desk.durationSec),
    voiceDist: voice && p.voice ? voiceMissDistance(p, budget) : copyMiss(p) ? Math.abs(countShowCopyChars(p.cover?.line) - (showCopyBudget(desk)?.target || 0)) : 0,
  });
  const better = (a, b) =>
    a.bad !== b.bad ? a.bad < b.bad : a.time !== b.time ? a.time < b.time : a.voiceDist < b.voiceDist;
  let best = { plan, raw, score: score(plan) };
  const openingGap = voice && plan.voice && budget?.mode === "duration"
    ? Math.abs(round1(estimateVoiceSeconds(plan.voice.text)) - budget.sec)
    : 0;
  const punctGap = voice && plan.voice && voicePunctuationMiss(plan.voice.text) ? 2 : 0;
  const durationGap = voice && budget?.mode === "duration" && plan.voice && plan.voice.fit !== "ok" ? 2 : 0;
  const fixAttempts = (writingRequestChecked(desk) ? VOICE_FIX_ATTEMPTS + 3 : VOICE_FIX_ATTEMPTS) + (openingGap >= VOICE_GAP_WARN_SEC ? 2 : 0) + punctGap + durationGap;
  for (let attempt = 1; attempt <= fixAttempts; attempt += 1) {
    if (!timeProblem(best.plan) && voiceOk(best.plan) && !punctMiss(best.plan) && !requestMiss(best.plan) && !rewriteMiss(best.plan) && !copyMiss(best.plan) && !posterMiss(best.plan) && !complianceMiss(best.plan)) break;
    const problem = timeProblem(best.plan);
    let nextRaw;
    let next;
    try {
      const fix = rewriteMiss(best.plan)
        ? showRewriteFixMessages(desk, messages, best.plan, rewriteMiss(best.plan), attempt)
        : copyMiss(best.plan)
          ? showRewriteFixMessages(desk, messages, best.plan, copyMiss(best.plan), attempt)
          : problem
            ? timelineFixMessages(desk, messages, best.plan, problem, budget, attempt)
            : punctMiss(best.plan)
              ? voicePunctuationFixMessages(desk, messages, best.plan, punctMiss(best.plan), attempt)
              : !voiceOk(best.plan)
                ? voiceFixMessages(desk, messages, best.plan, budget, attempt)
                : requestMiss(best.plan)
                  ? requestFixMessages(desk, messages, best.plan, requestMiss(best.plan), attempt)
                  : posterMiss(best.plan)
                    ? coverFixMessages(desk, messages, best.plan, posterMiss(best.plan), attempt)
                    : complianceFixMessages(desk, messages, best.plan, complianceMiss(best.plan), attempt);
      nextRaw = await complete(fix);
      next = parseDeskPlan(nextRaw, desk.form);
      applyDirectSourceScript(next, desk);
      restoreVoiceColors(next, best.plan);
    } catch (error) {
      if (error?.code === "BAD_OUTPUT") continue;
      throw error;
    }
    if (voice && !next.voice) continue;
    if (voice) {
      applyVoiceBudget(next, budget);
      relaxLongVoice(next, budget);
    }
    carryOver(next, best.plan);
    const nextScore = score(next);
    if (better(nextScore, best.score)) best = { plan: next, raw: nextRaw, score: nextScore };
    plan = next;
  }
  if (voice && best.plan.voice) {
    applyVoiceBudget(best.plan, budget);
    relaxLongVoice(best.plan, budget);
    if (voicePunctuationMiss(best.plan.voice.text)) {
      best.plan.voice.text = repairVoicePunctuation(best.plan.voice.text);
      best.plan.voice.chars = countVoiceChars(best.plan.voice.text);
      applyVoiceBudget(best.plan, budget);
    }
    if (!applyDirectSourceScript(best.plan, desk)) {
      fitVoiceToDuration(best.plan, budget, desk);
      fitVoiceToChars(best.plan, budget, desk);
    } else {
      applyVoiceBudget(best.plan, budget);
    }
    ensureVoiceColors(best.plan, desk);
  }
  const finalProblem = timeProblem(best.plan);
  if (finalProblem) {
    fail(
      "分镜时间改了 " + fixAttempts + " 次，仍没有从 0 秒连续铺到所选的 " + desk.durationSec + " 秒（" + finalProblem + "）。这次没有保存，请再点一次生成。",
      "BAD_OUTPUT"
    );
  }
  const finalPunct = punctMiss(best.plan);
  if (finalPunct) {
    fail("这次配音断句不对：" + finalPunct + "这次没有保存，请再点一次生成。", "BAD_OUTPUT");
  }
  const finalMiss = requestMiss(best.plan);
  if (finalMiss) {
    fail("这次没有按你写的要求生成：" + finalMiss + " 这次没有保存，请再点一次生成。", "BAD_OUTPUT");
  }
  const finalRewriteMiss = rewriteMiss(best.plan);
  if (finalRewriteMiss) {
    const lead = desk.sourceScript ? "这次没有按贴来的脚本改写：" : "这次只展示的全程文案不合格：";
    fail(lead + finalRewriteMiss + "。这次没有保存，请再点一次生成。", "BAD_OUTPUT");
  }
  const finalCopyMiss = copyMiss(best.plan);
  if (finalCopyMiss) {
    fail("这次没有生成成功，这次没有保存，请再点一次生成。", "BAD_OUTPUT");
  }
  const finalCoverMiss = posterMiss(best.plan);
  if (finalCoverMiss) {
    fail("这次封面没有写完：" + finalCoverMiss + "。这次没有保存，请再点一次生成。", "BAD_OUTPUT");
  }
  const finalComplianceMiss = complianceMiss(best.plan);
  if (finalComplianceMiss) {
    fail("这次碰到合规红线：" + finalComplianceMiss + "。这次没有保存，请再点一次生成。", "BAD_OUTPUT");
  }
  if (voice && budget?.mode === "duration" && best.plan.voice && best.plan.voice.fit !== "ok" && !wantsDirectSourceScript(desk)) {
    const seconds = best.plan.voice.seconds;
    fail(
      "这次配音秒数不对：估计朗读约 " + seconds + " 秒，" + budget.sec + " 秒的片子要落在 " + budget.minSec + " 到 " + budget.maxSec + " 秒。这次没有保存，请再点一次生成。",
      "BAD_OUTPUT"
    );
  }
  if (voice && budget?.requested && best.plan.voice && best.plan.voice.fit !== "ok") {
    fail(
      "这次配音字数不对：现在 " + best.plan.voice.chars + " 个字，要落在 " + budget.min + " 到 " + budget.max + "。这次没有保存，请再点一次生成。",
      "BAD_OUTPUT"
    );
  }
  plan = best.plan;
  raw = best.raw;
  await separatePublishFromCover({ complete, desk, plan, messages });
  const citationsRaw = Array.isArray(plan.citationsRaw) ? plan.citationsRaw : parseCitationsRaw(raw);
  const citations = Array.isArray(input.knowledgeCards)
    ? resolveCitations(plan.citations, input.knowledgeCards)
    : plan.citations;
  const outputText = [plan.voice?.text, plan.cover?.line, ...(plan.beats || []).map((beat) => `${beat.visual || ""} ${beat.spoken || ""}`)].filter(Boolean).join("\n");
  const planIntents = buildQueryPlan({
    extraPrompt: desk.extraPrompt,
    visibleFacts: desk.visibleFacts,
    name: desk.name,
    sellingPoint: desk.sellingPoint,
    sourceScript: desk.sourceScript,
  }).intents;
  const use = evaluateKnowledgeUse({
    output: outputText,
    cards: input.knowledgeCards || [],
    intents: planIntents,
  });
  const injectedIds = (input.knowledgeCards || []).map((card) => card.id);
  const resolveCited = (items) => items
    .filter((item) => item.source === "knowledge")
    .map((item) => {
      const key = String(item.id || item.title || "").trim();
      const card = (input.knowledgeCards || []).find((entry) => entry.id === key || entry.title === key);
      return card?.id || key;
    });
  const citationAudit = auditCitations({
    retrieved: input.knowledgeTrace?.retrieved || injectedIds,
    selected: input.knowledgeTrace?.selected || injectedIds,
    injected: injectedIds,
    citedRaw: resolveCited(citationsRaw),
    cited: resolveCited(citations),
    used: use.used,
    unknown: use.unknown,
  });
  const restatement = detectRestatement({
    generated: outputText,
    exemplars: Array.isArray(input.exemplarScripts) && input.exemplarScripts.length
      ? input.exemplarScripts
      : (desk.libraryScripts || []).map((item) => item.script),
    entities: [desk.name, desk.sellingPoint].filter(Boolean),
  });
  return { ...plan, citations, citationsRaw, citationAudit, knowledgeUse: use, restatement, form: desk.form, raw: String(raw || "").trim() };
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
  const cited = !voice && citations ? `\n\n引用\n${citations}` : "";
  const cover = voice
    ? ""
    : `\n\n全程文案\n${plan?.cover?.line || ""}\n${plan?.cover?.reason || ""}`;
  const poster = plan?.cover?.hook || plan?.cover?.shot
    ? `\n\n封面\n大字：${plan?.cover?.hook || ""}\n画面：${plan?.cover?.shot || ""}`
    : "";
  const notes = voice ? "" : `\n\n合规\n${compliance}`;
  const publish = [plan?.postTitle, plan?.brief, plan?.topics].some(Boolean)
    ? `\n\n发布\n标题：${plan?.postTitle || ""}\n简介：${plan?.brief || ""}\n话题：${displayTopics(plan?.topics)}`
    : "";
  return `${voice ? "画面和配音" : "画面"}\n${beats}${spoken}${cover}${poster}${publish}${notes}${cited}`.trim();
}

export function voiceFitParts(voice) {
  if (!voice?.budget) return [];
  if (voice.budget.relative) {
    const gap = voice.fit === "short" ? "，偏短。" : voice.fit === "long" ? "，偏长。" : "。";
    const rel = voice.budget.relative;
    return [{ text: `${voice.chars} 个字。这次要求在原来 ${rel.base} 个字的基础上${rel.delta > 0 ? `加 ${rel.delta}` : `减 ${-rel.delta}`} 个字，按 ${voice.budget.min} 到 ${voice.budget.max} 个字算${gap}` }];
  }
  if (voice.budget.requested) {
    const gap = voice.fit === "short" ? "，偏短。" : voice.fit === "long" ? "，偏长。" : "。";
    return [{ text: `${voice.chars} 个字。这次要求 ${voice.budget.target} 个字，按 ${voice.budget.min} 到 ${voice.budget.max} 个字算${gap}` }];
  }
  // 没指定字数时按时长判断。旧方案存的是按字数的区间，这里按同一套估时重新算，显示和现在的判断一致。
  const budget = voice.budget.mode === "duration" ? voice.budget : voiceDurationBudget(voice.budget.sec);
  if (!budget) return [];
  const seconds = round1(estimateVoiceSeconds(voice.text));
  const fit = seconds < budget.minSec ? "short" : seconds > budget.maxSec ? "long" : "ok";
  const gap = fit === "short" ? "，偏短。" : fit === "long" ? "，偏长。" : "，合适。";
  const large = Math.abs(seconds - budget.sec) >= VOICE_GAP_WARN_SEC;
  return [
    { text: `${voice.chars} 个字，估计朗读约 ` },
    { text: `${seconds} 秒。${budget.sec} 秒的片子`, warn: large },
    { text: `，估计 ${budget.minSec} 到 ${budget.maxSec} 秒算合适${gap}估算时按读出来的音节算，逗号、句号、「！」、「～」都另加停顿或拖音，所以合适的字数会随稿子变化。` },
  ];
}

export function voiceFitText(voice) {
  return voiceFitParts(voice).map((part) => part.text).join("");
}

function voiceFitHtml(voice) {
  return voiceFitParts(voice).map((part) => {
    const text = escapeHtml(part.text);
    return part.warn ? `<strong class="fit-gap" style="color:#e84026;font-weight:600">${text}</strong>` : text;
  }).join("");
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
  if (plan && plan.published === true) {
    snap.published = true;
    if (plan.publishedAt) snap.publishedAt = String(plan.publishedAt);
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
 * 同一条产品 id 不变。旧的当前版带着自己的已发布标记进历史，新生成的这一版先不当成已发布。
 */
export function applyDeskPlanRegeneration(plan, nextFields = {}, at = new Date().toISOString()) {
  if (!plan || typeof plan !== "object") {
    return { ...(nextFields && typeof nextFields === "object" ? nextFields : {}), savedAt: at, versions: [], published: false };
  }
  const archived = archiveCurrentDeskPlanVersion(plan, at);
  const next = {
    ...archived,
    ...(nextFields && typeof nextFields === "object" ? nextFields : {}),
    id: plan.id,
    savedAt: at,
    versions: archived.versions,
    formerIds: Array.isArray(plan.formerIds) ? plan.formerIds.slice() : [],
  };
  next.published = false;
  delete next.publishedAt;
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
  if (found.published === true) {
    next.published = true;
    next.publishedAt = found.publishedAt || found.savedAt || at;
  } else {
    next.published = false;
    delete next.publishedAt;
  }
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

/** 删掉当前这一版。还有更早的版本时，最近的那一版变成当前；没有了就整条产品删掉。 */
export function removeCurrentDeskPlanVersion(plan) {
  if (!plan || typeof plan !== "object") return { plan: null, removed: false };
  const versions = deskPlanVersions(plan);
  if (!versions.length) return { plan: null, removed: true };
  const nextSource = versions[0];
  const next = {
    ...plan,
    versions: versions.slice(1),
    savedAt: nextSource.savedAt || plan.savedAt,
  };
  for (const field of DESK_PLAN_VERSION_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(nextSource, field)) next[field] = cloneJson(nextSource[field]);
    else delete next[field];
  }
  if (nextSource.published === true) {
    next.published = true;
    next.publishedAt = nextSource.publishedAt || nextSource.savedAt || next.savedAt;
  } else {
    next.published = false;
    delete next.publishedAt;
  }
  return { plan: next, removed: true };
}

/** 产品名相同就算同一个产品。空名字不合并。 */
export function productNameKey(name) {
  return String(name || "").trim().replace(/\s+/g, " ");
}

function generationKey(item) {
  const voice = item?.voice && item.voice.text ? item.voice.text : "";
  const cover = item?.cover && item.cover.line ? item.cover.line : "";
  return [item?.savedAt || "", voice, cover, JSON.stringify(item?.beats || [])].join("\n");
}

function generationFromVersion(version) {
  const snap = cloneJson(version) || {};
  if (!snap.id) snap.id = newVersionId();
  return snap;
}

/**
 * 同一个用户里，产品名相同的生成收成一条。
 * 最新的一版放在当前，其余放进版本列表。各版自己的已发布标记保留。
 * 再跑一次不会把同一版复制两份。
 */
export function mergeDeskPlansByProduct(plans) {
  const list = (Array.isArray(plans) ? plans : []).filter((item) => item && typeof item === "object");
  const groups = new Map();
  const order = [];
  for (const plan of list) {
    const named = productNameKey(plan.name);
    const key = named || "\0" + String(plan.id ?? "");
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key).push(plan);
  }
  return order.map((key) => combineProductPlans(groups.get(key)));
}

function combineProductPlans(group) {
  const generations = [];
  const seen = new Set();
  for (const plan of group) {
    const current = snapshotDeskPlanVersion(plan);
    const currentKey = generationKey(current);
    if (!seen.has(currentKey)) {
      seen.add(currentKey);
      generations.push(current);
    }
    for (const version of deskPlanVersions(plan)) {
      const snap = generationFromVersion(version);
      const versionKey = generationKey(snap);
      if (seen.has(versionKey)) continue;
      seen.add(versionKey);
      generations.push(snap);
    }
  }
  generations.sort((a, b) => String(b.savedAt || "").localeCompare(String(a.savedAt || "")));
  const newest = generations[0];
  const shell = group
    .slice()
    .sort((a, b) => String(b.savedAt || "").localeCompare(String(a.savedAt || "")))[0];
  const formerIds = [];
  for (const plan of group) {
    if (plan.id != null && String(plan.id) !== String(shell.id)) formerIds.push(plan.id);
    for (const id of Array.isArray(plan.formerIds) ? plan.formerIds : []) {
      if (id != null && String(id) !== String(shell.id)) formerIds.push(id);
    }
  }
  const next = {
    ...shell,
    id: shell.id,
    savedAt: newest?.savedAt || shell.savedAt,
    versions: generations.slice(1),
    formerIds: [...new Set(formerIds.map((id) => String(id)))],
  };
  if (newest) {
    for (const field of DESK_PLAN_VERSION_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(newest, field)) next[field] = newest[field];
      else delete next[field];
    }
  }
  if (newest?.published === true) {
    next.published = true;
    next.publishedAt = newest.publishedAt || newest.savedAt || next.savedAt;
  } else {
    delete next.published;
    delete next.publishedAt;
  }
  return next;
}

/** 按 id，或合并前的旧 id，找到这条产品。 */
export function findDeskPlan(plans, id) {
  const key = String(id ?? "");
  if (!key) return null;
  for (const plan of mergeDeskPlansByProduct(plans)) {
    if (String(plan.id) === key) return plan;
    if ((plan.formerIds || []).some((item) => String(item) === key)) return plan;
  }
  return null;
}

/** 历史列表上显示这条配音估出来要读多少秒。没有配音就不显示。 */
function versionSecondsLabel(version) {
  if (!version || version.form !== "voice" || !version.voice) return "";
  const text = String(version.voice.text || "").trim();
  const seconds = text
    ? round1(estimateVoiceSeconds(text))
    : Number(version.voice.seconds);
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  return seconds + "秒";
}

/** 历史版本列表用的短说明。 */
export function deskPlanVersionLabel(version) {
  if (!version || typeof version !== "object") return "";
  const form = version.form === "voice" ? "口播" : version.form === "show" ? "只展示" : "";
  const seconds = versionSecondsLabel(version);
  const hook = version.cover && version.cover.hook ? String(version.cover.hook) : "";
  const line = hook || (version.cover && version.cover.line ? String(version.cover.line) : "");
  const published = version.published === true ? "已发布" : "";
  return [form, seconds, line, published].filter(Boolean).join(" · ");
}

/** 历史记录最多留这么多条脚本。已发布的不因为超出条数被挤掉。嵌在脚本里的生成历史版本不占用这个条数。 */
export const DESK_PLAN_HISTORY_LIMIT = 30;

/** 旧方案没有 published 字段，一律当作未发布。 */
export function isDeskPlanPublished(plan) {
  return Boolean(plan && typeof plan === 'object' && plan.published === true);
}

function publishedOpenTime(item) {
  const saved = Date.parse(item?.savedAt || "");
  if (Number.isFinite(saved)) return saved;
  const published = Date.parse(item?.publishedAt || "");
  return Number.isFinite(published) ? published : 0;
}

/**
 * 从历史记录打开一条产品时，优先看最近生成的已发布版本。
 * 返回空字符串表示看当前这一版；没有已发布版本时也看当前这一版。
 */
export function preferredDeskPlanOpenVersionId(plan) {
  if (!plan || typeof plan !== "object") return "";
  const candidates = [];
  if (plan.published === true) candidates.push({ id: "", savedAt: plan.savedAt, publishedAt: plan.publishedAt });
  for (const version of deskPlanVersions(plan)) {
    if (version.published !== true || !version.id) continue;
    candidates.push({ id: String(version.id), savedAt: version.savedAt, publishedAt: version.publishedAt });
  }
  if (!candidates.length) return "";
  candidates.sort((a, b) => publishedOpenTime(b) - publishedOpenTime(a));
  return candidates[0].id;
}

function publishedVersionKey(planId, versionId) {
  return String(planId) + ":" + String(versionId);
}

/**
 * 一条产品做发布后分析时默认用哪一版：最近生成的已发布版本。
 * 返回值对应 publishedDeskPlans 里的 id；一版都没发布时返回空字符串。
 */
export function deskPlanReviewTargetId(plan) {
  if (!plan || typeof plan !== "object" || plan.id == null || plan.id === "") return "";
  const versionId = preferredDeskPlanOpenVersionId(plan);
  if (versionId) return publishedVersionKey(plan.id, versionId);
  return isDeskPlanPublished(plan) ? String(plan.id) : "";
}

/** 带着产品 id 进发布后分析时，换成这个产品已发布的那一版。已经指定某一版或找不到时原样返回。 */
export function resolveDeskPlanReviewId(plans, id) {
  const key = String(id ?? "");
  if (!key) return "";
  return deskPlanReviewTargetId(findDeskPlan(plans, key)) || key;
}

function reviewScriptOf(item) {
  return String(item?.voice?.text || (item?.beats || []).map((beat) => beat?.spoken || beat?.caption || "").join("")).trim().slice(0, 4000);
}

/**
 * 找这一版已有的复盘。
 * 一版在「当前」和「历史」之间挪动后 id 会变，所以再按同一产品、同一份脚本认回旧记录。
 */
export function findDeskPlanReview(reviews, plans, id) {
  const key = String(id ?? "");
  const list = Array.isArray(reviews) ? reviews : [];
  if (!key || !list.length) return null;
  const direct = list.find((item) => item?.planId === key);
  if (direct) return direct;
  const published = publishedDeskPlans(plans);
  const target = published.find((item) => String(item.id) === key);
  if (!target) return null;
  const product = mergeDeskPlansByProduct(plans).find((plan) => key === String(plan.id) || key.startsWith(publishedVersionKey(plan.id, "")));
  if (!product) return null;
  const live = new Set(published.map((item) => String(item.id)));
  const productIds = [String(product.id), ...(product.formerIds || [])];
  const script = reviewScriptOf(target);
  const beats = JSON.stringify(target.beats || []);
  return list.find((item) => {
    const old = String(item?.planId || "");
    if (!old || live.has(old)) return false;
    if (!productIds.some((pid) => old === pid || old.startsWith(publishedVersionKey(pid, "")))) return false;
    if (script) return String(item.script || "") === script;
    return beats !== "[]" && JSON.stringify(item.beats || []) === beats;
  }) || null;
}

/** 之后上传截图时，从这里读已发布的脚本。一个产品里发布了几版，就各算一条。 */
export function publishedDeskPlans(plans) {
  const out = [];
  for (const plan of mergeDeskPlansByProduct(plans)) {
    if (isDeskPlanPublished(plan)) out.push(plan);
    for (const version of deskPlanVersions(plan)) {
      if (version.published !== true) continue;
      out.push({
        ...deskPlanVersionAsPlan(plan, version),
        id: publishedVersionKey(plan.id, version.id),
        name: plan.name,
        published: true,
        publishedAt: version.publishedAt || version.savedAt || "",
      });
    }
  }
  return out;
}

function refreshEditedVoice(target, text) {
  const prev = target?.voice && typeof target.voice === "object" ? target.voice : {};
  const chars = countVoiceChars(text);
  const budget = prev.budget?.requested || prev.budget?.relative
    ? prev.budget
    : prev.budget?.mode === "duration"
      ? prev.budget
      : voiceDurationBudget(target?.durationSec) || prev.budget || null;
  const voice = { ...prev, text, chars };
  if (budget) applyVoiceBudget({ voice }, budget);
  else {
    voice.fit = prev.fit || "ok";
    delete voice.seconds;
  }
  return voice;
}

function applyCopyEdit(target, text) {
  const nextText = String(text || "").trim();
  if (target?.form === "voice") {
    const voiceText = nextText.slice(0, 1200);
    return {
      ...target,
      voice: refreshEditedVoice(target, voiceText),
    };
  }
  const line = nextText.slice(0, 500);
  return {
    ...target,
    cover: { ...(target.cover && typeof target.cover === "object" ? target.cover : {}), line, chars: hanCount(line) },
  };
}

function applyCoverPosterEdit(target, fields) {
  const hook = String(fields?.hook || "").trim().slice(0, 40);
  const shot = String(fields?.shot || "").trim().slice(0, 300);
  if (!hook || !shot) return null;
  return {
    ...target,
    cover: {
      ...(target.cover && typeof target.cover === "object" ? target.cover : {}),
      hook,
      shot,
    },
  };
}

/** 手动改产品标题。当前版和历史版一起改，不重新生成，也不另存一版。 */
export function renameDeskPlan(plans, planId, name) {
  const nextName = String(name || "").trim().replace(/\s+/g, " ").slice(0, 40);
  const list = mergeDeskPlansByProduct(plans);
  if (!nextName) return { plans: list, found: false, error: "产品名不能空" };
  const current = findDeskPlan(list, planId);
  if (!current) return { plans: list, found: false, error: "这条脚本已经不在历史记录里" };
  const clash = list.find((item) => String(item.id) !== String(current.id) && productNameKey(item.name) === productNameKey(nextName));
  if (clash) return { plans: list, found: false, error: "已经有同名产品" };
  return {
    found: true,
    plans: list.map((item) => {
      if (String(item.id) !== String(current.id)) return item;
      return {
        ...item,
        name: nextName,
        versions: Array.isArray(item.versions) ? item.versions.map((version) => ({ ...version, name: nextName })) : item.versions,
      };
    }),
  };
}

/** 在正在看的这一版上直接改封面大字和画面，不重新生成，也不另存一版。 */
export function reviseDeskPlanCover(plan, versionId, fields) {
  if (!plan || typeof plan !== "object") return { plan, found: false };
  const key = String(versionId ?? "");
  if (!key) {
    const next = applyCoverPosterEdit(plan, fields);
    return next ? { plan: next, found: true } : { plan, found: false };
  }
  const versions = deskPlanVersions(plan);
  if (!versions.some((item) => String(item.id) === key)) return { plan, found: false };
  let found = false;
  const nextVersions = versions.map((item) => {
    if (String(item.id) !== key) return item;
    const next = applyCoverPosterEdit(item, fields);
    if (!next) return item;
    found = true;
    return next;
  });
  return found ? { plan: { ...plan, versions: nextVersions }, found: true } : { plan, found: false };
}

/**
 * 单独重新生成封面或发布信息后，直接写回正在看的这一版，不另存一版。
 * 这一版的时间、已发布标记和其他内容都保留。
 * savedAt 是开始生成时当前版的时间：生成期间当前版被挤进历史，就跟着写到那一版。
 */
export function applyDeskPartRegeneration(plan, { versionId = "", savedAt = "", kind, result } = {}) {
  if (!plan || typeof plan !== "object") return { plan, found: false };
  let apply;
  if (kind === "cover") {
    const poster = result?.cover;
    if (!applyCoverPosterEdit({}, poster)) return { plan, found: false };
    apply = (target) => {
      const next = applyCoverPosterEdit(target, poster);
      return { ...next, cover: { ...next.cover, hookReason: String(poster.hookReason || "").trim() } };
    };
  } else if (kind === "publish") {
    if (publishMiss(result)) return { plan, found: false };
    apply = (target) => ({ ...target, ...publishFieldsAfterRegeneration(result, target) });
  } else {
    return { plan, found: false };
  }
  const versions = deskPlanVersions(plan);
  let key = String(versionId ?? "");
  if (!key && savedAt && plan.savedAt && String(plan.savedAt) !== String(savedAt)) {
    const moved = versions.find((item) => String(item.savedAt || "") === String(savedAt));
    if (!moved) return { plan, found: false };
    key = String(moved.id);
  }
  if (!key) return { plan: apply(plan), found: true };
  if (!versions.some((item) => String(item.id) === key)) return { plan, found: false };
  return {
    plan: { ...plan, versions: versions.map((item) => (String(item.id) === key ? apply(item) : item)) },
    found: true,
  };
}

/** 在正在看的这一版上直接改文案并保存，不重新生成，也不另存一版。 */
export function reviseDeskPlanCopy(plan, versionId, text) {
  if (!plan || typeof plan !== "object") return { plan, found: false };
  const nextText = String(text || "").trim();
  if (!nextText) return { plan, found: false };
  const key = String(versionId ?? "");
  if (!key) return { plan: applyCopyEdit(plan, nextText), found: true };
  const versions = deskPlanVersions(plan);
  if (!versions.some((item) => String(item.id) === key)) return { plan, found: false };
  return {
    plan: {
      ...plan,
      versions: versions.map((item) => (String(item.id) === key ? applyCopyEdit(item, nextText) : item)),
    },
    found: true,
  };
}

/** 标当前这一版，或某一条历史版本为已发布。互不影响。 */
export function setDeskPlanVersionPublished(plans, planId, versionId, published, at = new Date().toISOString()) {
  const list = mergeDeskPlansByProduct(plans);
  const key = String(planId ?? "");
  const versionKey = String(versionId ?? "");
  let found = false;
  const next = list.map((item) => {
    if (!item || String(item.id) !== key && !(item.formerIds || []).some((id) => String(id) === key)) return item;
    if (!versionKey) {
      found = true;
      if (published) return { ...item, published: true, publishedAt: item.publishedAt || at };
      const copy = { ...item, published: false };
      delete copy.publishedAt;
      return copy;
    }
    const versions = deskPlanVersions(item);
    if (!versions.some((version) => String(version.id) === versionKey)) return item;
    found = true;
    return {
      ...item,
      versions: versions.map((version) => {
        if (String(version.id) !== versionKey) return version;
        if (published) return { ...version, published: true, publishedAt: version.publishedAt || at };
        const copy = { ...version, published: false };
        delete copy.publishedAt;
        return copy;
      }),
    };
  });
  return { plans: next, found };
}

/** 把一条方案标成已发布，或取消已发布。不改动方案的其他内容，也不改原数组。 */
export function setDeskPlanPublished(plans, id, published, at = new Date().toISOString()) {
  return setDeskPlanVersionPublished(plans, id, "", published, at);
}

function productKeepsHistory(plan) {
  if (isDeskPlanPublished(plan)) return true;
  return deskPlanVersions(plan).some((version) => version && version.published === true);
}

/** 只留最新的 limit 条产品。当前版或任一历史版本已发布的，即使更早也保留。 */
export function trimDeskPlans(plans, limit = DESK_PLAN_HISTORY_LIMIT) {
  const list = mergeDeskPlansByProduct(plans);
  return list.filter((item, index) => index < limit || productKeepsHistory(item));
}

export function renderDeskPlanHtml(plan) {
  const voice = plan?.form === "voice";
  const rows = (plan?.beats || [])
    .map((beat) =>
      voice
        ? `<tr><td>${escapeHtml(beat.time)}</td><td>${escapeHtml(beat.visual)}</td><td><b>${voiceMarkupHtml(beat.spoken)}</b></td></tr>`
        : `<tr><td>${escapeHtml(beat.time)}</td><td>${escapeHtml(beat.visual)}</td></tr>`
    )
    .join("");
  const head = voice ? "<th>时间</th><th>画面</th><th>配音</th>" : "<th>时间</th><th>画面</th>";
  const spoken = voice
    ? `<h3>配音</h3><p class="desk-cover">${voiceMarkupHtml(plan?.voice?.text || "")}</p><p class="hint">${voiceFitHtml(plan?.voice)}</p>`
    : "";
  const notes = (plan?.compliance || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  const citations = (plan?.citations || []).map((item) => `<li>${escapeHtml(citationLabel(item))}</li>`).join("");
  const cited = !voice && citations ? `<h3>引用</h3><ul>${citations}</ul>` : "";
  const cover = voice
    ? ""
    : `<h3>全程文案</h3><p class="desk-cover">${escapeHtml(plan?.cover?.line || "")}</p>`;
  const poster = plan?.cover?.hook || plan?.cover?.shot
    ? `<h3>封面</h3><p class="desk-cover">${escapeHtml(plan?.cover?.hook || "")}</p><p>${escapeHtml(plan?.cover?.shot || "")}</p>`
    : "";
  const compliance = voice ? "" : `<h3>合规</h3><ul>${notes}</ul>`;
  return `<section class="desk-plan">
    <h3>${voice ? "画面和配音" : "画面"}</h3>
    <table class="desk-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
    ${spoken}
    ${poster}
    ${cover}
    ${plan?.postTitle || plan?.brief || plan?.topics ? `<h3>发布</h3><p>标题：${escapeHtml(plan?.postTitle || "")}</p><p>简介：${escapeHtml(plan?.brief || "")}</p><p>话题：${escapeHtml(displayTopics(plan?.topics))}</p>` : ""}
    ${compliance}
    ${cited}
  </section>`;
}
