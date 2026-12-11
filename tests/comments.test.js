import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isUsefulCommentText,
  normalizeHotComments,
  cleanCommentBody,
  normalizeCommentTree,
  countCommentTree,
  commentTreeToText,
  formatCommentTreeForPrompt,
  mergeCommentTrees,
  stripLeadingCommentEllipsis,
  pickBetterCommentText,
} from "../shared/comments.js";

describe("stripLeadingCommentEllipsis", () => {
  it("removes collapsed comment prefix", () => {
    assert.equal(
      stripLeadingCommentEllipsis("...应该做5件事：第一英语"),
      "应该做5件事：第一英语"
    );
    assert.equal(
      pickBetterCommentText("...应该做5件事", "应该做5件事：第一英语 第二AI"),
      "应该做5件事：第一英语 第二AI"
    );
  });
});

describe("mergeCommentTrees", () => {
  it("merges dom text nodes with api ids and keeps replies", () => {
    const tree = mergeCommentTrees(
      [
        [{ text: "主评论正文", likes: 2, replies: [] }],
        [
          {
            id: "99",
            text: "主评论正文",
            likes: 2,
            replyTotal: 2,
            replies: [{ text: "子回复一", likes: 1 }],
          },
        ],
      ],
      10
    );
    assert.equal(tree.length, 1);
    assert.equal(tree[0].replies.length, 1);
    assert.equal(tree[0].replies[0].text, "子回复一");
  });

  it("prefers full api text over truncated dom text", () => {
    const tree = mergeCommentTrees(
      [
        [{ id: "1", text: "...应该做5件事", likes: 1 }],
        [{ id: "1", text: "应该做5件事：第一英语 第二AI", likes: 1 }],
      ],
      10
    );
    assert.equal(tree.length, 1);
    assert.match(tree[0].text, /第一英语/);
    assert.ok(!tree[0].text.startsWith("..."));
  });
});

describe("cleanCommentBody", () => {
  it("strips douyin comment chrome from one blob", () => {
    const raw =
      "灼华 我打算做自媒体博主的第一步,打开抖音选择赛道 5月前·安徽 5 分享 回复 展开1条回复";
    const out = cleanCommentBody(raw);
    assert.match(out, /我打算做自媒体博主的第一步/);
    assert.ok(!out.includes("5月前"));
    assert.ok(!out.includes("展开"));
    assert.ok(!out.includes("灼华"));
  });
});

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

describe("normalizeCommentTree", () => {
  it("keeps likes/collects and nested replies", () => {
    const tree = normalizeCommentTree(
      [
        {
          text: "主评论",
          likes: "1.2万",
          collects: 8,
          replies: [
            { text: "回复一", likes: 12 },
            "回复二",
          ],
        },
        "纯文本评论",
        { text: "主评论" },
      ],
      10
    );
    assert.equal(tree.length, 2);
    assert.equal(tree[0].text, "主评论");
    assert.equal(tree[0].likes, 12000);
    assert.equal(tree[0].collects, 8);
    assert.equal(tree[0].replies.length, 2);
    assert.equal(tree[0].replies[0].likes, 12);
    assert.equal(tree[1].text, "纯文本评论");
    assert.equal(countCommentTree(tree), 4);
  });

  it("formats tree with stats and indentation for prompt", () => {
    const tree = normalizeCommentTree(
      [{ text: "主评论", likes: 12000, replies: [{ text: "回复一", likes: 3 }] }],
      10
    );
    const text = formatCommentTreeForPrompt(tree);
    assert.match(text, /- 主评论（赞12000）/);
    assert.match(text, /  - 回复一（赞3）/);
    assert.match(commentTreeToText(tree), /^ {2}回复一/m);
  });
});
