import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  annotatePublished,
  applyCreatorRead,
  buildMeasuredSummary,
  confirmMeasured,
  markPublished,
  snapshotFromScript,
} from "../shared/published.js";

function memStorage() {
  const bag = {};
  return {
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const key of list) out[key] = bag[key];
      return out;
    },
    async set(obj) {
      Object.assign(bag, obj);
    },
  };
}

function work(partial) {
  return {
    id: partial.id,
    title: partial.title,
    niche: partial.niche || "饮品",
    hook: partial.hook || "",
    coverHeadline: partial.coverHeadline || "",
    markedAt: partial.markedAt || "2026-01-01T00:00:00.000Z",
    metrics: partial.metrics ?? null,
    lesson: partial.lesson ?? null,
  };
}

describe("mark published", () => {
  let storage;
  beforeEach(() => {
    storage = memStorage();
  });

  it("requires a douyin title and updates the same title in place", async () => {
    assert.throws(() => snapshotFromScript({ douyinTitle: "  ", hook: "x" }), /抖音标题/);
    const first = snapshotFromScript(
      { douyinTitle: "下班后两件事", hook: "旧钩子", coverHeadline: "封面", index: 2 },
      { niche: "饮品" }
    );
    const created = await markPublished(first, storage);
    assert.equal(created.updated, false);
    const again = snapshotFromScript(
      { douyinTitle: "下班后两件事", hook: "新钩子", index: 4 },
      { niche: "饮品" }
    );
    const updated = await markPublished(again, storage);
    assert.equal(updated.updated, true);
    assert.equal(updated.work.id, created.work.id);
    assert.equal(updated.work.hook, "新钩子");
  });
});

describe("match creator data", () => {
  it("fills the saved title and leaves a rewritten title untouched", () => {
    const works = [
      work({ id: "a", title: "下班后两件事" }),
      work({ id: "b", title: "早上三分钟", metrics: { completionRate: 1, followerGain: 1 } }),
    ];
    const { works: next, matched } = applyCreatorRead(works, {
      blocks: [
        {
          title: "下班后两件事 #日常",
          text: "下班后两件事 #日常\n完播率 40%\n涨粉 12\n播放来源 搜索",
        },
      ],
    });
    assert.equal(matched, 1);
    assert.equal(next.find((item) => item.id === "a").metrics.completionRate, 40);
    assert.equal(next.find((item) => item.id === "a").metrics.followerGain, 12);
    assert.equal(next.find((item) => item.id === "b").metrics.completionRate, 1);
  });

  it("shows a read that does not match a saved title", () => {
    const read = {
      platform: "xhs",
      blocks: [
        {
          title: "油皮通勤妆",
          text: `油皮通勤妆
曝光数 4682
观看数 673
封面点击率 12.6%
完播率 33.6%
2秒退出率 24.6%
涨粉数 2`,
        },
      ],
    };
    const first = applyCreatorRead([], read);
    assert.equal(first.matched, 0);
    assert.equal(first.readCount, 1);
    assert.equal(first.works[0].observed, true);
    assert.equal(first.works[0].title, "油皮通勤妆");
    assert.equal(first.works[0].metrics.exposure, 4682);
    assert.equal(first.works[0].metrics.views, 673);
    assert.equal(first.works[0].metrics.clickRate, 12.6);
    assert.equal(first.works[0].metrics.completionRate, 33.6);
    assert.equal(first.works[0].metrics.twoSecondBounce, 24.6);
    assert.equal(first.works[0].metrics.followerGain, 2);
    const view = annotatePublished(first.works);
    assert.equal(view.rows.length, 1);
    assert.equal(view.rows[0].aboveAverage, false);
    const again = applyCreatorRead(first.works, read);
    assert.equal(again.works.filter((item) => item.observed).length, 1);
  });
});

describe("measured candidates", () => {
  it("waits for three matched works before flagging", () => {
    const view = annotatePublished([
      work({
        id: "a",
        title: "甲",
        metrics: { completionRate: 80, followerGain: 10 },
      }),
      work({
        id: "b",
        title: "乙",
        metrics: { completionRate: 20, followerGain: 1 },
      }),
    ]);
    assert.equal(view.ready, false);
    assert.equal(view.rows.every((row) => !row.aboveAverage), true);
  });

  it("flags a work above completion or follower average", () => {
    const view = annotatePublished([
      work({
        id: "high-finish",
        title: "高完播",
        metrics: { completionRate: 50, followerGain: 5 },
        markedAt: "2026-01-03T00:00:00.000Z",
      }),
      work({
        id: "high-fans",
        title: "高涨粉",
        metrics: { completionRate: 10, followerGain: 40 },
        markedAt: "2026-01-02T00:00:00.000Z",
      }),
      work({
        id: "low",
        title: "普通",
        metrics: { completionRate: 10, followerGain: 5 },
        markedAt: "2026-01-01T00:00:00.000Z",
      }),
    ]);
    const flagged = view.rows.filter((row) => row.aboveAverage).map((row) => row.id);
    assert.deepEqual(flagged.sort(), ["high-fans", "high-finish"]);
    assert.equal(view.rows.find((row) => row.id === "low").aboveAverage, false);
    assert.equal(view.pendingCount, 0);
  });

  it("hides works that still have no data", () => {
    const view = annotatePublished([
      work({ id: "wait", title: "还没读到" }),
      work({
        id: "seen",
        title: "已读到",
        metrics: { completionRate: 10, followerGain: null },
      }),
    ]);
    assert.deepEqual(view.rows.map((row) => row.id), ["seen"]);
    assert.equal(view.pendingCount, 1);
  });
});

describe("confirm measured", () => {
  it("writes a lesson and prefers it in the next summary", async () => {
    const storage = memStorage();
    const base = [
      work({
        id: "win",
        title: "下班后两件事",
        niche: "饮品",
        hook: "先说结果",
        coverHeadline: "两件事",
        metrics: { completionRate: 60, followerGain: 30, trafficSource: "推荐 70%" },
      }),
      work({
        id: "mid",
        title: "乙",
        metrics: { completionRate: 20, followerGain: 10 },
      }),
      work({
        id: "low",
        title: "丙",
        niche: "其他",
        metrics: { completionRate: 10, followerGain: 4 },
      }),
    ];
    await storage.set({ publishedWorks: base });
    const saved = await confirmMeasured("win", storage);
    assert.match(saved.lesson.text, /先说结果/);
    assert.match(saved.lesson.text, /两件事/);
    const summary = buildMeasuredSummary(await storage.get(["publishedWorks"]).then((d) => d.publishedWorks), {
      niche: "饮品",
    });
    assert.match(summary, /先说结果/);
    await assert.rejects(confirmMeasured("low", storage), /高于近期平均/);
  });
});
