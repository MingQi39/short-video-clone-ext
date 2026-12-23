/**
 * 证据对象与独立性聚合：同一原文片段、同一概念、同一方法含义只保留最强证据。
 */

const STRENGTH_RANK = { strong: 4, medium: 3, medium_low: 2, weak: 1 };

function norm(value) {
  return String(value || "").trim().toLowerCase();
}

function overlaps(left, right) {
  if (left.sourceField !== right.sourceField) return false;
  if (left.start < 0 || right.start < 0) return false;
  return left.start < right.end && right.start < left.end;
}

function sameMeaning(left, right) {
  if (left.conceptId && right.conceptId && left.conceptId === right.conceptId) return true;
  if (left.evidenceType === "intent" || right.evidenceType === "intent") {
    return left.evidenceType === "intent" && right.evidenceType === "intent" && norm(left.matchedText) === norm(right.matchedText);
  }
  if (norm(left.matchedText) && norm(left.matchedText) === norm(right.matchedText)) return true;
  if (overlaps(left, right) && left.evidenceType === right.evidenceType) return true;
  return false;
}

export function makeEvidence(partial = {}) {
  return {
    channel: String(partial.channel || "").trim(),
    sourceField: String(partial.sourceField || "").trim(),
    matchedText: String(partial.matchedText || "").trim(),
    start: Number.isFinite(partial.start) ? partial.start : -1,
    end: Number.isFinite(partial.end) ? partial.end : -1,
    conceptId: String(partial.conceptId || "").trim(),
    evidenceType: String(partial.evidenceType || "method").trim() || "method",
    strength: STRENGTH_RANK[partial.strength] ? partial.strength : "weak",
    contribution: Number(partial.contribution) || 0,
    span: String(partial.span || "").trim(),
    grade: String(partial.grade || partial.strength || "weak"),
    kind: String(partial.kind || partial.channel || "").trim(),
    text: String(partial.text || partial.matchedText || "").trim(),
  };
}

export function findSpan(text, term) {
  const hay = String(text || "").toLowerCase();
  const needle = String(term || "").trim().toLowerCase();
  if (!needle) return { start: -1, end: -1 };
  const start = hay.indexOf(needle);
  if (start < 0) return { start: -1, end: -1 };
  return { start, end: start + needle.length };
}

export function aggregateEvidence(items = []) {
  const groups = [];
  for (const raw of Array.isArray(items) ? items : []) {
    const item = makeEvidence(raw);
    const lexical = item.kind === "lexical" || item.channel === "bm25" || item.channel === "ngram";
    const host = groups.find((group) => group.members.some((member) => sameMeaning(member, item)))
      || (lexical ? groups.find((group) => group.members.some((member) => member.evidenceType !== "entity")) : null);
    if (!host) {
      groups.push({
        key: item.conceptId || `${item.evidenceType}:${norm(item.matchedText) || item.channel}`,
        members: [item],
        strongest: item,
      });
      continue;
    }
    host.members.push(item);
    if ((STRENGTH_RANK[item.strength] || 0) > (STRENGTH_RANK[host.strongest.strength] || 0)) {
      host.strongest = item;
    }
  }
  return groups.map((group) => ({
    ...group.strongest,
    channels: [...new Set(group.members.map((item) => item.channel).filter(Boolean))],
    members: group.members,
  }));
}

export function summarizeEvidence(groups = []) {
  const list = Array.isArray(groups) ? groups : [];
  const strong = list.some((item) => item.strength === "strong" || item.grade === "strong");
  const medium = list.filter((item) => item.strength === "medium" || item.grade === "medium");
  const methodMedium = medium.filter((item) => item.evidenceType !== "entity" && item.evidenceType !== "attribute");
  const strongMethods = list.filter((item) => (item.strength === "strong" || item.grade === "strong") && item.evidenceType !== "entity" && item.evidenceType !== "attribute");
  return {
    items: list,
    groups: list,
    strong,
    independentMedium: medium.length,
    independentMethodEvidence: methodMedium.length + strongMethods.length,
    strongManualTopic: list.some((item) => (item.kind === "topic" || item.channel === "topic") && (item.strength === "strong" || item.grade === "strong")),
    highSpecificityConcept: list.some((item) => (item.kind === "concept" || item.channel === "concept") && (item.strength === "strong" || item.grade === "strong")),
    explicitMethodIntent: list.some((item) => item.evidenceType === "intent" && (item.strength === "strong" || item.grade === "strong")),
  };
}
