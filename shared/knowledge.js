/**
 * 知识库卡片：生成时按任务、品类和用户字段检索。
 * 强制规则走独立通道，结构按职责选取，笔记走多路召回后再组装。
 * 用到哪一条，输出里写「来自知识库：卡片id」。
 */

import {
  CONCEPT_DICT_VERSION,
  cardConceptIds,
  conceptIdForTerm,
  expandPlanConcepts,
  methodNegated,
} from "./knowledge-concepts.js";
import { intentsToOperations, mergeIntentOperations, parseIntentInstructions, pendingInstructionsFromFields, validateIntentOperations } from "./knowledge-intent.js";
import { contentHash, estimateTokens } from "./knowledge-eval.js";
import { PROMPT_MANIFEST, verifyPromptManifest } from "./prompt-manifest.js";
import { compileKnowledgeRelease, compiledRuleActive, verifyCompiledManifest } from "./knowledge-compiler.js";
import { loadDefaultKnowledgeMarkdown } from "./knowledge-fs.js";
import { buildLexicalCorpus, cosine, includesTerm, ngrams, noteEligible, saturateScore, scoreNote, tokenize } from "./knowledge-score.js";
import { evaluateStructureSearch, missingRequiredSlots, pickStructures, renderStructureCard } from "./knowledge-structure.js";
import { mergeKnowledgeClaims } from "./knowledge-merge.js";
import { runRetrievalAblation as runAblation } from "./knowledge-ablation.js";
import { expandOneHop } from "./knowledge-relations.js";
import { inferAvailability, judgeExecutability, parseRequires } from "./knowledge-exec.js";
import { aggregateEvidence } from "./knowledge-evidence.js";
import { cardBlockedByConstraints, classifyGate, resolveEffectiveConstraints } from "./knowledge-constraints.js";
import { chooseContextPlan, leaveOneOutSets, planScore, resolveContextBudget, validateRenderedCoverage } from "./knowledge-context.js";
import { inferRepresentationCoverage, methodsCoveredByRepresentation } from "./knowledge-rules.js";
import { fuseCandidateRanks, semanticEligible, shadowSemanticRetrieve } from "./knowledge-semantic.js";

export { estimateTokens, contentHash } from "./knowledge-eval.js";
export { auditCitations, detectRestatement, evaluateKnowledgeUse } from "./knowledge-eval.js";
export { CONCEPTS, CONCEPT_DICT_VERSION, expandConcepts } from "./knowledge-concepts.js";
export { parseIntentInstructions, pendingInstructionsFromFields, intentsToOperations, validateIntentOperations, mergeIntentOperations } from "./knowledge-intent.js";
export { PROMPT_MANIFEST, verifyPromptManifest } from "./prompt-manifest.js";
export { compileKnowledgeRelease } from "./knowledge-compiler.js";
export { loadDefaultKnowledgeMarkdown } from "./knowledge-fs.js";
export { mergeKnowledgeClaims } from "./knowledge-merge.js";
export { saturateScore } from "./knowledge-score.js";
export { aggregateEvidence } from "./knowledge-evidence.js";
export { evaluateRetrievalCoverage, evaluateMethodCoverage, evaluateDeterministicCorrectness } from "./knowledge-eval.js";
export { expandOneHop } from "./knowledge-relations.js";
export { judgeExecutability, inferAvailability } from "./knowledge-exec.js";
export { resolveEffectiveConstraints, classifyGate } from "./knowledge-constraints.js";
export { resolveContextBudget, validateRenderedCoverage } from "./knowledge-context.js";
export { evaluateStructureSearch } from "./knowledge-structure.js";
export { shadowSemanticRetrieve, fuseCandidateRanks } from "./knowledge-semantic.js";

const LAYER_RANK = { policy: 0, principle: 1, structure: 2, style: 3, note: 4 };
const ENFORCEMENTS = new Set(["required", "preferred", "advisory"]);
const TASKS = new Set(["generate", "rewrite", "analyze"]);
const ACTIVATION_MODES = new Set(["always", "relevant", "explicit_only", "conditional", "fallback"]);
const OVERRIDE_MODES = new Set(["locked", "user_allowed"]);
const PRINCIPLE_LIMIT = 3;
const NOTE_LIMIT = 4;
const ANALYZE_NOTE_LIMIT = 8;
const SLOT_LIMIT = { global: 1, opening: 1, body: 2, proof: 1, transition: 1, closing: 1, cta: 1 };
const REQUIRED_SLOTS = ["global", "body"];
const METHOD_FIELD_WEIGHT = {
  requirements: 2,
  query: 1.8,
  sellingPoints: 1.2,
  facts: 1.2,
  subject: 0.2,
  sourceContent: 0.5,
};
const GENERIC_FIELD_WEIGHT = {
  requirements: 2,
  query: 1.8,
  sellingPoints: 1.3,
  subject: 1,
  facts: 1,
  sourceContent: 0.6,
};
const ENTITY_FIELD_WEIGHT = {
  requirements: 0.5,
  query: 0.8,
  sellingPoints: 0.8,
  facts: 0.8,
  subject: 1,
  sourceContent: 0.5,
};
const STOPWORDS = new Set([
  "这个", "一个", "我们", "他们", "可以", "不要", "没有", "还是", "因为", "所以", "如果", "然后",
  "就是", "不是", "自己", "什么", "怎么", "一下", "一种", "以及", "或者", "已经", "需要", "进行",
  "产品", "脚本", "画面", "文案", "时候", "东西", "现在", "之后", "之前", "这样", "那样", "比较",
  "便宜", "低价", "价格",
]);
const METHOD_HINT = /对比|结果|展示|开头|场景|证明|节奏|钩子|收尾|结构|画面|口播|断面|气泡|洗稿|音效/;

export const KNOWLEDGE_VERSIONS = {
  tokenizer: "zh-bigram-v2",
  concepts: CONCEPT_DICT_VERSION,
  score: "score-v5",
  budget: "budget-v5",
  knowledge: "cards-v5",
  template: "generate-v15",
};

export function runRetrievalAblation(options = {}) {
  return runAblation({ ...options, retrieveKnowledge });
}

export function defaultKnowledgeCards() {
  return loadDefaultKnowledgeMarkdown().map((item) => parseKnowledgeCard(item.raw, item.file));
}

export function defaultKnowledgeRelease() {
  return compileKnowledgeRelease(defaultKnowledgeCards());
}

function parseScalar(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (text === "true") return true;
  if (text === "false") return false;
  return text.replace(/^["']|["']$/g, "");
}

function indentOf(line) {
  const match = String(line || "").match(/^[ \t]*/);
  return match ? match[0].length : 0;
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
        const itemRest = listItem[1];
        const mapHead = itemRest.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
        if (mapHead) {
          const item = { [mapHead[1]]: parseScalar(mapHead[2]) };
          const itemIndent = indentOf(child);
          i += 1;
          while (i < lines.length && indentOf(lines[i]) > itemIndent) {
            const nestedLine = lines[i].trim();
            const nestedMatch = nestedLine.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
            if (nestedMatch) item[nestedMatch[1]] = parseScalar(nestedMatch[2]);
            i += 1;
          }
          list.push(item);
          continue;
        }
        list.push(parseScalar(itemRest));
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
        const itemLine = lines[i];
        const itemRest = itemLine.trim().replace(/^-\s+/, "");
        const mapHead = itemRest.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
        if (mapHead) {
          const item = { [mapHead[1]]: parseScalar(mapHead[2]) };
          const itemIndent = indentOf(itemLine);
          i += 1;
          while (i < lines.length && indentOf(lines[i]) > itemIndent) {
            const nestedLine = lines[i].trim();
            const nestedMatch = nestedLine.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
            if (nestedMatch) item[nestedMatch[1]] = parseScalar(nestedMatch[2]);
            i += 1;
          }
          nestedList.push(item);
          continue;
        }
        nestedList.push(parseScalar(itemRest));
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
    return value.map((item) => (item && typeof item === "object" ? item : String(item || "").trim())).filter((item) => (typeof item === "object" ? true : Boolean(item)));
  }
  return String(value || "")
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .split(/[,，]/)
    .map((item) => item.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

function parseStringList(value) {
  return parseList(value)
    .map((item) => (typeof item === "object" ? String(item.slot || item.id || "").trim() : String(item || "").trim()))
    .filter(Boolean);
}

function parsePriority(value, enforcement) {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "high") return 90;
  if (raw === "medium") return 50;
  if (raw === "low") return 20;
  if (!raw) {
    if (enforcement === "required") return 100;
    if (enforcement === "preferred") return 60;
    return 40;
  }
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

function defaultOverride(enforcement) {
  return enforcement === "required" ? "locked" : "user_allowed";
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


function extractKeywords(text, limit = 8) {
  const found = [];
  const seen = new Set();
  const chunks = String(text || "").match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const chunk of chunks) {
    const candidates = [];
    if (chunk.length <= 4) candidates.push(chunk);
    else {
      candidates.push(chunk.slice(0, 4), chunk.slice(-4));
      for (let i = 0; i <= chunk.length - 4; i += 2) candidates.push(chunk.slice(i, i + 4));
    }
    for (const word of candidates) {
      if (word.length < 2 || STOPWORDS.has(word) || seen.has(word)) continue;
      seen.add(word);
      found.push(word);
      if (found.length >= limit) return found;
    }
  }
  return found;
}

function splitAutoTerms(words) {
  const topicsAuto = [];
  const entities = [];
  for (const word of words) {
    if (METHOD_HINT.test(word) || conceptIdForTerm(word)) topicsAuto.push(word);
    else entities.push(word);
  }
  return { topicsAuto: topicsAuto.slice(0, 5), entities: entities.slice(0, 6) };
}

function representationText(value, fallback) {
  if (value && typeof value === "object") return String(value.text || value.full || value.summary || value.micro || fallback || "").trim();
  return String(value || fallback || "").trim();
}

function representationsOf(card) {
  const source = card.assembledBody || card.body;
  const body = stripHeading(source);
  const summary = String(card.assembledBody ? "" : card.summary || "").trim() || firstParagraph(source);
  const given = card.representations && typeof card.representations === "object" ? card.representations : {};
  const coverage = inferRepresentationCoverage({ ...card, representations: given, body: source });
  return {
    full: representationText(given.full, body),
    summary: representationText(given.summary, summary || clipText(body, 100)),
    micro: representationText(given.micro, clipText(summary || body, 36)),
    coverage,
  };
}

function parseActivation(raw, layer, enforcement) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const mode = ACTIVATION_MODES.has(String(source.mode || "").trim())
    ? String(source.mode).trim()
    : defaultActivation(layer, enforcement);
  return {
    mode,
    requireAny: parseStringList(source.require_any || source.requireAny),
    excludeAny: parseStringList(source.exclude_any || source.excludeAny),
    acceptPreferred: source.accept_preferred !== false && source.acceptPreferred !== false,
  };
}

function parseCovers(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => {
      if (item && typeof item === "object") {
        const slot = String(item.slot || "").trim();
        const mode = ["exclusive", "default", "shared"].includes(String(item.mode || "").trim())
          ? String(item.mode).trim()
          : "exclusive";
        return slot ? { slot, mode, overridable: item.overridable !== false && item.overridable !== "false" } : null;
      }
      const text = String(item || "").trim();
      if (!text) return null;
      const [slot, mode] = text.split(":");
      return { slot: slot.trim(), mode: ["exclusive", "default", "shared"].includes(mode) ? mode : "exclusive", overridable: true };
    }).filter(Boolean);
  }
  return parseStringList(raw).map((slot) => ({ slot, mode: "exclusive", overridable: false }));
}

function parseEvaluation(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return {
    type: String(raw.type || "").trim(),
    signals: parseStringList(raw.signals),
    minSignals: Number(raw.minSignals || raw.min_signals) || 1,
    citationRequired: raw.citationRequired === true || raw.citation_required === true,
    checks: Array.isArray(raw.checks)
      ? raw.checks.map((item) => {
        if (item && typeof item === "object") return item;
        const text = String(item || "").trim();
        const match = text.match(/^condition:\s*(.+)$/);
        return match ? { condition: match[1].trim() } : { condition: text };
      }).filter((item) => item.condition)
      : [],
  };
}

function parseSections(raw, body) {
  const sections = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw)) {
      if (value && typeof value === "object") {
        sections[key] = value;
        continue;
      }
      const text = String(value || "").trim();
      if (text) sections[key] = text;
    }
  }
  if (!Object.keys(sections).length) {
    const text = String(body || "");
    for (const slot of ["opening", "body", "closing"]) {
      const match = text.match(new RegExp(`(?:^|\\n)${slot}\\s*[:：]\\s*([^\\n]+)`));
      if (match) sections[slot] = match[1].trim();
    }
  }
  return sections;
}

export function enrichKnowledgeCard(card) {
  if (!card || typeof card !== "object") return card;
  const analysis = card.sourceType === "analysis" || card.source === "脚本分析" || String(card.file || "").startsWith("notes/learned-") || String(card.id || "").startsWith("learned-");
  const topics = Array.isArray(card.topics) ? card.topics.filter(Boolean) : [];
  const aliases = Array.isArray(card.aliases) ? card.aliases.filter(Boolean) : [];
  const casual = card.id === "low-price-surprise" || topics.includes("随拍");
  const activation = casual && (!card.activation || card.activation.mode === "relevant" || !card.activation.mode)
    ? { mode: "explicit_only", requireAny: ["opening.casual_surprise"], excludeAny: card.activation?.excludeAny || [], acceptPreferred: true }
    : card.activation;
  const intents = casual && !(card.intents || []).includes("opening.casual_surprise")
    ? [...(card.intents || []), "opening.casual_surprise"]
    : card.intents;
  card = { ...card, activation, intents };
  if (!analysis) {
    return { ...card, representations: representationsOf(card) };
  }
  const guessed = extractKeywords(`${card.title || ""} ${card.summary || ""} ${stripHeading(card.body)}`, 8);
  const split = splitAutoTerms(guessed);
  const casualGuess = guessed.includes("随拍") || /随拍/.test(`${card.title || ""} ${card.body || ""}`);
  return {
    ...card,
    topics,
    aliases,
    topicsAuto: (card.topicsAuto || []).length ? card.topicsAuto : split.topicsAuto,
    declaredEntities: Array.isArray(card.declaredEntities) ? card.declaredEntities : (card.entities || []),
    entities: (card.entities || []).length ? card.entities : split.entities,
    activation: casualGuess
      ? { mode: "explicit_only", requireAny: ["opening.casual_surprise"], excludeAny: [], acceptPreferred: true }
      : card.activation,
    intents: casualGuess ? [...new Set([...(card.intents || []), "opening.casual_surprise"])] : card.intents,
    summary: card.summary || firstParagraph(card.body),
    representations: representationsOf({ ...card, topics }),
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
  const declaredTasks = parseStringList(meta.tasks).filter((item) => TASKS.has(item));
  const activationMeta = meta.activation || (
    layer === "note" && declaredTasks.length === 1 && declaredTasks[0] === "rewrite"
      ? { mode: "always" }
      : meta.activation
  );
  const source = String(meta.source || "").trim();
  const sourceType = String(meta.source_type || meta.sourceType || "").trim()
    || (source === "脚本分析" || String(file || "").startsWith("notes/learned-") ? "analysis" : "");
  const representations = meta.representations && typeof meta.representations === "object" ? meta.representations : {};
  const overrideMode = OVERRIDE_MODES.has(String(meta.override_mode || meta.overrideMode || "").trim())
    ? String(meta.override_mode || meta.overrideMode).trim()
    : defaultOverride(enforcement);
  const card = {
    id: String(meta.id || file || title).trim(),
    title,
    layer,
    niche: parseStringList(meta.niche),
    topics: parseStringList(meta.topics || meta.topics_manual || meta.topicsManual),
    topicsAuto: parseStringList(meta.topics_auto || meta.topicsAuto),
    aliases: parseStringList(meta.aliases),
    concepts: parseStringList(meta.concepts),
    addresses: parseStringList(meta.addresses),
    applicableAttributes: parseStringList(meta.applicable_attributes || meta.applicableAttributes),
    methods: parseStringList(meta.methods),
    requires: parseRequires(meta.requires),
    forbids: parseStringList(meta.forbids),
    entities: parseStringList(meta.entities),
    declaredEntities: parseStringList(meta.entities),
    evidence: parseStringList(meta.evidence),
    tasks: declaredTasks.length ? declaredTasks : defaultTasks(layer),
    tasksDeclared: declaredTasks.length > 0,
    enforcement,
    overrideMode,
    inject: String(meta.inject || "").trim(),
    conflictGroup: String(meta.conflict_group || meta.conflictGroup || "").trim(),
    slot: String(meta.slot || "").trim(),
    covers: parseCovers(meta.covers),
    sections: parseSections(meta.sections, body),
    activation: parseActivation(activationMeta, layer, enforcement),
    appliesWhen: parseStringList(meta.applies_when || meta.appliesWhen),
    avoidWhen: parseStringList(meta.avoid_when || meta.avoidWhen),
    intents: parseStringList(meta.intents),
    evaluation: parseEvaluation(meta.evaluation),
    rules: Array.isArray(meta.rules) ? meta.rules : [],
    delivery: String(meta.delivery || "").trim(),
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
      full: representationText(representations.full, ""),
      summary: representationText(representations.summary, ""),
      micro: representationText(representations.micro, ""),
      coverage: representations,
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
    explicitInstruction: [input.explicitInstruction].map((item) => String(item || "").trim()).filter(Boolean),
    shots: Array.isArray(input.shots) ? input.shots.map((item) => String(item?.text || item || "").trim()).filter(Boolean) : [],
  };
}

export function buildQueryPlan(input = {}, { task } = {}) {
  const fields = fieldValues(input);
  const sourceScript = fields.sourceContent[0] || "";
  const askedTask = String(task || input.task || "").trim();
  const resolvedTask = TASKS.has(askedTask) ? askedTask : sourceScript ? "rewrite" : "generate";
  const intents = parseIntentInstructions(fields);
  const pendingInstructions = pendingInstructionsFromFields(fields);
  const baseConcepts = expandPlanConcepts(fields);
  const writing = [...fields.requirements, ...fields.query, ...fields.explicitInstruction].join(" ");
  const concepts = [...baseConcepts, ...expandOneHop(baseConcepts)]
    .filter((item) => !(item.suggested && methodNegated(writing, item.id)));
  const availability = inferAvailability(input);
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
    concepts,
    positiveIntents: intents.filter((item) => item.polarity === "positive" && !item.ambiguous).map((item) => item.intent),
    negativeIntents: intents.filter((item) => item.polarity === "negative" && !item.ambiguous).map((item) => item.intent),
    ambiguousIntents: intents.filter((item) => item.ambiguous).map((item) => item.intent),
    intents,
    pendingInstructions,
    availableFacts: availability.availableFacts,
    availableActions: availability.availableActions,
    availableAssets: availability.availableAssets,
    taskMode: availability.taskMode,
    fieldRoles: {
      subject: "fact",
      sellingPoints: "fact",
      facts: "fact",
      requirements: "instruction",
      sourceContent: "content",
      query: "query",
      explicitInstruction: "instruction",
    },
    wantsSuipai: intents.some((item) => item.intent === "opening.casual_surprise" && item.mode === "required" && !item.ambiguous)
      && !intents.some((item) => item.intent === "opening.casual_surprise" && item.mode === "forbidden"),
    operations: intentsToOperations(intents),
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
  const activation = card.activation || { mode: defaultActivation(card.layer, card.enforcement), requireAny: [], excludeAny: [], acceptPreferred: true };
  const positive = new Set(plan.positiveIntents);
  const negative = new Set(plan.negativeIntents);
  const ambiguous = new Set(plan.ambiguousIntents || []);
  if ((activation.excludeAny || []).some((item) => positive.has(item) || negative.has(item))) {
    return { ok: false, reason: "negative_intent" };
  }
  if ((card.intents || []).some((item) => negative.has(item))) {
    return { ok: false, reason: "negative_intent" };
  }
  const writingBan = [...(plan.requirements || []), ...(plan.fields?.query || []), ...(plan.fields?.explicitInstruction || [])].join("。");
  const methods = [...(card.methods || []), ...(card.concepts || []), ...(card.addresses || [])];
  const negatedMethods = methods.filter((id) => methodNegated(writingBan, id));
  if (negatedMethods.length && negatedMethods.length === methods.length) {
    return { ok: false, reason: "negative_intent" };
  }
  if (negatedMethods.length) {
    return { ok: true, reason: "partial_negative", suppressedMethods: negatedMethods };
  }
  const ambiguousHit = (card.intents || []).some((item) => ambiguous.has(item)) || (activation.requireAny || []).some((item) => ambiguous.has(item));
  if (ambiguousHit && (activation.mode === "explicit_only" || !(card.methods || []).some((id) => !(card.intents || []).includes(id)))) {
    return { ok: false, reason: "ambiguous_intent", gate: "soft" };
  }
  if (ambiguousHit) {
    return { ok: true, reason: "ambiguous_soft", gate: "soft", suppressedIntents: [...ambiguous] };
  }
  if (activation.mode === "explicit_only") {
    const needed = activation.requireAny.length ? activation.requireAny : card.intents || [];
    const accepted = needed.some((intent) => {
      const hit = (plan.intents || []).find((item) => item.intent === intent && !item.ambiguous);
      if (!hit || hit.polarity !== "positive") return false;
      if (hit.mode === "required") return true;
      return activation.acceptPreferred !== false && hit.mode === "preferred";
    });
    if (!accepted) return { ok: false, reason: "intent_required" };
  }
    const writing = `${(plan.requirements || []).join(" ")} ${(plan.sellingPoints || []).join(" ")} ${(plan.facts || []).join(" ")} ${plan.query}`;
  const avoided = (card.avoidWhen || []).some((item) => includesTerm(writing, item));
  if (avoided) return { ok: false, reason: "negative_intent" };
  if (activation.mode === "conditional") {
    const applies = (card.appliesWhen || []).some((item) => includesTerm(writing, item) || includesTerm(plan.query, item));
    if ((card.appliesWhen || []).length && !applies && !(activation.requireAny || []).some((item) => positive.has(item))) {
      return { ok: false, reason: "intent_required" };
    }
  }
  return { ok: true, reason: activation.mode };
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

function openingRequested(plan) {
  const rows = (plan?.intents || []).filter((item) => item.scope === "opening" && !item.ambiguous);
  return rows.some((item) => (item.mode === "required" || item.mode === "preferred")
    && !rows.some((other) => other.intent === item.intent && other.mode === "forbidden"));
}

function openingOverridden(plan) {
  if (!plan) return false;
  if (plan.task === "rewrite") return true;
  if (plan.wantsSuipai || openingRequested(plan)) return true;
  return (plan.intents || []).some((item) => item.intent === "opening.price" && item.mode === "forbidden" && !item.ambiguous);
}

function applySectionOverrides(cards, plan) {
  if (!openingOverridden(plan)) return cards;
  return cards.map((card) => renderStructureCard(card, { dropOpening: true }));
}

function sourceRank(card, plan) {
  if (card?.overrideMode === "locked") return 50;
  if (plan && (card?.intents || []).some((intent) => (plan.positiveIntents || []).includes(intent))) return 40;
  if (card?.sourceType === "account" || card?.reviewStatus === "account") return 30;
  if (card?.sourceType === "analysis" || card?.source === "脚本分析") return 10;
  return 20;
}

function cardMethodSet(card) {
  return new Set([...(card?.methods || []), ...(card?.concepts || []), ...(card?.addresses || [])].map((item) => String(item || "").trim()).filter(Boolean));
}

function infoSet(card) {
  return new Set([
    ...cardMethodSet(card),
    ...(card.requires?.availableActions || []),
    ...(card.requires?.visualFacts || []),
    ...(card.forbids || []),
    ...(card.appliesWhen || []),
    ...(card.avoidWhen || []),
    ...(card.evidence || []),
  ].map((item) => String(item || "").trim()).filter(Boolean));
}

function noveltyOf(card, selected) {
  const mine = infoSet(card);
  if (!mine.size) return 0.72;
  const seen = new Set((selected || []).flatMap((item) => [...infoSet(item)]));
  let fresh = 0;
  for (const id of mine) if (!seen.has(id)) fresh += 1;
  return 0.3 + 0.7 * (fresh / mine.size);
}

function utilityOf(card, selected) {
  const base = Math.max(0.05, Number(card.baseScore) || Number(card.relevance) || 0.05);
  const exec = card.executability?.status === "unknown" ? 0.82 : 1;
  return base * noveltyOf(card, selected) * exec;
}

function greedyPick(ranked, { limit, selected, plan }) {
  const pool = [...ranked];
  const out = [];
  while (out.length < limit && pool.length) {
    let bestIndex = -1;
    let bestUtility = -1;
    for (let i = 0; i < pool.length; i += 1) {
      const card = pool[i];
      const group = String(card.conflictGroup || "").trim();
      const occupants = [...selected, ...out].filter((item) => group && item.conflictGroup === group);
      if (occupants.some((item) => sourceRank(item, plan) >= sourceRank(card, plan))) continue;
      if ([...selected, ...out].some((item) => similar(item, card))) continue;
      const utility = utilityOf(card, [...selected, ...out]);
      if (utility > bestUtility) {
        bestUtility = utility;
        bestIndex = i;
      }
    }
    if (bestIndex < 0) break;
    const chosen = pool.splice(bestIndex, 1)[0];
    const group = String(chosen.conflictGroup || "").trim();
    if (group) {
      for (let i = out.length - 1; i >= 0; i -= 1) {
        if (out[i].conflictGroup === group && sourceRank(chosen, plan) > sourceRank(out[i], plan)) out.splice(i, 1);
      }
    }
    out.push(chosen);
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

function skipPromptCard(card, _options, _pool, task, release) {
  if (task === "analyze") return false;
  if (card.inject !== "prompt" && card.delivery !== "compiled") return false;
  return compiledRuleActive(release, card);
}

export function retrieveKnowledge(cards, options = {}) {
  const plan = planFromOptions(options);
  const asked = String(plan.query || "").trim();
  const listing = options.list === true;
  const ablation = options.ablation && typeof options.ablation === "object" ? options.ablation : {};
  if (ablation.mode === "source" && ablation.concepts === false) plan.concepts = [];
  const enrichedCards = (Array.isArray(cards) ? cards : []).map((card) => enrichKnowledgeCard(card));
  const release = compileKnowledgeRelease(enrichedCards);
  const manifest = options.promptManifest
    ? verifyCompiledManifest(options.promptManifest, enrichedCards)
    : verifyCompiledManifest(release.manifest, enrichedCards);
  if (options.promptManifest?.promptVersion && options.promptManifest.promptVersion !== KNOWLEDGE_VERSIONS.template && options.promptManifest.promptVersion !== release.manifest.promptVersion) {
    manifest.ok = false;
  }
  const corpus = ablation.mode === "source"
    ? buildLexicalCorpus(enrichedCards, { corpusVersion: `${release.corpus?.corpusVersion || "corpus"}-source`, ablation })
    : (release.lexicalIndex || buildLexicalCorpus(enrichedCards, { corpusVersion: release.corpus?.corpusVersion }));
  const constraintPool = enrichedCards
    .filter((card) => card && card.title && card.body && usable(card))
    .filter((card) => matchesNiche(card, plan.category));
  const pool = constraintPool
    .filter((card) => !skipPromptCard(card, options, cards, plan.task, release));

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
        versions: KNOWLEDGE_VERSIONS,
      },
    };
  }

  const generationFallback = !asked && !options.input && !options.query;
  const applicable = pool.filter((card) => matchesTask(card, plan.task));
  const decisions = applicable.map((card) => ({ card, activation: activationDecision(card, plan) }));
  const allowed = decisions.filter((item) => item.activation.ok).map((item) => {
    const executability = judgeExecutability(item.card, plan);
    return { ...item.card, executability, suppressedIntents: item.activation.suppressedIntents || [] };
  }).filter((card) => card.executability?.status !== "unsupported");
  const compiledActiveIds = (release.compiledRules || [])
    .filter((rule) => compiledRuleActive(release, { id: rule.id, logicalId: rule.logicalId, inject: "prompt", delivery: "compiled" }))
    .map((rule) => rule.logicalId);
  const constraintCards = constraintPool
    .filter((card) => matchesTask(card, plan.task))
    .map((card) => ({ ...card, _applicable: activationDecision(card, plan).ok }));
  const constraints = resolveEffectiveConstraints({
    plan,
    cards: constraintCards,
    compiledRules: release.compiledRules,
    compiledActiveIds: plan.task === "analyze" ? [] : compiledActiveIds,
  });
  const allowedConstrained = allowed.filter((card) => !cardBlockedByConstraints(card, constraints, plan).blocked);

  const openingOverridden = plan.wantsSuipai || (plan.intents || []).some((item) => item.scope === "opening" && item.mode === "required" && !item.ambiguous);
  const keepPolicy = (card) => {
    if (card.overrideMode === "locked") return true;
    return !(openingOverridden && (card.conflictGroup === "opening" || card.id === "sell-out-formula"));
  };
  const required = allowedConstrained
    .filter((card) => card.enforcement === "required")
    .filter(keepPolicy)
    .sort(byLayer);
  const defaultPolicies = allowedConstrained
    .filter((card) => card.layer === "policy" && card.enforcement !== "required")
    .filter(keepPolicy)
    .sort(byLayer);
  const principles = allowedConstrained
    .filter((card) => card.layer === "principle")
    .sort(byLayer)
    .slice(0, PRINCIPLE_LIMIT);
  const maxChars = Number(options.maxChars) > 0 ? Number(options.maxChars) : 3600;
  const budget = resolveContextBudget({
    maxChars,
    maxTokens: Number(options.maxTokens) > 0 ? Number(options.maxTokens) : 6000,
    reservedTokens: Number(options.reservedTokens) || 0,
  });
  const structureBudget = ablation.structureBudget === false ? undefined : maxChars;
  const structurePick = pickStructures(allowedConstrained, plan, { maxChars: structureBudget });
  const structures = structurePick.selected;
  const styles = allowedConstrained
    .filter((card) => card.layer === "style")
    .sort(byLayer)
    .slice(0, 1);

  const notePool = ablation.notes === false
    ? []
    : allowedConstrained.filter((card) => card.layer !== "principle" && card.layer !== "structure" && card.layer !== "policy" && card.layer !== "style");
  const semanticShadow = shadowSemanticRetrieve({
    cards: notePool,
    query: plan.query,
    vectors: options.semanticVectors,
    enabled: options.semanticShadow === true || ablation.semantic === true,
  });
  const semanticById = new Map((semanticShadow.hits || []).map((item) => [item.id, item.semanticScore]));
  const scored = notePool.map((card) => {
    const scores = generationFallback
      ? { keyword: 0, bm25: 0, bm25Norm: 0, charSimilarity: 0, lexicalSimilarity: 0, topicScore: 0, conceptScore: 0, intent: 0, relevance: 0, relevanceScore: 0, baseScore: 0, final: 0, entityOnly: false, methodEvidence: false, matchedTerms: [], matchedConcepts: [], channels: {}, evidence: { strong: false, independentMedium: 0, items: [] } }
      : scoreNote(card, plan, corpus, { ablation: { ...ablation, semanticScore: semanticById.get(card.id) } });
    if (semanticShadow.enabled) {
      scores.semantic = semanticById.get(card.id) || 0;
      scores.semanticEligible = semanticEligible({
        semanticScore: scores.semantic,
        explicitOnlyBlocked: card.activation?.mode === "explicit_only" && !activationDecision(card, plan).ok,
        negativeIntent: cardBlockedByConstraints(card, constraints, plan).blocked,
        methodsSatisfied: true,
        factsSatisfied: card.executability?.status !== "unsupported",
      });
    }
    const always = card.activation?.mode === "always" || card.activation?.mode === "fallback" || card.enforcement === "required";
    const explicit = card.activation?.mode === "explicit_only";
    scores.marginalUtility = (scores.baseScore || scores.final || 0);
    return { card: { ...card, relevance: scores.relevance, baseScore: scores.baseScore || scores.final, marginalUtility: scores.marginalUtility }, scores, always, explicit };
  });

  const rankedNotes = scored
    .filter((item) => {
      if (generationFallback) return false;
      if (item.scores.entityOnly) return false;
      if (item.explicit) return true;
      const asked = String((plan.fields?.query || []).join("") || "").trim();
      if (asked && asked.length <= 2 && !(item.scores.topicScore > 0) && !(item.scores.conceptScore > 0) && !(item.scores.intent > 0)) {
        return false;
      }
      if (item.always && matchesTask(item.card, plan.task)) return item.scores.relevance >= 0.08 || plan.task === "rewrite" || noteEligible(item.scores);
      return noteEligible(item.scores);
    })
    .sort((a, b) => b.scores.final - a.scores.final || (b.card.priority || 0) - (a.card.priority || 0) || String(a.card.id).localeCompare(String(b.card.id)));
  if (semanticShadow.enabled) {
    const fused = fuseCandidateRanks({
      lexical: rankedNotes.map((item) => item.card.id),
      semantic: (semanticShadow.hits || []).map((item) => item.id),
    });
    const order = new Map(fused.map((item, index) => [item.id, index]));
    rankedNotes.sort((a, b) => (order.get(a.card.id) ?? 999) - (order.get(b.card.id) ?? 999));
  }

  const structurePlans = (structurePick.alternatives && structurePick.alternatives.length)
    ? structurePick.alternatives
    : [{ planId: "P1", cards: structures, selected: structures.map((card) => card.id), utility: structurePick.plan?.utility || 0, cost: structurePick.plan?.tokenCost || 0 }];

  const assemblePlan = (planStructures) => {
    const core = [...required, ...defaultPolicies, ...principles, ...planStructures, ...styles];
    const notes = greedyPick(rankedNotes.map((item) => item.card), {
      limit: plan.task === "analyze" ? ANALYZE_NOTE_LIMIT : NOTE_LIMIT,
      selected: core,
      plan,
    });
    let selected = applySectionOverrides([...core, ...notes]
      .filter((card, index, list) => list.findIndex((item) => item.id === card.id) === index)
      .sort(byLayer), plan);
    const chosenIds = selected.map((card) => card.id);
    let briefResult = buildKnowledgeBriefResult(selected, { maxChars });
    const unusedStructures = allowedConstrained
      .filter((card) => card.layer === "structure" && !selected.some((item) => item.id === card.id))
      .sort((a, b) => (a.priority || 0) - (b.priority || 0));
    const injectedIds = new Set(briefResult.injected.map((card) => card.id));
    const missingSlots = missingRequiredSlots(briefResult.injected, allowedConstrained, plan.task);
    if (missingSlots.length || selected.some((card) => card.layer === "structure" && !injectedIds.has(card.id))) {
      const dropped = selected.filter((card) => card.layer === "structure" && !injectedIds.has(card.id));
      const replacements = [];
      for (const slot of [...new Set([...missingSlots, ...dropped.map((card) => card.slot || "body")])]) {
        const candidate = [...unusedStructures, ...allowedConstrained.filter((card) => card.layer === "structure")]
          .filter((card) => (card.slot || "body") === slot)
          .filter((card) => !briefResult.injected.some((item) => item.id === card.id))
          .sort((a, b) => stripHeading(a.body).length - stripHeading(b.body).length)[0];
        if (candidate) replacements.push(candidate);
      }
      if (replacements.length) {
        selected = [...briefResult.injected, ...replacements, ...selected.filter((card) => card.layer !== "structure")]
          .filter((card, index, list) => list.findIndex((item) => item.id === card.id) === index);
        briefResult = buildKnowledgeBriefResult(selected, { maxChars });
      }
    }
    const injectedAfterStructure = new Set(briefResult.injected.map((card) => card.id));
    const droppedNotes = selected.filter((card) => card.layer === "note" && !injectedAfterStructure.has(card.id));
    const droppedStructures = selected.filter((card) => card.layer === "structure" && !injectedAfterStructure.has(card.id));
    if (droppedNotes.length || droppedStructures.length) {
      const injectedCore = briefResult.injected.filter((card) => card.layer !== "note");
      const refillNotes = greedyPick(rankedNotes.map((item) => item.card), {
        limit: plan.task === "analyze" ? ANALYZE_NOTE_LIMIT : NOTE_LIMIT,
        selected: injectedCore,
        plan,
      });
      selected = [...injectedCore, ...refillNotes];
      briefResult = buildKnowledgeBriefResult(selected, { maxChars });
    }
    if (estimateTokens(briefResult.brief) > budget.knowledgeHardTokens) {
      const rank = (card) => {
        if (card.enforcement === "required" || card.layer === "policy") return 0;
        if (card.layer === "principle") return 1;
        if (card.layer === "structure") return 2;
        if (card.layer === "style") return 3;
        return 4;
      };
      const ordered = [...briefResult.injected].sort((a, b) => rank(a) - rank(b));
      const kept = [];
      for (const card of ordered) {
        const trial = buildKnowledgeBriefResult([...kept, card], { maxChars });
        if (rank(card) <= 2 || estimateTokens(trial.brief) <= budget.knowledgeHardTokens) kept.push(card);
      }
      briefResult = buildKnowledgeBriefResult(kept, { maxChars });
      if (estimateTokens(briefResult.brief) > budget.knowledgeHardTokens) {
        const compressedChars = Math.max(240, Math.floor(maxChars * (budget.knowledgeHardTokens / Math.max(estimateTokens(briefResult.brief), 1))));
        briefResult = buildKnowledgeBriefResult(kept, { maxChars: compressedChars });
      }
    }
    return {
      selected: briefResult.injected,
      chosenIds,
      briefResult,
      score: planScore({
        injected: briefResult.injected,
        constraints,
        brief: briefResult.brief,
        budget,
      }),
    };
  };

  const planned = structurePlans.map((item) => ({
    planId: item.planId,
    ...assemblePlan(item.cards || structures),
  }));
  const winner = chooseContextPlan(planned) || assemblePlan(structures);
  let selected = winner.selected;
  let briefResult = winner.briefResult;
  const chosenIds = winner.chosenIds;
  const injectedCards = briefResult.injected;
  selected = injectedCards;
  const renderedCoverage = validateRenderedCoverage({
    injected: injectedCards,
    constraints: {
      ...constraints,
      availableSlots: [...new Set(allowedConstrained.filter((card) => card.layer === "structure").flatMap((card) => [card.slot || "body", ...(card.covers || []).map((cover) => cover.slot)]))],
      expectStructures: allowedConstrained.some((card) => card.layer === "structure"),
    },
    task: plan.task,
  });

  const selectedIds = new Set(chosenIds);
  const finalInjected = new Set(injectedCards.map((card) => card.id));
  const candidates = applicable.map((card) => {
    const decision = decisions.find((item) => item.card.id === card.id);
    const note = scored.find((item) => item.card.id === card.id);
    let reason = "filtered";
    if (!decision?.activation.ok) reason = decision?.activation.reason || "filtered";
      else if (judgeExecutability(card, plan).status === "unsupported") reason = "unsupported";
      else if (cardBlockedByConstraints(card, constraints, plan).blocked) reason = "negative_intent";
    else if (finalInjected.has(card.id)) reason = "injected";
    else if (selectedIds.has(card.id)) reason = "budget_exceeded";
    else if (note?.scores.entityOnly) reason = "entity_only";
    else if (note && !noteEligible(note.scores) && !note.always && !note.explicit) reason = "below_threshold";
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
      injected: finalInjected.has(card.id),
      reason,
      gate: classifyGate(reason),
    };
  });

  return {
    selected,
    injected: briefResult.injected,
    brief: briefResult.brief,
    citationManifest: briefResult.injected.map((card) => ({
      id: card.id,
      title: card.title,
      version: card.version || "",
      representation: card.representation || "full",
      sections: Object.keys(card.sections || {}),
      renderedHash: contentHash(card.assembledBody || card.body || ""),
      coversMethods: methodsCoveredByRepresentation(card, card.representation || "full"),
    })),
    executionManifest: {
      constraints,
      compiledRules: (release.compiledRules || []).map((rule) => ({
        logicalId: rule.logicalId,
        delivery: "compiled",
        enabled: !constraints.overriddenRules.includes(rule.logicalId),
        sourceHash: rule.sourceHash,
        compiledHash: rule.compiledHash,
      })),
      injected: briefResult.injected.map((card) => card.id),
      renderedCoverage,
    },
    effectiveConstraints: constraints,
    trace: {
      task: plan.task,
      query: plan.query,
      fields: plan.fields,
      concepts: plan.concepts,
      positiveIntents: plan.positiveIntents,
      negativeIntents: plan.negativeIntents,
      ambiguousIntents: plan.ambiguousIntents,
      retrieved: rankedNotes.map((item) => item.card.id),
      selected: chosenIds,
      injected: injectedCards.map((card) => card.id),
      candidates,
      promptManifest: manifest,
      compiledRules: release.compiledRules.map((rule) => {
        const openingOverridden = plan.wantsSuipai || (plan.intents || []).some((item) => item.scope === "opening" && (item.mode === "required" || item.mode === "forbidden") && !item.ambiguous);
        const enabled = !(rule.logicalId === "sell-out-formula" && openingOverridden && rule.overrideMode !== "locked");
        return {
          logicalId: rule.logicalId,
          compiled: true,
          applicable: true,
          enabled,
          reason: enabled ? "compiled" : "overridden_by_user",
          sourceHash: rule.sourceHash,
          compiledHash: rule.compiledHash,
        };
      }),
      knowledgeRelease: {
        releaseId: release.releaseId,
        ok: release.ok,
        compiledRules: release.compiledRules.map((rule) => ({
          logicalId: rule.logicalId,
          sourceHash: rule.sourceHash,
          compiledHash: rule.compiledHash,
        })),
      },
      corpus: {
        corpusVersion: corpus.corpusVersion,
        documentCount: corpus.documentCount,
        averageDocumentLength: corpus.averageDocumentLength,
        tokenizerVersion: corpus.tokenizerVersion,
      },
      structurePlan: {
        ...structurePick.plan,
        chosenPlanId: winner.planId || "P1",
      },
      pendingInstructions: plan.pendingInstructions,
      operations: plan.operations || [],
      effectiveConstraints: constraints,
      renderedCoverage,
      budget,
      hardBudgetOverflow: estimateTokens(briefResult.brief) > budget.knowledgeHardTokens,
      semanticShadow,
      deliveryProtocol: manifest.ok ? "compiled_snapshot" : "rebuild_snapshot",
      versions: KNOWLEDGE_VERSIONS,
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
    topicsAuto: Array.isArray(enriched.topicsAuto) ? enriched.topicsAuto : [],
    aliases: Array.isArray(enriched.aliases) ? enriched.aliases : [],
    concepts: Array.isArray(enriched.concepts) ? enriched.concepts : [],
    addresses: Array.isArray(enriched.addresses) ? enriched.addresses : [],
    applicableAttributes: Array.isArray(enriched.applicableAttributes) ? enriched.applicableAttributes : [],
    methods: Array.isArray(enriched.methods) ? enriched.methods : [],
    requires: enriched.requires || parseRequires(),
    forbids: Array.isArray(enriched.forbids) ? enriched.forbids : [],
    entities: Array.isArray(enriched.entities) ? enriched.entities : [],
    tasks: Array.isArray(enriched.tasks) ? enriched.tasks : [],
    tasksDeclared: Boolean(enriched.tasksDeclared),
    enforcement: enriched.enforcement || defaultEnforcement(enriched.layer),
    overrideMode: enriched.overrideMode || defaultOverride(enriched.enforcement),
    inject: enriched.inject || "",
    conflictGroup: enriched.conflictGroup || "",
    slot: enriched.slot || "",
    covers: Array.isArray(enriched.covers) ? enriched.covers : [],
    sections: enriched.sections || {},
    activation: enriched.activation || parseActivation({}, enriched.layer, enriched.enforcement),
    appliesWhen: Array.isArray(enriched.appliesWhen) ? enriched.appliesWhen : [],
    avoidWhen: Array.isArray(enriched.avoidWhen) ? enriched.avoidWhen : [],
    intents: Array.isArray(enriched.intents) ? enriched.intents : [],
    evaluation: enriched.evaluation || {},
    delivery: enriched.delivery || "",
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
  const assembled = String(card.assembledBody || "").replace(/^#\s+.+\n+/, "").trim();
  const body = String((representation === "full" && assembled) || reps[representation] || assembled || reps.full || "")
    .replace(/^#\s+.+\n+/, "")
    .trim();
  return `### ${card.title}\nid: ${card.id}\n${body}`;
}

function representationValue(level) {
  if (level === "micro") return 0.55;
  if (level === "summary") return 0.85;
  return 1;
}

function takeBlocks(cards, budget, { allowOverflow = false, allowCompress = false } = {}) {
  const blocks = [];
  const kept = [];
  let used = 0;
  for (const card of cards) {
    const levels = allowCompress && card.enforcement !== "required" && card.layer !== "policy"
      ? ["micro", "summary", "full"]
      : ["full"];
    let chosen = "";
    let representation = "full";
    if (allowCompress && levels[0] !== "full") {
      let best = null;
      for (const level of ["micro", "summary", "full"]) {
        const block = cardBlock(card, level);
        const next = used + block.length + (blocks.length ? 2 : 0);
        if (next > budget && !allowOverflow) continue;
        const gain = representationValue(level);
        if (!best || gain > best.gain) best = { block, level, gain, length: block.length };
      }
      if (best) {
        const upgrades = ["micro", "summary", "full"];
        let current = best;
        for (const level of upgrades) {
          if (representationValue(level) <= representationValue(current.level)) continue;
          const block = cardBlock(card, level);
          const extra = block.length - current.length;
          const next = used + block.length + (blocks.length ? 2 : 0);
          if (extra <= 0 || next > budget) continue;
          const gain = (representationValue(level) - representationValue(current.level)) / extra;
          if (gain >= 0.001) current = { block, level, gain: representationValue(level), length: block.length };
        }
        chosen = current.block;
        representation = current.level;
      }
    } else {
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
  const principleFloor = principles.length ? Math.min(200, remain) : 0;
  const structureFloor = structures.length ? Math.min(300, Math.max(0, remain - principleFloor)) : 0;
  const noteReserve = notes.length ? Math.min(1400, Math.max(80, Math.floor(maxChars * 0.4)), Math.max(0, remain - principleFloor - structureFloor)) : 0;
  const coreBudget = Math.max(0, remain - noteReserve);
  const principleTake = takeBlocks(principles, Math.max(principleFloor, Math.min(600, coreBudget)), { allowCompress: true });
  const afterPrinciple = Math.max(0, coreBudget - principleTake.used);
  const structureTake = takeBlocks(structures, Math.max(structureFloor, Math.min(1000, afterPrinciple + noteReserve)), { allowCompress: true });
  const afterStructure = Math.max(0, remain - principleTake.used - structureTake.used);
  const styleTake = takeBlocks(styles, Math.min(400, afterStructure), { allowCompress: true });
  remain = Math.max(0, remain - principleTake.used - structureTake.used - styleTake.used);
  const leftoverNotes = greedyPick(notes, {
    limit: notes.length,
    selected: [...requiredTake.kept, ...principleTake.kept, ...structureTake.kept, ...styleTake.kept],
    plan: null,
  });
  const noteTake = takeBlocks(leftoverNotes, remain, { allowCompress: true });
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
  reservedTokens = 0,
  maxTokens = 6000,
} = {}) {
  const styleText = String(style || "").trim();
  const lessonText = String(lessons || "").trim();
  const reserved = (styleText ? styleText.length + 2 : 0) + (lessonText ? lessonText.length + 2 : 0);
  const knowledgeBudget = Math.max(800, maxChars - reserved);
  const budget = resolveContextBudget({
    maxChars: knowledgeBudget,
    maxTokens,
    reservedTokens,
    reservedChars: reserved,
  });
  let built = buildKnowledgeBriefResult(knowledgeCards, { maxChars: knowledgeBudget });
  if (estimateTokens([styleText, lessonText, built.brief].filter(Boolean).join("\n\n")) + (Number(reservedTokens) || 0) > maxTokens) {
    const rank = (card) => {
      if (card.enforcement === "required" || card.layer === "policy") return 0;
      if (card.layer === "principle") return 1;
      if (card.layer === "structure") return 2;
      if (card.layer === "style") return 3;
      return 4;
    };
    const kept = [];
    for (const card of [...built.injected].sort((a, b) => rank(a) - rank(b))) {
      const trial = buildKnowledgeBriefResult([...kept, card], { maxChars: knowledgeBudget });
      const trialBrief = [styleText, lessonText, trial.brief].filter(Boolean).join("\n\n");
      if (rank(card) <= 2 || estimateTokens(trialBrief) + (Number(reservedTokens) || 0) <= maxTokens) kept.push(card);
    }
    built = buildKnowledgeBriefResult(kept, { maxChars: knowledgeBudget });
  }
  const brief = [styleText, lessonText, built.brief].filter(Boolean).join("\n\n");
  const tokenEstimate = {
    brief: estimateTokens(brief),
    reserved: Number(reservedTokens) || 0,
    total: estimateTokens(brief) + (Number(reservedTokens) || 0),
    maxTokens,
    overLimit: estimateTokens(brief) + (Number(reservedTokens) || 0) > maxTokens,
    knowledgeHardTokens: budget.knowledgeHardTokens,
  };
  return {
    brief,
    injected: built.injected,
    budget,
    citationManifest: built.injected.map((card) => ({
      id: card.id,
      title: card.title,
      version: card.version || "",
      representation: card.representation || "full",
      renderedHash: contentHash(card.assembledBody || card.body || ""),
    })),
    tokenEstimate,
  };
}

function citationLines(raw) {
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
    if (!title) continue;
    citations.push({
      source: match[1] === "知识库" ? "knowledge" : "experience",
      title,
    });
  }
  return citations;
}

export function parseCitationsRaw(raw) {
  return citationLines(raw);
}

export function parseCitations(raw) {
  return citationLines(raw).filter((item) => {
    const title = item.title;
    return title && title !== "无" && title !== "没有" && title !== "标题" && title !== "卡片id";
  });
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

export function buildGenerationAblationContexts({ cards = [], input = {}, oracleNotes = null } = {}) {
  const base = retrieveKnowledge(cards, { category: input.category, input, ablation: { notes: false, mode: "channel" } });
  const full = retrieveKnowledge(cards, { category: input.category, input });
  const split = (result) => ({
    brief: result.brief,
    injected: result.injected,
    notes: (result.injected || []).filter((card) => card.layer === "note"),
    structures: (result.injected || []).filter((card) => card.layer === "structure"),
    principles: (result.injected || []).filter((card) => card.layer === "principle"),
  });
  return {
    A: { brief: "", injected: [], notes: [], structures: [], principles: [] },
    B: split(base),
    C: split(full),
    D: Array.isArray(oracleNotes) ? (() => {
      const injected = [...(full.injected || []).filter((card) => card.layer !== "note"), ...oracleNotes];
      return split({
        ...full,
        injected,
        brief: buildKnowledgeBrief(injected),
      });
    })() : null,
    E: (() => {
      const core = (full.injected || []).filter((card) => card.layer !== "note");
      const selectedNotes = (full.injected || []).filter((card) => card.layer === "note");
      const budget = selectedNotes.reduce((sum, card) => sum + String(card.body || "").length, 0);
      const distractors = [];
      let used = 0;
      const pool = (cards || [])
        .filter((card) => card.layer === "note")
        .filter((card) => !selectedNotes.some((item) => item.id === card.id))
        .filter((card) => card.activation?.mode !== "explicit_only")
        .sort((a, b) => String(a.body || "").length - String(b.body || "").length || String(a.id).localeCompare(String(b.id)));
      for (const card of pool) {
        const length = String(card.body || "").length;
        if (budget <= 0) break;
        if (used + length > budget * 1.15 && used > 0) continue;
        if (used === 0 && length > budget * 1.15) continue;
        distractors.push(card);
        used += length;
        if (used >= budget) break;
      }
      const injected = [...core, ...distractors];
      return {
        ...split({ ...full, injected, brief: buildKnowledgeBrief(injected) }),
        budget,
      };
    })(),
  };
}

export function leaveOneOutAblation({ cards = [], input = {}, targetId = "" } = {}) {
  const full = retrieveKnowledge(cards, { category: input.category, input });
  const direct = leaveOneOutSets(full.injected || [], targetId);
  const replanned = retrieveKnowledge((cards || []).filter((card) => card.id !== targetId), { category: input.category, input });
  return {
    full: full.injected.map((card) => card.id),
    direct: direct.direct.map((card) => card.id),
    replanned: (replanned.injected || []).map((card) => card.id),
  };
}

export function createLexicalRetriever() {
  return {
    retrieve(plan, candidates) {
      return retrieveKnowledge(candidates, { input: plan, category: plan.category, task: plan.task }).injected;
    },
  };
}
