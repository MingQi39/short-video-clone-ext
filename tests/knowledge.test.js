import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildKnowledgeBrief,
  citationLabel,
  knowledgeQuery,
  parseCitations,
  knowledgeSection,
  parseKnowledgeCard,
  selectKnowledgeCards,
} from "../shared/knowledge.js";
import { buildDeskPlanMessages, parseDeskPlan } from "../shared/desk-plan.js";

const CARD = `---
id: sample
layer: note
niche: [零食]
status: confirmed
---

# 先给断面

掰开要看得见。封面只写这一个变化。
`;

describe("parseKnowledgeCard", () => {
  it("reads the title and niche", () => {
    const card = parseKnowledgeCard(CARD, "notes/sample.md");
    assert.equal(card.title, "先给断面");
    assert.deepEqual(card.niche, ["零食"]);
    assert.match(card.body, /掰开要看得见/);
  });
});

describe("selectKnowledgeCards", () => {
  it("keeps the matching category and drops drafts", () => {
    const cards = [
      parseKnowledgeCard(CARD),
      parseKnowledgeCard("---\nid: drink\nlayer: structure\nniche: [饮品]\nstatus: confirmed\n---\n# 饮品杯壁\n\n倒下去。"),
      parseKnowledgeCard("---\nid: raw\nstatus: draft\n---\n# 草稿\n\n先别用。"),
    ];
    const picked = selectKnowledgeCards(cards, { category: "零食" });
    assert.deepEqual(picked.map((card) => card.title), ["先给断面"]);
  });

  it("retrieves notes whose topic appears in the question", () => {
    const note = (id, title, topics, body) => parseKnowledgeCard(`---
id: ${id}
layer: note
niche: [零食, 饮品]
status: confirmed
topics: [${topics}]
---
# ${title}

${body}
`);
    const cards = [
      parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [零食, 饮品]\nstatus: confirmed\n---\n# 画面脚本和封面\n\n一条文案。"),
      note("comment-heat", "评论区造热", "评论, 热评", "用小号发热评。"),
      note("samples", "申样和登记", "申样, 样品", "月销到 1 万。"),
      note("natural-flow", "自然流三件套", "脚本, 创意", "选品快。"),
    ];
    const asked = selectKnowledgeCards(cards, {
      category: "零食",
      query: knowledgeQuery({ category: "零食", name: "饼干", sellingPoint: "酥" }),
    }).map((card) => card.title);
    assert.deepEqual(asked, ["画面脚本和封面", "自然流三件套"]);
    const comments = selectKnowledgeCards(cards, {
      category: "零食",
      query: "评论区怎么做热",
    }).map((card) => card.title);
    assert.deepEqual(comments, ["画面脚本和封面", "评论区造热"]);
  });

  it("does not let extra principles crowd out a matching note", () => {
    const extras = Array.from({ length: 8 }, (_, index) => parseKnowledgeCard(`---
id: extra-${index}
layer: principle
niche: [零食]
status: confirmed
---
# 额外原则${index}

${"原则正文".repeat(80)}
`));
    const note = parseKnowledgeCard(`---
id: natural-flow
layer: note
niche: [零食, 饮品]
status: confirmed
topics: [脚本]
---
# 自然流三件套

自然流要同时有三样。
`);
    const picked = selectKnowledgeCards([...extras, note], {
      category: "零食",
      query: knowledgeQuery({ category: "零食", name: "饼干", sellingPoint: "酥" }),
    });
    assert.equal(picked.filter((card) => card.layer === "principle").length, 6);
    assert.ok(picked.some((card) => card.title === "自然流三件套"));
    const brief = buildKnowledgeBrief(picked);
    assert.match(brief, /自然流三件套/);
  });
});

describe("knowledgeSection", () => {
  it("keeps handwritten notes apart from video takeaways", () => {
    assert.equal(knowledgeSection("notes/sound-fx.md"), "notes");
    assert.equal(knowledgeSection("notes/learned-ex-1.md"), "learned");
    assert.equal(knowledgeSection("principles/on-screen-words.md"), "principles");
    assert.equal(knowledgeSection("structures/snack-desk.md"), "structures");
  });
});

describe("citations", () => {
  it("reads both libraries and skips the placeholder title", () => {
    const citations = parseCitations(`## 引用
- 来自知识库：先给断面
- 来自经验库：气泡挂杯
- 来自知识库：标题
- 来自经验库：无`);
    assert.deepEqual(citations, [
      { source: "knowledge", title: "先给断面" },
      { source: "experience", title: "气泡挂杯" },
    ]);
    assert.equal(citationLabel(citations[0]), "来自知识库：先给断面");
  });

  it("stays on the parsed plan", () => {
    const plan = parseDeskPlan(`## 画面
- 0–2秒 | 撕开包装

## 封面
主文案：这包饼干酥到掉渣
为什么：只写掉渣。

## 合规
- 包装上的字够用

## 引用
- 来自知识库：先给断面
`, "show");
    assert.equal(plan.citations[0].title, "先给断面");
  });
});

describe("desk prompt", () => {
  it("asks for a knowledge citation only when a card is attached", () => {
    const brief = buildKnowledgeBrief([parseKnowledgeCard(CARD)]);
    assert.match(brief, /### 先给断面/);
    const plain = buildDeskPlanMessages({
      category: "零食",
      name: "饼干",
      sellingPoint: "酥",
      durationSec: 15,
      form: "show",
    })
      .map((item) => item.content)
      .join("\n");
    assert.doesNotMatch(plain, /## 知识库/);
    const withCard = buildDeskPlanMessages({
      category: "零食",
      name: "饼干",
      sellingPoint: "酥",
      durationSec: 15,
      form: "show",
      knowledge: brief,
      experience: "### 气泡挂杯\n开头先倒。",
    })
      .map((item) => item.content)
      .join("\n");
    assert.match(withCard, /## 知识库/);
    assert.doesNotMatch(withCard, /## 经验库/);
    assert.match(withCard, /来自知识库：标题/);
    assert.doesNotMatch(withCard, /来自经验库/);
  });
});
