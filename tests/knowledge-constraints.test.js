import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assembleGenerationContext,
  buildGenerationAblationContexts,
  buildQueryPlan,
  classifyGate,
  compileKnowledgeRelease,
  evaluateDeterministicCorrectness,
  evaluateMethodCoverage,
  evaluateStructureSearch,
  intentsToOperations,
  leaveOneOutAblation,
  mergeIntentOperations,
  parseKnowledgeCard,
  resolveEffectiveConstraints,
  retrieveKnowledge,
  shadowSemanticRetrieve,
  validateIntentOperations,
  validateRenderedCoverage,
} from "../shared/knowledge.js";
import { loadKnowledgeCards } from "../server/src/knowledge-files.js";
import { behaviorSignature, collectRuleConflicts, ruleAtomsOf } from "../shared/knowledge-rules.js";

const principle = parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [零食]\nstatus: confirmed\n---\n# 画面\n\n一条文案。");

function note(id, extra, body) {
  return parseKnowledgeCard(`---
id: ${id}
layer: note
niche: [零食, 饮品]
status: confirmed
${extra}
---
# ${id}

${body}
`);
}

describe("effective constraints", () => {
  it("treats required plus conditional as inapplicable until the condition is met", () => {
    const card = parseKnowledgeCard(`---
id: seasonal
layer: policy
enforcement: required
niche: [零食]
status: confirmed
activation:
  mode: conditional
applies_when: [节日]
---
# 节日规则

节日才写礼盒。
`);
    const idle = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    });
    const hit = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "节日礼盒" },
    });
    assert.equal(idle.injected.some((item) => item.id === "seasonal"), false);
    assert.equal(hit.injected.some((item) => item.id === "seasonal"), true);
    assert.equal(hit.effectiveConstraints.required.includes("seasonal"), true);
  });

  it("keeps compiled rules in the constraint set even when they stay out of the brief", async () => {
    const cards = await loadKnowledgeCards();
    const result = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    });
    assert.equal(result.injected.some((card) => card.id === "sell-out-formula"), false);
    assert.equal(result.executionManifest.compiledRules.some((rule) => rule.logicalId === "sell-out-formula" && rule.enabled), true);
    assert.equal(result.effectiveConstraints.occupiedGroups.includes("opening"), true);
  });

  it("records a user override without dropping locked rules", async () => {
    const cards = await loadKnowledgeCards();
    const result = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "开头按随拍写" },
    });
    assert.equal(result.effectiveConstraints.overriddenRules.includes("sell-out-formula"), true);
    assert.equal(result.trace.compiledRules.find((rule) => rule.logicalId === "sell-out-formula")?.enabled, false);
  });

  it("classifies hard, conditional and soft gates separately", () => {
    assert.equal(classifyGate("negative_intent"), "hard");
    assert.equal(classifyGate("unsupported"), "conditional_hard");
    assert.equal(classifyGate("ambiguous_intent"), "soft");
  });
});

describe("rule signatures and delivery", () => {
  it("detects duplicate and opposite structured rules", () => {
    const left = parseKnowledgeCard(`---
id: forbid-a
layer: policy
niche: [零食]
status: confirmed
methods: [writing.scene_first]
rules:
  - scope: opening
    target: method
    operator: forbid
    value: writing.scene_first
---
# 禁止场景开头

开头不要从生活场景说起。
`);
    const right = parseKnowledgeCard(`---
id: require-a
layer: policy
niche: [零食]
status: confirmed
rules:
  - scope: opening
    target: method
    operator: require
    value: writing.scene_first
---
# 要求场景开头

开头从生活场景说起。
`);
    const atoms = [...ruleAtomsOf(left), ...ruleAtomsOf(right)];
    const classified = collectRuleConflicts(atoms);
    assert.ok(classified.conflicts.length >= 1);
    assert.equal(behaviorSignature(atoms[0]).includes("forbid") || behaviorSignature(atoms.at(-1)).includes("require"), true);
  });

  it("rebuilds a mismatched snapshot instead of mixing compiled versions", async () => {
    const cards = await loadKnowledgeCards();
    const current = compileKnowledgeRelease(cards);
    const stale = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
      promptManifest: {
        ...current.manifest,
        injectedRules: current.manifest.injectedRules.map((rule) => ({ ...rule, contentHash: "deadbeef" })),
      },
    });
    assert.equal(stale.trace.promptManifest.ok, false);
    assert.equal(stale.trace.deliveryProtocol, "rebuild_snapshot");
    assert.equal(stale.injected.some((card) => card.id === "sell-out-formula"), false);
  });
});

describe("gates and executability", () => {
  it("does not let a nearby negation ban an unrelated method", () => {
    const card = note("only-audio", "topics: [音效]\nmethods: [audio.action_sync]\nconcepts: [audio.action_sync]", "音效卡在动作上。");
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "不要断面", query: "音效怎么卡在动作上" },
    });
    assert.equal(result.injected.some((item) => item.id === "only-audio"), true);
  });

  it("does not treat unknown shot support as unsupported when planning future shots", () => {
    const card = note(
      "cut-proof",
      `topics: [断面]
concepts: [proof.texture_cut]
requires:
  availableActions: [cutting]`,
      "切开食品，展示内部质地。"
    );
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "夹心面包", sellingPoint: "切开能看到夹心", extraPrompt: "想让画面本身更有说服力" },
    });
    const hit = result.trace.candidates.find((item) => item.id === "cut-proof");
    assert.equal(result.injected.some((item) => item.id === "cut-proof"), true);
    assert.notEqual(hit?.reason, "unsupported");
  });

  it("keeps a multi-method note available when only one intent is ambiguous", () => {
    const card = note(
      "multi-method",
      "topics: [断面]\nmethods: [proof.texture_cut, audio.action_sync]\nintents: [opening.casual_surprise]",
      "先给断面，音效卡在动作上。"
    );
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "不要不用随拍", query: "断面怎么拍" },
    });
    assert.equal(result.injected.some((item) => item.id === "multi-method"), true);
  });
});

describe("scores, search and budget", () => {
  it("separates relevance, base score and keeps novelty from collapsing to zero", () => {
    const a = note("demo-a", "topics: [产品演示]\nmethods: [visual.product_demo]\npriority: 80", "先展示产品。产品演示怎么做。");
    const b = note("demo-b", "topics: [产品演示]\nmethods: [visual.product_demo]\nforbids: [hard_sell]\npriority: 70", "展示产品时不要硬推。产品演示怎么做。");
    const result = retrieveKnowledge([principle, a, b], {
      category: "零食",
      query: "产品演示怎么做",
    });
    const hit = result.trace.candidates.find((item) => item.id === "demo-a");
    assert.equal(typeof hit.scores.relevanceScore, "number");
    assert.equal(typeof hit.scores.baseScore, "number");
    assert.equal(hit.scores.final, hit.scores.baseScore);
    assert.equal(result.injected.some((item) => item.id === "demo-b"), true);
  });

  it("returns pareto structure plans and can compare search quality", () => {
    const cards = [
      parseKnowledgeCard("---\nid: global-a\nlayer: structure\nslot: global\npriority: 90\nniche: [零食]\nstatus: confirmed\n---\n# 全局\n\n先给动作。"),
      parseKnowledgeCard("---\nid: body-a\nlayer: structure\nslot: body\npriority: 80\nniche: [零食]\nstatus: confirmed\n---\n# 正文\n\n拍断面。"),
      parseKnowledgeCard(`---
id: bulky
layer: structure
slot: global
priority: 70
niche: [零食]
status: confirmed
---
# 很长

${"完整流程说明要占很多字。".repeat(30)}
`),
    ];
    const result = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
      maxChars: 280,
    });
    assert.ok(Array.isArray(result.trace.structurePlan.alternatives));
    assert.ok(result.trace.structurePlan.alternatives.length >= 1);
    const quality = evaluateStructureSearch(cards, buildQueryPlan({ category: "零食", name: "饼干", sellingPoint: "酥" }), { maxChars: 280 });
    assert.equal(typeof quality.optimalityGap, "number");
    assert.equal(quality.feasibilityRate, 1);
  });

  it("checks method coverage against the rendered representation", () => {
    const card = note(
      "demo",
      `topics: [产品演示]
methods: [visual.product_demo, writing.reduce_narration, audio.action_sync]
representations:
  full:
    text: 先展示产品，再减少口播，音效卡点。
    coversMethods: [visual.product_demo, writing.reduce_narration, audio.action_sync]
  summary:
    text: 先展示产品，再减少口播。
    coversMethods: [visual.product_demo, writing.reduce_narration]
  micro:
    text: 先展示产品。
    coversMethods: [visual.product_demo]`,
      "先展示产品，再减少口播，音效卡点。产品演示怎么做。"
    );
    const coverage = validateRenderedCoverage({
      injected: [{ ...card, representation: "micro", layer: "note" }],
      constraints: { requiredMethods: ["audio.action_sync"], requiredSlots: [] },
    });
    assert.equal(coverage.missingMethods.includes("audio.action_sync"), true);
    const full = validateRenderedCoverage({
      injected: [{ ...card, representation: "full", layer: "note" }],
      constraints: { requiredMethods: ["audio.action_sync"], requiredSlots: [] },
    });
    assert.equal(full.missingMethods.includes("audio.action_sync"), false);
  });

  it("drops optional cards before breaking the model hard budget", () => {
    const required = parseKnowledgeCard(`---
id: must-keep
layer: policy
enforcement: required
override_mode: locked
niche: [零食]
status: confirmed
---
# 必须留下

强制规则正文。
`);
    const optional = note("optional", "topics: [断面]", `${"可选经验正文".repeat(80)}断面`);
    const assembled = assembleGenerationContext({
      knowledgeCards: [required, optional],
      maxChars: 3600,
      maxTokens: 40,
    });
    assert.equal(assembled.injected.some((card) => card.id === "must-keep"), true);
    assert.equal(assembled.injected.some((card) => card.id === "optional"), false);
    assert.equal(assembled.tokenEstimate.maxTokens, 40);
  });
});

describe("intent operations and semantic shadow", () => {
  it("validates constrained operations and rejects inferred hard gates", () => {
    const plan = buildQueryPlan({ extraPrompt: "第一句直接报价格" });
    const operations = intentsToOperations(plan.intents);
    assert.equal(operations.some((item) => item.action === "require" && item.target === "opening.price"), true);
    const checked = validateIntentOperations([
      { action: "replace", target: "opening.method", scope: "opening", evidence: "第一句直接报价格", source: "requirements" },
      { action: "require", target: "opening.price", scope: "opening", evidence: "不存在的句子", source: "requirements" },
      { action: "forbid", target: "locked.rule", scope: "global", evidence: "第一句直接报价格", source: "requirements", inferred: true },
    ], { sourceText: "第一句直接报价格", lockedTargets: ["locked.rule"] });
    assert.equal(checked.accepted.length, 1);
    assert.ok(checked.rejected.length >= 2);
    const merged = mergeIntentOperations(operations, [
      { action: "prefer", target: "writing.scene_first", scope: "body", evidence: "第一句直接报价格", source: "requirements", inferred: true },
    ], { sourceText: "第一句直接报价格" });
    assert.equal(merged.operations.some((item) => item.target === "writing.scene_first"), true);
  });

  it("keeps semantic retrieval off by default and only opens it in shadow mode", () => {
    const card = note("sound-fx", "topics: [音效]", "音效卡在动作上。");
    const off = shadowSemanticRetrieve({ cards: [card], query: "声音怎么配", enabled: false });
    assert.equal(off.enabled, false);
    const on = shadowSemanticRetrieve({
      cards: [card],
      query: "声音怎么配",
      enabled: true,
      vectors: {
        query: [1, 0],
        "sound-fx": [0.9, 0.1],
      },
    });
    assert.equal(on.enabled, true);
    assert.equal(on.hits[0].id, "sound-fx");
    const production = retrieveKnowledge([principle, card], {
      category: "零食",
      query: "声音怎么配",
    });
    assert.equal(production.trace.semanticShadow.enabled, false);
    const shadow = retrieveKnowledge([principle, card], {
      category: "零食",
      query: "声音怎么配",
      semanticShadow: true,
      semanticVectors: { query: [1, 0], "sound-fx": [0.95, 0.05] },
    });
    assert.equal(shadow.trace.semanticShadow.enabled, true);
  });
});

describe("evaluation upgrades", () => {
  it("reports method-level coverage and deterministic correctness", () => {
    const methods = evaluateMethodCoverage({
      requiredMethods: ["visual.product_demo"],
      forbiddenMethods: ["writing.scene_first"],
      injectedMethods: ["visual.product_demo"],
      requiredSlots: ["global", "body"],
      injectedSlots: ["global", "body"],
    });
    assert.equal(methods.requiredMethodCoverage, 1);
    assert.equal(methods.forbiddenMethodLeakage, false);
    const correctness = evaluateDeterministicCorrectness({
      lockedMissing: [],
      forbiddenLeaks: [],
      mixedVersions: [],
      unauthorized: [],
      missingSlots: [],
      hardBudgetOverflow: false,
      droppedStillOccupying: [],
    });
    assert.equal(correctness.ok, true);
  });

  it("builds group E and leave-one-out comparisons", async () => {
    const cards = await loadKnowledgeCards();
    const groups = buildGenerationAblationContexts({
      cards,
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    });
    assert.ok(groups.E);
    assert.equal(groups.E.notes.every((card) => card.layer === "note"), true);
    assert.equal(groups.E.notes.some((card) => card.id === "low-price-surprise"), false);
    const cChars = groups.C.notes.reduce((sum, card) => sum + String(card.body || "").length, 0);
    const eChars = groups.E.notes.reduce((sum, card) => sum + String(card.body || "").length, 0);
    if (cChars === 0) assert.equal(eChars, 0);
    else assert.ok(eChars <= cChars * 1.2);
    const loo = leaveOneOutAblation({
      cards,
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "音效怎么卡在动作上" },
      targetId: "sound-fx",
    });
    assert.equal(loo.direct.includes("sound-fx"), false);
    assert.ok(Array.isArray(loo.replanned));
  });
});
