/**
 * 上下文规划：结构方案、笔记组合和表示粒度一起比较，再按最终渲染文本校验覆盖。
 */

import { methodsCoveredByRepresentation } from "./knowledge-rules.js";
import { estimateTokens } from "./knowledge-eval.js";

function unique(list) {
  return [...new Set((list || []).filter(Boolean))];
}

export function resolveContextBudget({
  maxChars = 3600,
  maxTokens = 6000,
  reservedTokens = 0,
  reservedChars = 0,
  systemChars = 0,
  userChars = 0,
  sourceChars = 0,
  outputReserveTokens = 0,
  safetyTokens = 64,
} = {}) {
  const knowledgeSoftChars = Math.max(0, Number(maxChars) || 3600);
  const reserved = (Number(reservedTokens) || 0) + (Number(outputReserveTokens) || 0) + (Number(safetyTokens) || 0);
  const hardTokens = Math.max(0, (Number(maxTokens) || 6000) - reserved);
  const occupiedChars = (Number(systemChars) || 0) + (Number(userChars) || 0) + (Number(sourceChars) || 0) + (Number(reservedChars) || 0);
  return {
    knowledgeSoftChars,
    contextSoftChars: knowledgeSoftChars + occupiedChars,
    modelHardTokens: Number(maxTokens) || 6000,
    knowledgeHardTokens: hardTokens,
    reservedTokens: reserved,
  };
}

export function representationCoverage(cards = []) {
  const methods = [];
  const slots = [];
  for (const card of cards || []) {
    const representation = card.representation || "full";
    methods.push(...methodsCoveredByRepresentation(card, representation));
    if (card.layer === "structure") {
      slots.push(card.slot || "body");
      for (const cover of card.covers || []) slots.push(cover.slot);
    }
  }
  return { methods: unique(methods), slots: unique(slots) };
}

export function validateRenderedCoverage({
  injected = [],
  constraints = {},
  task = "generate",
} = {}) {
  const coverage = representationCoverage(injected);
  const missingSlots = (constraints.requiredSlots || []).filter((slot) => {
    if (task === "analyze") return false;
    const needed = (constraints.availableSlots || constraints.requiredSlots || []).includes(slot) || slot === "global" || slot === "body";
    if (!needed) return false;
    return !coverage.slots.includes(slot) && injected.some((card) => card.layer === "structure")
      ? !coverage.slots.includes(slot)
      : false;
  });
  const requiredSlots = constraints.requiredSlots || [];
  const availableSlots = constraints.availableSlots || [];
  const unexplainedMissing = requiredSlots.filter((slot) => {
    if (task === "analyze") return false;
    if (availableSlots.length && !availableSlots.includes(slot)) return false;
    if (!availableSlots.length && !(injected || []).some((card) => card.layer === "structure")) {
      return requiredSlots.includes(slot) && (constraints.expectStructures === true);
    }
    return !coverage.slots.includes(slot);
  });
  const missingMethods = (constraints.requiredMethods || []).filter((method) => {
    if (!String(method).includes(".")) return false;
    const declared = injected.some((card) => [...(card.methods || []), ...(card.concepts || []), ...(card.intents || [])].includes(method));
    if (!declared) return false;
    return !coverage.methods.includes(method) && !injected.some((card) => (card.intents || []).includes(method) && (card.representation || "full") === "full");
  });
  return {
    methods: coverage.methods,
    slots: coverage.slots,
    missingSlots: unique([...missingSlots, ...unexplainedMissing]),
    missingMethods,
    ok: unexplainedMissing.length === 0 && missingMethods.length === 0,
  };
}

export function planScore({
  injected = [],
  constraints = {},
  brief = "",
  budget = {},
} = {}) {
  const coverage = validateRenderedCoverage({ injected, constraints });
  const requiredHit = (constraints.required || []).filter((id) => injected.some((card) => (card.logicalId || card.id) === id || card.id === id)).length;
  const noteUtility = injected
    .filter((card) => card.layer === "note")
    .reduce((sum, card) => sum + (Number(card.baseScore) || Number(card.relevance) || 0), 0);
  const structureUtility = injected
    .filter((card) => card.layer === "structure")
    .reduce((sum, card) => sum + (Number(card.priority) || 0) / 100, 0);
  const tokens = estimateTokens(brief);
  const overHard = budget.knowledgeHardTokens && tokens > budget.knowledgeHardTokens;
  return {
    requiredHit,
    coverageOk: coverage.ok && coverage.missingMethods.length === 0,
    noteUtility,
    structureUtility,
    tokens,
    overHard: Boolean(overHard),
    value: (coverage.ok ? 1000 : 0) + requiredHit * 200 + noteUtility * 100 + structureUtility * 20 - tokens * 0.01,
  };
}

export function chooseContextPlan(plans = []) {
  const feasible = (plans || []).filter((plan) => plan && plan.score && !plan.score.overHard);
  const pool = feasible.length ? feasible : plans;
  return [...pool].sort((a, b) => (b.score?.value || 0) - (a.score?.value || 0) || String(a.planId || "").localeCompare(String(b.planId || "")))[0] || null;
}

export function leaveOneOutSets(injected = [], targetId) {
  const kept = (injected || []).filter((card) => card.id !== targetId);
  return {
    direct: kept,
    targetId,
  };
}
