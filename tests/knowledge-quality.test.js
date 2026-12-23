import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  aggregateEvidence,
  buildGenerationAblationContexts,
  buildQueryPlan,
  compileKnowledgeRelease,
  evaluateRetrievalCoverage,
  parseKnowledgeCard,
  retrieveKnowledge,
  runRetrievalAblation,
} from "../shared/knowledge.js";
import { loadKnowledgeCards } from "../server/src/knowledge-files.js";
import { buildDeskPlanMessages } from "../shared/desk-plan.js";
import { PROMPT_MANIFEST } from "../shared/prompt-manifest.js";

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

function structure(id, extra, body) {
  return parseKnowledgeCard(`---
id: ${id}
layer: structure
niche: [零食]
status: confirmed
${extra}
---
# ${id}

${body}
`);
}

describe("independent evidence", () => {
  it("collapses the same weak word across alias, auto topic, concept and lexical channels", () => {
    const card = note(
      "natural-style",
      `topics: [自然表达]
aliases: [自然]
topicsAuto: [自然]
concepts: [writing.reduce_ad_feeling]`,
      "通过自然的生活场景降低广告感。"
    );
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "写得自然一点。" },
    });
    const hit = result.trace.candidates.find((item) => item.id === "natural-style");
    assert.ok(hit?.scores?.evidence);
    assert.equal(hit.scores.evidence.independentMedium, 0);
    assert.equal(hit.scores.evidence.groups.length, 1);
    assert.equal(result.injected.some((item) => item.id === "natural-style"), false);
  });

  it("does not triple-count a repeated synonym as three independent votes", () => {
    const card = note("low-cost", "topics: [低价]\nconcepts: [purchase.low_decision_cost]", "低决策成本商品用生活场景说明买了不亏。");
    const once = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "买了不亏" },
    });
    const thrice = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "买了不亏。买了不亏。买了不亏。" },
    });
    const onceHit = once.trace.candidates.find((item) => item.id === "low-cost");
    const thriceHit = thrice.trace.candidates.find((item) => item.id === "low-cost");
    assert.equal(onceHit.scores.evidence.groups.length, thriceHit.scores.evidence.groups.length);
    assert.ok(Math.abs(onceHit.scores.relevance - thriceHit.scores.relevance) < 0.08);
  });

  it("keeps an attribute and a writing intent as two independent evidences", () => {
    const groups = aggregateEvidence([
      { channel: "concept", sourceField: "sellingPoints", matchedText: "便宜", conceptId: "purchase.low_decision_cost", evidenceType: "attribute", strength: "weak", start: 0, end: 2 },
      { channel: "intent", sourceField: "requirements", matchedText: "第一句直接报价", conceptId: "opening.price", evidenceType: "intent", strength: "strong", start: 0, end: 7 },
    ]);
    assert.equal(groups.length, 2);
  });
});

describe("concept recall paths", () => {
  it("admits a high-specificity concept even when topic and lexical overlap are missing", () => {
    const card = note(
      "usage-scene",
      "topics: [使用频率, 购买顾虑]\nconcepts: [purchase.high_usage_frequency]",
      "强化高频使用场景以降低购买顾虑。"
    );
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "让人觉得买回来不会吃灰。" },
    });
    const hit = result.trace.candidates.find((item) => item.id === "usage-scene");
    assert.equal(hit.scores.topicScore, 0);
    assert.ok(hit.scores.conceptScore >= 0.85);
    assert.equal(result.injected.some((item) => item.id === "usage-scene"), true);
  });

  it("does not give weak generic concepts independent recall rights", () => {
    const card = note("generic-natural", "concepts: [writing.reduce_ad_feeling]", "投放节奏按周安排。");
    const picked = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "画面自然一点" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("generic-natural"), false);
  });

  it("recalls a method card from a one-hop goal relation without the method term", () => {
    const card = note(
      "scene-first",
      "methods: [writing.scene_first]\naddresses: [writing.reduce_ad_feeling]",
      "先讲生活场景，再引出产品。"
    );
    const picked = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "希望别那么像广告。" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("scene-first"), true);
  });

  it("does not let a one-hop suggestion bypass explicit_only or a negative intent", () => {
    const card = note(
      "casual-open",
      `intents: [opening.casual_surprise]
activation:
  mode: explicit_only
  require_any:
    - opening.casual_surprise
methods: [opening.casual_surprise]`,
      "随拍开头。"
    );
    const suggested = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "希望别那么像广告。" },
    }).injected.map((item) => item.id);
    assert.equal(suggested.includes("casual-open"), false);
    const forbidden = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "不要用随拍开头，希望别那么像广告。" },
    });
    assert.equal(forbidden.injected.some((item) => item.id === "casual-open"), false);
    assert.equal(forbidden.trace.candidates.find((item) => item.id === "casual-open")?.reason, "negative_intent");
  });
});

describe("compiled rule consistency", () => {
  it("rebuilds a stale snapshot instead of mixing old prompt rules with new cards", async () => {
    const cards = await loadKnowledgeCards();
    const current = compileKnowledgeRelease(cards);
    const drifted = cards.map((card) => card.id === "sell-out-formula"
      ? { ...card, body: `${card.body}\n默认开头改成生活场景，不直接展示价格。`, version: "3" }
      : card);
    const prompt = buildDeskPlanMessages({
      category: "零食",
      name: "饼干",
      sellingPoint: "酥",
      durationSec: 15,
      form: "voice",
      knowledgeCards: drifted,
      knowledgeCompileCards: drifted,
      knowledgeRelease: current,
    }).map((item) => item.content).join("\n");
    assert.match(prompt, /默认开头改成生活场景/);
    assert.equal((prompt.match(/开头讲这个价有多好/g) || []).length, 1);
    const retrieved = retrieveKnowledge(drifted, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
      promptManifest: current.manifest,
    });
    assert.equal(retrieved.injected.some((card) => card.id === "sell-out-formula"), false);
    assert.equal(retrieved.trace.promptManifest?.ok, false);
    const rule = retrieved.trace.compiledRules.find((item) => item.logicalId === "sell-out-formula");
    assert.equal(rule.compiled, true);
    assert.equal(rule.enabled, true);
  });

  it("marks a compiled opening rule disabled when the user overrides the opening", async () => {
    const cards = await loadKnowledgeCards();
    const retrieved = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "开头按随拍写" },
      promptManifest: PROMPT_MANIFEST,
    });
    const rule = retrieved.trace.compiledRules.find((item) => item.logicalId === "sell-out-formula");
    assert.equal(rule.compiled, true);
    assert.equal(rule.enabled, false);
    assert.equal(rule.reason, "overridden_by_user");
  });

  it("reuses a compiled snapshot when the card hashes have not changed", async () => {
    const cards = await loadKnowledgeCards();
    const first = compileKnowledgeRelease(cards);
    const second = compileKnowledgeRelease(cards);
    assert.equal(first.releaseId, second.releaseId);
    assert.equal(first, second);
  });
});

describe("override priority", () => {
  it("keeps a locked required rule above a user opening change", () => {
    const locked = parseKnowledgeCard(`---
id: locked-open
layer: policy
enforcement: required
override_mode: locked
conflict_group: opening
niche: [零食]
status: confirmed
---
# 不能改的开头规则

不能虚构价格。
`);
    const picked = retrieveKnowledge([principle, locked], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "第一句直接报价格" },
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("locked-open"), true);
  });

  it("lets an account preference beat a newer analysis card in the same conflict group", () => {
    const account = note(
      "account-open",
      "conflict_group: opening\nsource_type: account\nreview_status: confirmed\npriority: 40\ntopics: [开头]",
      "本账号开头不要报价。开头怎么写。"
    );
    const learned = parseKnowledgeCard(`---
id: learned-open
layer: note
niche: [零食]
status: confirmed
conflict_group: opening
source_type: analysis
priority: 90
confidence: 0.95
topics: [开头]
---
# 分析开头

开头怎么写。分析建议先报价。
`, "notes/learned-open.md");
    const picked = retrieveKnowledge([principle, account, learned], {
      category: "零食",
      query: "开头怎么写",
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("account-open"), true);
    assert.equal(picked.includes("learned-open"), false);
  });
});

describe("executability", () => {
  it("excludes a cutaway method when current shots only show the sealed package", () => {
    const card = note(
      "cut-proof",
      `topics: [断面]
concepts: [proof.texture_cut]
requires:
  availableActions: [cutting]
  visualFacts: [interior_visible]
forbids: [sealed_package_only]`,
      "切开食品，展示内部质地。"
    );
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      input: {
        category: "零食",
        name: "夹心面包",
        sellingPoint: "馅足",
        extraPrompt: "想让画面本身更有说服力",
        shots: ["包装正面"],
        visibleFacts: "只有商品包装正面图片",
        taskMode: "from_assets",
      },
    });
    assert.equal(result.injected.some((item) => item.id === "cut-proof"), false);
    assert.equal(result.trace.candidates.find((item) => item.id === "cut-proof")?.reason, "unsupported");
  });

  it("still allows recommending a future cutaway when writing a shot script", () => {
    const card = note(
      "cut-proof",
      `topics: [断面]
concepts: [proof.texture_cut]
requires:
  availableActions: [cutting]`,
      "切开食品，展示内部质地。"
    );
    const picked = retrieveKnowledge([principle, card], {
      category: "零食",
      input: {
        category: "零食",
        name: "夹心面包",
        sellingPoint: "切开能看到夹心",
        extraPrompt: "想让画面本身更有说服力",
      },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("cut-proof"), true);
  });
});

describe("structure search stability", () => {
  it("keeps the same structure combination after adding a thirteenth unused card", () => {
    const cards = [
      structure("global-a", "slot: global\npriority: 90", "先给动作。"),
      structure("body-a", "slot: body\npriority: 80", "拍断面。"),
    ];
    for (let i = 0; i < 11; i += 1) {
      cards.push(structure(`proof-${i}`, `slot: proof\npriority: ${20 + i}`, `质感证明 ${i}`));
    }
    const before = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    }).trace.structurePlan.selected;
    cards.push(structure("proof-unused", "slot: proof\npriority: 10", "不会入选的质感证明"));
    const after = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    }).trace.structurePlan.selected;
    assert.deepEqual(after, before);
    assert.equal(before.includes("global-a"), true);
    assert.equal(before.includes("body-a"), true);
  });

  it("drops a dominated longer structure card before search", () => {
    const better = structure("body-short", "slot: body\npriority: 90\nmethods: [proof.texture_cut]", "拍断面。");
    const worse = structure("body-long", "slot: body\npriority: 70\nmethods: [proof.texture_cut]", "拍断面，并且把同一件事写得更长更长更长。");
    const picked = retrieveKnowledge([better, worse], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("body-short"), true);
    assert.equal(picked.includes("body-long"), false);
  });

  it("does not drop a unique structure just because both cards omit method ids", () => {
    const short = structure("body-empty-short", "slot: body\npriority: 90", "短结构。");
    const unique = structure("body-empty-long", "slot: body\npriority: 70", "另一套完全不同的写法，强调先讲使用场景再给包装。");
    const selected = retrieveKnowledge([short, unique], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    }).trace.structurePlan.selected;
    assert.equal(selected.includes("body-empty-short"), true);
    assert.equal(selected.includes("body-empty-long"), true);
  });
});

describe("budget novelty", () => {
  it("prefers a note that adds a new method over two overlapping notes", () => {
    const a = note("demo-a", "topics: [产品演示]\nmethods: [visual.product_demo, writing.reduce_narration]\npriority: 80", `${"先展示产品，再描述使用体验。".repeat(8)}产品演示怎么做。`);
    const b = note("demo-b", "topics: [产品演示]\nmethods: [visual.product_demo, writing.reduce_narration]\npriority: 70", `${"通过画面展示实际使用，减少口播堆砌。".repeat(8)}产品演示怎么做。`);
    const c = note("sync-c", "topics: [产品演示]\nmethods: [visual.product_demo, audio.action_sync]\npriority: 60", `${"口播提到产品动作时，画面同步展示。".repeat(8)}产品演示怎么做。`);
    const result = retrieveKnowledge([principle, a, b, c], {
      category: "零食",
      query: "产品演示怎么做",
      maxChars: 520,
    });
    const notes = result.injected.filter((card) => card.layer === "note").map((card) => card.id);
    assert.equal(notes.includes("sync-c"), true);
    assert.ok(notes.includes("demo-a") || notes.includes("demo-b"));
  });
});

describe("ablation and coverage", () => {
  it("separates channel ablation from information-source ablation", async () => {
    const cards = await loadKnowledgeCards();
    const report = runRetrievalAblation({
      cards,
      cases: [
        { id: "sound", query: "音效怎么卡在动作上", category: "零食", relevant: ["sound-fx"] },
      ],
    });
    assert.ok(report.channel.G);
    assert.ok(report.source.manualTopics);
    assert.equal(report.productionUnchanged, true);
    const channel = retrieveKnowledge(cards, {
      category: "零食",
      query: "音效怎么卡在动作上",
      ablation: { manualTopics: false, mode: "channel" },
    });
    const source = retrieveKnowledge(cards, {
      category: "零食",
      query: "音效怎么卡在动作上",
      ablation: { manualTopics: false, mode: "source" },
    });
    const channelScore = channel.trace.candidates.find((item) => item.id === "sound-fx")?.scores?.bm25 ?? 0;
    const sourceScore = source.trace.candidates.find((item) => item.id === "sound-fx")?.scores?.bm25 ?? 0;
    assert.ok(channelScore > 0);
    assert.ok(sourceScore < channelScore);
  });

  it("reports staged recall and returned-set precision instead of only precision@4", () => {
    const coverage = evaluateRetrievalCoverage({
      relevant: ["N01"],
      acceptableCards: [["N01", "N02"]],
      requiredMethods: ["visual.product_demo"],
      retrieved: ["N02", "X"],
      selected: ["N02"],
      injected: ["N02"],
      injectedMethods: ["visual.product_demo"],
      requiredConstraints: ["must-keep"],
      injectedConstraints: ["must-keep"],
    });
    assert.equal(coverage.candidateRecall, 1);
    assert.equal(coverage.selectedRecall, 1);
    assert.equal(coverage.injectedRecall, 1);
    assert.equal(coverage.methodCoverage, 1);
    assert.equal(coverage.constraintCoverage, 1);
    assert.equal(coverage.returnedPrecision, 1);
    assert.equal(coverage.precisionAt4, 0.25);
  });
});

describe("generation ablation briefs", () => {
  it("builds A/B/C briefs so later blind review can compare knowledge increment", async () => {
    const cards = await loadKnowledgeCards();
    const groups = buildGenerationAblationContexts({
      cards,
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    });
    assert.equal(groups.A.notes.length, 0);
    assert.equal(groups.A.structures.length, 0);
    assert.ok(groups.B.structures.length > 0);
    assert.equal(groups.B.notes.length, 0);
    assert.ok(Array.isArray(groups.C.notes));
    assert.equal(groups.D, null);
  });
});

describe("query plan facts", () => {
  it("records available facts and actions without turning them into writing intents", () => {
    const plan = buildQueryPlan({
      visibleFacts: "只有商品包装正面图片",
      shots: ["包装正面"],
      extraPrompt: "第一句直接报价格",
    });
    assert.equal(plan.positiveIntents.includes("opening.price"), true);
    assert.ok(plan.availableFacts.includes("packaging_visible") || plan.availableFacts.includes("sealed_package_only"));
    assert.equal(plan.taskMode, "plan_shots");
  });
});

describe("cross-check fixes", () => {
  it("lets this request's explicit opening beat an account opening preference", () => {
    const account = note(
      "account-open",
      "conflict_group: opening\nsource_type: account\npriority: 40\ntopics: [开头]",
      "本账号开头不要报价。开头怎么写。"
    );
    const casual = note(
      "casual-open",
      `conflict_group: opening
priority: 90
intents: [opening.casual_surprise]
activation:
  mode: explicit_only
  require_any:
    - opening.casual_surprise`,
      "随拍开头。开头按随拍写。"
    );
    const picked = retrieveKnowledge([principle, account, casual], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "开头按随拍写" },
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("casual-open"), true);
    assert.equal(picked.includes("account-open"), false);
  });

  it("keeps a one-hop suggested method as medium evidence instead of a high-specificity hit", () => {
    const card = note("scene-first", "methods: [writing.scene_first]", "先讲生活场景，再引出产品。");
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "希望别那么像广告。" },
    });
    const hit = result.trace.candidates.find((item) => item.id === "scene-first");
    assert.equal(hit.scores.matchedConcepts.some((item) => item.suggested && item.id === "writing.scene_first"), true);
    assert.equal(hit.scores.evidence.highSpecificityConcept, false);
  });

  it("does not retrieve a method card from a negated method phrase", () => {
    const card = note("scene-first", "methods: [writing.scene_first]\nconcepts: [writing.scene_first]", "先讲生活场景，再引出产品。");
    const picked = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "不要从生活场景说起。" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("scene-first"), false);
  });

  it("does not let lexical overlap revive a weak-only 自然 match", () => {
    const card = note(
      "natural-style",
      "aliases: [自然]\nconcepts: [writing.reduce_ad_feeling]",
      `${"自然 ".repeat(20)}通过自然的生活场景降低广告感。`
    );
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "自然饼干", sellingPoint: "自然", extraPrompt: "写得自然一点，画面也自然。" },
    });
    assert.equal(result.injected.some((item) => item.id === "natural-style"), false);
  });

  it("rebuilds the lexical corpus when topics change but the body stays the same", () => {
    const card = note("sound-fx", "topics: [音效]", "峰值对准动作。");
    const first = retrieveKnowledge([principle, card], { category: "零食", query: "音效怎么卡在动作上" });
    const changed = { ...card, topics: ["完全无关"] };
    const second = retrieveKnowledge([principle, changed], { category: "零食", query: "音效怎么卡在动作上" });
    const firstScore = first.trace.candidates.find((item) => item.id === "sound-fx")?.scores?.bm25 ?? 0;
    const secondScore = second.trace.candidates.find((item) => item.id === "sound-fx")?.scores?.bm25 ?? 0;
    assert.ok(firstScore > secondScore);
  });

  it("still recommends a future cutaway when writing a shot script from packaging facts", () => {
    const card = note(
      "cut-proof",
      `topics: [断面]
concepts: [proof.texture_cut]
requires:
  availableActions: [cutting]
forbids: [sealed_package_only]`,
      "切开食品，展示内部质地。"
    );
    const picked = retrieveKnowledge([principle, card], {
      category: "零食",
      input: {
        category: "零食",
        name: "夹心面包",
        sellingPoint: "切开能看到夹心",
        extraPrompt: "想让画面本身更有说服力",
        visibleFacts: "只有商品包装正面图片",
        taskMode: "plan_shots",
      },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("cut-proof"), true);
  });

  it("still retrieves an analysis card when related wording only contains a weak term", () => {
    const card = parseKnowledgeCard(`---
id: learned-ex1
layer: note
niche: [零食]
status: confirmed
topics: []
source: 脚本分析
source_type: analysis
---
# 先描述生活麻烦再引出产品

先描述生活麻烦再引出产品

- 先讲日常麻烦
- 再自然引出产品
`, "notes/learned-ex1.md");
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      query: "先讲日常麻烦再引出产品",
    });
    const hit = result.trace.candidates.find((item) => item.id === "learned-ex1");
    assert.equal(hit?.scores?.entityOnly, false);
    assert.equal(result.injected.some((item) => item.id === "learned-ex1"), true);
  });

  it("removes bm25 bigrams when ngram is ablated as an information source", async () => {
    const cards = await loadKnowledgeCards();
    const channel = retrieveKnowledge(cards, {
      category: "零食",
      query: "音效怎么卡在动作上",
      ablation: { ngram: false, mode: "channel" },
    });
    const source = retrieveKnowledge(cards, {
      category: "零食",
      query: "音效怎么卡在动作上",
      ablation: { ngram: false, mode: "source" },
    });
    const channelScore = channel.trace.candidates.find((item) => item.id === "sound-fx")?.scores?.bm25 ?? 0;
    const sourceScore = source.trace.candidates.find((item) => item.id === "sound-fx")?.scores?.bm25 ?? 0;
    assert.ok(channelScore > 0);
    assert.ok(sourceScore < channelScore);
  });

  it("rebuilds the oracle brief when D replaces auto-selected notes", async () => {
    const cards = await loadKnowledgeCards();
    const oracle = parseKnowledgeCard(`---
id: oracle-note
layer: note
niche: [零食]
status: confirmed
topics: [断面]
---
# 人工挑选的断面经验

先给断面。
`);
    const groups = buildGenerationAblationContexts({
      cards,
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
      oracleNotes: [oracle],
    });
    assert.equal(groups.D.notes.some((item) => item.id === "oracle-note"), true);
    assert.match(groups.D.brief, /人工挑选的断面经验/);
    assert.equal(groups.D.brief.includes("id: oracle-note"), true);
  });

  it("collapses two aliases of the same concept into one evidence group", () => {
    const card = note("low-cost", "aliases: [买了不亏]\nconcepts: [purchase.low_decision_cost]", "低决策成本商品用生活场景说明买了不亏。");
    const hit = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "买了不亏，试试也无妨" },
    }).trace.candidates.find((item) => item.id === "low-cost");
    const conceptGroups = (hit.scores.evidence.groups || []).filter((item) => item.conceptId === "purchase.low_decision_cost" || item.matchedText === "买了不亏" || item.matchedText === "试试也无妨");
    assert.equal(conceptGroups.length, 1);
    assert.ok(hit.scores.evidence.independentMethodEvidence <= 2);
  });

  it("does not count lexical overlap as a second vote for the same alias", () => {
    const card = note("demo", "aliases: [产品演示]", "先展示产品演示。");
    const hit = retrieveKnowledge([principle, card], {
      category: "零食",
      query: "产品演示怎么做",
    }).trace.candidates.find((item) => item.id === "demo");
    assert.equal(hit.scores.evidence.independentMethodEvidence, 1);
  });

  it("does not treat 自然流 as the weak alias 自然", () => {
    const card = note("natural-style", "aliases: [自然]\nconcepts: [writing.reduce_ad_feeling]", `${"自然 ".repeat(20)}通过自然的生活场景降低广告感。`);
    const picked = retrieveKnowledge([principle, card], {
      category: "零食",
      query: "自然流选品",
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("natural-style"), false);
  });

  it("does not retrieve an analysis card when only the case entity overlaps the body", () => {
    const learned = parseKnowledgeCard(`---
id: learned-rag
layer: note
niche: [零食]
status: confirmed
source_type: analysis
entities: [厨房抹布, 灶台]
concepts: [proof.before_after]
---
# 使用前后对比

这款厨房抹布先展示使用前后的差异，灶台油污擦不干净。厨房抹布厨房抹布厨房抹布。
`, "notes/learned-rag.md");
    const picked = retrieveKnowledge([principle, learned], {
      category: "零食",
      input: { category: "零食", name: "厨房抹布", sellingPoint: "好拿" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("learned-rag"), false);
  });

  it("does not revive a negated method through a one-hop goal suggestion", () => {
    const card = note("scene-first", "methods: [writing.scene_first]\nconcepts: [writing.scene_first]", "先讲生活场景，再引出产品。");
    const picked = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "不要从生活场景说起。希望别那么像广告。" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("scene-first"), false);
  });

  it("does not retrieve a negated method just because the card body repeats that wording", () => {
    const card = note("scene-first", "methods: [writing.scene_first]\nconcepts: [writing.scene_first]", "先讲生活场景，再引出产品。生活场景生活场景生活场景。");
    const picked = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "不要从生活场景说起。希望别那么像广告。" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("scene-first"), false);
  });

  it("treats postfix method negation as a ban instead of a positive hit", () => {
    const card = note("scene-first", "methods: [writing.scene_first]\nconcepts: [writing.scene_first]", "先讲生活场景，再引出产品。");
    const picked = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "生活场景不要用。希望别那么像广告。" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("scene-first"), false);
  });

  it("keeps a novel method note when the budget cannot hold every overlapping note", () => {
    const a = note("demo-a", "topics: [产品演示]\nmethods: [visual.product_demo, writing.reduce_narration]\npriority: 80", `${"先展示产品，再描述使用体验。".repeat(8)}产品演示怎么做。`);
    const b = note("demo-b", "topics: [产品演示]\nmethods: [visual.product_demo, writing.reduce_narration]\npriority: 70", `${"通过画面展示实际使用，减少口播堆砌。".repeat(8)}产品演示怎么做。`);
    const c = note("sync-c", "topics: [产品演示]\nmethods: [visual.product_demo, audio.action_sync]\npriority: 60", `${"口播提到产品动作时，画面同步展示。".repeat(8)}产品演示怎么做。`);
    const notes = retrieveKnowledge([principle, a, b, c], {
      category: "零食",
      query: "产品演示怎么做",
      maxChars: 360,
    }).injected.filter((card) => card.layer === "note").map((card) => card.id);
    assert.equal(notes.includes("sync-c"), true);
  });

  it("rebuilds a snapshot whose compiled fragment no longer matches the current rule", async () => {
    const cards = await loadKnowledgeCards();
    const current = compileKnowledgeRelease(cards);
    const prompt = buildDeskPlanMessages({
      category: "零食",
      name: "饼干",
      sellingPoint: "酥",
      durationSec: 15,
      form: "voice",
      knowledgeCards: cards,
      knowledgeCompileCards: cards,
      knowledgeRelease: {
        ...current,
        promptFragments: { "sell-out-formula": "旧模板规则：开头必须报价格，这是过期快照。" },
      },
    }).map((item) => item.content).join("\n");
    assert.equal(prompt.includes("旧模板规则：开头必须报价格"), false);
    assert.match(prompt, /开头讲这个价有多好|先讲这个价有多好|这个价有多好/);
  });
});
