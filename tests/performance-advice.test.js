import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { annotatePublished, applyCreatorRead } from "../shared/published.js";
import {
  applyAdviceTips,
  buildAdviceSummary,
  parseAdviceOutput,
  suggestForWeakWork,
  tipsForWork,
} from "../shared/performance-advice.js";

function work(partial) {
  return {
    id: partial.id,
    title: partial.title,
    niche: partial.niche || "饮品",
    hook: partial.hook || "",
    coverHeadline: partial.coverHeadline || "",
    subtitleScript: partial.subtitleScript || "",
    platform: partial.platform,
    metrics: partial.metrics,
    advice: partial.advice || null,
  };
}

const sample = [
  work({
    id: "star",
    title: "两条都好",
    hook: "先给结果",
    metrics: { completionRate: 80, followerGain: 80, trafficSource: "推荐 70%" },
  }),
  work({
    id: "low",
    title: "两条都弱",
    hook: "今天聊聊背景",
    coverHeadline: "日常分享",
    metrics: { completionRate: 20, followerGain: 4, trafficSource: "推荐 80%" },
  }),
  work({
    id: "mid",
    title: "垫底对照",
    metrics: { completionRate: 20, followerGain: 4, trafficSource: "搜索" },
  }),
];

describe("weak data advice", () => {
  it("suggests a change only for the metric that is not above average", () => {
    const view = annotatePublished(sample);
    const star = view.rows.find((row) => row.id === "star");
    const low = view.rows.find((row) => row.id === "low");
    assert.equal(star.hasWeakMetric, false);
    assert.deepEqual(suggestForWeakWork(star, view), []);
    assert.equal(low.hasWeakMetric, true);
    const tips = suggestForWeakWork(low, view);
    assert.match(tips.join("\n"), /完播偏低/);
    assert.match(tips.join("\n"), /今天聊聊背景/);
    assert.match(tips.join("\n"), /涨粉偏低/);
    assert.match(tips.join("\n"), /推荐/);
  });

  it("prefers model tips for the same numbers and feeds the next prompt", () => {
    const parsed = parseAdviceOutput(
      '[{"id":"low","tips":["可以试把第一句改成先报结果","可以试结尾预告下一杯怎么做"]}]'
    );
    const withTips = applyAdviceTips(sample, parsed);
    const view = annotatePublished(withTips);
    const low = view.rows.find((row) => row.id === "low");
    assert.deepEqual(tipsForWork(low, view), [
      "可以试把第一句改成先报结果",
      "可以试结尾预告下一杯怎么做",
    ]);
    const summary = buildAdviceSummary(withTips, { niche: "饮品" });
    assert.match(summary, /可以试把第一句改成先报结果/);
    assert.doesNotMatch(summary, /两条都好/);
  });

  it("keeps douyin and xiaohongshu baselines apart", () => {
    const works = [
      work({
        id: "d1",
        platform: "douyin",
        title: "抖音甲",
        metrics: { completionRate: 10, followerGain: 1, fiveSecondRate: 20 },
      }),
      work({
        id: "d2",
        platform: "douyin",
        title: "抖音乙",
        metrics: { completionRate: 10, followerGain: 1, fiveSecondRate: 20 },
      }),
      work({
        id: "d3",
        platform: "douyin",
        title: "抖音丙",
        hook: "先铺垫",
        metrics: { completionRate: 10, followerGain: 1, fiveSecondRate: 15, trafficSource: "推荐" },
      }),
      work({
        id: "x1",
        platform: "xhs",
        title: "笔记甲",
        coverHeadline: "油皮急救",
        metrics: { completionRate: 90, followerGain: 2, collects: 2, comments: 1, exposure: 1000, views: 100 },
      }),
      work({
        id: "x2",
        platform: "xhs",
        title: "笔记乙",
        metrics: { followerGain: 2, collects: 2, comments: 1, exposure: 1000, views: 100 },
      }),
      work({
        id: "x3",
        platform: "xhs",
        title: "笔记丙",
        metrics: { followerGain: 2, collects: 2, comments: 1, exposure: 1000, views: 100 },
      }),
    ];
    const view = annotatePublished(works);
    assert.equal(view.byPlatform.douyin.avgCompletion, 10);
    const douyin = view.rows.find((row) => row.id === "d3");
    const note = view.rows.find((row) => row.id === "x1");
    assert.equal(douyin.fiveWeak, true);
    assert.match(suggestForWeakWork(douyin, view).join("\n"), /第一句/);
    assert.doesNotMatch(suggestForWeakWork(douyin, view).join("\n"), /先改结尾/);
    assert.match(suggestForWeakWork(note, view).join("\n"), /封面/);
    assert.match(suggestForWeakWork(note, view).join("\n"), /收藏/);
    assert.doesNotMatch(suggestForWeakWork(note, view).join("\n"), /前 2 秒/);
  });

  it("does not attach douyin creator stats to a xiaohongshu note", () => {
    const works = [
      work({ id: "x", platform: "xhs", title: "下班后两件事" }),
      work({ id: "d", platform: "douyin", title: "下班后两件事" }),
    ];
    const { works: next, matched } = applyCreatorRead(works, {
      platform: "douyin",
      blocks: [
        {
          title: "下班后两件事",
          text: "下班后两件事\n完播率 40%\n涨粉 12",
        },
      ],
    });
    assert.equal(matched, 1);
    assert.equal(next.find((item) => item.id === "x").metrics ?? null, null);
    assert.equal(next.find((item) => item.id === "d").metrics.completionRate, 40);
  });
});
