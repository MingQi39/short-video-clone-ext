/**
 * 有效约束解析：适用性、覆盖权限、约束强度、交付方式分开判断。
 * 编译规则即使不进入 brief，也继续参与冲突、槽位和方法禁止。
 */

import { collectRuleConflicts, ruleAtomsOf } from "./knowledge-rules.js";
import { methodNegated } from "./knowledge-concepts.js";

const REQUIRED_SLOTS = ["global", "body"];

function unique(list) {
  return [...new Set((list || []).map((item) => String(item || "").trim()).filter(Boolean))];
}

export function classifyGate(reason) {
  if (["invalid_status", "task_mismatch", "niche_mismatch", "negative_intent", "permission_denied", "locked_conflict"].includes(reason)) {
    return "hard";
  }
  if (["intent_required", "unsupported", "explicit_only"].includes(reason)) {
    return "conditional_hard";
  }
  if (["ambiguous_intent", "unknown", "weak_applicability"].includes(reason)) {
    return "soft";
  }
  return "none";
}

export function resolveApplicability(card, plan, activation) {
  if (!card || !plan) return { applicable: false, reason: "invalid_status", gate: "hard" };
  if (!(card.status === "confirmed" || card.status === "note" || !card.status)) {
    return { applicable: false, reason: "invalid_status", gate: "hard" };
  }
  if (plan.category && card.niche?.length && !card.niche.includes(plan.category) && !card.niche.includes("*")) {
    return { applicable: false, reason: "niche_mismatch", gate: "hard" };
  }
  if (activation && activation.ok === false) {
    return { applicable: false, reason: activation.reason, gate: classifyGate(activation.reason) };
  }
  return { applicable: true, reason: activation?.reason || "applicable", gate: "none" };
}

export function resolveOverride(card, plan) {
  const locked = card?.overrideMode === "locked" || card?.enforcement === "required" && card?.overrideMode === "locked";
  const openingChanged = Boolean(
    plan?.wantsSuipai
    || plan?.task === "rewrite"
    || (plan?.intents || []).some((item) => item.scope === "opening" && (item.mode === "required" || item.mode === "preferred" || item.mode === "forbidden") && !item.ambiguous)
  );
  if (locked) return { overrideMode: "locked", overridden: false, reason: "locked" };
  if (openingChanged && (card?.conflictGroup === "opening" || card?.id === "sell-out-formula" || card?.logicalId === "sell-out-formula")) {
    return { overrideMode: card?.overrideMode || "user_allowed", overridden: true, reason: "overridden_by_user" };
  }
  return { overrideMode: card?.overrideMode || "user_allowed", overridden: false, reason: "kept" };
}

export function resolveDelivery(card, { compiledActive = false, task = "generate" } = {}) {
  if (task === "analyze") return { delivery: "brief", skipBrief: false };
  if ((card?.inject === "prompt" || card?.delivery === "compiled") && compiledActive) {
    return { delivery: "compiled", skipBrief: true };
  }
  if (card?.inject === "prompt" || card?.delivery === "compiled") {
    return { delivery: "brief", skipBrief: false };
  }
  return { delivery: card?.delivery || "brief", skipBrief: false };
}

export function resolveEffectiveConstraints({
  plan = {},
  cards = [],
  compiledRules = [],
  compiledActiveIds = [],
} = {}) {
  const required = [];
  const forbidden = unique([
    ...(plan.negativeIntents || []),
    ...((plan.intents || []).filter((item) => item.mode === "forbidden" && !item.ambiguous).map((item) => item.intent)),
  ]);
  const requiredMethods = unique((plan.intents || []).filter((item) => item.mode === "required" && !item.ambiguous).map((item) => item.concept || item.intent));
  const preferredMethods = unique([
    ...((plan.intents || []).filter((item) => item.mode === "preferred" && !item.ambiguous).map((item) => item.concept || item.intent)),
    ...((plan.concepts || []).filter((item) => item.suggested).map((item) => item.id)),
  ]);
  const overriddenRules = [];
  const occupiedSlots = [];
  const occupiedGroups = [];
  const atoms = [];
  const activeCompiled = new Set(compiledActiveIds);

  for (const intent of plan.intents || []) {
    if (intent.ambiguous) continue;
    if (intent.mode === "forbidden") forbidden.push(intent.concept || intent.intent);
  }

  const writing = [...(plan.requirements || []), ...(plan.fields?.query || []), ...(plan.fields?.explicitInstruction || [])].join(" ");

  for (const card of cards || []) {
    const compiled = activeCompiled.has(card.logicalId || card.id) || activeCompiled.has(card.id);
    const override = resolveOverride(card, plan);
    if (override.overridden) overriddenRules.push(card.logicalId || card.id);
    const delivery = resolveDelivery(card, { compiledActive: compiled, task: plan.task });
    const applicable = card._applicable !== false;
    if (!applicable) continue;
    if (override.overridden && card.overrideMode !== "locked") continue;

    atoms.push(...ruleAtomsOf(card, { source: compiled ? "compiled" : "card" }));

    if (card.enforcement === "required" || card.layer === "policy") {
      required.push(card.logicalId || card.id);
    }
    for (const method of [...(card.methods || []), ...(card.concepts || [])]) {
      if (methodNegated(writing, method)) forbidden.push(method);
    }
    if (compiled || card.layer === "structure" || card.layer === "policy") {
      if (card.slot) occupiedSlots.push(card.slot);
      for (const cover of card.covers || []) occupiedSlots.push(cover.slot);
      if (card.conflictGroup) occupiedGroups.push(card.conflictGroup);
    }
  }

  for (const rule of compiledRules || []) {
    if (!activeCompiled.has(rule.logicalId) && !activeCompiled.has(rule.id)) continue;
    const overridden = overriddenRules.includes(rule.logicalId);
    atoms.push({
      logicalId: rule.logicalId,
      cardId: rule.id || rule.logicalId,
      scope: "opening",
      target: "compiled_rule",
      operator: overridden ? "prefer" : "require",
      value: rule.logicalId,
      conditions: [],
      enforcement: "preferred",
      overrideMode: rule.overrideMode || "user_allowed",
      source: "compiled",
      behaviorSignature: `opening|compiled_rule|${overridden ? "prefer" : "require"}|${rule.logicalId}|`,
    });
    if (!overridden) {
      occupiedGroups.push("opening");
      occupiedSlots.push("opening");
    }
  }

  const { duplicates, conflicts } = collectRuleConflicts(atoms);
  const unresolvedConflicts = conflicts
    .filter((item) => item.left.overrideMode === "locked" && item.right.overrideMode === "locked")
    .map((item) => ({
      left: item.left.logicalId,
      right: item.right.logicalId,
      signature: item.signature,
    }));

  return {
    required: unique(required),
    forbidden: unique(forbidden),
    requiredMethods: unique(requiredMethods),
    preferredMethods: unique(preferredMethods),
    requiredSlots: plan.task === "analyze" ? [] : REQUIRED_SLOTS,
    overriddenRules: unique(overriddenRules),
    unresolvedConflicts,
    occupiedSlots: unique(occupiedSlots),
    occupiedGroups: unique(occupiedGroups),
    duplicateRules: duplicates.map((item) => item.signature),
    atoms,
  };
}

export function cardBlockedByConstraints(card, constraints, plan) {
  const forbidden = new Set(constraints?.forbidden || []);
  const methods = [...(card?.methods || []), ...(card?.concepts || []), ...(card?.intents || [])];
  const remaining = methods.filter((item) => !forbidden.has(item));
  if (methods.length && !remaining.length) {
    return { blocked: true, reason: "negative_intent", remainingMethods: [] };
  }
  if ((card?.intents || []).some((item) => forbidden.has(item))) {
    return { blocked: true, reason: "negative_intent", remainingMethods: remaining };
  }
  const writing = [...(plan?.requirements || []), ...(plan?.fields?.query || [])].join(" ");
  if (methods.some((id) => methodNegated(writing, id)) && remaining.length === 0) {
    return { blocked: true, reason: "negative_intent", remainingMethods: [] };
  }
  return { blocked: false, reason: "", remainingMethods: remaining.length ? remaining : methods };
}
