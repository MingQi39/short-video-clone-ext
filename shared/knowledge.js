/**
 * 知识库卡片：生成时按任务、品类和用户字段检索。
 * 强制规则走独立通道，结构按职责选取，笔记走多路召回后再组装。
 * 用到哪一条，输出里写「来自知识库：卡片id」。
 */

const LAYER_RANK = { policy: 0, principle: 1, structure: 2, style: 3, note: 4 };
const ENFORCEMENTS = new Set(["required", "preferred", "advisory"]);
const TASKS = new Set(["generate", "rewrite", "analyze"]);
const ACTIVATION_MODES = new Set(["always", "relevant", "explicit_only", "conditional", "fallback"]);
const PRINCIPLE_LIMIT = 3;
const NOTE_LIMIT = 4;
const ANALYZE_NOTE_LIMIT = 8;
const SLOT_LIMIT = { global: 1, opening: 1, body: 2, proof: 1, transition: 1, closing: 1, cta: 1 };
const FIELD_WEIGHT = {
  requirements: 2,
  query: 1.8,
  sellingPoints: 1.3,
  subject: 1,
  facts: 1,
  sourceContent: 0.6,
};
const STOPWORDS = new Set([
  "这个", "一个", "我们", "他们", "可以", "不要", "没有", "还是", "因为", "所以", "如果", "然后",
  "就是", "不是", "自己", "什么", "怎么", "一下", "一种", "以及", "或者", "已经", "需要", "进行",
  "产品", "脚本", "画面", "文案", "时候", "东西", "现在", "之后", "之前", "这样", "那样", "比较",
  "便宜", "低价", "价格",
]);

function parseScalar(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  return text.replace(/^["']|["']$/g, "");
}

function parseFrontmatter(block) {
  const meta = {};
  const lines = String(block || "").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) {
      i += 1;
      continue;
    }
    const top = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!top) {
      i += 1;
      continue;
    }
    const key = top[1];
    const rest = top[2];
    if (rest) {
      meta[key] = parseScalar(rest);
      i += 1;
      continue;
    }
    const nested = {};
    const list = [];
    let kind = "";
    i += 1;
    while (i < lines.length) {
      const child = lines[i];
      if (!/^[ \t]/.test(child)) break;
      const trimmed = child.trim();
      if (!trimmed) {
        i += 1;
        continue;
      }
      const listItem = trimmed.match(/^-\s+(.*)$/);
      if (listItem) {
        kind = "list";
        list.push(parseScalar(listItem[1]));
        i += 1;
        continue;
      }
      const nestedMatch = trimmed.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (!nestedMatch) {
        i += 1;
        continue;
      }
      kind = "map";
      const nestedKey = nestedMatch[1];
      const nestedRest = nestedMatch[2];
      if (nestedRest) {
        nested[nestedKey] = parseScalar(nestedRest);
        i += 1;
        continue;
      }
      const nestedList = [];
      i += 1;
      while (i < lines.length && /^[ \t]+-\s+/.test(lines[i])) {
        nestedList.push(parseScalar(lines[i].trim().replace(/^-\s+/, "")));
        i += 1;
      }
      nested[nestedKey] = nestedList;
    }
    meta[key] = kind === "list" ? list : nested;
  }
  return meta;
}

function parseList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || "").trim()).filter(Boolean);
  }
  return String(value || "")
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .split(/[,，]/)
    .map((item) => item.trim().replace(/^["']|["']$/g, ""))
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

function defaultActivation(layer, enforcement) {
  if (enforcement === "required" || layer === "policy" || layer === "principle" || layer === "structure" || layer === "style") {
    return "always";
  }
  return "relevant";
}

function firstParagraph(body) {
  return String(body || "")
    .replace(/^#\s+.+\n+/, "")
    .split(/\n{2,}/)[0]
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

function clipText(text, max) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const stop = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("，"), cut.lastIndexOf("；"));
  return (stop >= Math.floor(max * 0.45) ? cut.slice(0, stop) : cut).trim();
}

function stripHeading(body) {
  return String(body || "")
    .replace(/^#\s+.+\n+/, "")
    .trim();
}

function tokenize(text) {
  const raw = String(text || "").toLowerCase();
  const tokens = [];
  const latin = raw.match(/[a-z0-9_]+/g) || [];
  tokens.push(...latin.filter((item) => item.length > 1));
  const hans = raw.match(/[\u4e00-\u9fff]+/g) || [];
  for (const chunk of hans) {
    if (chunk.length === 1) continue;
    tokens.push(chunk);
    for (let i = 0; i < chunk.length - 1; i += 1) tokens.push(chunk.slice(i, i + 2));
  }
  return tokens;
}

function ngrams(text) {
  const compact = String(text || "").toLowerCase().replace(/\s+/g, "");
  const grams = [];
  for (let i = 0; i < compact.length - 1; i += 1) grams.push(compact.slice(i, i + 2));
  return grams;
}

function cosine(a, b) {
  if (!a.length || !b.length) return 0;
  const left = new Map();
  const right = new Map();
  for (const item of a) left.set(item, (left.get(item) || 0) + 1);
  for (const item of b) right.set(item, (right.get(item) || 0) + 1);
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (const value of left.values()) leftNorm += value * value;
  for (const value of right.values()) rightNorm += value * value;
  for (const [key, value] of left) {
    if (right.has(key)) dot += value * right.get(key);
  }
  if (!leftNorm || !rightNorm) return 0;
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

function includesTerm(text, term) {
  const word = String(term || "").trim().toLowerCase();
  return word.length > 1 && String(text || "").toLowerCase().includes(word);
}

function extractKeywords(text, limit = 8) {
  const found = [];
  const seen = new Set();
  const hans = String(text || "").match(/[\u4e00-\u9fff]{2,6}/g) || [];
  for (const word of hans) {
    if (STOPWORDS.has(word) || seen.has(word)) continue;
    seen.add(word);
    found.push(word);
    if (found.length >= limit) break;
  }
  return found;
}

function representationsOf(card) {
  const body = stripHeading(card.body);
  const summary = String(card.summary || "").trim() || firstParagraph(card.body);
  const given = card.representations && typeof card.representations === "object" ? card.representations : {};
  return {
    full: String(given.full || body).trim(),
    summary: String(given.summary || summary || clipText(body, 100)).trim(),
    micro: String(given.micro || clipText(summary || body, 36)).trim(),
  };
}

function parseActivation(raw, layer, enforcement) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const mode = ACTIVATION_MODES.has(String(source.mode || "").trim())
    ? String(source.mode).trim()
    : defaultActivation(layer, enforcement);
  return {
    mode,
    requireAny: parseList(source.require_any || source.requireAny),
    excludeAny: parseList(source.exclude_any || source.excludeAny),
  };
}

export function enrichKnowledgeCard(card) {
  if (!card || typeof card !== "object") return card;
  const analysis = card.sourceType === "analysis" || card.source === "脚本分析" || String(card.file || "").startsWith("notes/learned-") || String(card.id || "").startsWith("learned-");
  const topics = Array.isArray(card.topics) ? card.topics.filter(Boolean) : [];
  const aliases = Array.isArray(card.aliases) ? card.aliases.filter(Boolean) : [];
  const casual = card.id === "low-price-surprise" || topics.includes("随拍");
  const activation = casual && (!card.activation || card.activation.mode === "relevant" || !card.activation.mode)
    ? { mode: "explicit_only", requireAny: ["opening.casual_surprise"], excludeAny: card.activation?.excludeAny || [] }
    : card.activation;
  const intents = casual && !(card.intents || []).includes("opening.casual_surprise")
    ? [...(card.intents || []), "opening.casual_surprise"]
    : card.intents;
  card = { ...card, activation, intents };
  if (!analysis || topics.length || aliases.length) {
    return { ...card, representations: representationsOf(card) };
  }
  const guessed = extractKeywords(`${card.title || ""} ${card.summary || ""} ${stripHeading(card.body)}`, 8);
  const casualGuess = guessed.includes("随拍") || /随拍/.test(`${card.title || ""} ${card.body || ""}`);
  return {
    ...card,
    topics: guessed.slice(0, 5),
    aliases: guessed.slice(5),
    activation: casualGuess
      ? { mode: "explicit_only", requireAny: ["opening.casual_surprise"], excludeAny: [] }
      : card.activation,
    intents: casualGuess ? [...new Set([...(card.intents || []), "opening.casual_surprise"])] : card.intents,
    summary: card.summary || firstParagraph(card.body),
    representations: representationsOf({ ...card, topics: guessed }),
    confidence: Number(card.confidence) > 0 ? Number(card.confidence) : 0.7,
    evidenceCount: Number(card.evidenceCount) > 0 ? Number(card.evidenceCount) : 1,
    reviewStatus: card.reviewStatus || "hypothesis",
  };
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
  const declaredTasks = parseList(meta.tasks).filter((item) => TASKS.has(item));
  const activationMeta = meta.activation || (
    layer === "note" && declaredTasks.length === 1 && declaredTasks[0] === "rewrite"
      ? { mode: "always" }
      : meta.activation
  );
  const source = String(meta.source || "").trim();
  const sourceType = String(meta.source_type || meta.sourceType || "").trim()
    || (source === "脚本分析" || String(file || "").startsWith("notes/learned-") ? "analysis" : "");
  const representations = meta.representations && typeof meta.representations === "object" ? meta.representations : {};
  const card = {
    id: String(meta.id || file || title).trim(),
    title,
    layer,
    niche: parseList(meta.niche),
    topics: parseList(meta.topics),
    aliases: parseList(meta.aliases),
    tasks: declaredTasks.length ? declaredTasks : defaultTasks(layer),
    tasksDeclared: declaredTasks.length > 0,
    enforcement,
    inject: String(meta.inject || "").trim(),
    conflictGroup: String(meta.conflict_group || meta.conflictGroup || "").trim(),
    slot: String(meta.slot || "").trim(),
    covers: parseList(meta.covers),
    activation: parseActivation(activationMeta, layer, enforcement),
    appliesWhen: parseList(meta.applies_when || meta.appliesWhen),
    avoidWhen: parseList(meta.avoid_when || meta.avoidWhen),
    intents: parseList(meta.intents),
    priority: parsePriority(meta.priority, enforcement),
    summary: String(meta.summary || "").trim() || firstParagraph(body),
    status: String(meta.status || "").trim(),
    source,
    sourceType,
    confidence: Number(meta.confidence) || (sourceType === "analysis" ? 0.7 : 0.9),
    evidenceCount: Number(meta.evidence_count || meta.evidenceCount) || 1,
    reviewStatus: String(meta.review_status || meta.reviewStatus || "").trim(),
    logicalId: String(meta.logical_id || meta.logicalId || meta.id || file || title).trim(),
    version: String(meta.version || "").trim(),
    representations: {
      full: String(representations.full || "").trim(),
      summary: String(representations.summary || "").trim(),
      micro: String(representations.micro || "").trim(),
    },
    file: String(file || "").trim(),
    body,
  };
  return enrichKnowledgeCard(card);
}

function usable(card) {
  const status = card?.status || "confirmed";
  return status === "confirmed" || status === "note";
}

function fieldValues(input = {}) {
  return {
    subject: [input.name, input.productName, input.postTitle].map((item) => String(item || "").trim()).filter(Boolean),
    sellingPoints: [input.sellingPoint].flat().map((item) => String(item || "").trim()).filter(Boolean),
    facts: [input.visibleFacts].map((item) => String(item || "").trim()).filter(Boolean),
    requirements: [input.extraPrompt].map((item) => String(item || "").trim()).filter(Boolean),
    sourceContent: [input.sourceScript, input.script].map((item) => String(item || "").trim()).filter(Boolean),
    query: [input.query].map((item) => String(item || "").trim()).filter(Boolean),
  };
}

function writingRequestText(fields) {
  const extra = fields.requirements.join(" ");
  const facts = fields.facts.join(" ");
  const query = fields.query.join(" ");
  const looksLikeOrder = /第一句|第[一二三四五六七八九十两\d]+句|开头|短点|短一点|不要有逗号|不要逗号|就一句|变成一句话|放在前面|放在第|这一句|然后说|接着说/;
  const parts = [];
  if (extra) parts.push(extra);
  if (facts && looksLikeOrder.test(facts)) parts.push(facts);
  if (query) parts.push(query);
  return parts.join(" ");
}

const INTENT_RULES = [
  { intent: "opening.casual_surprise", polarity: "positive", fields: ["requirements", "query", "facts"], pattern: /随拍|低价买来|很便宜买|没抱多大希望/ },
  { intent: "opening.price", polarity: "positive", fields: ["requirements", "query"], pattern: /价格开头|低价开头|第一句.{0,8}(价格|多少钱)|开头.{0,6}(报价格|说价格)/ },
  { intent: "opening.price", polarity: "negative", fields: ["requirements", "query", "facts"], pattern: /不要.{0,8}(低价|价格).{0,6}开头|开头不要.{0,6}(低价|价格)|不要用低价/ },
  { intent: "style.no_hard_sell", polarity: "positive", fields: ["requirements", "query"], pattern: /别写得像广告|不要像广告|自然一点|软性/ },
];

function detectIntents(fields) {
  const writing = writingRequestText(fields);
  const found = [];
  for (const rule of INTENT_RULES) {
    for (const field of rule.fields) {
      const text = field === "facts" ? writing : (fields[field] || []).join(" ");
      if (!text || !rule.pattern.test(text)) continue;
      found.push({
        intent: rule.intent,
        polarity: rule.polarity,
        source: field,
        evidence: text.slice(0, 80),
        explicit: true,
        confidence: 1,
      });
      break;
    }
  }
  return found;
}

export function buildQueryPlan(input = {}, { task } = {}) {
  const fields = fieldValues(input);
  const sourceScript = fields.sourceContent[0] || "";
  const askedTask = String(task || input.task || "").trim();
  const resolvedTask = TASKS.has(askedTask) ? askedTask : sourceScript ? "rewrite" : "generate";
  const intents = detectIntents(fields);
  const query = [
    ...fields.subject,
    ...fields.sellingPoints,
    ...fields.facts,
    ...fields.requirements,
    ...fields.sourceContent,
    ...fields.query,
  ].join(" ");
  return {
    task: resolvedTask,
    category: String(input.category || "").trim(),
    niche: [String(input.category || "").trim()].filter(Boolean),
    query,
    fields,
    subject: fields.subject,
    sellingPoints: fields.sellingPoints,
    facts: fields.facts,
    requirements: fields.requirements,
    sourceContent: fields.sourceContent,
    positiveIntents: intents.filter((item) => item.polarity === "positive").map((item) => item.intent),
    negativeIntents: intents.filter((item) => item.polarity === "negative").map((item) => item.intent),
    intents,
    wantsSuipai: intents.some((item) => item.intent === "opening.casual_surprise" && item.polarity === "positive"),
  };
}

export function knowledgeQuery(input = {}) {
  return buildQueryPlan(input).query;
}

function byLayer(a, b) {
  return (LAYER_RANK[a.layer] ?? 9) - (LAYER_RANK[b.layer] ?? 9)
    || (b.priority || 0) - (a.priority || 0)
    || String(a.id || "").localeCompare(String(b.id || ""));
}

function matchesTask(card, task) {
  if (task === "analyze" && card.layer !== "note") return true;
  if (card.tasksDeclared) return (card.tasks || []).includes(task);
  if (task === "rewrite") {
    const tasks = card.tasks || defaultTasks(card.layer);
    return tasks.includes("rewrite") || tasks.includes("generate");
  }
  const tasks = Array.isArray(card.tasks) && card.tasks.length ? card.tasks : defaultTasks(card.layer);
  return tasks.includes(task);
}

function matchesNiche(card, track) {
  return !track || !card.niche?.length || card.niche.includes(track) || card.niche.includes("*");
}

function activationDecision(card, plan) {
  const activation = card.activation || { mode: defaultActivation(card.layer, card.enforcement), requireAny: [], excludeAny: [] };
  const positive = new Set(plan.positiveIntents);
  const negative = new Set(plan.negativeIntents);
  if ((activation.excludeAny || []).some((item) => positive.has(item) || negative.has(item))) {
    return { ok: false, reason: "negative_intent" };
  }
  if ((card.intents || []).some((item) => negative.has(item))) {
    return { ok: false, reason: "negative_intent" };
  }
  if (activation.mode === "explicit_only") {
    const needed = activation.requireAny.length ? activation.requireAny : card.intents || [];
    if (!needed.some((item) => positive.has(item))) return { ok: false, reason: "intent_required" };
  }
  if (activation.mode === "conditional") {
    const writing = `${plan.requirements.join(" ")} ${plan.query}`;
    const applies = (card.appliesWhen || []).some((item) => includesTerm(writing, item) || includesTerm(plan.query, item));
    const avoided = (card.avoidWhen || []).some((item) => includesTerm(writing, item));
    if (avoided) return { ok: false, reason: "negative_intent" };
    if ((card.appliesWhen || []).length && !applies && !(activation.requireAny || []).some((item) => positive.has(item))) {
      return { ok: false, reason: "intent_required" };
    }
  }
  return { ok: true, reason: activation.mode };
}

function fieldMatchScore(card, plan) {
  let score = 0;
  const matched = [];
  for (const [field, weight] of Object.entries(FIELD_WEIGHT)) {
    const text = (plan.fields?.[field] || []).join(" ");
    if (!text) continue;
    for (const topic of card.topics || []) {
      if (includesTerm(text, topic)) {
        score += 4 * weight;
        matched.push({ term: topic, field });
      }
    }
    for (const alias of card.aliases || []) {
      if (includesTerm(text, alias)) {
        score += 3 * weight;
        matched.push({ term: alias, field });
      }
    }
    const title = String(card.title || "").trim();
    if (title && includesTerm(text, title)) {
      score += 3 * weight;
      matched.push({ term: title, field });
    }
  }
  return { score, matched };
}

function bm25Score(queryTokens, docTokens, stats) {
  if (!queryTokens.length || !docTokens.length) return 0;
  const tf = new Map();
  for (const token of docTokens) tf.set(token, (tf.get(token) || 0) + 1);
  const k1 = 1.2;
  const b = 0.75;
  const dl = docTokens.length;
  let score = 0;
  for (const token of new Set(queryTokens)) {
    const freq = tf.get(token) || 0;
    if (!freq) continue;
    const df = stats.df.get(token) || 0;
    const idf = Math.log(1 + (stats.n - df + 0.5) / (df + 0.5));
    score += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (dl / stats.avgdl))));
  }
  return score;
}

function noteDocument(card) {
  return `${card.title || ""} ${card.summary || ""} ${(card.topics || []).join(" ")} ${(card.aliases || []).join(" ")} ${stripHeading(card.body)}`;
}

function buildBm25Stats(cards) {
  const docs = cards.map((card) => tokenize(noteDocument(card)));
  const df = new Map();
  let total = 0;
  for (const tokens of docs) {
    total += tokens.length;
    for (const token of new Set(tokens)) df.set(token, (df.get(token) || 0) + 1);
  }
  return { docs, df, n: Math.max(1, cards.length), avgdl: Math.max(1, total / Math.max(1, cards.length)) };
}

function normalize(value, max) {
  if (!max) return 0;
  return Math.max(0, Math.min(1, value / max));
}

function scoreNote(card, plan, stats, docTokens) {
  const keyword = fieldMatchScore(card, plan);
  const analysis = card.sourceType === "analysis" || card.source === "脚本分析";
  const queryText = [
    ...(plan.fields.requirements || []),
    ...(plan.fields.query || []),
    ...(analysis ? [] : plan.fields.sellingPoints || []),
    ...(analysis ? [] : plan.fields.subject || []),
    ...(plan.fields.facts || []),
    ...(analysis ? [] : plan.fields.sourceContent || []),
  ].join(" ");
  const queryTokens = tokenize(queryText);
  const bm25 = bm25Score(queryTokens, docTokens, stats);
  const semantic = cosine(ngrams(queryText), ngrams(noteDocument(card)));
  const hasManual = (card.topics || []).length + (card.aliases || []).length > 0;
  const topicNorm = normalize(keyword.score, 16);
  const bm25Norm = normalize(bm25, 8);
  const relevance = hasManual
    ? 0.35 * topicNorm + 0.25 * bm25Norm + 0.4 * semantic
    : 0.4 * bm25Norm + 0.6 * semantic;
  const intentHit = (card.intents || []).some((item) => plan.positiveIntents.includes(item))
    || (card.activation?.requireAny || []).some((item) => plan.positiveIntents.includes(item));
  const intent = intentHit ? 1 : 0;
  const niche = !plan.category || matchesNiche(card, plan.category) ? 1 : 0;
  const confidence = Math.max(0, Math.min(1, Number(card.confidence) || 0.7));
  const priority = normalize(card.priority || 0, 100);
  const final = 0.65 * relevance + 0.15 * intent + 0.1 * niche + 0.05 * confidence + 0.05 * priority;
  return {
    keyword: keyword.score,
    bm25,
    semantic,
    intent,
    relevance,
    final,
    matchedTerms: keyword.matched,
  };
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
  return buildQueryPlan(
    { category: options.category, query },
    { task: TASKS.has(askedTask) ? askedTask : "generate" }
  );
}

function similar(a, b) {
  return cosine(ngrams(`${a.title} ${a.summary}`), ngrams(`${b.title} ${b.summary}`)) >= 0.92;
}

function pickStructures(cards) {
  const ranked = cards
    .filter((card) => card.layer === "structure")
    .sort((a, b) => (b.priority || 0) - (a.priority || 0) || String(a.id).localeCompare(String(b.id)));
  const selected = [];
  const slotCount = {};
  const covered = new Set();
  for (const card of ranked) {
    const slot = card.slot || "body";
    const limit = SLOT_LIMIT[slot] ?? 1;
    if ((slotCount[slot] || 0) >= limit) continue;
    if (covered.has(slot) && slot !== "global") continue;
    selected.push(card);
    slotCount[slot] = (slotCount[slot] || 0) + 1;
    for (const item of card.covers || []) covered.add(item);
  }
  return selected;
}

function greedyPick(ranked, { limit, selected }) {
  const out = [];
  for (const card of ranked) {
    if (out.length >= limit) break;
    const group = String(card.conflictGroup || "").trim();
    if (group && [...selected, ...out].some((item) => item.conflictGroup === group)) continue;
    if ([...selected, ...out].some((item) => similar(item, card))) continue;
    out.push(card);
  }
  return out;
}

export function listKnowledgeCards(cards, options = {}) {
  const track = String(options.category || "").trim();
  return (Array.isArray(cards) ? cards : [])
    .filter((card) => card && card.title && card.body && usable(card))
    .filter((card) => matchesNiche(card, track))
    .sort(byLayer);
}

export function retrieveKnowledge(cards, options = {}) {
  const plan = planFromOptions(options);
  const asked = String(plan.query || "").trim();
  const listing = options.list === true;
  const pool = (Array.isArray(cards) ? cards : [])
    .map((card) => enrichKnowledgeCard(card))
    .filter((card) => card && card.title && card.body && usable(card))
    .filter((card) => matchesNiche(card, plan.category))
    .filter((card) => card.inject !== "prompt");

  if (listing) {
    const selected = pool.sort(byLayer);
    return {
      selected,
      injected: selected,
      brief: buildKnowledgeBrief(selected),
      trace: {
        task: plan.task,
        query: "",
        selected: selected.map((card) => card.id),
        injected: selected.map((card) => card.id),
        candidates: selected.map((card) => ({ id: card.id, selected: true, reason: "list" })),
      },
    };
  }

  const generationFallback = !asked && !options.input && !options.query;
  const applicable = pool.filter((card) => matchesTask(card, plan.task));
  const decisions = applicable.map((card) => ({ card, activation: activationDecision(card, plan) }));
  const allowed = decisions.filter((item) => item.activation.ok).map((item) => item.card);

  const required = allowed
    .filter((card) => card.enforcement === "required" || card.layer === "policy")
    .sort(byLayer);
  const principles = allowed
    .filter((card) => card.layer === "principle")
    .sort(byLayer)
    .slice(0, PRINCIPLE_LIMIT);
  const structures = pickStructures(allowed);
  const styles = allowed
    .filter((card) => card.layer === "style")
    .sort(byLayer)
    .slice(0, 1);

  const notePool = allowed.filter((card) => card.layer !== "principle" && card.layer !== "structure" && card.layer !== "policy" && card.layer !== "style");
  const stats = buildBm25Stats(notePool);
  const scored = notePool.map((card, index) => {
    const scores = generationFallback
      ? { keyword: 0, bm25: 0, semantic: 0, intent: 0, relevance: 0, final: 0, matchedTerms: [] }
      : scoreNote(card, plan, stats, stats.docs[index] || []);
    const always = card.activation?.mode === "always" || card.activation?.mode === "fallback";
    const explicit = card.activation?.mode === "explicit_only";
    return { card: { ...card, relevance: scores.relevance }, scores, always, explicit };
  });

  const rankedNotes = scored
    .filter((item) => {
      if (generationFallback) return false;
      if (item.explicit) return true;
      if (item.always && matchesTask(item.card, plan.task)) return item.scores.relevance >= 0.08 || plan.task === "rewrite";
      return item.scores.relevance >= 0.12 || item.scores.keyword > 0;
    })
    .sort((a, b) => b.scores.final - a.scores.final || (b.card.priority || 0) - (a.card.priority || 0) || String(a.card.id).localeCompare(String(b.card.id)));

  const core = [...required, ...principles, ...structures, ...styles];
  const notes = greedyPick(rankedNotes.map((item) => item.card), {
    limit: plan.task === "analyze" ? ANALYZE_NOTE_LIMIT : NOTE_LIMIT,
    selected: core,
  });

  const selected = [...core, ...notes]
    .filter((card, index, list) => list.findIndex((item) => item.id === card.id) === index)
    .sort(byLayer);

  const briefResult = buildKnowledgeBriefResult(selected);
  const selectedIds = new Set(selected.map((card) => card.id));
  const injectedIds = new Set(briefResult.injected.map((card) => card.id));
  const candidates = applicable.map((card) => {
    const decision = decisions.find((item) => item.card.id === card.id);
    const note = scored.find((item) => item.card.id === card.id);
    let reason = "filtered";
    if (!decision?.activation.ok) reason = decision?.activation.reason || "filtered";
    else if (injectedIds.has(card.id)) reason = "injected";
    else if (selectedIds.has(card.id)) reason = "budget_exceeded";
    else if (note && note.scores.relevance < 0.12 && note.scores.keyword <= 0 && !note.always && !note.explicit) reason = "below_threshold";
    else if (card.layer === "note") reason = "conflict_lost";
    else if (card.layer === "structure") reason = "slot_full";
    return {
      id: card.id,
      title: card.title,
      layer: card.layer,
      score: note ? note.scores.final : null,
      scores: note ? note.scores : null,
      matchedTerms: note ? note.scores.matchedTerms : [],
      selected: selectedIds.has(card.id),
      injected: injectedIds.has(card.id),
      reason,
    };
  });

  return {
    selected,
    injected: briefResult.injected,
    brief: briefResult.brief,
    citationManifest: briefResult.injected.map((card) => ({ id: card.id, title: card.title, representation: card.representation || "full" })),
    trace: {
      task: plan.task,
      query: plan.query,
      fields: plan.fields,
      positiveIntents: plan.positiveIntents,
      negativeIntents: plan.negativeIntents,
      retrieved: rankedNotes.map((item) => item.card.id),
      selected: selected.map((card) => card.id),
      injected: briefResult.injected.map((card) => card.id),
      candidates,
    },
  };
}

export function selectKnowledgeCards(cards, options = {}) {
  if (!options.input && !options.query && !options.task && !options.profile && options.list !== false) {
    return listKnowledgeCards(cards, options);
  }
  return retrieveKnowledge(cards, options).injected;
}

export function assertRetrievableCards(cards) {
  const list = Array.isArray(cards) ? cards : [];
  for (const card of list) {
    if (!card || typeof card !== "object") {
      const error = new Error("知识库卡片格式不对");
      error.code = "BAD_KNOWLEDGE";
      throw error;
    }
    if (!card.layer || !Array.isArray(card.niche)) {
      const error = new Error("知识库卡片缺少检索字段");
      error.code = "BAD_KNOWLEDGE";
      throw error;
    }
    if (card.topics != null && !Array.isArray(card.topics)) {
      const error = new Error("知识库卡片缺少检索字段 topics");
      error.code = "BAD_KNOWLEDGE";
      throw error;
    }
    if ((card.enforcement === "required" || card.layer === "policy") && !String(card.body || "").trim()) {
      const error = new Error("强制规则缺少正文");
      error.code = "BAD_KNOWLEDGE";
      throw error;
    }
    if (card.activation && card.activation.mode && !ACTIVATION_MODES.has(card.activation.mode)) {
      const error = new Error("知识库卡片 activation 不合法");
      error.code = "BAD_KNOWLEDGE";
      throw error;
    }
  }
  return list;
}

export function serializeKnowledgeCard(card) {
  const enriched = enrichKnowledgeCard(card);
  return {
    id: enriched.id,
    title: enriched.title,
    layer: enriched.layer,
    niche: Array.isArray(enriched.niche) ? enriched.niche : [],
    topics: Array.isArray(enriched.topics) ? enriched.topics : [],
    aliases: Array.isArray(enriched.aliases) ? enriched.aliases : [],
    tasks: Array.isArray(enriched.tasks) ? enriched.tasks : [],
    tasksDeclared: Boolean(enriched.tasksDeclared),
    enforcement: enriched.enforcement || defaultEnforcement(enriched.layer),
    inject: enriched.inject || "",
    conflictGroup: enriched.conflictGroup || "",
    slot: enriched.slot || "",
    covers: Array.isArray(enriched.covers) ? enriched.covers : [],
    activation: enriched.activation || parseActivation({}, enriched.layer, enriched.enforcement),
    appliesWhen: Array.isArray(enriched.appliesWhen) ? enriched.appliesWhen : [],
    avoidWhen: Array.isArray(enriched.avoidWhen) ? enriched.avoidWhen : [],
    intents: Array.isArray(enriched.intents) ? enriched.intents : [],
    priority: Number(enriched.priority) || 0,
    summary: enriched.summary || "",
    status: enriched.status || "confirmed",
    source: enriched.source || "",
    sourceType: enriched.sourceType || "",
    confidence: Number(enriched.confidence) || 0,
    evidenceCount: Number(enriched.evidenceCount) || 1,
    reviewStatus: enriched.reviewStatus || "",
    logicalId: enriched.logicalId || enriched.id,
    version: enriched.version || "",
    representations: representationsOf(enriched),
    file: enriched.file || "",
    body: enriched.body || "",
  };
}

function cardBlock(card, representation = "full") {
  const reps = representationsOf(card);
  const body = String(reps[representation] || reps.full || "")
    .replace(/^#\s+.+\n+/, "")
    .trim();
  return `### ${card.title}\nid: ${card.id}\n${body}`;
}

function takeBlocks(cards, budget, { allowOverflow = false, allowCompress = false } = {}) {
  const blocks = [];
  const kept = [];
  let used = 0;
  for (const card of cards) {
    const levels = allowCompress && card.enforcement !== "required" && card.layer !== "policy"
      ? ["full", "summary", "micro"]
      : ["full"];
    let chosen = "";
    let representation = "full";
    for (const level of levels) {
      const block = cardBlock(card, level);
      const next = used + block.length + (blocks.length ? 2 : 0);
      if (!blocks.length && block.length > budget && !allowOverflow && level !== levels[levels.length - 1]) continue;
      if (blocks.length && next > budget && !allowOverflow && level !== levels[levels.length - 1]) continue;
      if ((blocks.length && next > budget && !allowOverflow) || (!blocks.length && block.length > budget && !allowOverflow)) {
        chosen = "";
        break;
      }
      chosen = block;
      representation = level;
      break;
    }
    if (!chosen) continue;
    blocks.push(chosen);
    kept.push({ ...card, representation });
    used += chosen.length + (blocks.length > 1 ? 2 : 0);
  }
  return { blocks, kept, used };
}

function section(title, blocks) {
  if (!blocks.length) return "";
  return `## ${title}\n${blocks.join("\n\n")}`;
}

export function buildKnowledgeBriefResult(cards, { maxChars = 3600 } = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const required = list.filter((card) => card?.enforcement === "required" || card?.layer === "policy");
  const principles = list.filter((card) => card?.layer === "principle" && card?.enforcement !== "required");
  const structures = list.filter((card) => card?.layer === "structure" && card?.enforcement !== "required");
  const styles = list.filter((card) => card?.layer === "style" && card?.enforcement !== "required");
  const notes = list.filter((card) => !required.includes(card) && !principles.includes(card) && !structures.includes(card) && !styles.includes(card));

  const requiredTake = takeBlocks(required, maxChars, { allowOverflow: true });
  let remain = Math.max(0, maxChars - requiredTake.used);
  const noteReserve = notes.length ? Math.min(1400, Math.floor(maxChars * 0.4)) : 0;
  const coreBudget = Math.max(0, remain - noteReserve);
  const principleTake = takeBlocks(principles, coreBudget, { allowCompress: true });
  const afterPrinciple = Math.max(0, coreBudget - principleTake.used);
  const structureTake = takeBlocks(structures, afterPrinciple, { allowCompress: true });
  const afterStructure = Math.max(0, afterPrinciple - structureTake.used);
  const styleTake = takeBlocks(styles, afterStructure, { allowCompress: true });
  const coreUsed = principleTake.used + structureTake.used + styleTake.used;
  remain = Math.max(0, remain - coreUsed - (coreUsed ? 2 : 0));
  const noteTake = takeBlocks(notes, remain, { allowCompress: true });
  const injected = [...requiredTake.kept, ...principleTake.kept, ...structureTake.kept, ...styleTake.kept, ...noteTake.kept];
  const brief = [
    section("必须遵守", requiredTake.blocks),
    section("写作原则", principleTake.blocks),
    section("推荐结构", structureTake.blocks),
    section("风格", styleTake.blocks),
    section("可选经验", noteTake.blocks),
  ].filter(Boolean).join("\n\n").trim();
  return { brief, injected };
}

export function buildKnowledgeBrief(cards, options = {}) {
  return buildKnowledgeBriefResult(cards, options).brief;
}

export function assembleGenerationContext({
  knowledgeCards = [],
  style = "",
  lessons = "",
  maxChars = 5200,
} = {}) {
  const styleText = String(style || "").trim();
  const lessonText = String(lessons || "").trim();
  const reserved = (styleText ? styleText.length + 2 : 0) + (lessonText ? lessonText.length + 2 : 0);
  const knowledgeBudget = Math.max(800, maxChars - reserved);
  const built = buildKnowledgeBriefResult(knowledgeCards, { maxChars: knowledgeBudget });
  const brief = [styleText, lessonText, built.brief].filter(Boolean).join("\n\n");
  return {
    brief,
    injected: built.injected,
    citationManifest: built.injected.map((card) => ({ id: card.id, title: card.title })),
  };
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
  if (!list.length) {
    return (Array.isArray(citations) ? citations : []).filter((item) => item?.source !== "knowledge");
  }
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
    const card = list.find((entry) => entry.id === key) || list.find((entry) => entry.title === key);
    if (!card) continue;
    resolved.push({ source: "knowledge", id: card.id, title: card.title });
  }
  return resolved;
}

export function citationLabel(item) {
  const name = item?.source === "knowledge" ? "来自知识库" : "来自经验库";
  return `${name}：${item?.title || item?.id || ""}`;
}

export function knowledgeSection(file) {
  const name = String(file || "");
  if (name.startsWith("notes/learned-")) return "learned";
  if (name.startsWith("notes/")) return "notes";
  if (name.startsWith("principles/")) return "principles";
  if (name.startsWith("structures/")) return "structures";
  return "";
}
