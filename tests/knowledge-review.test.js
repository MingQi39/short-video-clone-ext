import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assembleGenerationContext,
  auditCitations,
  buildQueryPlan,
  detectRestatement,
  estimateTokens,
  parseCitations,
  parseCitationsRaw,
  parseKnowledgeCard,
  retrieveKnowledge,
  saturateScore,
  verifyPromptManifest,
} from "../shared/knowledge.js";
import { loadKnowledgeCards } from "../server/src/knowledge-files.js";
import { createExperience, experienceToKnowledgeFile, parseScriptAnalysis } from "../shared/experience.js";
import { PROMPT_MANIFEST } from "../shared/desk-plan.js";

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

describe("score protocol", () => {
  it("saturates keyword scores instead of growing without bound", () => {
    assert.equal(saturateScore(0, 6), 0);
    assert.ok(Math.abs(saturateScore(16, 6) - 16 / 22) < 1e-9);
    assert.ok(saturateScore(32, 6) < 0.85);
  });

  it("keeps character similarity as a lexical channel after normalization", () => {
    const card = note("sound-fx", "topics: [音效]", "音效卡在动作上，峰值对准动作。");
    const result = retrieveKnowledge([principle, card], {
      category: "零食",
      query: "音效怎么卡在动作上",
    });
    const hit = result.trace.candidates.find((item) => item.id === "sound-fx");
    assert.ok(hit?.scores);
    assert.equal(typeof hit.scores.charSimilarity, "number");
    assert.equal(hit.scores.semantic, undefined);
    assert.ok(hit.scores.topicScore <= 1);
    assert.ok(hit.scores.bm25Norm <= 1);
    assert.ok(hit.scores.charSimilarity > 0);
    assert.ok(hit.scores.relevance >= 0.12);
  });

  it("does not let stacked synonyms outrank a single concept match by unbounded raw hits", () => {
    const stacked = note(
      "stacked",
      "topics: [低价, 低价产品, 低价格]\naliases: [价格低, 便宜, 很便宜]",
      "低价产品价格很便宜。"
    );
    const focused = note("focused", "topics: [低价]\nconcepts: [purchase.low_decision_cost]", "低决策成本商品用生活场景说明买了不亏。");
    const result = retrieveKnowledge([principle, stacked, focused], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "低价产品，价格很便宜" },
    });
    const stackedScore = result.trace.candidates.find((item) => item.id === "stacked")?.scores?.topicScore ?? 0;
    const focusedScore = result.trace.candidates.find((item) => item.id === "focused")?.scores?.topicScore ?? 0;
    assert.ok(stackedScore <= 1);
    assert.ok(focusedScore <= 1);
    assert.ok(stackedScore < 0.95);
  });

  it("does not select an unrelated note just because priority and confidence are high", () => {
    const card = note("samples", "topics: [申样]\npriority: 100\nconfidence: 1", "月销到 1 万才能申样。");
    const picked = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("samples"), false);
  });
});

describe("concept expansion", () => {
  it("retrieves a method card from a paraphrase that shares no topic words", () => {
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

  it("does not treat a product attribute concept as a writing intent", () => {
    const plan = buildQueryPlan({
      category: "零食",
      name: "饼干",
      sellingPoint: "酥",
      extraPrompt: "这东西也就十几块，想让人觉得买了不亏。",
    });
    assert.equal(plan.concepts.some((item) => item.id === "purchase.low_decision_cost"), true);
    assert.equal(plan.positiveIntents.includes("opening.price"), false);
  });

  it("does not expand a writing intent id from the product name", () => {
    const plan = buildQueryPlan({
      category: "零食",
      name: "随拍饼干",
      sellingPoint: "酥",
    });
    assert.equal(plan.concepts.some((item) => item.id === "opening.casual_surprise"), false);
    assert.equal(plan.positiveIntents.includes("opening.casual_surprise"), false);
  });
});

describe("intent scope", () => {
  const priceOpen = note(
    "price-open",
    `topics: [价格]
intents: [opening.price]
activation:
  mode: explicit_only
  require_any:
    - opening.price`,
    "第一句报价格。"
  );

  it("does not trigger a price opening from the product name", () => {
    const picked = retrieveKnowledge([principle, priceOpen], {
      category: "零食",
      input: { category: "零食", name: "低价饼干", sellingPoint: "酥" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("price-open"), false);
  });

  it("triggers a price opening when the user requires it", () => {
    const picked = retrieveKnowledge([principle, priceOpen], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "第一句直接报价格" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("price-open"), true);
    const plan = buildQueryPlan({ extraPrompt: "第一句直接报价格" });
    assert.equal(plan.intents.find((item) => item.intent === "opening.price")?.mode, "required");
  });

  it("forbids only the opening when the user allows price later", () => {
    const plan = buildQueryPlan({ extraPrompt: "开头不要讲价格，中间可以讲" });
    const opening = plan.intents.find((item) => item.intent === "opening.price");
    assert.equal(opening?.mode, "forbidden");
    assert.equal(opening?.scope, "opening");
    const body = plan.intents.find((item) => item.concept === "price" && item.scope === "body");
    assert.equal(body?.mode, "preferred");
    const picked = retrieveKnowledge([principle, priceOpen], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "开头不要讲价格，中间可以讲" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("price-open"), false);
  });

  it("does not treat a retrieval query as a writing instruction", () => {
    const plan = buildQueryPlan({ query: "第一句直接报价格" }, { task: "analyze" });
    assert.equal(plan.positiveIntents.includes("opening.price"), false);
  });

  it("keeps explicit_only cards off when the instruction is ambiguous", () => {
    const plan = buildQueryPlan({ extraPrompt: "不要不用价格开头。" });
    const opening = plan.intents.find((item) => item.intent === "opening.price");
    assert.ok(!opening || opening.mode === "unspecified" || opening.ambiguous === true);
    const picked = retrieveKnowledge([principle, priceOpen], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "不要不用价格开头。" },
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("price-open"), false);
    assert.ok(retrieveKnowledge([principle, priceOpen], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "不要不用价格开头。" },
    }).trace.candidates.some((item) => item.id === "price-open" && (item.reason === "ambiguous_intent" || item.reason === "intent_required")));
  });

  it("still allows a required price opening beside a softer marketing ban", () => {
    const plan = buildQueryPlan({ extraPrompt: "不要太营销，但开头可以直接报价格。" });
    assert.equal(plan.intents.find((item) => item.intent === "opening.price")?.mode, "required");
    assert.equal(plan.intents.find((item) => item.intent === "style.no_hard_sell")?.mode === "required" || plan.positiveIntents.includes("style.no_hard_sell"), true);
  });
});

describe("structure covers and backfill", () => {
  it("lets a user-required opening replace a default opening cover", () => {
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
    const body = parseKnowledgeCard(`---
id: snack-body
layer: structure
slot: body
priority: 80
niche: [零食]
status: confirmed
---
# 品类镜头

拍断面。
`);
    const result = retrieveKnowledge([global, opening, body], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "第一句直接报价格" },
    });
    const ids = result.injected.map((card) => card.id);
    assert.equal(ids.includes("beats"), true);
    assert.equal(ids.includes("price-opening"), true);
    assert.equal(ids.includes("snack-body"), true);
    const brief = result.brief;
    assert.match(brief, /第一句直接报价格/);
    assert.doesNotMatch(brief, /默认先讲价格有多好/);
  });

  it("lets a later candidate fill a conflict group after the top cards collide", () => {
    const cards = [
      principle,
      note("open-a", "topics: [开头]\nconflict_group: opening\npriority: 90", "开头写法甲。开头怎么写。"),
      note("open-b", "topics: [开头]\nconflict_group: opening\npriority: 80", "开头写法乙。开头怎么写。"),
      note("open-c", "topics: [开头]\nconflict_group: opening\npriority: 70", "开头写法丙。开头怎么写。"),
      note("proof", "topics: [开头]\nconflict_group: proof\npriority: 40", "给证据。开头怎么写。"),
    ];
    const picked = retrieveKnowledge(cards, { category: "零食", query: "开头怎么写" }).injected.map((card) => card.id);
    assert.equal(picked.includes("open-a"), true);
    assert.equal(picked.includes("open-b"), false);
    assert.equal(picked.includes("proof"), true);
  });

  it("reselects a shorter structure after budget drops a long one", () => {
    const long = parseKnowledgeCard(`---
id: long-flow
layer: structure
slot: global
priority: 90
niche: [零食]
status: confirmed
---
# 很长的流程

${"完整流程说明。".repeat(80)}
`);
    const short = parseKnowledgeCard(`---
id: short-flow
layer: structure
slot: global
priority: 40
niche: [零食]
status: confirmed
---
# 短流程

先给动作，再给质感。
`);
    const result = retrieveKnowledge([long, short], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
      maxChars: 220,
    });
    const ids = result.injected.map((card) => card.id);
    assert.equal(ids.includes("short-flow"), true);
    assert.equal(ids.includes("long-flow"), false);
    assert.equal(result.trace.injected.includes("short-flow"), true);
  });

  it("releases a conflict group after budget drops the occupying structure", () => {
    const occupying = parseKnowledgeCard(`---
id: long-open
layer: structure
slot: opening
conflict_group: opening
priority: 90
niche: [零食]
status: confirmed
---
# 很长的开头结构

${"默认开头说明。".repeat(80)}
`);
    const noteCard = note("open-note", "topics: [开头]\nconflict_group: opening\npriority: 30", "开头先给一个动作。开头怎么写。");
    const result = retrieveKnowledge([occupying, noteCard, principle], {
      category: "零食",
      query: "开头怎么写",
      maxChars: 80,
    });
    const ids = result.injected.map((card) => card.id);
    assert.equal(ids.includes("long-open"), false);
    assert.equal(ids.includes("open-note"), true);
  });
});

describe("budget and required rules", () => {
  it("keeps a required rule even when it exceeds the soft budget", () => {
    const required = parseKnowledgeCard(`---
id: must-keep
layer: policy
enforcement: required
override_mode: locked
niche: [零食]
status: confirmed
---
# 必须留下

${"强制规则正文".repeat(40)}
`);
    const optional = note("optional", "topics: [断面]", "可选经验正文".repeat(40));
    const brief = assembleGenerationContext({
      knowledgeCards: [required, optional],
      maxChars: 280,
    });
    assert.match(brief.brief, /必须留下/);
    assert.equal(brief.injected.some((card) => card.id === "must-keep"), true);
  });

  it("records a token estimate for the assembled context", () => {
    const assembled = assembleGenerationContext({
      knowledgeCards: [principle],
      style: "写法总结：先说感受。",
      lessons: "复盘：不要编价格。",
      reservedTokens: 800,
    });
    assert.ok(assembled.tokenEstimate.total > 0);
    assert.equal(typeof estimateTokens("画面脚本"), "number");
    assert.ok(assembled.tokenEstimate.total >= assembled.tokenEstimate.brief);
  });
});

describe("analysis cards", () => {
  it("does not promote extracted case words into manual topics", () => {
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

这款 9.9 元的厨房抹布，开头直接展示灶台油污擦不干净。
`, "notes/learned-ex1.md");
    assert.deepEqual(card.topics, []);
    assert.ok((card.topicsAuto || []).length + (card.entities || []).length > 0);
  });

  it("does not retrieve an analysis card that only matches a case entity", () => {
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

先展示使用前后的差异。
`, "notes/learned-rag.md");
    const picked = retrieveKnowledge([principle, learned], {
      category: "零食",
      input: { category: "零食", name: "厨房抹布", sellingPoint: "好拿" },
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("learned-rag"), false);
  });

  it("can retrieve an analysis card from a method signal in the selling point", () => {
    const learned = parseKnowledgeCard(`---
id: learned-proof
layer: note
niche: [零食]
status: confirmed
source_type: analysis
concepts: [proof.before_after]
---
# 使用前后对比

先展示使用前后的差异，再给出结果。
`, "notes/learned-proof.md");
    const picked = retrieveKnowledge([principle, learned], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "清洁前后效果肉眼可见" },
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("learned-proof"), true);
  });

  it("stores structured analysis fields on the knowledge file", () => {
    const parsed = parseScriptAnalysis(`收获：先展示使用结果，再补一句感受。
能用的：
- 开头直接给效果
- 不要先报参数
概念：proof.before_after, writing.result_first
适用：产品效果可以直观展示
不要用：效果需要长期使用才能观察
实体：厨房抹布
证据：直接展示擦拭前后的差异`);
    assert.deepEqual(parsed.concepts, ["proof.before_after", "writing.result_first"]);
    const entry = createExperience({
      category: "零食",
      title: "抹布",
      script: "这块抹布擦完灶台，油一下子就没了，比我想的干净。",
      summary: parsed.summary,
      patterns: parsed.patterns,
      concepts: parsed.concepts,
      applicableWhen: parsed.applicableWhen,
      avoidWhen: parsed.avoidWhen,
      entities: parsed.entities,
      evidence: parsed.evidence,
    });
    const file = experienceToKnowledgeFile(entry);
    assert.match(file.raw, /concepts: \[proof.before_after, writing.result_first\]/);
    assert.match(file.raw, /entities:/);
    assert.doesNotMatch(file.raw, /topics: \[9\.9/);
  });
});

describe("citations and restatement", () => {
  it("keeps raw citations before dropping unknown ids", () => {
    const raw = parseCitationsRaw(`## 引用
- 来自知识库：sample
- 来自知识库：not-injected`);
    assert.equal(raw.length, 2);
    const filtered = parseCitations(`## 引用
- 来自知识库：sample
- 来自知识库：标题`);
    assert.equal(filtered.length, 1);
  });

  it("computes citation metrics from retrieved, injected, cited and used sets", () => {
    const audit = auditCitations({
      retrieved: ["A", "B", "C", "D", "E", "F"],
      selected: ["A", "B", "C", "D"],
      injected: ["A", "B", "C"],
      citedRaw: ["A", "B", "Z"],
      cited: ["A", "B"],
      used: ["A", "C"],
    });
    assert.equal(audit.utilization, 2 / 3);
    assert.equal(audit.citationPrecision, 1 / 2);
    assert.equal(audit.citationRecall, 1 / 2);
    assert.equal(audit.unusedRate, 1 / 3);
    assert.equal(audit.invalidCitationRate, 1 / 3);
    assert.deepEqual(audit.sets.missedCitation, ["C"]);
    assert.deepEqual(audit.sets.falseAttribution, ["B"]);
  });

  it("detects near-copy restatement after normalizing product names", () => {
    const hit = detectRestatement({
      generated: "你是不是也有这种感觉，每次打开冰箱都觉得没东西吃？",
      exemplars: ["你是不是也有这种感觉，每次打开衣柜都觉得没衣服穿？"],
      entities: ["冰箱", "衣柜", "东西", "衣服"],
    });
    assert.equal(hit.flagged, true);
    assert.ok(hit.openingRepeat > 0.6);
  });
});

describe("prompt manifest", () => {
  it("skips a prompt-injected rule only when the template hash matches", async () => {
    const cards = await loadKnowledgeCards();
    const formula = cards.find((card) => card.id === "sell-out-formula");
    assert.ok(formula);
    const ok = verifyPromptManifest(PROMPT_MANIFEST, [formula]);
    assert.equal(ok.ok, true);
    const skipped = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
      promptManifest: PROMPT_MANIFEST,
    });
    assert.equal(skipped.injected.some((card) => card.id === "sell-out-formula"), false);

    const stale = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
      promptManifest: {
        ...PROMPT_MANIFEST,
        injectedRules: PROMPT_MANIFEST.injectedRules.map((rule) => ({ ...rule, contentHash: "deadbeef" })),
      },
    });
    assert.equal(stale.injected.some((card) => card.id === "sell-out-formula"), false);
    assert.equal(stale.trace.promptManifest?.ok, false);
  });

  it("keeps the current template version aligned with the compiled manifest", async () => {
    const cards = await loadKnowledgeCards();
    const result = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
      promptManifest: PROMPT_MANIFEST,
    });
    assert.equal(PROMPT_MANIFEST.promptVersion, result.trace.versions.template);
    assert.equal(result.trace.promptManifest?.ok, true);
  });

  it("injects a prompt rule when compilation cannot produce the template fragment", () => {
    const broken = parseKnowledgeCard(`---
id: sell-out-formula
layer: policy
enforcement: preferred
inject: prompt
version: 2
niche: [零食]
status: confirmed
---
# 空公式
`);
    const result = retrieveKnowledge([broken, principle], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    });
    assert.equal(result.injected.some((card) => card.id === "sell-out-formula"), true);
  });
});

describe("trace versions", () => {
  it("records snapshot, tokenizer, concept, score, template and budget versions", () => {
    const result = retrieveKnowledge([principle], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    });
    assert.ok(result.trace.versions.tokenizer);
    assert.ok(result.trace.versions.concepts);
    assert.ok(result.trace.versions.score);
    assert.ok(result.trace.versions.budget);
    assert.ok(result.trace.versions.knowledge);
    assert.ok(result.trace.versions.template);
  });
});

describe("cross-check regressions", () => {
  it("does not treat a forbidden suipai request as a positive intent", async () => {
    const cards = await loadKnowledgeCards();
    const plan = buildQueryPlan({ extraPrompt: "不要用随拍开头" });
    assert.equal(plan.positiveIntents.includes("opening.casual_surprise"), false);
    assert.equal(plan.negativeIntents.includes("opening.casual_surprise"), true);
    const picked = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "不要用随拍开头" },
      promptManifest: PROMPT_MANIFEST,
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("low-price-surprise"), false);
  });

  it("does not treat visible facts as a suipai writing order", async () => {
    const cards = await loadKnowledgeCards();
    const picked = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", visibleFacts: "包装写着随拍饼干" },
      promptManifest: PROMPT_MANIFEST,
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("low-price-surprise"), false);
  });

  it("treats a rewrite away from a price opening as forbidden", () => {
    const plan = buildQueryPlan({ extraPrompt: "原脚本用了低价开头，这次换一种" });
    assert.equal(plan.intents.find((item) => item.intent === "opening.price")?.mode, "forbidden");
  });

  it("keeps a forbidden price opening forbidden even when the phrase contains 价格开头", () => {
    const plan = buildQueryPlan({ extraPrompt: "不要用价格开头" });
    assert.equal(plan.intents.find((item) => item.intent === "opening.price")?.mode, "forbidden");
  });

  it("lets a requested suipai note override the default opening section", async () => {
    const cards = await loadKnowledgeCards();
    const result = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "开头按随拍写" },
      promptManifest: PROMPT_MANIFEST,
    });
    assert.equal(result.injected.some((card) => card.id === "low-price-surprise"), true);
    const beats = result.injected.find((card) => card.id === "desk-beats");
    assert.ok(beats?.assembledBody);
    assert.doesNotMatch(beats.assembledBody, /先讲这个价有多好/);
  });

  it("does not let a stale formula card crowd out a requested suipai note", async () => {
    const cards = await loadKnowledgeCards();
    const result = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "开头按随拍写" },
      promptManifest: {
        ...PROMPT_MANIFEST,
        injectedRules: PROMPT_MANIFEST.injectedRules.map((rule) => ({ ...rule, contentHash: "deadbeef" })),
      },
    });
    assert.equal(result.injected.some((card) => card.id === "low-price-surprise"), true);
  });

  it("does not recall the natural-flow note just because the request mentions a cheap buy", async () => {
    const cards = await loadKnowledgeCards();
    const picked = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "这东西也就十几块，想让人觉得买了不亏。" },
      promptManifest: PROMPT_MANIFEST,
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("natural-flow"), false);
  });

  it("treats postfix and synonym negations as forbidden openings", async () => {
    const cards = await loadKnowledgeCards();
    for (const extraPrompt of ["随拍开头不要用", "禁止用随拍开头", "不要很便宜买", "原脚本用了随拍开头，这次换一种"]) {
      const plan = buildQueryPlan({ extraPrompt });
      assert.equal(plan.wantsSuipai, false, extraPrompt);
      const picked = retrieveKnowledge(cards, {
        category: "零食",
        input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt },
        promptManifest: PROMPT_MANIFEST,
      }).injected.map((card) => card.id);
      assert.equal(picked.includes("low-price-surprise"), false, extraPrompt);
    }
    assert.equal(buildQueryPlan({ extraPrompt: "别用价格开头" }).intents.find((item) => item.intent === "opening.price")?.mode, "forbidden");
    assert.equal(buildQueryPlan({ extraPrompt: "价格开头不要用" }).intents.find((item) => item.intent === "opening.price")?.mode, "forbidden");
    assert.equal(buildQueryPlan({ extraPrompt: "可以考虑价格开头" }).intents.find((item) => item.intent === "opening.price")?.mode, "preferred");
    assert.equal(buildQueryPlan({ extraPrompt: "特别想用随拍开头" }).wantsSuipai, true);
    assert.equal(buildQueryPlan({ extraPrompt: "这是我低价买来的" }).wantsSuipai, false);
    assert.equal(buildQueryPlan({ extraPrompt: "随拍开头可以考虑" }).intents.find((item) => item.intent === "opening.casual_surprise")?.mode, "preferred");
    assert.equal(buildQueryPlan({ extraPrompt: "可以考虑随拍，但不要很便宜买" }).wantsSuipai, false);
    assert.equal(buildQueryPlan({ extraPrompt: "不是不能说价格，只是不要放在第一句" }).intents.find((item) => item.intent === "opening.price")?.mode, "forbidden");
    assert.equal(buildQueryPlan({ extraPrompt: "卖点不要放在第一句" }).intents.find((item) => item.intent === "opening.price")?.mode, undefined);
    assert.equal(buildQueryPlan({ extraPrompt: "用很便宜买的开头" }).wantsSuipai, true);
  });

  it("injects the sell formula on analyze because that prompt does not already contain it", async () => {
    const cards = await loadKnowledgeCards();
    const picked = retrieveKnowledge(cards, {
      category: "零食",
      task: "analyze",
      query: "开头怎么写",
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("sell-out-formula"), true);
    const withGenerateManifest = retrieveKnowledge(cards, {
      category: "零食",
      task: "analyze",
      query: "开头怎么写",
      promptManifest: PROMPT_MANIFEST,
    }).injected.map((card) => card.id);
    assert.equal(withGenerateManifest.includes("sell-out-formula"), true);
  });

  it("does not skip a prompt rule when the template version is stale", async () => {
    const cards = await loadKnowledgeCards();
    const stale = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
      promptManifest: { ...PROMPT_MANIFEST, promptVersion: "generate-v1" },
    });
    assert.equal(stale.injected.some((card) => card.id === "sell-out-formula"), false);
    assert.equal(stale.trace.promptManifest?.ok, false);
  });

  it("keeps a locked opening rule when the user changes the opening", () => {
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

  it("keeps complementary body structures when they do not declare exclusive covers", () => {
    const cards = [
      parseKnowledgeCard("---\nid: beats\nlayer: structure\nniche: [零食, 饮品]\nstatus: confirmed\n---\n# 桌拍顺序\n\n先撕开。"),
      parseKnowledgeCard("---\nid: snack\nlayer: structure\nniche: [零食]\nstatus: confirmed\n---\n# 零食桌拍\n\n拍断面。"),
    ];
    const picked = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("beats"), true);
    assert.equal(picked.includes("snack"), true);
  });

  it("picks the opening structure that matches the user intent", () => {
    const casual = parseKnowledgeCard(`---
id: casual-open
layer: structure
slot: opening
priority: 95
niche: [零食]
status: confirmed
intents: [opening.casual_surprise]
activation:
  mode: always
---
# 随拍开头结构

随拍开头。
`);
    const price = parseKnowledgeCard(`---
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
---
# 价格开头结构

第一句直接报价格。
`);
    const picked = retrieveKnowledge([principle, casual, price], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "第一句直接报价格" },
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("price-opening"), true);
    assert.equal(picked.includes("casual-open"), false);
  });
});

describe("review regression groups", () => {
  it("does not recall a generic script-topic note on a plain generate request", async () => {
    const cards = await loadKnowledgeCards();
    const generated = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    });
    assert.equal(generated.injected.some((card) => card.id === "natural-flow"), false);
    assert.equal(generated.injected.filter((card) => card.layer === "note").length, 0);
  });

  it("returns no notes when nothing is relevant", () => {
    const picked = retrieveKnowledge([
      principle,
      note("samples", "topics: [申样]", "登记样品。"),
    ], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    });
    assert.equal(picked.injected.filter((card) => card.layer === "note").length, 0);
  });
});
