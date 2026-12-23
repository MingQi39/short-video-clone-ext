/**
 * 用户认定的优秀口播。原文留在快照里，生成时从本品类里随机抽一条来模仿改写。
 * 可选带上发布用的标题、简介、话题；没有就留空，不要猜。
 */

import { scriptFromCaptionFile } from "./experience.js";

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


/** 展示话题时每个话题前面带上 #。已经有的 # 不重复加。空的仍显示空。 */
export function displayTopics(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const parts = text
    .split(/[\s,，、]+/)
    .flatMap((part) => part.split(/(?=#)/))
    .map((part) => part.replace(/^[#＃]+/, "").trim())
    .filter(Boolean);
  return parts.map((part) => `#${part}`).join(" ");
}

/** 发布标题、简介、话题。都可选，空就丢掉，不要猜。 */
export function normalizePublishMeta(input = {}) {
  const postTitle = String(input.postTitle ?? input.publishTitle ?? "").trim().slice(0, 80);
  const brief = String(input.brief ?? "").trim().slice(0, 500);
  const topics = String(input.topics ?? "").trim().slice(0, 200);
  return {
    ...(postTitle ? { postTitle } : {}),
    ...(brief ? { brief } : {}),
    ...(topics ? { topics } : {}),
  };
}

function withPublishMeta(item, meta) {
  const next = { ...item };
  for (const key of ["postTitle", "brief", "topics"]) {
    if (Object.prototype.hasOwnProperty.call(meta, key)) next[key] = meta[key];
    else delete next[key];
  }
  return next;
}

function metaKey(item) {
  const meta = normalizePublishMeta(item || {});
  return [meta.postTitle || "", meta.brief || "", meta.topics || ""].join("\n");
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
    items.push({
      title,
      script,
      ...normalizePublishMeta(file || {}),
    });
  }
  return { items, skipped };
}

/** 新的放前面。同一品类里同一段口播只留一条。不限制条数，上传多少条就留多少条。 */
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
    const meta = normalizePublishMeta(item || {});
    fresh.push({
      id: String(item?.id || newId()),
      category: track,
      title: String(item?.title || "未命名").trim().slice(0, 40) || "未命名",
      script,
      createdAt: item?.createdAt || now,
      ...meta,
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
    const meta = normalizePublishMeta(item || {});
    kept.push({
      id,
      category: itemCategory,
      title: String(item.title || "未命名").trim().slice(0, 40) || "未命名",
      script: script.slice(0, 2000),
      createdAt: item.createdAt || now,
      ...meta,
    });
  }
  return [...fresh, ...kept];
}

/** 给库里已有条目补上或改标题、简介、话题。传空字符串就清掉这一项。 */
export function updateExemplarPublishMeta(list, id, patch = {}) {
  const target = String(id || "").trim();
  if (!target) return { list: Array.isArray(list) ? list : [], found: false };
  let found = false;
  const next = (Array.isArray(list) ? list : []).map((item) => {
    if (!item || item.id !== target) return item;
    found = true;
    const meta = normalizePublishMeta({
      postTitle: Object.prototype.hasOwnProperty.call(patch, "postTitle")
        ? patch.postTitle
        : item.postTitle,
      brief: Object.prototype.hasOwnProperty.call(patch, "brief") ? patch.brief : item.brief,
      topics: Object.prototype.hasOwnProperty.call(patch, "topics") ? patch.topics : item.topics,
    });
    return withPublishMeta(
      {
        ...item,
        title: Object.prototype.hasOwnProperty.call(patch, "title")
          ? String(patch.title || "未命名").trim().slice(0, 40) || "未命名"
          : item.title,
      },
      meta
    );
  });
  return { list: next, found };
}

export function exemplarsIn(list, category) {
  const track = categoryOf(category);
  return (Array.isArray(list) ? list : []).filter((item) => item && item.category === track);
}

/** 生成用的脚本：对象或纯文本都可以。没写品类时，算进当前品类。 */
export function libraryScripts(list, category) {
  const track = categoryOf(category);
  const out = [];
  for (const [index, item] of (Array.isArray(list) ? list : []).entries()) {
    if (typeof item === "string") {
      const script = item.trim().slice(0, 2000);
      if (script.length >= 8) out.push({ id: `script-${index}`, category: track, title: "未命名", script });
      continue;
    }
    const script = String(item?.script || "").trim().slice(0, 2000);
    if (script.length < 8) continue;
    const itemCategory = categoryOf(item?.category);
    if (track && itemCategory && itemCategory !== track) continue;
    out.push({
      id: String(item?.id || `script-${index}`),
      category: itemCategory || track,
      title: String(item?.title || "未命名").trim().slice(0, 40) || "未命名",
      script,
      ...normalizePublishMeta(item || {}),
    });
  }
  return out;
}

/** 从本品类脚本库里随机抽一条。库是空的就返回空。 */
export function pickLibraryScript({ exemplars, category, random = Math.random } = {}) {
  const pool = libraryScripts(exemplars, category);
  if (!pool.length) return null;
  const roll = typeof random === "function" ? Number(random()) : Math.random();
  const unit = Number.isFinite(roll) ? Math.min(0.999999, Math.max(0, roll)) : 0;
  return pool[Math.floor(unit * pool.length)];
}

/** 同一批口播得到同一个指纹；标题、简介、话题变了也会变。顺序无关。 */
export function libraryFingerprint(list, category) {
  const keys = exemplarsIn(list, category)
    .map((item) => `${scriptKey(item.script)}\n${metaKey(item)}`)
    .filter((item) => item.replace(/\n/g, "").length)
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
  // 口播+展示和只展示都用这份总结；没写成片形式时按只展示。
  const mode = String(form || "show").trim();
  if (mode !== "voice" && mode !== "show") return { action: "keep" };
  const track = categoryOf(category);
  if (!track) return { action: "keep" };
  const entries = exemplarsIn(exemplars, track);
  const scripts = entries.map((item) => item.script);
  const fingerprint = libraryFingerprint(exemplars, track);
  const card = voiceStyles && typeof voiceStyles === "object" ? voiceStyles[track] : null;
  if (!scripts.length) return card?.text ? { action: "clear", category: track } : { action: "keep" };
  if (card?.text && card.fingerprint === fingerprint) return { action: "keep" };
  return { action: "distill", category: track, scripts, entries, fingerprint };
}

function formatExemplarEntry(item, index) {
  if (typeof item === "string") {
    const script = String(item || "").trim().slice(0, 500);
    return script.length >= 8 ? `${index + 1}. ${script}` : "";
  }
  const script = String(item?.script || "").trim().slice(0, 500);
  if (script.length < 8) return "";
  const meta = normalizePublishMeta(item || {});
  const bits = [`口播：${script}`];
  if (meta.postTitle) bits.push(`标题：${meta.postTitle}`);
  if (meta.brief) bits.push(`简介：${meta.brief}`);
  if (meta.topics) bits.push(`话题：${meta.topics}`);
  return `${index + 1}. ${bits.join("\n")}`;
}

export function buildVoiceStyleMessages({ category, scripts, entries } = {}) {
  const track = categoryOf(category);
  if (!track) fail("品类只能是零食或饮品");
  const source = Array.isArray(entries) && entries.length ? entries : scripts;
  const lines = (Array.isArray(source) ? source : [])
    .map((item, index) => formatExemplarEntry(item, index))
    .filter(Boolean);
  if (!lines.length) fail("还没有可以收成写法的脚本");
  const hasMeta = (Array.isArray(entries) ? entries : []).some((item) => {
    const meta = normalizePublishMeta(item || {});
    return Boolean(meta.postTitle || meta.brief || meta.topics);
  });
  const body = lines.join("\n\n");
  const publishHint = hasMeta
    ? `
- 发布：如果上面带了标题、简介、话题，再收一段「发布」写法，写这三项各自怎么写才顺口。没有带的就不要编。`
    : "";
  const publishSection = hasMeta
    ? `
发布：`
    : "";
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
- 别再重复：这些口播里反复出现、下次不要再原样说的说法。一行一个，最多 6 个。没有就写：没有固定原话。${publishHint}
不要摘抄整句，也不要写成唯一模板。

小标题必须是：
骨架：
开头：
收尾：
别再重复：${publishSection}`,
    },
  ];
}

export const STYLE_BATCH = 16;

export function chunkStyleEntries(entries, size = STYLE_BATCH) {
  const list = Array.isArray(entries) ? entries : [];
  const step = Math.max(1, size);
  const chunks = [];
  for (let i = 0; i < list.length; i += step) chunks.push(list.slice(i, i + step));
  return chunks;
}

/** 多批写法再收成一条。每批已经是归纳结果，不再当原文截短。 */
export function buildVoiceStyleMergeMessages({ category, summaries } = {}) {
  const track = categoryOf(category);
  if (!track) fail("品类只能是零食或饮品");
  const parts = (Array.isArray(summaries) ? summaries : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean);
  if (!parts.length) fail("还没有可以收成写法的脚本");
  const body = parts.map((item, index) => `第 ${index + 1} 批：\n${item}`).join("\n\n");
  const hasPublish = parts.some((item) => /(?:^|\n)发布：/.test(item));
  const publishHint = hasPublish
    ? `
- 发布：如果上面带了发布写法，合并成一段「发布」，写标题、简介、话题各自怎么写才顺口。没有带的就不要编。`
    : "";
  const publishSection = hasPublish ? `
发布：` : "";
  return [
    {
      role: "system",
      content:
        "你在合并已经归纳好的桌拍口播写法。只保留换一个产品还能用的做法。不要留下品牌、价格、销量、人名和原句。不要收成一套固定台词。只按指定格式输出。",
    },
    {
      role: "user",
      content: `品类：${track}
下面是分批收出来的写法，共 ${parts.length} 批。每一批都来自这个人认定的好口播，合并时都要照顾到，不要只留其中一批。

${body}

合并成一条写法，给以后生成新脚本用。
- 骨架：这些写法共同在做的事，按说话顺序，4 行以内。写做什么，不写原话。
- 开头：4 种不同的起法。每种一行，先写这一下在干什么，再给一个很短的说法示意。四种要明显不一样。
- 收尾：3 种不同的收法，同样写。
- 别再重复：反复出现、下次不要再原样说的说法。一行一个，最多 6 个。没有就写：没有固定原话。${publishHint}
不要摘抄整句，也不要写成唯一模板。

小标题必须是：
骨架：
开头：
收尾：
别再重复：${publishSection}`,
    },
  ];
}

export function parseVoiceStyle(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n").trim();
  if (!/骨架/.test(text) || !/开头/.test(text) || !/收尾/.test(text)) {
    fail("这次没收成写法，再试一次", "BAD_OUTPUT");
  }
  return text.slice(0, 1600);
}

export function voiceStyleText(styles, category) {
  const card = styles && typeof styles === "object" ? styles[categoryOf(category)] : null;
  return String(card?.text || "").trim();
}

/** 旧的写法总结。生成已经改成直接模仿脚本库原文，这段不再塞进生成提示词。 */
export function voiceStyleBlock({ styles, category, form } = {}) {
  const mode = String(form || "show").trim();
  if (mode !== "voice" && mode !== "show") return "";
  const text = voiceStyleText(styles, category);
  if (!text) return "";
  return `### 优秀口播写法\n${text}\n按骨架写。开头和收尾从上面几种里换着用，不要每次都用同一种。不要复述原话，也不要写进品牌和价格。如果上面有「发布」段，生成标题、简介、话题时一并参考；没有就按常识写，不要硬套。`;
}

/** 把抽中的脚本写进生成提示词。学结构和口气，事实换成当前产品。 */
export function libraryImitationText(item, { form } = {}) {
  const script = String(item?.script || "").trim();
  if (!script) return "";
  const meta = normalizePublishMeta(item || {});
  const lines = [
    "## 这次模仿的脚本",
    "从脚本库里随机抽到下面这一条。学它怎么开头、中间怎么推进、结尾怎么收，以及口气和节奏。原句不要照抄，也不要只换两三个字。用新的说法重写，像同一个人换了一次嘴在说。",
    script,
  ];
  if (meta.postTitle) lines.push(`标题：${meta.postTitle}`);
  if (meta.brief) lines.push(`简介：${meta.brief}`);
  if (meta.topics) lines.push(`话题：${meta.topics}`);
  lines.push("事实只用上面这个产品的材料。这条脚本里的品名、价格、配料、功效、数量、活动，材料里没有就不要写进来。拆解过程不要写进输出。");
  if (form === "show") {
    lines.push("这是只展示。把这条脚本的意思收成画面上的展示文案，不要另写配音。");
  } else {
    lines.push("配音按这条脚本的顺序和口气往下说，画面负责证明，不要把镜头动作念出来。");
  }
  if (meta.postTitle || meta.brief || meta.topics) {
    lines.push("发布信息可以参考这条脚本原来的标题、简介和话题写法，内容换成这个产品。");
  }
  return lines.join("\n");
}
