import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fillPrompt, resolvePromptTemplate, buildGenerationPrompt } from "../shared/prompt.js";
import { BUILTIN_PROMPT } from "../shared/builtin-prompt.js";

describe("fillPrompt", () => {
  it("replaces known vars and leaves unknown", () => {
    const out = fillPrompt("赛道={{赛道}};x={{未知}}", { 赛道: "咖啡" });
    assert.equal(out, "赛道=咖啡;x={{未知}}");
  });
});

describe("resolvePromptTemplate", () => {
  it("uses builtin when flag true", () => {
    assert.equal(
      resolvePromptTemplate({ useBuiltinPrompt: true, customPrompt: "自定义" }),
      BUILTIN_PROMPT
    );
  });
  it("uses custom when flag false and custom non-empty", () => {
    assert.equal(
      resolvePromptTemplate({ useBuiltinPrompt: false, customPrompt: "自定义{{时长}}" }),
      "自定义{{时长}}"
    );
  });
});

describe("buildGenerationPrompt", () => {
  it("injects duration and niche", () => {
    const p = buildGenerationPrompt({
      settings: { useBuiltinPrompt: false, customPrompt: "赛道{{赛道}}时长{{时长}}秒" },
      page: { title: "t", description: "d", scriptText: "s", hotComments: ["c"], platform: "douyin" },
      niche: "饮品制作",
      durationSec: 45,
      playbookSummary: "钩子要反差",
    });
    assert.match(p, /饮品制作/);
    assert.match(p, /45/);
  });
});
