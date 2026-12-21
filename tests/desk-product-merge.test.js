import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  findDeskPlan,
  mergeDeskPlansByProduct,
  publishedDeskPlans,
  removeCurrentDeskPlanVersion,
  setDeskPlanVersionPublished,
} from "../shared/desk-plan.js";

function plan(id, name, savedAt, line, published = false) {
  return {
    id,
    name,
    savedAt,
    category: "零食",
    form: "voice",
    durationSec: 15,
    cover: { line, reason: "" },
    voice: { text: line + "的口播", chars: 4, fit: "ok" },
    beats: [{ time: "0-15秒", visual: line, spoken: line }],
    ...(published ? { published: true, publishedAt: savedAt } : {}),
  };
}

describe("同一个产品合并成一条", () => {
  it("产品名相同的多条收成一条，最新的放在当前，旧的进版本", () => {
    const merged = mergeDeskPlansByProduct([
      plan("a", "卷卷土豆", "2026-12-20T07:32:00.000Z", "第一版"),
      plan("b", "卷卷土豆", "2026-12-20T07:45:00.000Z", "第三版", true),
      plan("c", " 卷卷土豆 ", "2026-12-20T07:39:00.000Z", "第二版"),
      plan("d", "苹果汁", "2026-12-20T08:00:00.000Z", "果汁"),
    ]);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].id, "b");
    assert.equal(merged[0].cover.line, "第三版");
    assert.equal(merged[0].published, true);
    assert.deepEqual(merged[0].formerIds.sort(), ["a", "c"]);
    assert.equal(merged[0].versions.length, 2);
    assert.equal(merged[0].versions[0].cover.line, "第二版");
    assert.equal(merged[0].versions[1].cover.line, "第一版");
    assert.equal(merged[1].name, "苹果汁");
    assert.equal(findDeskPlan(merged, "a").id, "b");
  });

  it("再合并一次不会把同一版复制两份", () => {
    const once = mergeDeskPlansByProduct([
      plan("a", "卷卷土豆", "2026-12-20T07:32:00.000Z", "第一版"),
      plan("b", "卷卷土豆", "2026-12-20T07:45:00.000Z", "第三版"),
    ]);
    const twice = mergeDeskPlansByProduct(once);
    assert.equal(twice.length, 1);
    assert.equal(twice[0].versions.length, 1);
    assert.equal(twice[0].cover.line, "第三版");
  });

  it("空产品名不并到一起", () => {
    const merged = mergeDeskPlansByProduct([
      { id: "a", name: "  ", savedAt: "2026-12-20T01:00:00.000Z", cover: { line: "甲" } },
      { id: "b", name: "", savedAt: "2026-12-20T02:00:00.000Z", cover: { line: "乙" } },
    ]);
    assert.equal(merged.length, 2);
  });

  it("一个产品可以发布多版，删掉当前版后上一版顶上", () => {
    const merged = mergeDeskPlansByProduct([
      plan("a", "卷卷土豆", "2026-12-20T07:32:00.000Z", "第一版", true),
      plan("b", "卷卷土豆", "2026-12-20T07:45:00.000Z", "第二版", true),
    ]);
    const marked = setDeskPlanVersionPublished(merged, "b", merged[0].versions[0].id, true, "2026-12-20T09:00:00.000Z");
    assert.equal(marked.found, true);
    assert.equal(marked.plans[0].published, true);
    assert.equal(marked.plans[0].versions[0].published, true);
    assert.equal(publishedDeskPlans(marked.plans).length, 2);
    const removed = removeCurrentDeskPlanVersion(marked.plans[0]);
    assert.equal(removed.plan.cover.line, "第一版");
    assert.equal(removed.plan.published, true);
    assert.equal(removed.plan.versions.length, 0);
    assert.equal(removeCurrentDeskPlanVersion(removed.plan).plan, null);
  });
});
