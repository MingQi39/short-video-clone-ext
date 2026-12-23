/**
 * 规则中间表示：把卡片上的结构化字段收成可比较的行为签名。
 * 自然语言正文继续给人读；重复和冲突判断走结构化规则。
 */

function norm(value) {
  return String(value || "").trim().toLowerCase();
}

function listOf(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean);
  return String(value || "")
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function behaviorSignature(atom = {}) {
  const conditions = [...(atom.conditions || [])].map(norm).filter(Boolean).sort().join("&");
  return [norm(atom.scope), norm(atom.target), norm(atom.operator), norm(atom.value), conditions].join("|");
}

function atom(card, partial) {
  const next = {
    logicalId: card.logicalId || card.id,
    cardId: card.id,
    scope: partial.scope || card.slot || "global",
    target: partial.target || "method",
    operator: partial.operator,
    value: partial.value,
    conditions: partial.conditions || [],
    enforcement: card.enforcement || "advisory",
    overrideMode: card.overrideMode || "user_allowed",
    source: partial.source || "card",
  };
  next.behaviorSignature = behaviorSignature(next);
  return next;
}

export function ruleAtomsOf(card, { source = "card" } = {}) {
  if (!card) return [];
  const atoms = [];
  const methods = [...new Set([...(card.methods || []), ...(card.concepts || []), ...(card.addresses || [])].map((item) => String(item || "").trim()).filter(Boolean))];
  const forbids = listOf(card.forbids);
  const intents = listOf(card.intents);
  const declared = Array.isArray(card.rules) ? card.rules : [];

  for (const item of declared) {
    if (!item || typeof item !== "object") continue;
    atoms.push(atom(card, {
      scope: item.scope || item.target,
      target: item.target || "method",
      operator: item.operator || item.operation || "prefer",
      value: item.value || item.method || "",
      conditions: listOf(item.conditions),
      source,
    }));
  }

  for (const method of methods) {
    const operator = card.enforcement === "required" ? "require" : "prefer";
    atoms.push(atom(card, { operator, value: method, source }));
  }
  for (const item of forbids) {
    atoms.push(atom(card, { operator: "forbid", target: "condition", value: item, source }));
  }
  for (const intent of intents) {
    atoms.push(atom(card, {
      scope: intent.startsWith("opening.") ? "opening" : intent.startsWith("body.") ? "body" : card.slot || "global",
      target: "intent",
      operator: card.enforcement === "required" ? "require" : "prefer",
      value: intent,
      source,
    }));
  }
  if (card.conflictGroup) {
    atoms.push(atom(card, {
      scope: card.slot || "global",
      target: "conflict_group",
      operator: "occupy",
      value: card.conflictGroup,
      source,
    }));
  }
  if (card.slot) {
    atoms.push(atom(card, {
      scope: card.slot,
      target: "slot",
      operator: "occupy",
      value: card.slot,
      source,
    }));
  }
  return atoms;
}

export function conditionsOverlap(left = [], right = []) {
  const a = (left || []).map(norm).filter(Boolean);
  const b = (right || []).map(norm).filter(Boolean);
  if (!a.length || !b.length) return true;
  return a.some((item) => b.includes(item));
}

export function classifyRulePair(left, right) {
  if (!left || !right) return { relation: "unrelated" };
  if (left.behaviorSignature && left.behaviorSignature === right.behaviorSignature) {
    return { relation: "duplicate", signature: left.behaviorSignature };
  }
  const sameTarget = norm(left.scope) === norm(right.scope)
    && norm(left.target) === norm(right.target)
    && norm(left.value) === norm(right.value);
  const opposite = (left.operator === "require" && right.operator === "forbid")
    || (left.operator === "forbid" && right.operator === "require")
    || (left.operator === "prefer" && right.operator === "forbid")
    || (left.operator === "forbid" && right.operator === "prefer");
  if (sameTarget && opposite && conditionsOverlap(left.conditions, right.conditions)) {
    return { relation: "conflict", signature: `${left.scope}|${left.target}|${left.value}` };
  }
  return { relation: "unrelated" };
}

export function collectRuleConflicts(atoms = []) {
  const list = Array.isArray(atoms) ? atoms : [];
  const duplicates = [];
  const conflicts = [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const classified = classifyRulePair(list[i], list[j]);
      if (classified.relation === "duplicate") duplicates.push({ left: list[i], right: list[j], ...classified });
      if (classified.relation === "conflict") conflicts.push({ left: list[i], right: list[j], ...classified });
    }
  }
  return { duplicates, conflicts };
}

export function inferRepresentationCoverage(card) {
  const methods = [...new Set([...(card?.methods || []), ...(card?.concepts || []), ...(card?.addresses || [])].map((item) => String(item || "").trim()).filter(Boolean))];
  const given = card?.representations && typeof card.representations === "object" ? card.representations : {};
  const read = (level, fallback) => {
    const raw = given[level];
    if (raw && typeof raw === "object") {
      return {
        text: String(raw.text || raw.full || raw.summary || raw.micro || fallback || "").trim(),
        coversMethods: listOf(raw.coversMethods || raw.covers_methods).length
          ? listOf(raw.coversMethods || raw.covers_methods)
          : fallbackMethods(level, methods),
      };
    }
    return {
      text: String(raw || fallback || "").trim(),
      coversMethods: fallbackMethods(level, methods),
    };
  };
  return {
    full: read("full", card?.assembledBody || card?.body),
    summary: read("summary", ""),
    micro: read("micro", ""),
  };
}

function fallbackMethods(level, methods) {
  if (!methods.length) return [];
  if (level === "micro") return methods.slice(0, 1);
  if (level === "summary") return methods.slice(0, Math.max(1, Math.ceil(methods.length * 0.67)));
  return methods;
}

export function methodsCoveredByRepresentation(card, representation = "full") {
  const coverage = inferRepresentationCoverage(card);
  const level = coverage[representation] ? representation : "full";
  return coverage[level]?.coversMethods || [];
}
