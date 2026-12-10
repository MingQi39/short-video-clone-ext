import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildRegenerateScriptPrompt,
  buildBatchOptimizeScriptsPrompt,
} from "../shared/score-prompt.js";

const script = {
  index: 1,
  subtitleScript: "原字幕",
  hook: "原钩子",
  suspenseAt: "原悬念",
  emotionalConflictAt: "原冲突",
  commentCta: "原引导",
  douyinTitle: "原标题",
  douyinDescription: "原描述",
  douyinTopics: "#原话题",
  viralScore: 52,
  viralReason: "前 3 秒不够具体",
};

describe("buildRegenerateScriptPrompt", () => {
  it("includes score rubric and previous deduction", () => {
    const p = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
    });
    assert.match(p, /前段留存/);
    assert.match(p, /前 3 秒不够具体/);
    assert.match(p, /只增不减/);
    assert.match(p, /45 秒/);
    assert.doesNotMatch(p, /\{\{评分口径\}\}/);
  });
});

describe("buildBatchOptimizeScriptsPrompt", () => {
  it("includes rubric and every selected index", () => {
    const p = buildBatchOptimizeScriptsPrompt({
      platform: "xhs",
      niche: "穿搭",
      durationSec: 30,
      items: [
        { script, previousScore: 52, previousReason: "前 3 秒弱" },
        { script: { ...script, index: 3, viralScore: 40 }, previousScore: 40, previousReason: "无收藏点" },
      ],
      minViralScore: 60,
    });
    assert.match(p, /搜索意图匹配/);
    assert.match(p, /文案 1/);
    assert.match(p, /文案 3/);
    assert.match(p, /1、3/);
    assert.doesNotMatch(p, /\{\{评分口径\}\}/);
  });
});
