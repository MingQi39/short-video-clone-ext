import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  pickBetterScript,
  scriptScore,
  fillMissingFields,
  describeOptimizeResult,
  summarizeOptimizeRun,
} from "../shared/optimize-best.js";

describe("scriptScore", () => {
  it("returns integer score or null", () => {
    assert.equal(scriptScore({ viralScore: 0 }), 0);
    assert.equal(scriptScore({ viralScore: 81 }), 81);
    assert.equal(scriptScore({ viralScore: 81.5 }), null);
    assert.equal(scriptScore({}), null);
    assert.equal(scriptScore(null), null);
  });
});

describe("fillMissingFields", () => {
  it("fills empty optimized fields from previous script", () => {
    const previous = {
      index: 1,
      subtitleScript: "原字幕",
      hook: "原钩子",
      douyinTitle: "原标题",
      douyinTopics: "#原话题",
      coverPrompt: "原提示词",
    };
    const candidate = {
      index: 1,
      subtitleScript: "新字幕",
      hook: "",
      douyinTitle: "  ",
    };
    const out = fillMissingFields(previous, candidate);
    assert.equal(out.subtitleScript, "新字幕");
    assert.equal(out.hook, "原钩子");
    assert.equal(out.douyinTitle, "原标题");
    assert.equal(out.douyinTopics, "#原话题");
    assert.equal(out.coverPrompt, "原提示词");
  });
});

describe("pickBetterScript", () => {
  it("keeps previous when optimized script scores lower", () => {
    const previous = { index: 1, viralScore: 58, subtitleScript: "old" };
    const candidate = { index: 1, viralScore: 52, subtitleScript: "new" };
    const out = pickBetterScript(previous, candidate);
    assert.equal(out.script, previous);
    assert.equal(out.keptPrevious, true);
    assert.equal(out.candidateScore, 52);
  });

  it("keeps previous on equal score", () => {
    const previous = { index: 2, viralScore: 60 };
    const candidate = { index: 2, viralScore: 60 };
    assert.equal(pickBetterScript(previous, candidate).script, previous);
  });

  it("accepts candidate when score improves", () => {
    const previous = { index: 1, viralScore: 58 };
    const candidate = { index: 1, viralScore: 67 };
    const out = pickBetterScript(previous, candidate);
    assert.equal(out.script, candidate);
    assert.equal(out.keptPrevious, false);
  });

  it("accepts first scored candidate when previous has no score", () => {
    const previous = { index: 1 };
    const candidate = { index: 1, viralScore: 49 };
    assert.equal(pickBetterScript(previous, candidate).script, candidate);
  });

  it("describes whether a card actually changed", () => {
    assert.match(
      describeOptimizeResult({ before: 78, after: 84, candidate: 84, kept: false }).text,
      /78% → 84%/
    );
    assert.match(
      describeOptimizeResult({ before: 78, after: 78, candidate: 74, kept: true }).text,
      /74%/
    );
    assert.match(
      describeOptimizeResult({ before: 78, after: 78, candidate: 74, kept: true }).text,
      /仍是原文/
    );
    assert.match(
      summarizeOptimizeRun([
        { index: 3, before: 78, after: 84, kept: false },
        { index: 4, before: 78, after: 78, kept: true },
      ]),
      /文案 3 78%→84%/
    );
    assert.match(
      summarizeOptimizeRun([{ index: 1, before: 78, after: 78, kept: true }]),
      /仍是原文/
    );
    assert.match(describeOptimizeResult({ error: "模型没按格式输出" }).text, /改写失败：模型没按格式输出/);
    assert.match(
      summarizeOptimizeRun([
        { index: 2, before: 40, after: 80, kept: false },
        { index: 4, before: 40, after: 40, kept: true, error: "超时" },
      ]),
      /文案 4 改写失败/
    );
  });

  it("keeps a lower-scoring rewrite when the user wrote a change note", () => {
    const previous = { index: 1, viralScore: 79, subtitleScript: "过节饮品" };
    const candidate = { index: 1, viralScore: 76, subtitleScript: "橙子气泡" };
    const out = pickBetterScript(previous, candidate, { requireHigherScore: false });
    assert.equal(out.script, candidate);
    assert.equal(out.keptPrevious, false);
    assert.equal(out.candidateScore, 76);
    assert.match(
      describeOptimizeResult({ before: 79, after: 76, candidate: 76, kept: false }).text,
      /已按你的要求换成新稿，79% → 76%/
    );
    assert.match(
      summarizeOptimizeRun([{ index: 1, before: 79, after: 76, kept: false }]),
      /已按你的要求换成新稿：文案 1 79%→76%/
    );
  });

  it("never replaces previous with an unscored candidate", () => {
    const previous = { index: 1, viralScore: 58 };
    const candidate = { index: 1, subtitleScript: "new" };
    assert.equal(pickBetterScript(previous, candidate).script, previous);
  });
});
