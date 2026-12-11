import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { calibrateViralScores } from "../shared/score-guard.js";
import { mergeViralScores } from "../shared/parse-score.js";

const shotListA = {
  index: 3,
  hook: "第11天开头先给橙片贴壁的成品杯特写，气泡托着橙片往上走",
  subtitleScript: "第11天开头先给橙片贴壁的成品杯特写",
  douyinTitle: "橙片贴杯壁",
  viralScore: 80,
  viralReason: "前3秒成品杯特写加橙片贴壁，视觉钩子具体，橙片随气泡上浮有动态悬念",
};

const shotListB = {
  index: 5,
  hook: "第11天先给「气泡成串往上冲」的杯底特写",
  subtitleScript: "第11天先给气泡成串往上冲的杯底特写",
  douyinTitle: "气泡成串上冲",
  viralScore: 80,
  viralReason: "气泡从杯底成串上冲，前3秒视觉钩子最强",
};

describe("calibrateViralScores", () => {
  it("caps the same shot-list template under 50", () => {
    const out = calibrateViralScores([shotListA, shotListB]);
    assert.ok(out[0].viralScore < 50);
    assert.ok(out[1].viralScore < 50);
    assert.equal(out[0].viralScore, 36);
    assert.equal(out[1].viralScore, 36);
    assert.match(out[0].viralReason, /不是能念的口播/);
    assert.match(out[0].viralReason, /同一个句式/);
    assert.doesNotMatch(out[0].viralReason, /视觉钩子具体/);
  });

  it("caps a single director-speak line even without a twin", () => {
    const out = calibrateViralScores([shotListA]);
    assert.equal(out[0].viralScore, 44);
    assert.match(out[0].viralReason, /拍摄说明/);
  });

  it("leaves a speakable line at the model score", () => {
    const out = calibrateViralScores([
      {
        index: 1,
        hook: "橙片自己贴在杯壁上了，没按也没扶",
        subtitleScript: "橙片自己贴在杯壁上了，没按也没扶。你要是按，它就掉。",
        douyinTitle: "没按也贴住",
        viralScore: 78,
        viralReason: "开头就是结果，中间有一个能试的动作",
      },
    ]);
    assert.equal(out[0].viralScore, 78);
    assert.match(out[0].viralReason, /开头就是结果/);
  });

  it("caps two near-copies that are otherwise speakable", () => {
    const out = calibrateViralScores([
      {
        index: 1,
        subtitleScript: "今天这杯苦完会回甘，你别第一口就倒掉",
        viralScore: 81,
        viralReason: "有反差",
      },
      {
        index: 2,
        subtitleScript: "今天这杯苦完会回甘，你别第二口就倒掉",
        viralScore: 80,
        viralReason: "有反差",
      },
    ]);
    assert.equal(out[0].viralScore, 46);
    assert.equal(out[1].viralScore, 46);
    assert.match(out[0].viralReason, /同一个句式/);
  });

  it("does not raise a score that is already low", () => {
    const out = calibrateViralScores([{ ...shotListA, viralScore: 30, viralReason: "原本就低" }]);
    assert.equal(out[0].viralScore, 30);
    assert.equal(out[0].viralReason, "原本就低");
  });
});

describe("mergeViralScores calibration", () => {
  it("applies the cap when the model returns 80", () => {
    const merged = mergeViralScores(
      [
        { index: 3, hook: shotListA.hook, subtitleScript: shotListA.subtitleScript },
        { index: 5, hook: shotListB.hook, subtitleScript: shotListB.subtitleScript },
      ],
      [
        { index: 3, score: 80, reason: shotListA.viralReason },
        { index: 5, score: 80, reason: shotListB.viralReason },
      ]
    );
    assert.equal(merged[0].viralScore, 36);
    assert.equal(merged[1].viralScore, 36);
  });
});
