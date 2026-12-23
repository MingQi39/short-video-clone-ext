import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertRetrievableCards,
  buildKnowledgeBrief,
  buildQueryPlan,
  citationLabel,
  knowledgeQuery,
  parseCitations,
  knowledgeSection,
  parseKnowledgeCard,
  resolveCitations,
  retrieveKnowledge,
  selectKnowledgeCards,
  listKnowledgeCards,
  assembleGenerationContext,
} from "../shared/knowledge.js";
import { buildDeskPlanMessages, parseDeskPlan } from "../shared/desk-plan.js";

const CARD = `---
id: sample
layer: note
niche: [零食]
status: confirmed
topics: [断面]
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

  it("reads enforcement, tasks, aliases and conflict group", () => {
    const card = parseKnowledgeCard(`---
id: wash
layer: note
enforcement: preferred
niche: [零食]
tasks: [rewrite]
topics: [洗稿]
aliases: [改写]
conflict_group: opening
priority: 70
status: confirmed
---
# 洗出一条能用的脚本

先拆开头。
`);
    assert.equal(card.enforcement, "preferred");
    assert.deepEqual(card.tasks, ["rewrite"]);
    assert.deepEqual(card.aliases, ["改写"]);
    assert.equal(card.conflictGroup, "opening");
    assert.equal(card.priority, 70);
  });
});

describe("buildQueryPlan", () => {
  it("keeps user fields and drops the fixed template word", () => {
    const plan = buildQueryPlan({
      category: "零食",
      name: "饼干",
      sellingPoint: "酥",
      form: "show",
    });
    assert.equal(plan.task, "generate");
    assert.equal(plan.query.includes("脚本"), false);
    assert.match(plan.query, /饼干/);
    assert.match(plan.query, /酥/);
    assert.equal(knowledgeQuery({ category: "零食", name: "饼干", sellingPoint: "酥" }).includes("脚本"), false);
  });

  it("marks rewrite when a source script is present", () => {
    const plan = buildQueryPlan({
      category: "饮品",
      name: "气泡水",
      sellingPoint: "清爽",
      sourceScript: "先倒出来看气泡",
    });
    assert.equal(plan.task, "rewrite");
    assert.match(plan.query, /先倒出来看气泡/);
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
      note("natural-flow", "自然流三件套", "自然流, 创意", "选品快。"),
    ];
    const asked = selectKnowledgeCards(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    }).map((card) => card.title);
    assert.deepEqual(asked, ["画面脚本和封面"]);
    const comments = selectKnowledgeCards(cards, {
      category: "零食",
      query: "评论区怎么做热",
    }).map((card) => card.title);
    assert.deepEqual(comments, ["画面脚本和封面", "评论区造热"]);
  });

  it("does not attach a note just because generation used to inject a fixed word", () => {
    const cards = [
      parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [零食]\nstatus: confirmed\n---\n# 画面脚本和封面\n\n一条文案。"),
      parseKnowledgeCard(`---
id: natural-flow
layer: note
niche: [零食, 饮品]
status: confirmed
topics: [脚本, 自然流]
---
# 自然流三件套

自然流要同时有三样。
`),
    ];
    const picked = selectKnowledgeCards(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    }).map((card) => card.title);
    assert.deepEqual(picked, ["画面脚本和封面"]);
  });

  it("keeps complementary structures and drops the other category", () => {
    const cards = [
      parseKnowledgeCard("---\nid: beats\nlayer: structure\nniche: [零食, 饮品]\nstatus: confirmed\n---\n# 桌拍顺序\n\n先撕开。"),
      parseKnowledgeCard("---\nid: snack\nlayer: structure\nniche: [零食]\nstatus: confirmed\n---\n# 零食桌拍\n\n拍断面。"),
      parseKnowledgeCard("---\nid: drink\nlayer: structure\nniche: [饮品]\nstatus: confirmed\n---\n# 饮品桌拍\n\n拍气泡。"),
    ];
    const picked = selectKnowledgeCards(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    }).map((card) => card.title);
    assert.equal(picked.includes("桌拍顺序"), true);
    assert.equal(picked.includes("零食桌拍"), true);
    assert.equal(picked.includes("饮品桌拍"), false);
  });

  it("allows zero notes and does not pad to four", () => {
    const cards = [
      parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [零食]\nstatus: confirmed\n---\n# 画面\n\n一条文案。"),
      parseKnowledgeCard("---\nid: samples\nlayer: note\nniche: [零食]\nstatus: confirmed\ntopics: [申样]\n---\n# 申样和登记\n\n月销到 1 万。"),
    ];
    const picked = selectKnowledgeCards(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    });
    assert.equal(picked.filter((card) => card.layer === "note").length, 0);
  });

  it("does not let extra principles crowd out a matching note", () => {
    const extras = Array.from({ length: 8 }, (_, index) => parseKnowledgeCard(`---
id: extra-${index}
layer: principle
niche: [零食]
status: confirmed
priority: ${10 - index}
---
# 额外原则${index}

${"原则正文".repeat(80)}
`));
    const note = parseKnowledgeCard(`---
id: sound-fx
layer: note
niche: [零食, 饮品]
status: confirmed
topics: [音效]
---
# 音效卡在动作上

音效卡在动作上。
`);
    const picked = selectKnowledgeCards([...extras, note], {
      category: "零食",
      query: "音效怎么卡在动作上",
    });
    assert.ok(picked.filter((card) => card.layer === "principle").length <= 3);
    assert.ok(picked.some((card) => card.title === "音效卡在动作上"));
    const brief = buildKnowledgeBrief(picked);
    assert.match(brief, /音效卡在动作上/);
  });

  it("includes the wash note on rewrite and keeps complementary desk structures", () => {
    const cards = [
      parseKnowledgeCard("---\nid: beats\nlayer: structure\nniche: [零食, 饮品]\nstatus: confirmed\ntasks: [generate, rewrite]\n---\n# 桌拍顺序\n\n先撕开。"),
      parseKnowledgeCard("---\nid: snack\nlayer: structure\nniche: [零食]\nstatus: confirmed\ntasks: [generate, rewrite]\n---\n# 零食桌拍\n\n拍断面。"),
      parseKnowledgeCard(`---
id: script-wash
layer: note
enforcement: preferred
niche: [零食, 饮品]
tasks: [rewrite]
topics: [洗稿]
status: confirmed
---
# 洗出一条能用的脚本

先拆开头。
`),
    ];
    const picked = selectKnowledgeCards(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", sourceScript: "撕开包装看断面" },
    }).map((card) => card.title);
    assert.ok(picked.includes("桌拍顺序"));
    assert.ok(picked.includes("零食桌拍"));
    assert.ok(picked.includes("洗出一条能用的脚本"));
  });

  it("keeps the sell formula out of retrieval when the prompt already injects it", () => {
    const cards = [
      parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [零食]\nstatus: confirmed\n---\n# 画面\n\n一条文案。"),
      parseKnowledgeCard(`---
id: sell-out-formula
layer: policy
enforcement: required
inject: prompt
niche: [零食, 饮品]
tasks: [generate, rewrite]
topics: [公式]
status: confirmed
---
# 卖爆公式：开头、中间、结尾

开头讲这个价有多好。
`),
    ];
    const picked = selectKnowledgeCards(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    }).map((card) => card.id);
    assert.equal(picked.includes("sell-out-formula"), false);
  });

  it("picks the suipai opening only when the user asked for it", () => {
    const cards = [
      parseKnowledgeCard(`---
id: sell-out-formula
layer: policy
enforcement: required
inject: prompt
niche: [零食]
conflict_group: opening
priority: 100
status: confirmed
---
# 卖爆公式

公式开头。
`),
      parseKnowledgeCard(`---
id: low-price-surprise
layer: note
niche: [零食]
topics: [低价, 随拍, 超预期]
conflict_group: opening
priority: 40
status: confirmed
---
# 低价买来加超预期的结果

随拍开头。
`),
    ];
    const normal = selectKnowledgeCards(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "低价" },
    }).map((card) => card.id);
    assert.equal(normal.includes("low-price-surprise"), false);
    const suipai = selectKnowledgeCards(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "开头按随拍写" },
    }).map((card) => card.id);
    assert.equal(suipai.includes("low-price-surprise"), true);
    const cheap = selectKnowledgeCards(cards, {
      category: "零食",
      input: { category: "零食", name: "随拍饼干", sellingPoint: "酥" },
    }).map((card) => card.id);
    assert.equal(cheap.includes("low-price-surprise"), false);
    const spoken = selectKnowledgeCards(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥", extraPrompt: "开头写很便宜买，本来没抱多大希望" },
    }).map((card) => card.id);
    assert.equal(spoken.includes("low-price-surprise"), true);
  });

  it("does not attach unmatched analysis notes during generate", () => {
    const cards = [
      parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [零食]\nstatus: confirmed\n---\n# 画面\n\n一条文案。"),
      {
        id: "ex1",
        title: "开头先给断面",
        layer: "note",
        niche: ["零食"],
        topics: [],
        tasks: ["generate", "rewrite"],
        enforcement: "advisory",
        status: "confirmed",
        sourceType: "analysis",
        body: "# 开头先给断面\n\n开头先给断面\n\n- 先掰开",
      },
    ];
    const picked = selectKnowledgeCards(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    }).map((card) => card.id);
    assert.deepEqual(picked, ["words"]);
  });
});

describe("assertRetrievableCards", () => {
  it("rejects cards that lost retrieval fields", () => {
    assert.throws(
      () => assertRetrievableCards([{ id: "a", title: "画面", niche: ["零食"], topics: [], body: "一条文案" }]),
      /检索字段/
    );
    assert.doesNotThrow(() =>
      assertRetrievableCards([{ id: "a", title: "画面", layer: "principle", niche: ["零食"], body: "一条文案" }])
    );
    assert.doesNotThrow(() =>
      assertRetrievableCards([parseKnowledgeCard(CARD)])
    );
  });
});

describe("retrieveKnowledge", () => {
  it("returns a trace of selected cards and an empty note set when nothing matches", () => {
    const cards = [
      parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [零食]\nstatus: confirmed\n---\n# 画面\n\n一条文案。"),
      parseKnowledgeCard("---\nid: samples\nlayer: note\nniche: [零食]\nstatus: confirmed\ntopics: [申样]\n---\n# 申样\n\n登记。"),
    ];
    const result = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "酥" },
    });
    assert.deepEqual(result.selected.map((card) => card.id), ["words"]);
    assert.equal(result.trace.task, "generate");
    assert.ok(result.trace.candidates.some((item) => item.id === "samples" && item.selected === false));
    assert.match(result.brief, /## 写作原则/);
    assert.doesNotMatch(result.brief, /申样/);
  });
});

describe("buildKnowledgeBrief", () => {
  it("writes layered sections and card ids", () => {
    const brief = buildKnowledgeBrief([
      parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [零食]\nstatus: confirmed\n---\n# 画面\n\n一条文案。"),
      parseKnowledgeCard(CARD),
    ]);
    assert.match(brief, /## 写作原则/);
    assert.match(brief, /## 可选经验/);
    assert.match(brief, /id: words/);
    assert.match(brief, /id: sample/);
  });

  it("drops optional notes before cutting a required rule", () => {
    const required = parseKnowledgeCard(`---
id: must-keep
layer: policy
enforcement: required
niche: [零食]
status: confirmed
---
# 必须留下

${"强制规则正文".repeat(40)}
`);
    const note = parseKnowledgeCard(`---
id: optional
layer: note
niche: [零食]
status: confirmed
topics: [断面]
---
# 可选笔记

${"可选经验正文".repeat(40)}
`);
    const brief = buildKnowledgeBrief([required, note], { maxChars: 280 });
    assert.match(brief, /必须留下/);
    assert.doesNotMatch(brief, /可选笔记/);
    assert.equal(brief.includes("强制规则正文".repeat(40)), true);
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

  it("resolves a cited id to the injected card and drops unknown ids", () => {
    const citations = parseCitations(`## 引用
- 来自知识库：sample
- 来自知识库：id: sample
- 来自知识库：\`sample\`
- 来自知识库：not-injected`);
    const resolved = resolveCitations(citations, [parseKnowledgeCard(CARD)]);
    assert.deepEqual(resolved, [
      { source: "knowledge", id: "sample", title: "先给断面" },
      { source: "knowledge", id: "sample", title: "先给断面" },
      { source: "knowledge", id: "sample", title: "先给断面" },
    ]);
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
    assert.match(withCard, /来自知识库：/);
    assert.doesNotMatch(withCard, /来自经验库/);
  });
});

describe("upgraded retrieval", () => {
  it("lists cards separately from generation retrieval", () => {
    const cards = [
      parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [零食]\nstatus: confirmed\n---\n# 画面\n\n一条文案。"),
      parseKnowledgeCard("---\nid: samples\nlayer: note\nniche: [零食]\nstatus: confirmed\ntopics: [申样]\n---\n# 申样\n\n登记。"),
    ];
    assert.equal(listKnowledgeCards(cards, { category: "零食" }).some((card) => card.id === "samples"), true);
    const generated = retrieveKnowledge(cards, { category: "零食" });
    assert.equal(generated.injected.some((card) => card.id === "samples"), false);
    assert.equal(generated.injected.some((card) => card.id === "words"), true);
  });

  it("resolves conflicts before applying the note limit", () => {
    const cards = [
      parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [零食]\nstatus: confirmed\n---\n# 画面\n\n一条文案。"),
      ...["a", "b", "c"].map((id, index) => parseKnowledgeCard(`---
id: open-${id}
layer: note
niche: [零食]
status: confirmed
topics: [开头]
conflict_group: opening
priority: ${90 - index}
---
# 开头${id}

开头写法${id}。
`)),
      parseKnowledgeCard("---\nid: proof\nlayer: note\nniche: [零食]\nstatus: confirmed\ntopics: [开头]\nconflict_group: proof\npriority: 40\n---\n# 证据\n\n给证据。"),
      parseKnowledgeCard("---\nid: close\nlayer: note\nniche: [零食]\nstatus: confirmed\ntopics: [开头]\nconflict_group: closing\npriority: 30\n---\n# 收尾\n\n给收尾。"),
    ];
    const picked = retrieveKnowledge(cards, { category: "零食", query: "开头怎么写" }).injected.map((card) => card.id);
    assert.equal(picked.includes("open-a"), true);
    assert.equal(picked.includes("open-b"), false);
    assert.equal(picked.includes("proof"), true);
    assert.equal(picked.includes("close"), true);
  });

  it("enriches analysis cards so they can be retrieved by related wording", () => {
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
    assert.ok(card.topics.length > 0);
    const picked = retrieveKnowledge([
      parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [零食]\nstatus: confirmed\n---\n# 画面\n\n一条文案。"),
      card,
    ], {
      category: "零食",
      query: "先讲日常麻烦再引出产品",
    }).injected.map((item) => item.id);
    assert.equal(picked.includes("learned-ex1"), true);
  });

  it("keeps a negative price-opening request from pulling a price opening card", () => {
    const cards = [
      parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [零食]\nstatus: confirmed\n---\n# 画面\n\n一条文案。"),
      parseKnowledgeCard(`---
id: price-open
layer: note
niche: [零食]
status: confirmed
topics: [价格]
intents: [opening.price]
activation:
  mode: explicit_only
  require_any:
    - opening.price
---
# 价格开头

第一句报价格。
`),
    ];
    const blocked = retrieveKnowledge(cards, {
      category: "零食",
      input: { category: "零食", name: "饼干", sellingPoint: "低价", extraPrompt: "不要用低价作为开头" },
    }).injected.map((card) => card.id);
    assert.equal(blocked.includes("price-open"), false);
  });

  it("parses quoted niche lists and ignores product-name matches on analysis cards", () => {
    const quoted = parseKnowledgeCard("---\nid: words\nlayer: principle\nniche: [\"零食\", \"饮品\"]\nstatus: confirmed\n---\n# 画面\n\n一条文案。");
    assert.deepEqual(quoted.niche, ["零食", "饮品"]);
    const learned = parseKnowledgeCard(`---
id: learned-sp3
layer: note
niche: [零食]
status: confirmed
topics: []
source_type: analysis
---
# 随拍开头先说便宜

随拍开头先说便宜
`, "notes/learned-sp3.md");
    const picked = retrieveKnowledge([quoted, learned], {
      category: "零食",
      input: { category: "零食", name: "随拍饼干", sellingPoint: "便宜" },
    }).injected.map((card) => card.id);
    assert.equal(picked.includes("learned-sp3"), false);
  });

  it("assembles style and lessons into one budgeted brief", () => {
    const assembled = assembleGenerationContext({
      knowledgeCards: [parseKnowledgeCard(CARD)],
      style: "写法总结：先说感受。",
      lessons: "复盘：不要编价格。",
    });
    assert.match(assembled.brief, /写法总结/);
    assert.match(assembled.brief, /复盘/);
    assert.match(assembled.brief, /先给断面/);
    assert.equal(assembled.injected[0].id, "sample");
  });
});
