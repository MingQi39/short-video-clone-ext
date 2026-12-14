import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  countSpokenChars,
  formatSpokenLengthHint,
  spokenCharBudget,
  spokenLengthPhrase,
} from "../shared/spoken-length.js";

describe("spoken character budget", () => {
  it("maps seconds to 4–5 hanzi per second", () => {
    assert.deepEqual(spokenCharBudget(180), { sec: 180, min: 720, max: 900 });
    assert.equal(spokenLengthPhrase(30), "120到150个汉字");
    assert.equal(spokenCharBudget(0), null);
  });

  it("estimates a short script against a 3 minute target", () => {
    const text =
      "我有一段时间特别爱在半夜翻别人的朋友圈，越翻越觉得自己活得不行。后来我干了一件事，把我手机里所有让我焦虑的账号全取关了。";
    const hint = formatSpokenLengthHint(text, 180);
    assert.ok(countSpokenChars(text) < 720);
    assert.equal(hint.fit, "short");
    assert.match(hint.detail, /这条偏短/);
    assert.match(hint.detail, /720～900个字/);
  });
});
