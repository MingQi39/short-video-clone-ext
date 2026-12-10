import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseViralScoreOutput, mergeViralScores } from "../shared/parse-score.js";

describe("parseViralScoreOutput", () => {
  it("parses pure JSON", () => {
    const raw = `{"scripts":[{"index":1,"score":72,"reason":"钩子具体"},{"index":2,"score":55,"reason":"评论弱"}]}`;
    const out = parseViralScoreOutput(raw);
    assert.equal(out.length, 2);
    assert.equal(out[0].score, 72);
    assert.equal(out[1].index, 2);
  });

  it("parses fenced JSON", () => {
    const raw = "```json\n{\"scripts\":[{\"index\":3,\"score\":80,\"reason\":\"ok\"}]}\n```";
    const out = parseViralScoreOutput(raw);
    assert.equal(out[0].index, 3);
    assert.equal(out[0].score, 80);
  });

  it("clamps score", () => {
    const raw = `{"scripts":[{"index":1,"score":150,"reason":"x"}]}`;
    const out = parseViralScoreOutput(raw);
    assert.equal(out[0].score, 100);
  });
});

describe("mergeViralScores", () => {
  it("merges by index", () => {
    const scripts = [{ index: 1, subtitleScript: "a" }, { index: 2, subtitleScript: "b" }];
    const scores = [{ index: 2, score: 66, reason: "mid" }];
    const merged = mergeViralScores(scripts, scores);
    assert.equal(merged[0].viralScore, undefined);
    assert.equal(merged[1].viralScore, 66);
    assert.equal(merged[1].viralReason, "mid");
  });
});