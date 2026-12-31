import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyDeskPlanRegeneration,
  deskPlanReviewTargetId,
  findDeskPlanReview,
  removeCurrentDeskPlanVersion,
  isDeskPlanPublished,
  mergeDeskPlansByProduct,
  preferredDeskPlanOpenVersionId,
  publishedDeskPlans,
  resolveDeskPlanReviewId,
  setDeskPlanPublished,
  trimDeskPlans,
} from "../shared/desk-plan.js";
import { snapshotPayload } from "../shared/experience.js";

const old = { id: "a", name: "饼干", beats: [{ time: "0-2秒", visual: "撕开" }] };

describe("desk plan published mark", () => {
  it("treats older plans without the field as unpublished", () => {
    assert.equal(isDeskPlanPublished(old), false);
    assert.equal(isDeskPlanPublished({ ...old, published: false }), false);
    assert.equal(isDeskPlanPublished({ ...old, published: true }), true);
    assert.deepEqual(publishedDeskPlans(undefined), []);
  });

  it("marks one plan published without touching the others or the input", () => {
    const plans = [old, { id: "b", name: "气泡水" }];
    const { plans: next, found } = setDeskPlanPublished(plans, "a", true, "2026-12-19T00:00:00.000Z");
    assert.equal(found, true);
    assert.equal(next[0].published, true);
    assert.equal(next[0].publishedAt, "2026-12-19T00:00:00.000Z");
    assert.deepEqual(next[0].beats, old.beats);
    assert.equal(next[1].published, undefined);
    assert.equal(plans[0].published, undefined);
    assert.deepEqual(publishedDeskPlans(next).map((item) => item.id), ["a"]);
  });

  it("can cancel published and reports a missing plan", () => {
    const marked = setDeskPlanPublished([{ ...old, published: true, publishedAt: "x" }], "a", false).plans;
    assert.equal(marked[0].published, false);
    assert.equal("publishedAt" in marked[0], false);
    assert.equal(setDeskPlanPublished([old], "missing", true).found, false);
  });

  it("keeps published plans when history goes past 30", () => {
    const plans = Array.from({ length: 35 }, (_, i) => ({ id: String(i) }));
    plans[33].published = true;
    const kept = trimDeskPlans(plans);
    assert.equal(kept.length, 31);
    assert.equal(kept[30].id, "33");
    assert.equal(trimDeskPlans(plans.slice(0, 10)).length, 10);
  });

  it("opens the latest published version instead of a newer unpublished one", () => {
    const plan = {
      ...old,
      savedAt: "2026-12-25T04:00:00.000Z",
      published: false,
      versions: [
        { id: "newer-draft", savedAt: "2026-12-24T04:00:00.000Z", published: false },
        { id: "published-new", savedAt: "2026-12-23T04:00:00.000Z", published: true, publishedAt: "2026-12-23T05:00:00.000Z" },
        { id: "published-old", savedAt: "2026-12-22T04:00:00.000Z", published: true, publishedAt: "2026-12-24T05:00:00.000Z" },
      ],
    };
    assert.equal(preferredDeskPlanOpenVersionId(plan), "published-new");
    assert.equal(preferredDeskPlanOpenVersionId({ ...plan, published: true, publishedAt: "2026-12-25T05:00:00.000Z" }), "");
    assert.equal(preferredDeskPlanOpenVersionId({ ...old, versions: [{ id: "draft", savedAt: "2026-12-24T04:00:00.000Z" }] }), "");
  });

  it("points post-publish review at an older published version", () => {
    const first = { ...old, savedAt: "2026-12-25T04:00:00.000Z", published: true, postTitle: "已发布标题" };
    assert.equal(deskPlanReviewTargetId(first), "a");
    const [plan] = mergeDeskPlansByProduct([
      applyDeskPlanRegeneration(first, { postTitle: "草稿标题" }, "2026-12-26T04:00:00.000Z"),
    ]);
    const target = deskPlanReviewTargetId(plan);
    assert.equal(target, "a:" + plan.versions[0].id);
    const listed = publishedDeskPlans([plan]).find((item) => item.id === target);
    assert.equal(listed.postTitle, "已发布标题");
    assert.equal(resolveDeskPlanReviewId([plan], "a"), target);
    assert.equal(resolveDeskPlanReviewId([{ ...plan, formerIds: ["legacy"] }], "legacy"), target);
    assert.equal(resolveDeskPlanReviewId([plan], target), target);
  });

  it("finds an earlier review after the version moves in or out of history", () => {
    const first = { ...old, savedAt: "2026-12-25T04:00:00.000Z", published: true, voice: { text: "第一版口播" } };
    const reviews = [{ id: "rv1", planId: "a", script: "第一版口播" }];
    assert.equal(findDeskPlanReview(reviews, [first], "a").id, "rv1");
    const [plan] = mergeDeskPlansByProduct([
      applyDeskPlanRegeneration(first, { voice: { text: "第二版口播" } }, "2026-12-26T04:00:00.000Z"),
    ]);
    const target = deskPlanReviewTargetId(plan);
    assert.equal(findDeskPlanReview(reviews, [plan], target).id, "rv1");
    assert.equal(findDeskPlanReview([{ ...reviews[0], script: "别的口播" }], [plan], target), null);
    assert.equal(findDeskPlanReview([{ ...reviews[0], planId: "b" }], [plan], target), null);
    const moved = [{ id: "rv2", planId: target, script: "第一版口播" }];
    const { plan: restored } = removeCurrentDeskPlanVersion(plan);
    assert.equal(findDeskPlanReview(moved, [restored], "a").id, "rv2");
    // 当前版仍是已发布时，它自己的复盘不会被内容相同的历史版认走。
    const same = { ...plan, published: true, voice: first.voice };
    assert.equal(findDeskPlanReview(reviews, [same], target), null);
  });

  it("has no review target when nothing is published", () => {
    assert.equal(deskPlanReviewTargetId(null), "");
    assert.equal(deskPlanReviewTargetId(old), "");
    assert.equal(deskPlanReviewTargetId({ ...old, versions: [{ id: "v1", published: false }] }), "");
    assert.equal(resolveDeskPlanReviewId([old], "a"), "a");
    assert.equal(resolveDeskPlanReviewId([old], "missing"), "missing");
    assert.equal(resolveDeskPlanReviewId([old], ""), "");
  });

  it("survives a snapshot rewrite that changes other fields", () => {
    const marked = setDeskPlanPublished([old], "a", true).plans;
    const saved = JSON.parse(JSON.stringify(snapshotPayload({ deskPlans: marked, experiences: [] }, { experiences: [] })));
    assert.deepEqual(publishedDeskPlans(saved.deskPlans).map((item) => item.id), ["a"]);
  });
});
