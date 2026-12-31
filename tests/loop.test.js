import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addCandidatesFromScan,
  applyDecision,
  applyPickResult,
  applySample,
  pickPassed,
  readyToShoot,
  shootBlockReason,
  attachReviewToLoop,
  dailyBoard,
  deskFieldsFromItem,
  markLoopPlan,
  markLoopPublished,
  reviewDue,
  sampleReady,
  suggestDecision,
  upsertLoopItem,
} from "../shared/loop.js";

describe("loop candidates", () => {
  it("adds unique products from a rank scan", () => {
    const first = addCandidatesFromScan([], [{ name: "乳酸菌饮料", salesText: "近7天 2万" }], { source: "rank", category: "饮品" });
    assert.equal(first.added.length, 1);
    const again = addCandidatesFromScan(first.items, [{ name: "乳酸菌饮料" }, { name: "魔芋爽" }], { source: "peer", category: "饮品" });
    assert.equal(again.added.length, 1);
    assert.equal(again.items.length, 2);
  });

  it("keeps a scored product and fills desk fields", () => {
    const item = applyPickResult(
      { id: "lp1", name: "魔芋爽", category: "零食", status: "candidate" },
      {
        status: "scored",
        verdict: "可以带",
        score: 80,
        maxScore: 100,
        productName: "魔芋爽",
        seen: [
          { label: "价格", value: "9.9" },
          { label: "外观和场景", value: "撕开有辣油" },
        ],
      }
    );
    assert.equal(item.status, "picked");
    const desk = deskFieldsFromItem(item);
    assert.equal(desk.name, "魔芋爽");
    assert.match(desk.sellingPoint, /辣油/);
  });

  it("opens shooting only after the sample gate", () => {
    let item = { id: "lp1", name: "魔芋爽", category: "零食", status: "picked", sample: {} };
    assert.equal(sampleReady(item), false);
    item = applySample(item, { ordered: true, arrived: true, tasted: true });
    assert.equal(item.status, "sampled");
    assert.equal(sampleReady(item), true);
  });

  it("does not rewind a sampled product after a later score", () => {
    let item = applySample(
      { id: "lp1", name: "乳酸菌", category: "饮品", status: "candidate" },
      { ordered: true, arrived: true, tasted: true }
    );
    item = applyPickResult(item, {
      status: "scored",
      verdict: "可以带",
      score: 90,
      maxScore: 100,
      productName: "乳酸菌",
      seen: [],
    });
    assert.equal(item.status, "sampled");
    assert.equal(pickPassed(item), true);
    assert.equal(readyToShoot(item), true);
    const board = dailyBoard([item], { today: "2026-12-29" });
    assert.equal(board.groups.shoot.length, 1);
  });

  it("keeps an unscored sampled product on the scoring list", () => {
    const item = applySample(
      { id: "lp1", name: "魔芋爽", category: "零食", status: "sampled", sample: { ordered: true, arrived: true, tasted: true } },
      { ordered: true, arrived: true, tasted: true }
    );
    const board = dailyBoard([item], { today: "2026-12-29" });
    assert.equal(board.groups.score.length, 1);
    assert.equal(board.groups.shoot.length, 0);
  });

  it("explains why writing stays blocked until pick and sample both pass", () => {
    const sampled = applySample(
      { id: "lp1", name: "魔芋爽", category: "零食", status: "candidate" },
      { ordered: true, arrived: true, tasted: true }
    );
    assert.equal(readyToShoot(sampled), false);
    assert.match(shootBlockReason(sampled), /打分|选品/);

    const picked = applyPickResult(
      { id: "lp1", name: "魔芋爽", category: "零食", status: "candidate" },
      { status: "scored", verdict: "可以带", score: 80, maxScore: 100, productName: "魔芋爽", seen: [] }
    );
    assert.equal(readyToShoot(picked), false);
    assert.match(shootBlockReason(picked), /申样|三步/);

    const ready = applySample(picked, { ordered: true, arrived: true, tasted: true });
    assert.equal(readyToShoot(ready), true);
    assert.equal(shootBlockReason(ready), "");
  });
});

describe("loop review", () => {
  it("waits two days before review", () => {
    const item = { publishedAt: "2026-12-27T10:00:00.000Z", status: "testing" };
    assert.equal(reviewDue(item, "2026-12-28"), false);
    assert.equal(reviewDue(item, "2026-12-29"), true);
  });

  it("suggests amplify, drop, or reshoot from the funnel", () => {
    assert.equal(suggestDecision({ dealCount: 3, cartOpenCount: 20 }).decision, "amplify");
    assert.equal(suggestDecision({ dealCount: 0, cartOpenCount: 12 }).decision, "drop");
    assert.equal(suggestDecision({ dealCount: 0, cartOpenCount: 0, playCount: 800 }).decision, "reshoot");
  });

  it("puts due items on today's board", () => {
    let items = upsertLoopItem([], {
      id: "lp1",
      name: "魔芋爽",
      category: "零食",
      status: "testing",
      publishedAt: "2026-12-26T08:00:00.000Z",
      planId: "p1",
    });
    items = markLoopPlan(items, { itemId: "lp1", planId: "p1", productName: "魔芋爽", category: "零食" });
    items = markLoopPublished(items, { planId: "p1", productName: "魔芋爽", published: true, publishedAt: "2026-12-26T08:00:00.000Z" });
    const board = dailyBoard(items, { today: "2026-12-29" });
    assert.equal(board.groups.review.length, 1);
    items = attachReviewToLoop(items, { id: "rv1", planId: "p1", productName: "魔芋爽", category: "零食" });
    items = upsertLoopItem(items, applyDecision(items[0], "amplify", "已经出单"));
    const next = dailyBoard(items, { today: "2026-12-29" });
    assert.equal(next.groups.amplify.length, 1);
  });

  it("attaches a review of an older published version by product plan id", () => {
    const items = upsertLoopItem([], { id: "lp1", name: "候选名", category: "零食", status: "testing", planId: "p1" });
    const next = attachReviewToLoop(items, { id: "rv1", planId: "p1:v1", productName: "改过的名", category: "零食" });
    assert.equal(next[0].reviewId, "rv1");
    const other = attachReviewToLoop(items, { id: "rv2", planId: "p10:v1", productName: "别的", category: "零食" });
    assert.equal(other[0].reviewId || "", "");
  });
});
