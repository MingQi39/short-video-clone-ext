/**
 * 爆单视频的脚本收成经验，生成下一条脚本时带上。
 * 经验存在云端快照里，不另开一套知识库。
 */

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

function clip(text, max) {
  const value = String(text || "").trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

function stripBullet(line) {
  return String(line || "")
    .replace(/^[-*•]\s+/, "")
    .replace(/^\d+[.)、]\s*/, "")
    .trim();
}

function tighten(text) {
  const value = String(text || "")
    .replace(/\s+/g, "")
    .replace(/^(?:标题|结论)\s*[:：]\s*/, "")
    .trim();
  if (value.length <= 48) return value;
  const cut = value.slice(0, 48);
  const stop = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("，"));
  return (stop >= 16 ? cut.slice(0, stop) : cut).replace(/[，。；]$/, "");
}

function isScriptExcerpt(summary, script) {
  const compact = (value) => String(value || "").replace(/\s+/g, "");
  const left = compact(summary);
  const right = compact(script);
  if (left.length < 8 || right.length < 8) return false;
  return right.includes(left.slice(0, Math.min(12, left.length)));
}

function cleanPattern(line) {
  const cleaned = stripBullet(line).replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 4 || cleaned.length > 48) return "";
  if (/^(?:可复用结论|一句话结论|结论|可复用套路|套路)\s*[:：]?/.test(cleaned)) return "";
  return cleaned;
}

/** 去掉 srt / vtt 的序号和时间轴，留下能分析的脚本。 */
export function scriptFromCaptionFile(text) {
  const raw = String(text || "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n");
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      if (/^WEBVTT\b/i.test(line) || /^NOTE\b/i.test(line) || /^Kind:|^Language:/i.test(line)) return false;
      if (/^\d+$/.test(line)) return false;
      if (/^\d{1,2}:\d{2}(?::\d{2})?[,.]\d{1,3}\s+-->/.test(line)) return false;
      if (/^align:|^position:|^size:/i.test(line)) return false;
      return true;
    })
    .map((line) => line.replace(/<[^>]+>/g, "").trim())
    .filter(Boolean);
  return lines.join("").replace(/\s+/g, " ").trim();
}

export function buildScriptAnalysisMessages({ category, title, script } = {}) {
  const track = CATEGORIES.includes(category) ? category : "零食或饮品";
  const heading = String(title || "").trim() || "无";
  const body = String(script || "").trim().slice(0, 8000);
  if (body.length < 8) fail("脚本太短，贴完整一点再分析");
  return [
    {
      role: "system",
      content:
        "你在看别人的带货脚本。只写拍零食或饮品桌拍的人能从这条脚本里获得什么。不要复述原句，不要把原文当收获，不要保留品牌、价格、人名和具体数字。只按指定格式输出。",
    },
    {
      role: "user",
      content: `品类：${track}
标题：${heading}

脚本：
${body}

先分析我能获得什么，再写成能存进知识库的收获。
- 收获只写一句，40 个字以内，换一个产品之后还能用。
- 能用的写 4 到 6 行。每行一个下次开拍可以直接做的点，36 个字以内。
- 可以写钩子、画面、节奏、贴在画面上的那句怎么写、什么情况下不要用。
- 不要编脚本里没有的情节，也不要摘抄原句。
- 概念只填可复用方法，不要填价格、品牌和具体商品名。

只输出下面这些段，小标题必须一字不差：
收获：
能用的：
概念：
适用：
不要用：
实体：
证据：`,
    },
  ];
}

const KNOWN_CONCEPTS = new Set([
  "purchase.low_decision_cost",
  "writing.reduce_ad_feeling",
  "writing.scene_first",
  "writing.result_first",
  "writing.script_wash",
  "proof.before_after",
  "proof.texture_cut",
  "proof.pour_texture",
  "audio.action_sync",
  "traffic.natural_flow",
]);

export function parseScriptAnalysis(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n").trim();
  const summaryMatch = text.match(
    /(?:^|\n)\s*(?:#{1,3}\s*)?(?:可复用结论|一句话结论|结论|收获)\s*[:：]\s*([^\n]+)/
  );
  const patternsMatch = text.match(
    /(?:^|\n)\s*(?:#{1,3}\s*)?(?:可复用套路|套路|能用的)\s*[:：]?\s*([\s\S]*?)(?=\n\s*(?:概念|适用|不要用|实体|证据)\s*[:：]|$)/
  );
  const patterns = String(patternsMatch?.[1] || "")
    .split(/\n/)
    .map(cleanPattern)
    .filter(Boolean)
    .slice(0, 6);
  const listAfter = (label) => {
    const block = text.match(new RegExp(`(?:^|\\n)\\s*${label}\\s*[:：]\\s*([^\\n]*(?:\\n\\s*[-*•]\\s*[^\\n]+)*)`));
    return String(block?.[1] || "")
      .split(/\n|[,，、]/)
      .map((item) => item.replace(/^[-*•]\s*/, "").trim())
      .filter(Boolean);
  };
  return {
    summary: tighten(summaryMatch?.[1] || ""),
    patterns,
    concepts: listAfter("概念").filter((item) => KNOWN_CONCEPTS.has(item)).slice(0, 6),
    applicableWhen: listAfter("适用").slice(0, 4),
    avoidWhen: listAfter("不要用").slice(0, 4),
    entities: listAfter("实体").slice(0, 6),
    evidence: listAfter("证据").slice(0, 4),
  };
}

export function createExperience({ category, title, script, summary, patterns, id, createdAt, concepts, applicableWhen, avoidWhen, entities, evidence, topicsAuto } = {}) {
  const track = String(category || "").trim();
  if (!CATEGORIES.includes(track)) fail("品类只能是零食或饮品");
  const body = String(script || "").trim();
  if (body.length < 8) fail("脚本太短，贴完整一点再分析");
  const line = tighten(summary);
  const rows = (Array.isArray(patterns) ? patterns : []).map(cleanPattern).filter(Boolean).slice(0, 6);
  if (!line || rows.length < 2) fail("这次没分析出可以拿走的收获，再试一次", "BAD_OUTPUT");
  if (isScriptExcerpt(line, body)) fail("这次还是在复述原脚本，再试一次", "BAD_OUTPUT");
  return {
    id: String(id || newId()),
    category: track,
    title: line,
    script: clip(body, 2000),
    summary: line,
    patterns: rows,
    concepts: (Array.isArray(concepts) ? concepts : []).map((item) => String(item || "").trim()).filter(Boolean).slice(0, 6),
    applicableWhen: (Array.isArray(applicableWhen) ? applicableWhen : []).map((item) => String(item || "").trim()).filter(Boolean).slice(0, 4),
    avoidWhen: (Array.isArray(avoidWhen) ? avoidWhen : []).map((item) => String(item || "").trim()).filter(Boolean).slice(0, 4),
    entities: (Array.isArray(entities) ? entities : []).map((item) => String(item || "").trim()).filter(Boolean).slice(0, 6),
    evidence: (Array.isArray(evidence) ? evidence : []).map((item) => String(item || "").trim()).filter(Boolean).slice(0, 4),
    topicsAuto: (Array.isArray(topicsAuto) ? topicsAuto : []).map((item) => String(item || "").trim()).filter(Boolean).slice(0, 5),
    createdAt: createdAt || new Date().toISOString(),
  };
}

export function normalizeExperiences(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => item && item.summary && Array.isArray(item.patterns) && item.patterns.length)
    .slice(0, 40);
}

/** 同一品类、同一段脚本只留一条。 */
export function findSameScript(list, { category, script } = {}) {
  const body = clip(script, 2000);
  const track = String(category || "").trim();
  if (body.length < 8) return null;
  return (
    normalizeExperiences(list).find((item) => item.script === body && (!track || item.category === track)) || null
  );
}

export function prependExperience(list, entry) {
  const rest = (Array.isArray(list) ? list : []).filter((item) => item && item.id !== entry?.id);
  const incoming = [entry, ...rest];
  const seen = new Set();
  const out = [];
  for (const item of normalizeExperiences(incoming)) {
    const key = `${item.category}\n${item.script}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= 40) break;
  }
  return out;
}

/** 分析卡片写成知识库笔记，给知识页展示。 */
export function experienceToKnowledgeFile(entry) {
  const id = String(entry?.id || "").replace(/[^\w.-]+/g, "") || "note";
  const title = clip(entry?.summary, 40) || clip(entry?.title, 40) || "脚本收获";
  const niche = CATEGORIES.includes(entry?.category) ? entry.category : "零食";
  const patterns = (Array.isArray(entry?.patterns) ? entry.patterns : []).map((row) => `- ${row}`);
  const raw = [
    "---",
    `id: learned-${id}`,
    "layer: note",
    "enforcement: advisory",
    `niche: [${niche}]`,
    "tasks: [generate, rewrite]",
    "status: confirmed",
    `topics: [${(Array.isArray(entry?.topics) ? entry.topics : []).join(", ")}]`,
    `topics_auto: [${(Array.isArray(entry?.topicsAuto) ? entry.topicsAuto : []).join(", ")}]`,
    `aliases: [${(Array.isArray(entry?.aliases) ? entry.aliases : []).join(", ")}]`,
    `concepts: [${(Array.isArray(entry?.concepts) ? entry.concepts : []).join(", ")}]`,
    `entities: [${(Array.isArray(entry?.entities) ? entry.entities : []).join(", ")}]`,
    `applies_when: [${(Array.isArray(entry?.applicableWhen) ? entry.applicableWhen : []).join(", ")}]`,
    `avoid_when: [${(Array.isArray(entry?.avoidWhen) ? entry.avoidWhen : []).join(", ")}]`,
    `evidence: [${(Array.isArray(entry?.evidence) ? entry.evidence : []).join(", ")}]`,
    "source: 脚本分析",
    "source_type: analysis",
    "confidence: 0.7",
    "review_status: hypothesis",
    "---",
    "",
    `# ${title}`,
    "",
    String(entry?.summary || "").trim(),
    "",
    ...patterns,
    "",
  ].join("\n");
  return { file: `notes/learned-${id}.md`, raw };
}

/** 快照里的视频分析，补进知识页。已隐藏或已删除的不再出现。 */
export function learnedKnowledgeFiles(entries, { removedIds = [], hidden = [] } = {}) {
  const removed = new Set((Array.isArray(removedIds) ? removedIds : []).map((item) => String(item)));
  const hide = new Set((Array.isArray(hidden) ? hidden : []).map((item) => String(item)));
  return normalizeExperiences(entries)
    .filter((item) => !removed.has(String(item.id)))
    .map((item) => experienceToKnowledgeFile(item))
    .filter((item) => item.file && !hide.has(item.file));
}

/** 把分析过的爆单脚本变成知识库笔记，生成时按品类带上。 */
export function analysesAsCards(list, { category = "", limit = 3 } = {}) {
  const track = String(category || "").trim();
  return normalizeExperiences(list)
    .filter((item) => !track || item.category === track || !item.category)
    .slice()
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
    .slice(0, limit)
    .map((item) => ({
      id: item.id,
      title: item.summary || item.title || "脚本收获",
      layer: "note",
      niche: item.category ? [item.category] : [],
      topics: Array.isArray(item.topics) ? item.topics : [],
      topicsAuto: Array.isArray(item.topicsAuto) ? item.topicsAuto : [],
      aliases: Array.isArray(item.aliases) ? item.aliases : [],
      concepts: Array.isArray(item.concepts) ? item.concepts : [],
      entities: Array.isArray(item.entities) ? item.entities : [],
      appliesWhen: Array.isArray(item.applicableWhen) ? item.applicableWhen : [],
      avoidWhen: Array.isArray(item.avoidWhen) ? item.avoidWhen : [],
      tasks: ["generate", "rewrite"],
      enforcement: "advisory",
      status: "confirmed",
      source: "脚本分析",
      sourceType: "analysis",
      confidence: 0.7,
      evidenceCount: 1,
      reviewStatus: "hypothesis",
      body: [`# ${item.summary || item.title || "脚本收获"}`, "", item.summary, "", ...item.patterns.map((row) => `- ${row}`)].join("\n"),
    }));
}

/** 同品类优先，写进生成脚本的提示词。 */
export function buildExperienceBrief(entries, { category = "", limit = 5, maxChars = 900 } = {}) {
  const list = normalizeExperiences(entries);
  const track = String(category || "").trim();
  const same = list.filter((item) => !track || item.category === track || !item.category);
  const rest = list.filter((item) => !same.includes(item));
  const blocks = [...same, ...rest].slice(0, limit).map((item) => {
    const lines = item.patterns.map((row) => `- ${row}`).join("\n");
    return `### ${item.title || "未命名"}\n${item.summary}\n${lines}`;
  });
  return blocks.join("\n\n").slice(0, maxChars).trim();
}

/** 旧客户端整包覆盖快照时，没有经验字段就保留云端已有的。 */
export function keepMissingExperiences(currentPayload, incomingPayload) {
  const incoming = incomingPayload && typeof incomingPayload === "object" ? { ...incomingPayload } : {};
  if (!Array.isArray(incoming.experiences) && Array.isArray(currentPayload?.experiences)) {
    incoming.experiences = currentPayload.experiences;
  }
  if (!Array.isArray(incoming.hiddenKnowledge) && Array.isArray(currentPayload?.hiddenKnowledge)) {
    incoming.hiddenKnowledge = currentPayload.hiddenKnowledge;
  }
  if (!Array.isArray(incoming.removedExperienceIds) && Array.isArray(currentPayload?.removedExperienceIds)) {
    incoming.removedExperienceIds = currentPayload.removedExperienceIds;
  }
  if (!Array.isArray(incoming.exemplars) && Array.isArray(currentPayload?.exemplars)) {
    incoming.exemplars = currentPayload.exemplars;
  }
  if (!incoming.voiceStyles && currentPayload?.voiceStyles && typeof currentPayload.voiceStyles === "object") {
    incoming.voiceStyles = currentPayload.voiceStyles;
  }
  if (!Array.isArray(incoming.loopItems) && Array.isArray(currentPayload?.loopItems)) {
    incoming.loopItems = currentPayload.loopItems;
  }
  return incoming;
}

export function snapshotPayload(base, patch = {}) {
  const src = base && typeof base === "object" ? base : {};
  const next = patch && typeof patch === "object" ? patch : {};
  return {
    version: 2,
    settings: Object.prototype.hasOwnProperty.call(next, "settings") ? next.settings : src.settings || {},
    deskPlans: Object.prototype.hasOwnProperty.call(next, "deskPlans")
      ? next.deskPlans
      : Array.isArray(src.deskPlans)
        ? src.deskPlans
        : [],
    experiences: Object.prototype.hasOwnProperty.call(next, "experiences")
      ? next.experiences
      : Array.isArray(src.experiences)
        ? src.experiences
        : [],
    hiddenKnowledge: Object.prototype.hasOwnProperty.call(next, "hiddenKnowledge")
      ? next.hiddenKnowledge
      : Array.isArray(src.hiddenKnowledge)
        ? src.hiddenKnowledge
        : [],
    removedExperienceIds: Object.prototype.hasOwnProperty.call(next, "removedExperienceIds")
      ? next.removedExperienceIds
      : Array.isArray(src.removedExperienceIds)
        ? src.removedExperienceIds
        : [],
    exemplars: Object.prototype.hasOwnProperty.call(next, "exemplars")
      ? next.exemplars
      : Array.isArray(src.exemplars)
        ? src.exemplars
        : [],
    voiceStyles: Object.prototype.hasOwnProperty.call(next, "voiceStyles")
      ? next.voiceStyles
      : src.voiceStyles && typeof src.voiceStyles === "object"
        ? src.voiceStyles
        : {},
    postReviews: Object.prototype.hasOwnProperty.call(next, "postReviews")
      ? next.postReviews
      : Array.isArray(src.postReviews)
        ? src.postReviews
        : [],
    postLessons: Object.prototype.hasOwnProperty.call(next, "postLessons")
      ? next.postLessons
      : Array.isArray(src.postLessons)
        ? src.postLessons
        : [],
    postComparisons: Object.prototype.hasOwnProperty.call(next, "postComparisons")
      ? next.postComparisons
      : Array.isArray(src.postComparisons)
        ? src.postComparisons
        : [],
    loopItems: Object.prototype.hasOwnProperty.call(next, "loopItems")
      ? next.loopItems
      : Array.isArray(src.loopItems)
        ? src.loopItems
        : [],
    clientUpdatedAt: new Date().toISOString(),
  };
}
