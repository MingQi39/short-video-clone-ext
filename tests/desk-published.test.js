import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isDeskPlanPublished,
  preferredDeskPlanOpenVersionId,
  publishedDeskPlans,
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

  it("survives a snapshot rewrite that changes other fields", () => {
    const marked = setDeskPlanPublished([old], "a", true).plans;
    const saved = JSON.parse(JSON.stringify(snapshotPayload({ deskPlans: marked, experiences: [] }, { experiences: [] })));
    assert.deepEqual(publishedDeskPlans(saved.deskPlans).map((item) => item.id), ["a"]);
  });
});
