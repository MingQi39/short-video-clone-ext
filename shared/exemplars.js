/**
 * 用户认定的优秀口播。原文留在快照里，生成时只带收出来的写法。
 */

import { scriptFromCaptionFile } from "./experience.js";

export const EXEMPLAR_LIMIT = 50;

const CATEGORIES = ["零食", "饮品"];

function fail(message, code = "BAD_INPUT") {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `ex_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function scriptKey(script) {
  return String(script || "").replace(/\s+/g, "");
}

function categoryOf(value) {
  const track = String(value || "").trim();
  return CATEGORIES.includes(track) ? track : "";
}

export function cleanCaptionBatch(files) {
  const items = [];
  const skipped = [];
  for (const file of Array.isArray(files) ? files : []) {
    const title = String(file?.name || "")
      .replace(/\.[^.]+$/, "")
      .trim()
      .slice(0, 40) || "未命名";
    const script = scriptFromCaptionFile(file?.text).slice(0, 2000);
    if (script.length < 8) {
      skipped.push(title);
      continue;
    }
    items.push({ title, script });
  }
  return { items, skipped };
}

/** 新的放前面。同一品类里同一段口播只留一条。超过 50 条时丢掉最旧的。 */
export function mergeExemplars(existing, incoming, { category } = {}) {
  const track = categoryOf(category);
  if (!track) fail("品类只能是零食或饮品");
  const now = new Date().toISOString();
  const fresh = [];
  const incomingSeen = new Set();
  for (const item of Array.isArray(incoming) ? incoming : []) {
    const script = String(item?.script || "").trim().slice(0, 2000);
    if (script.length < 8) continue;
    const key = scriptKey(script);
    if (incomingSeen.has(key)) continue;
    incomingSeen.add(key);
    fresh.push({
      id: String(item?.id || newId()),
      category: track,
      title: String(item?.title || "未命名").trim().slice(0, 40) || "未命名",
      script,
      createdAt: item?.createdAt || now,
    });
  }
  const seen = new Set(fresh.map((item) => `${item.category}\n${scriptKey(item.script)}`));
  const kept = [];
  for (const item of Array.isArray(existing) ? existing : []) {
    const script = String(item?.script || "").trim();
    const id = String(item?.id || "").trim();
    const itemCategory = categoryOf(item?.category);
    if (!id || script.length < 8 || !itemCategory) continue;
    const key = `${itemCategory}\n${scriptKey(script)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({
      id,
      category: itemCategory,
      title: String(item.title || "未命名").trim().slice(0, 40) || "未命名",
      script: script.slice(0, 2000),
      createdAt: item.createdAt || now,
    });
  }
  return [...fresh, ...kept].slice(0, EXEMPLAR_LIMIT);
}

export function exemplarsIn(list, category) {
  const track = categoryOf(category);
  return (Array.isArray(list) ? list : []).filter((item) => item && item.category === track);
}

/** 同一批口播得到同一个指纹，顺序无关。库有增删才会变。 */
export function libraryFingerprint(list, category) {
  const keys = exemplarsIn(list, category)
    .map((item) => scriptKey(item.script))
    .filter(Boolean)
    .sort();
  let hash = 2166136261;
  const text = keys.join("\n");
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${keys.length}:${(hash >>> 0).toString(16)}`;
}

/**
 * 生成口播前决定要不要重收写法。
 * 库没变就沿用上次的写法；变了才重新总结；这个品类空了就把旧写法清掉。
 */
export function voiceStylePlan({ form, category, exemplars, voiceStyles } = {}) {
  if (form !== "voice") return { action: "keep" };
  const track = categoryOf(category);
  if (!track) return { action: "keep" };
  const scripts = exemplarsIn(exemplars, track).map((item) => item.script);
  const fingerprint = libraryFingerprint(exemplars, track);
  const card = voiceStyles && typeof voiceStyles === "object" ? voiceStyles[track] : null;
  if (!scripts.length) return card?.text ? { action: "clear", category: track } : { action: "keep" };
  if (card?.text && card.fingerprint === fingerprint) return { action: "keep" };
  return { action: "distill", category: track, scripts, fingerprint };
}

export function buildVoiceStyleMessages({ category, scripts } = {}) {
  const track = categoryOf(category);
  if (!track) fail("品类只能是零食或饮品");
  const lines = (Array.isArray(scripts) ? scripts : [])
    .map((item) => String(item || "").trim().slice(0, 500))
    .filter((item) => item.length >= 8)
    .slice(0, EXEMPLAR_LIMIT);
  if (!lines.length) fail("还没有可以收成写法的脚本");
  const body = lines.map((item, index) => `${index + 1}. ${item}`).join("\n\n");
  return [
    {
      role: "system",
      content:
        "你在归纳桌拍口播的写法。只写换一个产品还能用的做法。不要留下品牌、价格、销量、人名和原句。不要收成一套固定台词。只按指定格式输出。",
    },
    {
      role: "user",
      content: `品类：${track}
这些是这个人认定的好口播，共 ${lines.length} 条：

${body}

收成一条写法，给以后生成新脚本用。
- 骨架：这些口播共同在做的事，按说话顺序，4 行以内。写做什么，不写原话。
- 开头：4 种不同的起法。每种一行，先写这一下在干什么，再给一个很短的说法示意。四种要明显不一样。
- 收尾：3 种不同的收法，同样写。
- 别再重复：这些口播里反复出现、下次不要再原样说的说法。一行一个，最多 6 个。没有就写：没有固定原话。
不要摘抄整句，也不要写成唯一模板。

小标题必须是：
骨架：
开头：
收尾：
别再重复：`,
    },
  ];
}

export function parseVoiceStyle(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n").trim();
  if (!/骨架/.test(text) || !/开头/.test(text) || !/收尾/.test(text)) {
    fail("这次没收成写法，再试一次", "BAD_OUTPUT");
  }
  return text.slice(0, 1200);
}

export function voiceStyleText(styles, category) {
  const card = styles && typeof styles === "object" ? styles[categoryOf(category)] : null;
  return String(card?.text || "").trim();
}

/** 口播生成时带上。只展示的片子不带。原文不放进提示词。 */
export function voiceStyleBlock({ styles, category, form } = {}) {
  if (form !== "voice") return "";
  const text = voiceStyleText(styles, category);
  if (!text) return "";
  return `### 优秀口播写法\n${text}\n按骨架写。开头和收尾从上面几种里换着用，不要每次都用同一种。不要复述原话，也不要写进品牌和价格。`;
}
