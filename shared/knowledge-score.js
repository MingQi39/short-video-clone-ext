/**
 * 笔记相关性：稳定 BM25 语料、可用通道归一化、分级证据。
 */

import { CONCEPTS, cardConceptIds, conceptIdForTerm, conceptMatchStrength, conceptTypeOf, expandConcepts } from "./knowledge-concepts.js";
import { aggregateEvidence, findSpan, makeEvidence, summarizeEvidence } from "./knowledge-evidence.js";

export const SCORE_WEIGHTS = {
  topic: 0.4,
  auto: 0.2,
  concept: 0.25,
  lexical: 0.35,
};

export function tokenize(text, { bigrams = true } = {}) {
  const raw = String(text || "").toLowerCase();
  const tokens = [];
  const latin = raw.match(/[a-z0-9_]+/g) || [];
  tokens.push(...latin.filter((item) => item.length > 1));
  const hans = raw.match(/[\u4e00-\u9fff]+/g) || [];
  for (const chunk of hans) {
    if (chunk.length === 1) continue;
    tokens.push(chunk);
    if (!bigrams) continue;
    for (let i = 0; i < chunk.length - 1; i += 1) tokens.push(chunk.slice(i, i + 2));
  }
  return tokens;
}

function sourceDropsNgrams(ablation = {}) {
  return ablation.mode === "source" && ablation.ngram === false;
}

export function ngrams(text) {
  const compact = String(text || "").toLowerCase().replace(/\s+/g, "");
  const grams = [];
  for (let i = 0; i < compact.length - 1; i += 1) grams.push(compact.slice(i, i + 2));
  return grams;
}

export function cosine(a, b) {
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

const LONGER_TERMS = (() => {
  const terms = new Set();
  for (const spec of Object.values(CONCEPTS)) {
    for (const item of [spec.canonical, ...(spec.aliases || []), ...(spec.weakAliases || [])]) {
      const word = String(item || "").trim().toLowerCase();
      if (word.length > 1) terms.add(word);
    }
  }
  return [...terms].sort((a, b) => b.length - a.length);
})();

function coveredByLongerTerm(hay, word, at) {
  return LONGER_TERMS.some((longer) => {
    if (longer.length <= word.length || !longer.includes(word)) return false;
    let from = 0;
    while (from <= hay.length) {
      const longerAt = hay.indexOf(longer, from);
      if (longerAt < 0) return false;
      if (at >= longerAt && at + word.length <= longerAt + longer.length) return true;
      from = longerAt + 1;
    }
    return false;
  });
}

export function includesTerm(text, term) {
  const word = String(term || "").trim().toLowerCase();
  const hay = String(text || "").toLowerCase();
  if (word.length <= 1 || !hay.includes(word)) return false;
  let from = 0;
  while (from <= hay.length) {
    const at = hay.indexOf(word, from);
    if (at < 0) return false;
    if (!coveredByLongerTerm(hay, word, at)) return true;
    from = at + 1;
  }
  return false;
}

export function saturateScore(raw, k = 6) {
  const value = Math.max(0, Number(raw) || 0);
  const denom = value + (Number(k) || 1);
  return denom ? value / denom : 0;
}

function stripHeading(body) {
  return String(body || "")
    .replace(/^#\s+.+\n+/, "")
    .trim();
}

export function noteDocument(card, { ablation = {} } = {}) {
  const source = ablation.mode === "source";
  const topics = source && ablation.manualTopics === false ? "" : `${(card.topics || []).join(" ")} ${(card.aliases || []).join(" ")}`;
  const concepts = source && ablation.concepts === false ? "" : `${(card.concepts || []).join(" ")} ${(card.methods || []).join(" ")} ${(card.addresses || []).join(" ")}`;
  const auto = source && ablation.autoTopics === false ? "" : (card.topicsAuto || []).join(" ");
  return `${card.title || ""} ${card.summary || ""} ${topics} ${concepts} ${auto} ${stripHeading(card.assembledBody || card.body)}`;
}

export function usableNote(card) {
  const status = card?.status || "confirmed";
  const layer = card?.layer || "note";
  return Boolean(card?.title && card?.body && (status === "confirmed" || status === "note") && layer === "note");
}

export function buildLexicalCorpus(cards, { tokenizerVersion = "zh-bigram-v2", corpusVersion = "", ablation = {} } = {}) {
  const notes = (Array.isArray(cards) ? cards : []).filter(usableNote);
  const bigrams = !sourceDropsNgrams(ablation);
  const docs = notes.map((card) => ({ id: card.id, tokens: tokenize(noteDocument(card, { ablation }), { bigrams }) }));
  const df = new Map();
  let total = 0;
  for (const doc of docs) {
    total += doc.tokens.length;
    for (const token of new Set(doc.tokens)) df.set(token, (df.get(token) || 0) + 1);
  }
  const documentCount = notes.length;
  const averageDocumentLength = documentCount ? total / documentCount : 0;
  const version = corpusVersion || `corpus-${documentCount}-${Math.round(averageDocumentLength * 10)}`;
  return {
    corpusVersion: version,
    documentCount,
    averageDocumentLength,
    tokenizerVersion,
    df,
    n: Math.max(1, documentCount),
    avgdl: Math.max(1, averageDocumentLength || 1),
    docsById: new Map(docs.map((doc) => [doc.id, doc.tokens])),
  };
}

export function bm25Score(queryTokens, docTokens, stats) {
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

function fieldWeightsFor(card, kind, ablation = {}) {
  if (kind === "entity") {
    return { requirements: 0.5, query: 0.8, sellingPoints: 0.8, facts: 0.8, subject: 1, sourceContent: 0.5 };
  }
  if (card.sourceType === "analysis" || card.source === "脚本分析") {
    return { requirements: 2, query: 1.8, sellingPoints: 1.2, facts: 1.2, subject: 0.2, sourceContent: 0.5 };
  }
  return {
    requirements: 2,
    query: 1.8,
    sellingPoints: ablation.manualTopics === false ? 0 : 1.3,
    subject: 1,
    facts: 1,
    sourceContent: 0.6,
  };
}

function groupedTermScore(card, plan, terms, baseWeight, kind, ablation) {
  const groups = new Map();
  const matched = [];
  const weights = fieldWeightsFor(card, kind, ablation);
  for (const [field, weight] of Object.entries(weights)) {
    const text = (plan.fields?.[field] || []).join(" ");
    if (!text) continue;
    const hits = terms.filter((term) => includesTerm(text, term)).sort((a, b) => String(b).length - String(a).length);
    const kept = [];
    for (const term of hits) {
      if (kept.some((longer) => String(longer).includes(term) && longer !== term)) continue;
      kept.push(term);
      const score = baseWeight * weight;
      groups.set(term, Math.max(groups.get(term) || 0, score));
      matched.push({ term, field, span: `${field}:${term}` });
    }
  }
  let raw = 0;
  for (const value of groups.values()) raw += value;
  return { raw, matched };
}

function channelAvailability(card) {
  return {
    topic: (card.topics || []).length + (card.aliases || []).length > 0,
    auto: (card.topicsAuto || []).length > 0,
    concept: (card.concepts || []).length > 0,
    lexical: true,
  };
}

function evidenceQuality(available) {
  if (available.topic || available.concept) return 1;
  if (available.auto) return 0.92;
  return 0.85;
}

function queryTextOf(plan) {
  return [
    ...(plan.fields?.requirements || []),
    ...(plan.fields?.query || []),
    ...(plan.fields?.sellingPoints || []),
    ...(plan.fields?.subject || []),
    ...(plan.fields?.facts || []),
    ...(plan.fields?.sourceContent || []),
  ].join(" ");
}

function fieldHit(plan, term) {
  for (const field of ["requirements", "query", "sellingPoints", "facts", "subject", "sourceContent", "explicitInstruction"]) {
    const text = (plan.fields?.[field] || []).join(" ");
    if (includesTerm(text, term)) {
      return { sourceField: field, text, ...findSpan(text, term) };
    }
  }
  const query = String(plan.query || "");
  if (includesTerm(query, term)) return { sourceField: "query", text: query, ...findSpan(query, term) };
  return { sourceField: "query", text: query, start: -1, end: -1 };
}

function collectEvidence(card, plan, scores, ablation = {}) {
  const items = [];
  const queryText = queryTextOf(plan);
  const intentHit = (card.intents || []).some((item) => plan.positiveIntents.includes(item))
    || (card.activation?.requireAny || []).some((item) => plan.positiveIntents.includes(item));
  if (intentHit) {
    const intent = (card.intents || []).find((item) => plan.positiveIntents.includes(item)) || "explicit_intent";
    items.push(makeEvidence({
      channel: "intent",
      sourceField: "requirements",
      matchedText: intent,
      conceptId: intent,
      evidenceType: "intent",
      strength: "strong",
      grade: "strong",
      kind: "intent",
      span: "intent",
    }));
  }
  if (ablation.manualTopics !== false) {
    const topicHits = [...(card.topics || [])].filter((term) => includesTerm(queryText, term) || includesTerm(plan.query, term))
      .sort((a, b) => String(b).length - String(a).length);
    const keptTopics = [];
    for (const term of topicHits) {
      if (keptTopics.some((longer) => String(longer).includes(term) && longer !== term)) continue;
      keptTopics.push(term);
      const loc = fieldHit(plan, term);
      const weak = WEAK_TERMS.has(String(term).toLowerCase());
      items.push(makeEvidence({
        channel: "topic",
        sourceField: loc.sourceField,
        matchedText: term,
        start: loc.start,
        end: loc.end,
        conceptId: conceptIdForTerm(term),
        evidenceType: "method",
        strength: weak ? "weak" : "strong",
        grade: weak ? "weak" : "strong",
        kind: "topic",
        span: `topic:${term}`,
      }));
    }
    const aliasHits = [...(card.aliases || [])].filter((term) => includesTerm(queryText, term) || includesTerm(plan.query, term))
      .sort((a, b) => String(b).length - String(a).length);
    const keptAliases = [];
    for (const term of aliasHits) {
      if (keptAliases.some((longer) => String(longer).includes(term) && longer !== term) || keptTopics.some((topic) => String(topic).includes(term))) continue;
      keptAliases.push(term);
      const loc = fieldHit(plan, term);
      const weak = WEAK_TERMS.has(String(term).toLowerCase());
      items.push(makeEvidence({
        channel: "alias",
        sourceField: loc.sourceField,
        matchedText: term,
        start: loc.start,
        end: loc.end,
        conceptId: conceptIdForTerm(term),
        evidenceType: "method",
        strength: weak ? "weak" : "medium",
        grade: weak ? "weak" : "medium",
        kind: "alias",
        span: `alias:${term}`,
      }));
    }
  }
  if (ablation.concepts !== false) {
    for (const hit of scores.matchedConcepts || []) {
      const strength = hit.suggested ? "medium" : conceptMatchStrength(hit.id, hit.evidence);
      const loc = fieldHit(plan, hit.evidence || hit.id);
      items.push(makeEvidence({
        channel: "concept",
        sourceField: hit.source || loc.sourceField,
        matchedText: hit.evidence || hit.id,
        start: loc.start,
        end: loc.end,
        conceptId: hit.suggested ? hit.from || hit.id : hit.id,
        evidenceType: conceptTypeOf(hit.id) === "attribute" ? "attribute" : "method",
        strength: strength === "high" ? "strong" : strength === "weak" ? "weak" : "medium",
        grade: strength === "high" ? "strong" : strength === "weak" ? "weak" : "medium",
        kind: "concept",
        span: `concept:${hit.evidence || hit.id}`,
      }));
    }
  }
  if (ablation.autoTopics !== false) {
    for (const term of card.topicsAuto || []) {
      if (includesTerm(queryText, term)) {
        const loc = fieldHit(plan, term);
        items.push(makeEvidence({
          channel: "auto",
          sourceField: loc.sourceField,
          matchedText: term,
          start: loc.start,
          end: loc.end,
          conceptId: conceptIdForTerm(term),
          evidenceType: "method",
          strength: "medium_low",
          grade: "medium_low",
          kind: "auto",
          span: `auto:${term}`,
        }));
      }
    }
  }
  const weakOnly = isMostlyWeakQuery(plan);
  if (!weakOnly && (scores.bm25Norm >= 0.2 || scores.charSimilarity >= 0.28)) {
    items.push(makeEvidence({
      channel: scores.bm25Norm >= 0.2 ? "bm25" : "ngram",
      sourceField: "query",
      matchedText: "lexical",
      evidenceType: "method",
      strength: "medium",
      grade: "medium",
      kind: "lexical",
      span: "lexical",
    }));
  }
  if ((card.entities || []).some((term) => includesTerm(queryText, term))) {
    const term = (card.entities || []).find((item) => includesTerm(queryText, item)) || "entity";
    const loc = fieldHit(plan, term);
    items.push(makeEvidence({
      channel: "entity",
      sourceField: loc.sourceField,
      matchedText: term,
      start: loc.start,
      end: loc.end,
      evidenceType: "entity",
      strength: "weak",
      grade: "weak",
      kind: "entity",
      span: "entity",
    }));
  }
  return aggregateEvidence(items);
}

const GENERIC_WEAK_TERMS = new Set(["自然", "真实", "日常", "方便", "好用", "展示", "生活", "通用"]);

function weakTerms() {
  const terms = new Set(GENERIC_WEAK_TERMS);
  for (const spec of Object.values(CONCEPTS)) {
    for (const term of spec.weakAliases || []) terms.add(String(term).toLowerCase());
  }
  return terms;
}

const WEAK_TERMS = weakTerms();

function compactQuery(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\u4e00-\u9fffa-z0-9]+/g, "");
}

export function isWeakQuery(plan) {
  const fields = [
    ...(plan?.fields?.requirements || []),
    ...(plan?.fields?.query || []),
    ...(plan?.fields?.explicitInstruction || []),
  ];
  if (fields.some((item) => WEAK_TERMS.has(compactQuery(item)))) return true;
  const text = compactQuery(plan?.query);
  return Boolean(text) && WEAK_TERMS.has(text);
}

function instructionTextOf(plan) {
  return [
    ...(plan?.fields?.requirements || []),
    ...(plan?.fields?.query || []),
    ...(plan?.fields?.explicitInstruction || []),
  ].join(" ");
}

function residualAfterWeakTerms(text) {
  let rest = compactQuery(text);
  const terms = [...WEAK_TERMS].sort((a, b) => String(b).length - String(a).length);
  for (const term of terms) {
    if (term) rest = rest.split(String(term).toLowerCase()).join("");
  }
  return rest.replace(/写得|一点|一些|画面|也|怎么|如何|一下|请|希望/g, "");
}

export function isMostlyWeakQuery(plan) {
  if (isWeakQuery(plan)) return true;
  const text = instructionTextOf(plan);
  if (!text) return false;
  if (![...WEAK_TERMS].some((term) => includesTerm(text, term))) return false;
  return residualAfterWeakTerms(text).length <= 2;
}

export function noteEligible(scores) {
  if (scores.entityOnly) return false;
  if (scores.forbidden || scores.ambiguous) return false;
  const evidence = scores.evidence || {};
  if (evidence.explicitMethodIntent || scores.intent > 0) return true;
  if (evidence.strongManualTopic) return true;
  if (evidence.highSpecificityConcept) return true;
  if ((scores.matchedConcepts || []).some((item) => item.suggested) && (scores.conceptScore || 0) >= 0.25) return true;
  if (scores.onlyWeakEvidence && !(scores.intent > 0)) return false;
  if (scores.weakQuery && !evidence.strong && (evidence.independentMethodEvidence || 0) < 2) return false;
  const onlyWeakConcept = (scores.matchedConcepts || []).length > 0
    && (scores.matchedConcepts || []).every((item) => conceptMatchStrength(item.id, item.evidence) === "weak" || item.suggested);
  if (onlyWeakConcept && !(scores.topicScore > 0) && !(scores.intent > 0) && !evidence.highSpecificityConcept) return false;
  if ((evidence.independentMethodEvidence || 0) >= 2) return true;
  if ((scores.lexicalSimilarity || 0) >= 0.18 || (scores.bm25Norm || 0) >= 0.18) return scores.relevance >= 0.12;
  if (scores.semanticEligible) return true;
  return scores.relevance >= 0.12 && (scores.topicScore > 0 || scores.conceptScore >= 0.85);
}

export function scoreNote(card, plan, corpus, { ablation = {} } = {}) {
  const analysis = card.sourceType === "analysis" || card.source === "脚本分析";
  const available = channelAvailability(card);
  const topic = ablation.manualTopics === false
    ? { raw: 0, matched: [] }
    : groupedTermScore(card, plan, [...(card.topics || []), ...(card.aliases || [])].filter(Boolean), 4, "method", ablation);
  const auto = ablation.autoTopics === false
    ? { raw: 0, matched: [] }
    : groupedTermScore(card, plan, card.topicsAuto || [], 2, "method", ablation);
  const entity = groupedTermScore(card, plan, card.entities || [], 3, "entity", ablation);
  const cardIds = new Set(cardConceptIds(card));
  const conceptHits = ablation.concepts === false
    ? []
    : (plan.concepts || []).filter((item) => cardIds.has(item.id));
  const conceptRaw = conceptHits.reduce((sum, item) => {
    const strength = item.suggested ? "medium" : conceptMatchStrength(item.id, item.evidence);
    const factor = strength === "high" ? 1 : strength === "weak" ? 0.25 : 0.7;
    return sum + (item.confidence || 0.9) * 4 * factor;
  }, 0);
  let conceptScore = saturateScore(conceptRaw, 4);
  if (conceptHits.some((item) => !item.suggested && conceptMatchStrength(item.id, item.evidence) === "high")) {
    conceptScore = Math.max(conceptScore, 0.85);
  }
  const queryText = queryTextOf(plan);
  const bigrams = !sourceDropsNgrams(ablation);
  const queryTokens = tokenize(queryText, { bigrams });
  const docTokens = corpus.docsById.get(card.id) || tokenize(noteDocument(card, { ablation }), { bigrams });
  const bm25 = ablation.bm25 === false ? 0 : bm25Score(queryTokens, docTokens, corpus);
  const charSimilarity = ablation.ngram === false ? 0 : cosine(ngrams(queryText), ngrams(noteDocument(card)));
  const topicScore = saturateScore(topic.raw, 6);
  const autoScore = saturateScore(auto.raw, 6);
  const bm25Norm = saturateScore(bm25, 4);
  const lexical = (ablation.bm25 === false && ablation.ngram === false)
    ? 0
    : ablation.bm25 === false
      ? charSimilarity
      : ablation.ngram === false
        ? bm25Norm
        : 0.55 * bm25Norm + 0.45 * charSimilarity;

  const channels = {
    topic: { available: available.topic && ablation.manualTopics !== false, score: available.topic ? topicScore : 0 },
    auto: { available: available.auto && ablation.autoTopics !== false, score: available.auto ? autoScore : 0 },
    concept: { available: available.concept && ablation.concepts !== false, score: available.concept ? conceptScore : 0 },
    lexical: { available: true, score: lexical },
  };
  let weighted = 0;
  let denom = 0;
  for (const [name, weight] of Object.entries(SCORE_WEIGHTS)) {
    if (!channels[name].available) continue;
    weighted += weight * channels[name].score;
    denom += weight;
  }
  let relevance = (denom ? weighted / denom : 0) * evidenceQuality(available);
  const topicMissed = available.topic && ablation.manualTopics !== false && !(topicScore > 0);
  if (!topicMissed && conceptHits.some((item) => conceptMatchStrength(item.id, item.evidence) === "high") && (bm25Norm > 0 || charSimilarity > 0)) {
    relevance = Math.max(relevance, conceptScore);
  }
  const intentHit = (card.intents || []).some((item) => plan.positiveIntents.includes(item))
    || (card.activation?.requireAny || []).some((item) => plan.positiveIntents.includes(item));
  const intent = intentHit ? 1 : 0;
  const nicheSpecificity = card.niche?.length === 1 ? 1 : 0.6;
  const confidence = Math.max(0, Math.min(1, Number(card.confidence) || 0.7));
  const priority = Math.max(0, Math.min(1, (card.priority || 0) / 100));
  const scores = {
    keyword: topic.raw,
    bm25,
    bm25Norm,
    charSimilarity,
    lexicalSimilarity: lexical,
    topicScore,
    autoScore,
    conceptScore,
    intent,
    relevance,
    channels,
    matchedTerms: [...topic.matched, ...auto.matched, ...entity.matched],
    matchedConcepts: conceptHits,
  };
  const evidenceItems = collectEvidence(card, plan, scores, ablation);
  scores.evidence = summarizeEvidence(evidenceItems);
  const lexicalStrongEnough = !isMostlyWeakQuery(plan) && ((lexical || 0) >= 0.28 || (bm25Norm || 0) >= 0.28);
  scores.onlyWeakEvidence = !lexicalStrongEnough
    && (scores.evidence.groups || []).length > 0
    && (scores.evidence.groups || []).every((item) => item.strength === "weak" || item.grade === "weak" || WEAK_TERMS.has(String(item.matchedText || "").toLowerCase()));
  const lexicalMethod = !isMostlyWeakQuery(plan) && ((lexical || 0) >= 0.28 || (bm25Norm || 0) >= 0.28);
  const caseNeedles = [...(card.declaredEntities || []), ...(plan.fields?.subject || [])].filter((item) => String(item || "").trim().length > 1);
  let residualQuery = String(plan.query || "");
  for (const term of caseNeedles.sort((a, b) => String(b).length - String(a).length)) {
    residualQuery = residualQuery.split(term).join(" ");
  }
  const residualCompact = residualQuery.replace(/\s+/g, "");
  const residualLexical = residualCompact.length >= 2
    ? Math.max(
      saturateScore(bm25Score(tokenize(residualQuery, { bigrams }), docTokens, corpus), 4),
      cosine(ngrams(residualQuery), ngrams(noteDocument(card, { ablation }))),
    )
    : 0;
  const caseHit = analysis && caseNeedles.some((term) => includesTerm(plan.query, term) || includesTerm(noteDocument(card), term));
  const conceptMethod = (scores.matchedConcepts || []).some((item) => !item.suggested && conceptMatchStrength(item.id, item.evidence) !== "weak");
  const supportingOnly = caseHit && residualLexical < 0.28 && auto.raw === 0 && !conceptMethod
    && !(card.appliesWhen || []).some((item) => includesTerm(plan.query, item));
  const methodEvidence = !supportingOnly && (
    scores.evidence.strong
    || (scores.evidence.independentMedium || 0) > 0
    || auto.raw > 0
    || (card.appliesWhen || []).some((item) => includesTerm(plan.query, item))
    || lexicalMethod
  );
  scores.entityOnly = analysis && (entity.raw > 0 || caseHit) && !methodEvidence;
  scores.methodEvidence = methodEvidence;
  scores.weakQuery = isMostlyWeakQuery(plan);
  scores.relevanceScore = relevance;
  scores.baseScore = 0.65 * relevance + 0.15 * intent + 0.1 * nicheSpecificity + 0.05 * confidence + 0.05 * priority;
  scores.final = scores.baseScore;
  if (optionsSemantic(ablation) && Number(ablation.semanticScore) > 0) {
    scores.semantic = Number(ablation.semanticScore);
  }
  return scores;
}

function optionsSemantic(ablation = {}) {
  return ablation.semantic === true || ablation.mode === "shadow";
}

export function expandQueryConcepts(text, source) {
  return expandConcepts(text, { source });
}
