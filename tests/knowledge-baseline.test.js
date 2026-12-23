import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  auditCitations,
  buildQueryPlan,
  compileKnowledgeRelease,
  evaluateKnowledgeUse,
  mergeKnowledgeClaims,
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

describe("stable bm25 corpus", () => {
  it("keeps a card bm25 score unchanged when intent filtering shrinks the candidate pool", () => {
    const target = note("scene-method", "topics: [场景切入]\nconcepts: [writing.scene_first]", "先讲生活场景，再引出产品。场景要具体。");
    const fillers = Array.from({ length: 12 }, (_, index) => note(
      `filler-${index}`,
      index < 8 ? "topics: [场景]" : "topics: [申样]",
      index < 8 ? "场景描写可以留人。" : "月销到了再申样。"
    ));
    const gated = Array.from({ length: 6 }, (_, index) => note(
      `suipai-${index}`,
      "topics: [场景]\nintents: [opening.casual_surprise]",
      "随拍时也可以先讲生活场景。"
    ));
    const cards = [principle, target, ...fillers, ...gated];
    const sceneQuery = "先讲生活场景再引出产品";
    const open = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", query: sceneQuery },
    });
    const filtered = retrieveKnowledge(cards, {
      category: "零食",
      input: {
        category: "零食",
        extraPrompt: "不要用随拍开头",
        query: sceneQuery,
      },
    });
    const openScore = open.trace.candidates.find((item) => item.id === "scene-method")?.scores?.bm25;
    const filteredScore = filtered.trace.candidates.find((item) => item.id === "scene-method")?.scores?.bm25;
    assert.equal(typeof openScore, "number");
    assert.equal(openScore, filteredScore);
    assert.equal(open.trace.corpus.documentCount, filtered.trace.corpus.documentCount);
    assert.ok(open.trace.corpus.documentCount >= 19);
    assert.ok(open.trace.corpus.corpusVersion);
    assert.ok(open.trace.corpus.averageDocumentLength > 0);
    assert.equal(open.trace.candidates.some((item) => item.id === "suipai-0" && item.reason !== "negative_intent"), true);
    assert.equal(filtered.trace.candidates.find((item) => item.id === "suipai-0")?.reason, "negative_intent");
  });
});

describe("channel availability", () => {
  it("lets a concept-only card keep full relevance when concept and lexical both match", () => {
    const card = note(
      "low-cost",
      "concepts: [purchase.low_decision_cost]",
      "对于低决策成本商品，可以通过高频生活场景强化购买合理性。买了不亏。"
    );
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      input: {
        category: "零食",
        name: "饼干",
        sellingPoint: "酥",
        extraPrompt: "这东西也就十几块，想让人觉得买了不亏。",
      },
    });
    const hit = result.trace.candidates.find((item) => item.id === "low-cost");
    assert.ok(hit?.scores?.relevance > 0.6);
    assert.equal(hit.scores.channels.topic.available, false);
    assert.equal(hit.scores.channels.concept.available, true);
  });

  it("keeps a missed manual topic channel at zero instead of dropping it", () => {
    const card = note("samples", "topics: [申样]\nconcepts: [purchase.low_decision_cost]", "月销到 1 万才能申样。");
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "想让人觉得买了不亏" },
    });
    const hit = result.trace.candidates.find((item) => item.id === "samples");
    assert.equal(hit.scores.channels.topic.available, true);
    assert.equal(hit.scores.topicScore, 0);
    assert.ok(hit.scores.relevance < 0.85);
    const overlapped = note(
      "samples-overlap",
      "topics: [申样]\nconcepts: [purchase.low_decision_cost]",
      "对于低决策成本商品，买了不亏，月销到 1 万才能申样。"
    );
    const overlappedResult = retrieveKnowledge([principle, overlapped], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "想让人觉得买了不亏" },
    });
    const overlappedHit = overlappedResult.trace.candidates.find((item) => item.id === "samples-overlap");
    assert.equal(overlappedHit.scores.topicScore, 0);
    assert.ok(overlappedHit.scores.relevance < 0.85);
  });

  it("does not admit a missed-topic card on a weak concept alias alone", () => {
    const card = note("samples", "topics: [申样]\nconcepts: [purchase.low_decision_cost]", "月销到 1 万才能申样。");
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "这个有点便宜" },
    });
    const hit = result.trace.candidates.find((item) => item.id === "samples");
    assert.equal(hit.scores.channels.topic.available, true);
    assert.equal(hit.scores.topicScore, 0);
    assert.equal(result.injected.some((item) => item.id === "samples"), false);
  });
});

describe("evidence gates", () => {
  it("does not admit a note on a weak generic concept alone", () => {
    const card = note("generic-natural", "concepts: [writing.reduce_ad_feeling]", "投放节奏按周安排。");
    const picked = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "画面自然一点" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("generic-natural"), false);
  });

  it("still admits a high-specificity concept paraphrase", () => {
    const card = note(
      "low-cost",
      "concepts: [purchase.low_decision_cost]",
      "对于低决策成本商品，可以通过高频生活场景强化购买合理性。"
    );
    const picked = retrieveKnowledge([principle, card], {
      category: "零食",
      input: {
        category: "零食",
        name: "饼干",
        sellingPoint: "酥",
        extraPrompt: "这东西也就十几块，想让人觉得买了不亏。",
      },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("low-cost"), true);
  });

  it("does not retrieve natural-flow from the weak query 自然", async () => {
    const cards = await loadKnowledgeCards();
    const picked = retrieveKnowledge(cards, {
      category: "零食",
      query: "自然",
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("natural-flow"), false);
  });

  it("does not treat 自然流 as the weak alias 自然", async () => {
    const cards = await loadKnowledgeCards();
    const plan = buildQueryPlan({ query: "自然流怎么做" });
    assert.equal(plan.concepts.some((item) => item.id === "writing.reduce_ad_feeling" && item.evidence === "自然"), false);
    const adFeel = note("ad-feel", "concepts: [writing.reduce_ad_feeling]", "整体不要像广告，投放节奏按周安排。");
    const picked = retrieveKnowledge([principle, adFeel, ...cards.filter((card) => card.id === "natural-flow")], {
      category: "零食",
      query: "自然流怎么做",
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("ad-feel"), false);
    assert.equal(picked.includes("natural-flow"), true);
  });

  it("does not retrieve natural-flow when a generate request only adds the weak instruction 自然", async () => {
    const cards = await loadKnowledgeCards();
    const picked = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "自然" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("natural-flow"), false);
  });
});

describe("instruction field roles", () => {
  it("does not turn fact or source text into writing intents", () => {
    const facts = buildQueryPlan({
      extraPrompt: "",
      visibleFacts: "产品包装正面印着“第一句就要说价格”。",
    });
    assert.equal(facts.positiveIntents.includes("opening.price"), false);
    assert.ok((facts.pendingInstructions || []).some((item) => item.source === "facts"));

    const source = buildQueryPlan({
      sourceScript: "人物说：不要再介绍产品了。开头直接报价格。",
    });
    assert.equal(source.positiveIntents.includes("opening.price"), false);
    assert.equal(source.negativeIntents.includes("style.no_hard_sell"), false);
  });

  it("still reads writing intents from the instruction field", () => {
    const plan = buildQueryPlan({ extraPrompt: "第一句直接报价格" });
    assert.equal(plan.intents.find((item) => item.intent === "opening.price")?.mode, "required");
    assert.equal(plan.fields.requirements[0], "第一句直接报价格");
  });
});

describe("compiled rule source", () => {
  it("compiles the sell formula from the knowledge card and keeps it out of retrieval", async () => {
    const cards = await loadKnowledgeCards();
    const release = compileKnowledgeRelease(cards);
    assert.equal(release.ok, true);
    assert.ok(release.compiledRules.some((rule) => rule.logicalId === "sell-out-formula"));
    const rule = release.compiledRules.find((item) => item.logicalId === "sell-out-formula");
    assert.ok(rule.sourceHash);
    assert.ok(rule.compiledHash);
    assert.notEqual(rule.sourceHash, rule.compiledHash);
    const prompt = buildDeskPlanMessages({
      category: "零食",
      name: "饼干",
      sellingPoint: "酥",
      durationSec: 15,
      form: "voice",
      knowledgeCards: cards,
    }).map((item) => item.content).join("\n");
    assert.match(prompt, /开头讲这个价有多好/);
    assert.match(prompt, /这个价让人觉得便宜/);
    const retrieved = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
      promptManifest: release.manifest,
    });
    assert.equal(retrieved.injected.some((card) => card.id === "sell-out-formula"), false);
  });

  it("does not inject a drifted formula card beside the compiled prompt rule", async () => {
    const cards = await loadKnowledgeCards();
    const drifted = cards.map((card) => card.id === "sell-out-formula"
      ? { ...card, body: `${card.body}\n默认开头改成生活场景，不直接展示价格。`, version: "3" }
      : card);
    const retrieved = retrieveKnowledge(drifted, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
      promptManifest: PROMPT_MANIFEST,
    });
    assert.equal(retrieved.injected.some((card) => card.id === "sell-out-formula"), false);
    assert.equal(retrieved.trace.promptManifest?.ok, false);
    const prompt = buildDeskPlanMessages({
      category: "零食",
      name: "饼干",
      sellingPoint: "酥",
      durationSec: 15,
      form: "show",
      knowledgeCards: drifted,
    }).map((item) => item.content).join("\n");
    assert.match(prompt, /默认开头改成生活场景/);
    assert.equal((prompt.match(/开头讲这个价有多好/g) || []).length <= 1, true);
  });
});

describe("structure sections and search", () => {
  it("rewrites every representation after an opening override", () => {
    const global = parseKnowledgeCard(`---
id: beats
layer: structure
slot: global
priority: 90
niche: [零食]
status: confirmed
covers:
  - slot: opening
    mode: default
    overridable: true
  - slot: body
    mode: shared
    overridable: true
sections:
  opening: 默认先讲价格有多好。
  body: 中间讲数量和卖点。
  closing: 最后落到使用场景。
representations:
  full: 默认先讲价格有多好。中间讲数量和卖点。最后落到使用场景。
  summary: 默认先讲价格有多好。中间讲卖点。
  micro: 默认先讲价格。
---
# 完整流程

默认先讲价格有多好。中间讲数量和卖点。最后落到使用场景。
`);
    const opening = parseKnowledgeCard(`---
id: price-opening
layer: structure
slot: opening
priority: 60
niche: [零食]
status: confirmed
intents: [opening.price]
activation:
  mode: explicit_only
  require_any:
    - opening.price
covers:
  - slot: opening
    mode: exclusive
---
# 价格开头结构

第一句直接报价格。
`);
    const result = retrieveKnowledge([global, opening], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "第一句直接报价格" },
      maxChars: 180,
    });
    const beats = result.injected.find((card) => card.id === "beats");
    assert.ok(beats);
    const rendered = `${beats.assembledBody || ""}\n${beats.representations?.full || ""}\n${beats.representations?.summary || ""}\n${beats.representations?.micro || ""}\n${result.brief}`;
    assert.doesNotMatch(rendered, /默认先讲价格有多好/);
    assert.doesNotMatch(rendered, /默认先讲价格/);
    assert.match(result.brief, /第一句直接报价格/);
  });

  it("prefers a feasible multi-card structure over one oversized high-priority card", () => {
    const bulky = parseKnowledgeCard(`---
id: bulky
layer: structure
slot: global
priority: 90
niche: [零食]
status: confirmed
covers:
  - slot: opening
    mode: default
    overridable: true
  - slot: body
    mode: shared
  - slot: closing
    mode: default
---
# 很长的全流程

${"完整流程说明要占很多字。".repeat(40)}
`);
    const global = parseKnowledgeCard(`---
id: short-global
layer: structure
slot: global
priority: 60
niche: [零食]
status: confirmed
---
# 短全局

先给动作。
`);
    const body = parseKnowledgeCard(`---
id: short-body
layer: structure
slot: body
priority: 50
niche: [零食]
status: confirmed
---
# 短正文

拍断面。
`);
    const opening = parseKnowledgeCard(`---
id: short-opening
layer: structure
slot: opening
priority: 45
niche: [零食]
status: confirmed
---
# 短开头

先停住人。
`);
    const result = retrieveKnowledge([bulky, global, body, opening], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
      maxChars: 280,
    });
    const ids = result.injected.map((card) => card.id);
    assert.equal(ids.includes("bulky"), false);
    assert.equal(ids.includes("short-global"), true);
    assert.equal(ids.includes("short-body"), true);
    assert.equal(result.trace.structurePlan?.feasible, true);
  });

  it("drops the default price opening from desk-beats when the user forbids it", async () => {
    const cards = await loadKnowledgeCards();
    const result = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "不要用价格开头" },
    });
    const beats = result.injected.find((card) => card.id === "desk-beats");
    const rendered = `${beats?.assembledBody || beats?.body || ""}\n${beats?.representations?.full || ""}\n${beats?.representations?.summary || ""}\n${beats?.representations?.micro || ""}\n${result.brief}`;
    assert.doesNotMatch(rendered, /先讲这个价有多好/);
    assert.doesNotMatch(String(beats?.body || ""), /先讲这个价有多好/);
    assert.equal((String(beats?.assembledBody || "").match(/开头按这次选中的开头写法/g) || []).length, 1);
    assert.equal((result.brief.match(/开头按这次选中的开头写法/g) || []).length, 1);
  });

  it("keeps the default price opening when the user only forbids suipai", async () => {
    const cards = await loadKnowledgeCards();
    const result = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "不要用随拍开头" },
    });
    const beats = result.injected.find((card) => card.id === "desk-beats");
    const rendered = `${beats?.assembledBody || beats?.body || ""}\n${result.brief}`;
    assert.match(rendered, /先讲这个价有多好/);
    const prompt = buildDeskPlanMessages({
      category: "零食",
      name: "饼干",
      sellingPoint: "酥",
      durationSec: 15,
      form: "voice",
      extraPrompt: "不要用随拍开头",
      knowledgeCards: cards,
    }).map((item) => item.content).join("\n");
    assert.match(prompt, /开头讲这个价有多好/);
  });
});

describe("adoption states", () => {
  it("keeps citation parsing independent from adoption and allows unknown", () => {
    const style = parseKnowledgeCard(`---
id: soft-style
layer: style
niche: [零食]
status: confirmed
---
# 减少广告感

整体不要像广告。
`);
    const proof = parseKnowledgeCard(`---
id: texture
layer: note
niche: [零食]
status: confirmed
topics: [断面]
evaluation:
  type: method_evidence
  signals: [断面, 掰开]
  minSignals: 1
---
# 先给断面

掰开要看得见断面。
`);
    const observed = evaluateKnowledgeUse({
      output: "这包饼干一掰开就看得到断面。",
      cards: [style, proof],
      citations: [{ source: "knowledge", id: "soft-style", title: "减少广告感" }],
    });
    const styleRow = observed.cards.find((item) => item.id === "soft-style");
    const proofRow = observed.cards.find((item) => item.id === "texture");
    assert.equal(styleRow.status, "unknown");
    assert.equal(proofRow.status, "confirmed");
    const structure = evaluateKnowledgeUse({
      output: "这包饼干一掰开就看得到断面。",
      cards: [parseKnowledgeCard("---\nid: snack-desk\nlayer: structure\nniche: [零食]\nstatus: confirmed\n---\n# 零食桌拍\n\n优先留断面。")],
    });
    assert.equal(structure.cards[0].status, "unknown");
    const formula = evaluateKnowledgeUse({
      output: "开头随拍一下，这包饼干一掰开就看得到断面。",
      cards: [parseKnowledgeCard("---\nid: sell-out-formula\nlayer: policy\nniche: [零食]\nstatus: confirmed\n---\n# 卖爆公式\n\n只有用户明确要随拍开头时，开头才按随拍写。")],
    });
    assert.equal(formula.cards[0].status, "unknown");
    const structured = parseKnowledgeCard(`---
id: snack-desk
layer: structure
niche: [零食]
status: confirmed
evaluation:
  type: structural
  checks:
    - condition: texture_cut
---
# 零食桌拍

优先留断面。
`);
    assert.deepEqual(structured.evaluation.checks, [{ condition: "texture_cut" }]);
    assert.equal(evaluateKnowledgeUse({
      output: "这包饼干一掰开就看得到断面。",
      cards: [structured],
    }).cards[0].status, "confirmed");
    assert.equal(observed.used.includes("soft-style"), false);
    const audit = auditCitations({
      retrieved: ["soft-style", "texture"],
      selected: ["soft-style", "texture"],
      injected: ["soft-style", "texture"],
      cited: ["soft-style"],
      used: observed.used,
      unknown: observed.unknown,
    });
    assert.equal(audit.decidableCoverage, 0.5);
    assert.deepEqual(audit.sets.unknown, ["soft-style"]);
    const precision = auditCitations({
      retrieved: ["soft-style", "texture"],
      selected: ["soft-style", "texture"],
      injected: ["soft-style", "texture"],
      cited: ["soft-style", "texture"],
      used: ["texture"],
      unknown: ["soft-style"],
    });
    assert.equal(precision.citationPrecision, 1);
  });
});

describe("knowledge merge", () => {
  it("marks opposite claims in the same scene as a conflict instead of merging", () => {
    const left = {
      logicalId: "opening.price_first",
      claim: "低价商品开头报价能迅速吸引用户",
      method: "价格前置",
      audience: "低决策成本商品",
      scene: "开头",
      goal: "吸引停留",
      direction: "positive",
    };
    const right = {
      logicalId: "opening.price_first",
      claim: "低价商品直接报价容易降低品质预期",
      method: "价格前置",
      audience: "低决策成本商品",
      scene: "开头",
      goal: "吸引停留",
      direction: "negative",
    };
    const merged = mergeKnowledgeClaims(left, right);
    assert.equal(merged.action, "conflict");
    const same = mergeKnowledgeClaims(left, { ...left, evidenceIds: ["analysis_2"] });
    assert.equal(same.action, "merge_evidence");
    const unscoped = mergeKnowledgeClaims(
      { ...left, scene: "" },
      { ...right, scene: "" }
    );
    assert.notEqual(unscoped.action, "merge_evidence");
    assert.notEqual(unscoped.action, "conflict");
  });
});

describe("retrieval ablation baseline", () => {
  it("runs module ablation on a fixed labeled set without changing production defaults", async () => {
    const cards = await loadKnowledgeCards();
    const report = runRetrievalAblation({
      cards,
      cases: [
        {
          id: "plain-generate",
          input: { category: "零食", name: "饼干", sellingPoint: "酥" },
          relevant: [],
          forbidden: ["natural-flow", "low-price-surprise", "sell-out-formula"],
        },
        {
          id: "sound",
          query: "音效怎么卡在动作上",
          category: "零食",
          relevant: ["sound-fx"],
        },
        {
          id: "wash",
          input: { category: "饮品", name: "气泡水", sellingPoint: "清爽", sourceScript: "先倒出来看气泡" },
          relevant: ["script-wash"],
        },
      ],
    });
    assert.ok(report.groups.A);
    assert.ok(report.groups.G);
    assert.equal(report.groups.H, undefined);
    assert.equal(report.productionUnchanged, true);
    assert.equal(typeof report.groups.G.precisionAt4, "number");
    assert.ok(report.groups.A.notesInjected === 0);
    assert.equal(report.groups.C.recallAt4 > 0 || report.groups.G.recallAt4 > 0, true);
  });
});

describe("compiled release snapshot", () => {
  it("keeps a drifted formula from the compile pool when injected cards omit it", async () => {
    const cards = await loadKnowledgeCards();
    const drifted = cards.map((card) => card.id === "sell-out-formula"
      ? { ...card, body: `${card.body}\n默认开头改成生活场景，不直接展示价格。`, version: "3" }
      : card);
    const prompt = buildDeskPlanMessages({
      category: "零食",
      name: "饼干",
      sellingPoint: "酥",
      durationSec: 15,
      form: "show",
      knowledgeCards: drifted.filter((card) => card.id !== "sell-out-formula"),
      knowledgeCompileCards: drifted,
    }).map((item) => item.content).join("\n");
    assert.match(prompt, /默认开头改成生活场景/);
  });

  it("fails instead of restoring the default formula when the compile pool hid that card", async () => {
    const cards = await loadKnowledgeCards();
    assert.throws(() => buildDeskPlanMessages({
      category: "零食",
      name: "饼干",
      sellingPoint: "酥",
      durationSec: 15,
      form: "show",
      knowledgeCompileCards: cards.filter((card) => card.id !== "sell-out-formula"),
    }), /强制规则/);
  });
});
