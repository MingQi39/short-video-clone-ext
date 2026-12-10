import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isUsefulCommentText, normalizeHotComments } from "../shared/comments.js";

describe("isUsefulCommentText", () => {
  it("keeps real comments", () => {
    assert.equal(isUsefulCommentText("而是幸福表面积"), true);
    assert.equal(isUsefulCommentText("这杯看着好想喝"), true);
  });

  it("drops time/location and expand-reply UI", () => {
    assert.equal(isUsefulCommentText("5月前·安徽"), false);
    assert.equal(isUsefulCommentText("3天前·广东"), false);
    assert.equal(isUsefulCommentText("刚刚·上海"), false);
    assert.equal(isUsefulCommentText("展开1条回复"), false);
    assert.equal(isUsefulCommentText("展开12条回复"), false);
    assert.equal(isUsefulCommentText("回复"), false);
    assert.equal(isUsefulCommentText("赞"), false);
  });
});

describe("normalizeHotComments", () => {
  it("filters noise and dedupes", () => {
    const out = normalizeHotComments(
      [
        "而是幸福表面积",
        "5月前·安徽",
        "展开1条回复",
        "而是幸福表面积",
        "壮范壬万日",
      ],
      10
    );
    assert.deepEqual(out, ["而是幸福表面积", "壮范壬万日"]);
  });
});
