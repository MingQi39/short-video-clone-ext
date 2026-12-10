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

  it("drops comment-panel loading placeholders", () => {
    assert.equal(isUsefulCommentText("加载中"), false);
    assert.equal(isUsefulCommentText("加载中..."), false);
    assert.equal(isUsefulCommentText("正在加载"), false);
    assert.equal(isUsefulCommentText("评论加载中"), false);
    assert.equal(isUsefulCommentText("Loading"), false);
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

  it("picks useful line from mixed comment blob", () => {
    const out = normalizeHotComments(
      ["而是幸福表面积\n5月前·安徽\n展开1条回复", "这杯看着好想喝"],
      10
    );
    assert.deepEqual(out, ["而是幸福表面积", "这杯看着好想喝"]);
  });

  it("ignores lone loading placeholder", () => {
    assert.deepEqual(normalizeHotComments(["加载中", "加载中..."], 10), []);
  });

  it("clips long single-line comments instead of dropping", () => {
    const long = `开始做自媒体的第一周，${"这是一段很长的评论内容".repeat(8)}`;
    const out = normalizeHotComments([long], 10);
    assert.equal(out.length, 1);
    assert.ok(out[0].length <= 200);
    assert.match(out[0], /开始做自媒体的第一周/);
  });
});
