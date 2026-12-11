import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  blocksFromPlainText,
  detailBlockFromPlainText,
  normalizeTitle,
  parseCreatorBlocks,
  rowsFromCreatorWorks,
  titlesMatch,
} from "../shared/creator-stats.js";
import { applyCreatorRead } from "../shared/published.js";
import { collectCreatorStatsInPage } from "../background/douyin-creator-page.js";

describe("creator title match", () => {
  it("ignores spaces, punctuation and hashtags", () => {
    assert.equal(normalizeTitle("下班后两件事 #日常"), normalizeTitle("下班后两件事"));
    assert.equal(titlesMatch("下班后两件事", "下班后两件事 #日常"), true);
  });

  it("does not match a rewritten title", () => {
    assert.equal(titlesMatch("下班后两件事", "早上三分钟"), false);
  });
});

describe("parse creator blocks", () => {
  it("reads completion, follower gain and traffic source", () => {
    const [row] = parseCreatorBlocks([
      {
        title: "5秒完播率",
        text: `下班后两件事
播放量 1.2万
5秒完播率 20%
完播率 36.8%
涨粉 1.2万
播放来源 推荐 72%`,
      },
    ]);
    assert.equal(row.title, "下班后两件事");
    assert.equal(row.completionRate, 36.8);
    assert.equal(row.fiveSecondRate, 20);
    assert.equal(row.followerGain, 12000);
    assert.equal(row.trafficSource, "推荐 72%");
  });

  it("splits plain text when the page has no row nodes", () => {
    const blocks = blocksFromPlainText(`无关介绍

下班后两件事
完播率 40%
涨粉 20

另一条
完播率 10%
粉丝变化 -3`);
    const rows = parseCreatorBlocks(blocks);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].followerGain, -3);
  });

  it("reads xiaohongshu exposure, saves and comments without a completion rate", () => {
    const [row] = parseCreatorBlocks([
      {
        title: "",
        text: `油皮通勤妆
曝光 1.2万
观看 2400
点击率 20%
点赞 80
收藏 60
评论 12
涨粉 9
流量来源 搜索 40%`,
      },
    ]);
    assert.equal(row.title, "油皮通勤妆");
    assert.equal(row.completionRate, null);
    assert.equal(row.exposure, 12000);
    assert.equal(row.views, 2400);
    assert.equal(row.clickRate, 20);
    assert.equal(row.collects, 60);
    assert.equal(row.comments, 12);
    assert.equal(row.followerGain, 9);
    assert.match(row.trafficSource, /搜索/);
  });

  it("reads a douyin work detail page with 量 labels split across cards", () => {
    const page = `首页
AI分身
下班后两件事
总览
流量分析
流量
播放量
1.22万
点赞量
14
评论量
9
分享量
314
收藏量
5
弹幕量
0
完播率
32.18%
2s跳出率
27.96%
作品诊断
流量上涨较多
平均播放时长
5.56s
平均播放占比
80.05%
播放量较往期上涨2872.02%，对比往期有所提升
粉丝
涨粉量
0
脱粉量
0
粉丝播放占比
0.4%`;
    const block = detailBlockFromPlainText(page);
    const [row] = parseCreatorBlocks([block]);
    assert.equal(row.title, "下班后两件事");
    assert.equal(row.completionRate, 32.2);
    assert.equal(row.twoSecondBounce, 28);
    assert.equal(row.followerGain, 0);
    assert.equal(row.views, 12200);
    assert.equal(row.likes, 14);
    assert.equal(row.comments, 9);
    assert.equal(row.shares, 314);
    assert.equal(row.collects, 5);
    assert.notEqual(row.completionRate, 80.1);
  });

  it("reads creator work_list ratios when the page shell has no metrics", () => {
    const rows = rowsFromCreatorWorks([
      {
        title: "",
        description: "下班后两件事\n后面还有描述",
        metrics: {
          completion_rate: 0.3218,
          bounce_rate_2s: 0.2796,
          completion_rate_5s: 0.41,
          subscribe_count: 0,
          view_count: 12200,
          like_count: 14,
          comment_count: 9,
          share_count: 314,
          favorite_count: 5,
        },
      },
    ]);
    const { matched, works, readCount } = applyCreatorRead(
      [{ id: "a", title: "下班后两件事", platform: "douyin" }],
      { blocks: [], plainText: "首页\nAI分身\n随变", platform: "douyin", rows }
    );
    assert.equal(readCount, 1);
    assert.equal(matched, 1);
    assert.equal(works[0].metrics.completionRate, 32.2);
    assert.equal(works[0].metrics.twoSecondBounce, 28);
    assert.equal(works[0].metrics.fiveSecondRate, 41);
    assert.equal(works[0].metrics.followerGain, 0);
    assert.equal(works[0].metrics.views, 12200);
  });
});

describe("collect creator page", () => {
  it("keeps the inner row and skips the wrapping card", () => {
    const row = {
      innerText: "下班后两件事\n完播率 40%\n涨粉 8",
      children: [],
      querySelector() {
        return { innerText: "下班后两件事" };
      },
    };
    const wrap = {
      innerText: `${row.innerText}\n另一条\n完播率 10%\n涨粉 1`,
      children: [row],
      querySelector() {
        return null;
      },
    };
    const root = {
      querySelectorAll() {
        return [wrap, row];
      },
      body: { innerText: "" },
    };
    const result = collectCreatorStatsInPage(root);
    assert.equal(result.blocks.length, 1);
    assert.match(result.blocks[0].text, /下班后两件事/);
    assert.equal(result.blocks[0].title, "下班后两件事");
  });

  it("keeps a long work-detail page when no short row exists", () => {
    const page = `${"说明".repeat(400)}
下班后两件事
播放量
1.22万
完播率
32.18%
涨粉量
0`;
    const root = {
      querySelectorAll() {
        return [];
      },
      body: { innerText: page },
    };
    const result = collectCreatorStatsInPage(root);
    assert.match(result.plainText, /完播率/);
    assert.match(result.plainText, /涨粉量/);
    const { works, matched, readCount } = applyCreatorRead(
      [{ id: "a", title: "下班后两件事", platform: "douyin" }],
      { blocks: result.blocks, plainText: result.plainText, titleHint: result.titleHint, platform: "douyin" }
    );
    assert.equal(readCount, 1);
    assert.equal(matched, 1);
    assert.equal(works[0].metrics.completionRate, 32.2);
    assert.equal(works[0].metrics.followerGain, 0);
  });
});
