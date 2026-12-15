import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  extractOptimizeNoteChecks,
  scriptMissesOptimizeNote,
} from "../shared/optimize-note.js";
import { buildRegenerateScriptPrompt } from "../shared/score-prompt.js";
import { buildGenerationPrompt } from "../shared/prompt.js";

const userNote =
  "我希望这条是AI相关的，可以以6.3astra这个新出的模型为钩子吸引人吧，或者什么的，我就是提供个思路；6.3astra出来那阵，这也不对啊，刚出来，而且我就是给你个例子，你也不是非要用啊，我感觉最好标题要带上AI两个字，主要就将女性成长+AI";

describe("extractOptimizeNoteChecks", () => {
  it("splits a spoken revision into title words, theme, and rejected phrasing", () => {
    const checks = extractOptimizeNoteChecks(userNote);
    assert.deepEqual(checks.titleMustInclude, ["AI"]);
    assert.deepEqual(checks.themeMustInclude, ["女性成长", "AI"]);
    assert.deepEqual(checks.bannedPhrases, ["6.3astra出来那阵"]);
  });

  it("treats 不要提 as a banned phrase", () => {
    const checks = extractOptimizeNoteChecks("开头改成第11天打卡，不要提价格");
    assert.deepEqual(checks.bannedPhrases, ["价格"]);
  });
});

describe("scriptMissesOptimizeNote", () => {
  it("rejects a draft that keeps the old story and the rejected line", () => {
    const checks = extractOptimizeNoteChecks(userNote);
    const misses = scriptMissesOptimizeNote(
      {
        douyinTitle: "我才意识到，被夸努力可能是在说你结果不够硬",
        coverHeadline: "被夸努力可能是在说你结果不够硬",
        subtitleScript: "6.3astra出来那阵，一堆人研究用法研究了一整周",
      },
      checks
    );
    assert.match(misses.join("；"), /抖音标题没有「AI」/);
    assert.match(misses.join("；"), /口播没有讲到「女性成长」/);
    assert.match(misses.join("；"), /6\.3astra出来那阵/);
  });

  it("accepts a draft that changes the theme and puts AI in the title", () => {
    const checks = extractOptimizeNoteChecks(userNote);
    const misses = scriptMissesOptimizeNote(
      {
        douyinTitle: "女性成长里，先让AI替你做复盘",
        coverHeadline: "用AI做每周复盘",
        subtitleScript: "女性成长这事，我现在先把AI用在自己的每周复盘上",
        hook: "先别急着学用法",
      },
      checks
    );
    assert.deepEqual(misses, []);
  });
});

describe("Prompt 微调", () => {
  it("puts the title word into the generation prompt as a hard check", () => {
    const prompt = buildGenerationPrompt({
      settings: { useBuiltinPrompt: true },
      page: { title: "被夸努力", platform: "douyin" },
      niche: "女性成长",
      durationSec: 45,
      playbookSummary: "",
      promptOverride: userNote,
    });
    const noteAt = prompt.indexOf("标题要带上AI");
    const formatAt = prompt.indexOf("## 输出格式");
    assert.ok(noteAt !== -1 && formatAt !== -1 && noteAt < formatAt);
    assert.match(prompt, /不是要原句抄进成片/);
    assert.match(prompt, /五条抖音标题和五条封面主文案都必须有/);
    assert.match(prompt, /抖音标题和封面主文案都要有「AI」/);
    assert.match(prompt, /不能再出现「6\.3astra出来那阵」/);
    assert.match(prompt, /优先于这些句式，五条抖音标题和封面主文案都要有/);
  });
});

describe("buildRegenerateScriptPrompt note reading", () => {
  it("tells the model the note is a direction, not lines to copy", () => {
    const prompt = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "女性成长",
      durationSec: 45,
      script: { index: 4, subtitleScript: "原稿", douyinTitle: "旧标题" },
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
      optimizeNote: userNote,
    });
    assert.match(prompt, /不是要念进字幕的句子/);
    assert.match(prompt, /不是非要用/);
    assert.match(prompt, /出来那阵/);
    assert.match(prompt, /抖音标题和封面主文案都要有「AI」/);
    assert.match(prompt, /字幕文案要讲到「女性成长」/);
    assert.match(prompt, /不能再出现「6\.3astra出来那阵」/);
    assert.match(prompt, /不要把旧故事留下/);
  });
});
