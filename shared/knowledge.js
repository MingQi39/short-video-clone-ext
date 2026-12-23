/**
 * 知识库卡片：生成脚本时按任务和用户字段检索。
 * 用到哪一条，输出里写「来自知识库：卡片id」。
 */

const LAYER_RANK = { policy: 0, principle: 1, structure: 2, style: 3, note: 4 };
const ENFORCEMENTS = new Set(["required", "preferred", "advisory"]);
const TASKS = new Set(["generate", "rewrite", "analyze"]);
const PRINCIPLE_LIMIT = 3;
const NOTE_LIMIT = 4;
const ANALYZE_NOTE_LIMIT = 8;

function parseFrontmatter(block) {
  const meta = {};
  for (const line of String(block || "").split("\n")) {
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (match) meta[match[1]] = match[2].trim();
  }
  return meta;
}

function parseList(value) {
  return String(value || "")
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parsePriority(value, enforcement) {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "high") return 90;
  if (raw === "medium") return 50;
  if (raw === "low") return 20;
  const numeric = Number(raw);
  if (Number.isFinite(numeric)) return numeric;
  if (enforcement === "required") return 100;
  if (enforcement === "preferred") return 60;
  return 40;
}

function defaultEnforcement(layer) {
  if (layer === "policy") return "required";
  if (layer === "principle" || layer === "structure" || layer === "style") return "preferred";
  return "advisory";
}

function defaultTasks(layer) {
  if (layer === "note") return ["generate", "rewrite", "analyze"];
  return ["generate", "rewrite"];
}

function firstParagraph(body) {
  return String(body || "")
    .replace(/^#\s+.+\n+/, "")
    .split(/\n{2,}/)[0]
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

export function parseKnowledgeCard(markdown, file = "") {
  const text = String(markdown || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  let meta = {};
  let body = text;
  const fenced = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (fenced) {
    meta = parseFrontmatter(fenced[1]);
    body = fenced[2].trim();
  }
  const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim() || String(meta.id || "").trim() || file || "未命名";
  const layer = String(meta.layer || "").trim();
  const enforcement = ENFORCEMENTS.has(String(meta.enforcement || "").trim())
    ? String(meta.enforcement).trim()
    : defaultEnforcement(layer);
  const tasks = parseList(meta.tasks).filter((item) => TASKS.has(item));
  const source = String(meta.source || "").trim();
  const sourceType = String(meta.source_type || meta.sourceType || "").trim()
    || (source === "脚本分析" || String(file || "").startsWith("notes/learned-") ? "analysis" : "");
  return {
    id: String(meta.id || file || title).trim(),
    title,
    layer,
    niche: parseList(meta.niche),
    topics: parseList(meta.topics),
    aliases: parseList(meta.aliases),
    tasks: tasks.length ? tasks : defaultTasks(layer),
    enforcement,
    inject: String(meta.inject || "").trim(),
    conflictGroup: String(meta.conflict_group || meta.conflictGroup || "").trim(),
    priority: parsePriority(meta.priority, enforcement),
    summary: String(meta.summary || "").trim() || firstParagraph(body),
    status: String(meta.status || "").trim(),
    source,
    sourceType,
    file: String(file || "").trim(),
    body,
  };
}

function usable(card) {
  const status = card?.status || "confirmed";
  return status === "confirmed" || status === "note";
}

function userQueryParts(input = {}) {
  return [
    input.name,
    input.sellingPoint,
    input.visibleFacts,
    input.extraPrompt,
    input.sourceScript,
    input.productName,
    input.postTitle,
    input.script,
    input.query,
  ]
    .map((item) => String(item || "").trim())
    .filter(Boolean);
}

function writingRequestText(input = {}) {
  const extra = String(input.extraPrompt || "").trim();
  const facts = String(input.visibleFacts || "").trim();
  const query = String(input.query || "").trim();
  const looksLikeOrder = /第一句|第[一二三四五六七八九十两\d]+句|开头|短点|短一点|不要有逗号|不要逗号|就一句|变成一句话|放在前面|放在第|这一句|然后说|接着说/;
  const parts = [];
  if (extra) parts.push(extra);
  if (facts && looksLikeOrder.test(facts)) parts.push(facts);
  if (query) parts.push(query);
  return parts.join(" ");
}

function wantsSuipaiOpening(text) {
  return /随拍|低价买来|很便宜买|没抱多大希望/.test(String(text || ""));
}

export function buildQueryPlan(input = {}, { task } = {}) {
  const sourceScript = String(input.sourceScript || "").trim();
  const askedTask = String(task || input.task || "").trim();
  const resolvedTask = TASKS.has(askedTask) ? askedTask : sourceScript ? "rewrite" : "generate";
  const query = userQueryParts(input).join(" ");
  return {
    task: resolvedTask,
    category: String(input.category || "").trim(),
    query,
    wantsSuipai: wantsSuipaiOpening(writingRequestText(input)),
  };
}

export function knowledgeQuery(input = {}) {
  return buildQueryPlan(input).query;
}

function byLayer(a, b) {
  return (LAYER_RANK[a.layer] ?? 9) - (LAYER_RANK[b.layer] ?? 9)
    || (b.priority || 0) - (a.priority || 0)
    || a.title.localeCompare(b.title, "zh");
}

function includesTerm(text, term) {
  const word = String(term || "").trim().toLowerCase();
  return word.length > 1 && text.includes(word);
}

function noteScore(card, query) {
  const text = String(query || "").toLowerCase();
  if (!text) return 0;
  let score = 0;
  for (const topic of card.topics || []) {
    if (includesTerm(text, topic)) score += 4;
  }
  for (const alias of card.aliases || []) {
    if (includesTerm(text, alias)) score += 3;
  }
  const title = String(card.title || "").trim().toLowerCase();
  if (title && text.includes(title)) score += 3;
  const summary = String(card.summary || "").trim().toLowerCase();
  if (summary && text.length >= 2 && summary.includes(text)) score += 1;
  if (isAnalysisCard(card)) {
    const hay = `${card.title || ""} ${card.summary || ""} ${card.body || ""}`.toLowerCase();
    for (const part of text.split(/\s+/)) {
      if (part.length > 1 && hay.includes(part)) score += 2;
    }
  }
  return score;
}

function matchesTask(card, task) {
  if (task === "analyze" && (card.layer === "principle" || card.layer === "structure" || card.layer === "policy" || card.layer === "style")) {
    return true;
  }
  const tasks = Array.isArray(card.tasks) && card.tasks.length ? card.tasks : defaultTasks(card.layer);
  return tasks.includes(task);
}

function matchesNiche(card, track) {
  return !track || !card.niche?.length || card.niche.includes(track) || card.niche.includes("*");
}

function isAnalysisCard(card) {
  return card?.sourceType === "analysis"
    || card?.source === "脚本分析"
    || String(card?.file || "").startsWith("notes/learned-")
    || String(card?.id || "").startsWith("learned-");
}

function planFromOptions(options = {}) {
  if (options.input && typeof options.input === "object") {
    return buildQueryPlan(
      { ...options.input, category: options.input.category || options.category, query: options.query || options.input.query },
      { task: options.task || options.profile }
    );
  }
  const query = String(options.query || "").trim();
  const askedTask = String(options.task || options.profile || "").trim();
  return {
    task: TASKS.has(askedTask) ? askedTask : "generate",
    category: String(options.category || "").trim(),
    query,
    wantsSuipai: wantsSuipaiOpening(query),
  };
}

function resolveConflicts(cards, plan) {
  const winners = new Map();
  for (const card of cards) {
    const group = String(card.conflictGroup || "").trim();
    if (!group) continue;
    const current = winners.get(group);
    if (!current) {
      winners.set(group, card);
      continue;
    }
    const preferSuipai = plan.wantsSuipai && group === "opening";
    const cardIsSuipai = (card.topics || []).includes("随拍") || card.id === "low-price-surprise";
    const currentIsSuipai = (current.topics || []).includes("随拍") || current.id === "low-price-surprise";
    if (preferSuipai && cardIsSuipai && !currentIsSuipai) {
      winners.set(group, card);
      continue;
    }
    if (preferSuipai && currentIsSuipai && !cardIsSuipai) continue;
    if ((card.priority || 0) > (current.priority || 0)) winners.set(group, card);
  }
  return cards.filter((card) => {
    const group = String(card.conflictGroup || "").trim();
    return !group || winners.get(group) === card;
  });
}

function pickNotes(pool, plan) {
  const scored = pool
    .filter((card) => card.layer !== "principle" && card.layer !== "structure" && card.layer !== "policy" && card.layer !== "style")
    .map((card) => {
      let score = noteScore(card, plan.query);
      if (plan.task === "rewrite" && (card.id === "script-wash" || (card.topics || []).includes("洗稿") || ((card.tasks || []).includes("rewrite") && card.enforcement !== "advisory"))) {
        score += 5;
      }
      if (plan.wantsSuipai && ((card.topics || []).includes("随拍") || card.id === "low-price-surprise")) {
        score += 6;
      }
      if (!plan.wantsSuipai && ((card.topics || []).includes("随拍") || card.id === "low-price-surprise")) {
        score = 0;
      }
      return { card, score };
    });
  const matched = scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || (b.card.priority || 0) - (a.card.priority || 0) || a.card.title.localeCompare(b.card.title, "zh"))
    .slice(0, plan.task === "analyze" ? ANALYZE_NOTE_LIMIT : NOTE_LIMIT)
    .map((item) => item.card);
  return { scored, notes: matched };
}

export function retrieveKnowledge(cards, options = {}) {
  const plan = planFromOptions(options);
  const asked = String(plan.query || "").trim();
  const pool = (Array.isArray(cards) ? cards : [])
    .filter((card) => card && card.title && card.body && usable(card))
    .filter((card) => matchesNiche(card, plan.category))
    .filter((card) => card.inject !== "prompt");

  if (!asked && !options.input && !options.task && !options.profile) {
    const selected = pool.sort(byLayer);
    return {
      selected,
      brief: buildKnowledgeBrief(selected),
      trace: {
        task: plan.task,
        query: "",
        selected: selected.map((card) => card.id),
        candidates: selected.map((card) => ({ id: card.id, selected: true, reason: "list" })),
      },
    };
  }

  const applicable = pool.filter((card) => matchesTask(card, plan.task) || (plan.task === "rewrite" && matchesTask(card, "generate")));
  const required = applicable
    .filter((card) => card.enforcement === "required" || card.layer === "policy")
    .sort(byLayer);
  const principles = applicable
    .filter((card) => card.layer === "principle")
    .sort(byLayer)
    .slice(0, PRINCIPLE_LIMIT);
  const structures = applicable
    .filter((card) => card.layer === "structure")
    .sort(byLayer);
  const styles = applicable
    .filter((card) => card.layer === "style")
    .sort(byLayer)
    .slice(0, 1);
  const { scored, notes } = pickNotes(applicable, plan);
  const selected = resolveConflicts(
    [...required, ...principles, ...structures, ...styles, ...notes].filter((card, index, list) => list.findIndex((item) => item.id === card.id) === index),
    plan
  ).sort(byLayer);

  const selectedIds = new Set(selected.map((card) => card.id));
  const candidates = applicable.map((card) => {
    const note = scored.find((item) => item.card.id === card.id);
    return {
      id: card.id,
      title: card.title,
      layer: card.layer,
      score: note ? note.score : null,
      selected: selectedIds.has(card.id),
      reason: selectedIds.has(card.id)
        ? (card.layer === "note" ? "matched" : "applicable")
        : (note && note.score <= 0 ? "low_relevance" : "filtered"),
    };
  });

  return {
    selected,
    brief: buildKnowledgeBrief(selected),
    trace: {
      task: plan.task,
      query: plan.query,
      selected: selected.map((card) => card.id),
      candidates,
    },
  };
}

export function selectKnowledgeCards(cards, options = {}) {
  return retrieveKnowledge(cards, options).selected;
}

export function assertRetrievableCards(cards) {
  const list = Array.isArray(cards) ? cards : [];
  for (const card of list) {
    if (!card || typeof card !== "object") {
      const error = new Error("知识库卡片格式不对");
      error.code = "BAD_KNOWLEDGE";
      throw error;
    }
    if (!Array.isArray(card.topics) || !Array.isArray(card.niche) || !card.layer) {
      const error = new Error("知识库卡片缺少检索字段 topics");
      error.code = "BAD_KNOWLEDGE";
      throw error;
    }
  }
  return list;
}

export function serializeKnowledgeCard(card) {
  return {
    id: card.id,
    title: card.title,
    layer: card.layer,
    niche: Array.isArray(card.niche) ? card.niche : [],
    topics: Array.isArray(card.topics) ? card.topics : [],
    aliases: Array.isArray(card.aliases) ? card.aliases : [],
    tasks: Array.isArray(card.tasks) ? card.tasks : [],
    enforcement: card.enforcement || defaultEnforcement(card.layer),
    inject: card.inject || "",
    conflictGroup: card.conflictGroup || "",
    priority: Number(card.priority) || 0,
    summary: card.summary || "",
    status: card.status || "confirmed",
    source: card.source || "",
    sourceType: card.sourceType || "",
    file: card.file || "",
    body: card.body || "",
  };
}

function cardBlock(card) {
  const body = String(card.body || "")
    .replace(/^#\s+.+\n+/, "")
    .trim();
  return `### ${card.title}\nid: ${card.id}\n${body}`;
}

function takeBlocks(cards, budget, { allowOverflow = false } = {}) {
  const blocks = [];
  let used = 0;
  for (const card of cards) {
    const block = cardBlock(card);
    const next = used + block.length + (blocks.length ? 2 : 0);
    if (blocks.length && next > budget && !allowOverflow) continue;
    if (!blocks.length && block.length > budget && !allowOverflow) continue;
    blocks.push(block);
    used = next;
  }
  return blocks;
}

function section(title, blocks) {
  if (!blocks.length) return "";
  return `## ${title}\n${blocks.join("\n\n")}`;
}

/** 按层组装。强制规则优先保留，超预算时先丢掉可选笔记，不再整段截断。 */
export function buildKnowledgeBrief(cards, { maxChars = 3600 } = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const required = list.filter((card) => card?.enforcement === "required" || card?.layer === "policy");
  const principles = list.filter((card) => card?.layer === "principle" && card?.enforcement !== "required");
  const structures = list.filter((card) => card?.layer === "structure" && card?.enforcement !== "required");
  const styles = list.filter((card) => card?.layer === "style" && card?.enforcement !== "required");
  const notes = list.filter((card) => !required.includes(card) && !principles.includes(card) && !structures.includes(card) && !styles.includes(card));

  const requiredBlocks = takeBlocks(required, maxChars, { allowOverflow: true });
  const requiredText = requiredBlocks.join("\n\n");
  let remain = Math.max(0, maxChars - requiredText.length);

  const noteReserve = notes.length ? Math.min(1400, Math.floor(maxChars * 0.4)) : 0;
  const coreBudget = Math.max(0, remain - noteReserve);
  const principleBlocks = takeBlocks(principles, coreBudget);
  const afterPrinciple = Math.max(0, coreBudget - principleBlocks.join("\n\n").length);
  const structureBlocks = takeBlocks(structures, afterPrinciple);
  const afterStructure = Math.max(0, afterPrinciple - structureBlocks.join("\n\n").length);
  const styleBlocks = takeBlocks(styles, afterStructure);

  const coreText = [...principleBlocks, ...structureBlocks, ...styleBlocks].join("\n\n");
  remain = Math.max(0, remain - coreText.length - (coreText ? 2 : 0));
  const noteBlocks = takeBlocks(notes, remain);

  return [
    section("必须遵守", requiredBlocks),
    section("写作原则", principleBlocks),
    section("推荐结构", structureBlocks),
    section("风格", styleBlocks),
    section("可选经验", noteBlocks),
  ].filter(Boolean).join("\n\n").trim();
}

export function parseCitations(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n");
  const block = text.match(/(?:^|\n)##\s*引用\s*\n([\s\S]*?)(?=\n##\s|$)/)?.[1] || "";
  const citations = [];
  for (const line of block.split("\n")) {
    const match = line.match(/来自(知识库|经验库)\s*[:：]\s*(.+)/);
    if (!match) continue;
    const title = match[2]
      .replace(/^[-*•]\s*/, "")
      .replace(/^id\s*[:：]\s*/i, "")
      .replace(/[。．.]+$/g, "")
      .replace(/^[*_`「」"'「]+|[*_`「」"'」]+$/g, "")
      .trim();
    if (!title || title === "无" || title === "没有" || title === "标题" || title === "卡片id") continue;
    citations.push({
      source: match[1] === "知识库" ? "knowledge" : "experience",
      title,
    });
  }
  return citations;
}

export function resolveCitations(citations, cards) {
  const list = Array.isArray(cards) ? cards : [];
  if (!list.length) return Array.isArray(citations) ? citations : [];
  const resolved = [];
  for (const item of Array.isArray(citations) ? citations : []) {
    if (item?.source !== "knowledge") {
      resolved.push(item);
      continue;
    }
    const key = String(item.id || item.title || "")
      .replace(/^id\s*[:：]\s*/i, "")
      .replace(/^[`'"「]+|[`'"」]+$/g, "")
      .trim();
    const card = list.find((entry) => entry.id === key || entry.title === key);
    if (!card) continue;
    resolved.push({ source: "knowledge", id: card.id, title: card.title });
  }
  return resolved;
}

export function citationLabel(item) {
  const name = item?.source === "knowledge" ? "来自知识库" : "来自经验库";
  return `${name}：${item?.title || item?.id || ""}`;
}

/** 知识页分组。视频分析的收获和手写笔记分开。 */
export function knowledgeSection(file) {
  const name = String(file || "");
  if (name.startsWith("notes/learned-")) return "learned";
  if (name.startsWith("notes/")) return "notes";
  if (name.startsWith("principles/")) return "principles";
  if (name.startsWith("structures/")) return "structures";
  return "";
}
