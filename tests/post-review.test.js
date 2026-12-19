import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildMetricsExtractMessages,
  buildPostReviewMessages,
  mergePostLessons,
  normalizeReviewRecord,
  parsePostReview,
  postLessonBlock,
  upsertPostReview,
} from "../shared/post-review.js";
import { createStore } from "../server/src/store.js";
import { deriveKey } from "../server/src/crypto-box.js";
import { after } from "node:test";
import { closeTestDb, openTestDb, seedUser } from "../server/test/pg-test-helper.js";

describe("post-review", () => {
  it("parses analysis sections and keeps lessons internal", () => {
    const parsed = parsePostReview(`## 结论
成交不错，单数明显更高。
## 为什么
- 开头那句把人留住了
- 画面停在断面上
## 下一条怎么改
- 收尾再点一次小黄车
## 内部经验
避开：
- 不要一上来报价格
可参考：
- 断面特写可以留久一点
`);
    assert.match(parsed.verdict, /成交/);
    assert.equal(parsed.reasons.length >= 1, true);
    assert.equal(parsed.nextActions.length >= 1, true);
    assert.deepEqual(parsed.lessons.avoid, ["不要一上来报价格"]);
    assert.deepEqual(parsed.lessons.keep, ["断面特写可以留久一点"]);
  });

  it("upserts one record per plan and merges lessons by category", () => {
    const first = normalizeReviewRecord({ planId: "p1", category: "零食", script: "这一口真酥到掉渣了啊啊啊", postTitle: "酥饼干" });
    const second = normalizeReviewRecord({ planId: "p1", category: "零食", script: "换一句口播还是同一条片子啊啊啊", brief: "新品" }, { previous: first });
    const list = upsertPostReview([], first);
    const next = upsertPostReview(list, second);
    assert.equal(next.length, 1);
    assert.equal(next[0].brief, "新品");
    const lessons = mergePostLessons([], { category: "零食", avoid: ["别拍人脸"], keep: ["撕开包装"] });
    assert.equal(postLessonBlock({ lessons, category: "零食" }).includes("别拍人脸"), true);
    assert.equal(postLessonBlock({ lessons, category: "饮品" }), "");
  });

  it("builds vision messages when screenshots exist", () => {
    const img = "data:image/png;base64,aaaa";
    const extract = buildMetricsExtractMessages({ workImages: [img], dealImages: [img] });
    assert.equal(extract[1].content.some((part) => part.type === "image_url"), true);
    const review = buildPostReviewMessages({
      category: "饮品",
      script: "这一口气泡细到离谱了啊啊啊",
      metrics: { dealCount: 12, playCount: 800 },
      coverImages: [img],
    });
    assert.equal(review[1].content.some((part) => part.type === "image_url"), true);
  });
});

describe("user-scoped snapshot store", () => {
  it("keeps two users from seeing each other desk plans", async () => {
    const { pool } = await openTestDb();
    await seedUser(pool, { id: 1, username: "alice" });
    await seedUser(pool, { id: 2, username: "bob" });
    const key = deriveKey("test-encryption-key-32bytes-min!!");
    const a = createStore({ pool, key, userId: 1 });
    const b = createStore({ pool, key, userId: 2 });
    await a.putSnapshot({
      expectedRevision: 0,
      payload: { version: 2, deskPlans: [{ id: "a1", name: "只要A看得见" }], experiences: [], exemplars: [], settings: {} },
    });
    await b.putSnapshot({
      expectedRevision: 0,
      payload: { version: 2, deskPlans: [{ id: "b1", name: "只要B看得见" }], experiences: [], exemplars: [], settings: {} },
    });
    const snapA = await a.getSnapshot();
    const snapB = await b.getSnapshot();
    assert.equal(snapA.payload.deskPlans[0].name, "只要A看得见");
    assert.equal(snapB.payload.deskPlans[0].name, "只要B看得见");
    assert.equal(snapA.payload.deskPlans.some((item) => item.id === "b1"), false);
    assert.equal(snapB.payload.deskPlans.some((item) => item.id === "a1"), false);
  });
});

after(async () => {
  await closeTestDb();
});

describe("manual pasted script", () => {
  it("drops timeline lines and keeps only spoken text", async () => {
    const { scriptFromCaptionFile } = await import("../shared/experience.js");
    const pasted = "1\n00:00:01,000 --> 00:00:03,000\n这包薯片真的脆\n\n2\n00:00:03,000 --> 00:00:05,000\n一口一个停不下来";
    assert.equal(scriptFromCaptionFile(pasted), "这包薯片真的脆一口一个停不下来");
  });
});
