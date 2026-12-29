import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildExperienceBrief,
  buildScriptAnalysisMessages,
  createExperience,
  experienceToKnowledgeFile,
  findSameScript,
  learnedKnowledgeFiles,
  keepMissingExperiences,
  parseScriptAnalysis,
  prependExperience,
  scriptFromCaptionFile,
  snapshotPayload,
} from "../shared/experience.js";
import { parseKnowledgeCard } from "../shared/knowledge.js";
import { buildDeskPlanMessages } from "../shared/desk-plan.js";

describe("scriptFromCaptionFile", () => {
  it("drops srt numbers and timestamps", () => {
    const text = scriptFromCaptionFile(`1
00:00:00,000 --> 00:00:02,000
酥到掉渣

2
00:00:02,000 --> 00:00:04,000
一口就断`);
    assert.match(text, /酥到掉渣/);
    assert.match(text, /一口就断/);
    assert.doesNotMatch(text, /-->/);
    assert.doesNotMatch(text, /^1/m);
  });
});

describe("parseScriptAnalysis", () => {
  it("reads the conclusion and reusable lines", () => {
    const parsed = parseScriptAnalysis(`结论：开头先给一个看得见的动作，再落到这一个卖点。
套路：
- 适用条件：只展示、一条卖点
- 钩子：前两秒给断面或气泡
- 结构：动作、质感、收包装
- 封面：全程只留这一句`);
    assert.match(parsed.summary, /看得见的动作/);
    assert.equal(parsed.patterns.length, 4);
  });
});

describe("createExperience", () => {
  it("rejects a summary that is still the original sentence", () => {
    assert.throws(
      () =>
        createExperience({
          category: "零食",
          script: "这块饼干酥到掉渣，一口就断。",
          summary: "",
          patterns: [],
        }),
      /没分析出/
    );
  });

  it("rejects a summary that copies the script", () => {
    assert.throws(
      () =>
        createExperience({
          category: "零食",
          script: "掰开全是断面，一口就酥到掉渣。",
          summary: "掰开全是断面，一口就酥",
          patterns: ["钩子：前两秒掰开", "画面：给断面"],
        }),
      /复述原脚本/
    );
  });

  it("keeps a short reusable card", () => {
    const entry = createExperience({
      category: "饮品",
      title: "气泡水",
      script: "倒下去全是细泡，挂在杯壁上，一口下去还是凉的。",
      summary: "开头先给倒下去看得见的变化，再收这一口。",
      patterns: ["适用条件：饮品、只展示", "钩子：前两秒倒和气泡", "封面：全程只写这一个变化"],
    });
    assert.equal(entry.category, "饮品");
    assert.equal(entry.patterns.length, 3);
  });
});

describe("buildExperienceBrief", () => {
  it("puts the same category first", () => {
    const brief = buildExperienceBrief(
      [
        { category: "零食", summary: "零食先给断面", patterns: ["钩子：掰开"] },
        { category: "饮品", summary: "饮品先给气泡", patterns: ["钩子：倒下去"] },
      ],
      { category: "饮品" }
    );
    assert.ok(brief.indexOf("饮品先给气泡") < brief.indexOf("零食先给断面"));
  });
});

describe("desk plan ignores experience", () => {
  it("does not append the experience library", () => {
    const withNotes = buildDeskPlanMessages({
      category: "零食",
      name: "饼干",
      sellingPoint: "酥",
      durationSec: 15,
      form: "show",
      experience: "开头先给断面。\n- 钩子：掰开",
      experiences: [{ category: "零食", title: "断面", summary: "先掰开", patterns: ["钩子：掰开"] }],
    })
      .map((item) => item.content)
      .join("\n");
    assert.doesNotMatch(withNotes, /经验库/);
    assert.doesNotMatch(withNotes, /先掰开/);
  });
});

describe("snapshot", () => {
  it("keeps cloud experiences when an old client omits the field", () => {
    const merged = keepMissingExperiences(
      { experiences: [{ id: "1", summary: "先给断面", patterns: ["钩子：掰开"] }] },
      { version: 2, deskPlans: [] }
    );
    assert.equal(merged.experiences.length, 1);
  });

  it("copies lists the caller did not replace", () => {
    const next = snapshotPayload(
      { settings: { model: "a" }, deskPlans: [{ id: "p" }], experiences: [{ id: "e" }] },
      { deskPlans: [] }
    );
    assert.equal(next.deskPlans.length, 0);
    assert.equal(next.experiences[0].id, "e");
    assert.equal(next.settings.model, "a");
    assert.deepEqual(next.exemplars, []);
    assert.deepEqual(next.voiceStyles, {});
    assert.deepEqual(next.loopItems, []);
  });

  it("keeps loop items when an old client omits the field", () => {
    const merged = keepMissingExperiences(
      { loopItems: [{ id: "lp1", name: "魔芋爽" }] },
      { version: 2, deskPlans: [] }
    );
    assert.equal(merged.loopItems.length, 1);
  });
});

describe("save to knowledge", () => {
  const entry = createExperience({
    id: "ex-1",
    category: "零食",
    title: "断面饼干",
    script: "掰开全是断面，一口就酥。",
    summary: "开头先给一个看得见的断面。",
    patterns: ["钩子：前两秒掰开", "封面：全程只写这一口"],
  });

  it("finds the same script and keeps one copy", () => {
    assert.equal(findSameScript([entry], { category: "零食", script: entry.script })?.id, "ex-1");
    assert.equal(findSameScript([entry], { category: "饮品", script: entry.script }), null);
    const again = createExperience({
      ...entry,
      id: "ex-2",
      summary: "开头先给断面，再收这一口。",
    });
    const list = prependExperience([entry], again);
    assert.equal(list.length, 1);
    assert.equal(list[0].id, "ex-2");
  });

  it("writes a knowledge note the page can open", () => {
    const file = experienceToKnowledgeFile(entry);
    assert.equal(file.file, "notes/learned-ex-1.md");
    const card = parseKnowledgeCard(file.raw, file.file);
    assert.equal(card.layer, "note");
    assert.equal(card.title, entry.summary);
    assert.deepEqual(card.niche, ["零食"]);
    assert.match(card.body, /看得见的断面/);
    const files = learnedKnowledgeFiles([entry, { id: "gone", summary: "不要了", patterns: ["留下：这个"] }], {
      removedIds: ["gone"],
      hidden: [],
    });
    assert.deepEqual(files.map((item) => item.file), ["notes/learned-ex-1.md"]);
  });
});

describe("analysis prompt", () => {
  it("asks for a reusable conclusion instead of a rewrite", () => {
    const text = buildScriptAnalysisMessages({
      category: "零食",
      title: "饼干",
      script: "掰开全是断面，一口就酥。",
    })
      .map((item) => item.content)
      .join("\n");
    assert.match(text, /我能获得什么/);
    assert.match(text, /收获：/);
    assert.match(text, /能用的：/);
    assert.doesNotMatch(text, /文案 1/);
  });
});
