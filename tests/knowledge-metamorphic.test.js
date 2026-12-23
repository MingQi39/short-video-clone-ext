import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildQueryPlan,
  parseKnowledgeCard,
  retrieveKnowledge,
} from "../shared/knowledge.js";
import { loadKnowledgeCards } from "../server/src/knowledge-files.js";
import { buildDeskPlanMessages } from "../shared/desk-plan.js";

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

describe("metamorphic retrieval", () => {
  it("does not activate an opening intent from the product name", () => {
    const plan = buildQueryPlan({ name: "低价开头饼干", extraPrompt: "" });
    assert.equal(plan.positiveIntents.includes("opening.price"), false);
  });

  it("activates a price opening only after the requirement is added", () => {
    const before = buildQueryPlan({ name: "饼干", extraPrompt: "" });
    const after = buildQueryPlan({ name: "饼干", extraPrompt: "第一句报价" });
    assert.equal(before.positiveIntents.includes("opening.price"), false);
    assert.equal(after.intents.find((item) => item.intent === "opening.price")?.mode, "required");
  });

  it("removes a price opening after the requirement is negated", () => {
    const plan = buildQueryPlan({ extraPrompt: "不要价格开头" });
    assert.equal(plan.intents.find((item) => item.intent === "opening.price")?.mode, "forbidden");
  });

  it("keeps core intents unchanged when an unrelated fact is added", () => {
    const base = buildQueryPlan({ extraPrompt: "第一句直接报价格", visibleFacts: "包装是红色" });
    const extra = buildQueryPlan({ extraPrompt: "第一句直接报价格", visibleFacts: "包装是红色，净含量 100 克" });
    assert.deepEqual(base.positiveIntents, extra.positiveIntents);
    assert.deepEqual(base.negativeIntents, extra.negativeIntents);
  });

  it("keeps retrieval identity when a card file name changes", () => {
    const card = note("sound-fx", "topics: [音效]\nconcepts: [audio.action_sync]", "音效卡在动作上。");
    const renamed = { ...card, file: "notes/renamed-sound.md" };
    const left = retrieveKnowledge([principle, card], { category: "零食", query: "音效怎么卡在动作上" }).injected.map((item) => item.id);
    const right = retrieveKnowledge([principle, renamed], { category: "零食", query: "音效怎么卡在动作上" }).injected.map((item) => item.id);
    assert.deepEqual(left, right);
  });

  it("keeps selection stable when card input order changes", () => {
    const a = note("sound-fx", "topics: [音效]\npriority: 40", "音效卡在动作上。");
    const b = note("wash", "topics: [洗稿]\ntasks: [rewrite]", "洗稿改写。");
    const left = retrieveKnowledge([principle, a, b], { category: "零食", query: "音效怎么卡在动作上" }).injected.map((item) => item.id);
    const right = retrieveKnowledge([b, principle, a], { category: "零食", query: "音效怎么卡在动作上" }).injected.map((item) => item.id);
    assert.deepEqual(left, right);
  });

  it("keeps required rules when the budget shrinks", () => {
    const required = parseKnowledgeCard(`---
id: must-keep
layer: policy
enforcement: required
override_mode: locked
niche: [零食]
status: confirmed
---
# 必须留下

强制规则正文强制规则正文。
`);
    const optional = note("optional", "topics: [断面]", "可选经验正文可选经验正文可选经验正文。");
    const wide = retrieveKnowledge([required, optional, principle], {
      category: "零食",
      query: "断面",
      maxChars: 800,
    });
    const tight = retrieveKnowledge([required, optional, principle], {
      category: "零食",
      query: "断面",
      maxChars: 120,
    });
    assert.equal(wide.injected.some((card) => card.id === "must-keep"), true);
    assert.equal(tight.injected.some((card) => card.id === "must-keep"), true);
  });

  it("does not inject both old and new compiled rules after a template update", async () => {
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
      knowledgeCards: drifted,
    }).map((item) => item.content).join("\n");
    assert.equal(prompt.includes("默认开头改成生活场景"), false);
    const retrieved = retrieveKnowledge(drifted, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    });
    assert.equal(retrieved.injected.some((card) => card.id === "sell-out-formula"), false);
    assert.equal(retrieved.brief.includes("默认开头改成生活场景"), false);
  });

  it("keeps method recall stable after replacing a registered strong alias", () => {
    const card = note("low-cost", "concepts: [purchase.low_decision_cost]", "低决策成本商品，买了不亏。");
    const left = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "想让人觉得买了不亏" },
    }).injected.map((item) => item.id);
    const right = retrieveKnowledge([principle, card], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "想让人觉得试试也无妨" },
    }).injected.map((item) => item.id);
    assert.equal(left.includes("low-cost"), true);
    assert.equal(right.includes("low-cost"), true);
  });

  it("keeps analysis-card method matching stable after replacing the case entity", () => {
    const make = (entity) => parseKnowledgeCard(`---
id: learned-proof
layer: note
niche: [零食]
status: confirmed
source_type: analysis
entities: [${entity}]
concepts: [proof.before_after]
---
# 使用前后对比

先展示使用前后的差异，再给出结果。
`, "notes/learned-proof.md");
    const left = retrieveKnowledge([principle, make("厨房抹布")], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "清洁前后效果肉眼可见" },
    }).injected.map((item) => item.id);
    const right = retrieveKnowledge([principle, make("沙发套")], {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "清洁前后效果肉眼可见" },
    }).injected.map((item) => item.id);
    assert.equal(left.includes("learned-proof"), true);
    assert.equal(right.includes("learned-proof"), true);
  });
});
