import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_NICHE_PRACTICE,
  appendNichePractice,
  buildNicheBrief,
  buildNicheResearchPrompt,
  formatNicheBriefForPrompt,
  isNicheBriefFresh,
  nicheKey,
  parseLikeCount,
  pickHotSamples,
  pickNewerBrief,
  resolveNicheBrief,
} from "../shared/niche-research.js";

const samples = [
  { platform: "douyin", title: "早起一杯，先苦后回甘", likes: 120000, url: "https://www.douyin.com/video/1" },
  { platform: "xhs", title: "不露脸也能做出咖啡馆的橙子气泡", likes: 8600, url: "https://www.xiaohongshu.com/explore/abc" },
  { platform: "douyin", title: "关注", likes: 999999 },
  { platform: "douyin", title: "早起一杯，先苦后回甘", likes: 10 },
];

describe("niche research helpers", () => {
  it("normalizes a niche key and like counts", () => {
    assert.equal(nicheKey(" 不露脸 饮品制作 "), "不露脸饮品制作");
    assert.equal(parseLikeCount("1.2万"), 12000);
    assert.equal(parseLikeCount("356"), 356);
  });

  it("keeps hotter unique titles and drops chrome noise", () => {
    const picked = pickHotSamples(samples, { limit: 8 });
    assert.equal(picked.length, 2);
    assert.equal(picked[0].title, "早起一杯，先苦后回甘");
    assert.equal(picked[0].likes, 120000);
    assert.equal(picked[1].platform, "xhs");
  });

  it("treats a brief as fresh only inside the window", () => {
    const now = Date.parse("2026-12-11T08:00:00.000Z");
    const brief = { summary: "有", updatedAt: "2026-12-11T02:00:00.000Z" };
    assert.equal(isNicheBriefFresh(brief, now, 12 * 60 * 60 * 1000), true);
    assert.equal(isNicheBriefFresh(brief, now, 60 * 60 * 1000), false);
  });

  it("asks the model to revise a stored brief instead of copying it", () => {
    const prompt = buildNicheResearchPrompt({
      niche: "不露脸饮品制作",
      prior: { summary: "## 标题\n旧句式：数字加结果" },
      samples: pickHotSamples(samples),
    });
    assert.match(prompt, /不露脸/);
    assert.match(prompt, /已有经验/);
    assert.match(prompt, /旧句式/);
    assert.match(prompt, /先苦后回甘/);
    assert.match(prompt, /不要把上一版整段原样交回来/);
    assert.match(prompt, /不要建议出镜/);
  });

  it("parses the five sections into a stored brief", () => {
    const raw = `## 标题
用结果加反差，8到16个字。句式：「」秒学会「」。
## 字幕文案
前三秒先写成品口感，再写一步原料。
## 口播结构
屏幕字走：成品、原料、步骤、收尾提问。
## 封面与画面
只拍杯子和倒液，不拍脸。
## 不要做
不要写成有人出镜的口播腔。`;
    const brief = buildNicheBrief({
      niche: "不露脸饮品制作",
      raw,
      samples,
      now: new Date("2026-12-11T08:00:00.000Z"),
      previous: { searchCount: 1 },
    });
    assert.equal(brief.key, "不露脸饮品制作");
    assert.equal(brief.searchCount, 2);
    assert.match(brief.sections.标题, /句式/);
    assert.match(formatNicheBriefForPrompt(brief), /先苦后回甘/);
    assert.match(formatNicheBriefForPrompt(brief), /热门样本/);
  });

  it("picks the newer stored brief", () => {
    const older = { summary: "旧", updatedAt: "2026-12-01T00:00:00.000Z" };
    const newer = { summary: "新", updatedAt: "2026-12-11T00:00:00.000Z" };
    assert.equal(pickNewerBrief(older, newer).summary, "新");
    assert.equal(pickNewerBrief(newer, null).summary, "新");
    assert.equal(pickNewerBrief(null, null), null);
  });
});

describe("resolveNicheBrief", () => {
  const now = Date.parse("2026-12-11T08:00:00.000Z");
  const raw = `## 标题
句式：「」口感，只要「」。
## 字幕文案
先写口味再写步骤。
## 口播结构
成品、原料、收尾。
## 封面与画面
杯子特写。
## 不要做
不要空泛鸡汤。`;

  it("learns from search when the niche is new, then stores it", async () => {
    let saved = null;
    let searched = 0;
    const result = await resolveNicheBrief({
      niche: "不露脸饮品制作",
      now,
      loadPrior: async () => null,
      searchSamples: async () => {
        searched += 1;
        return samples;
      },
      summarize: async ({ prior, samples: rows }) => {
        assert.equal(prior, null);
        assert.ok(rows.length >= 2);
        return raw;
      },
      save: async (brief) => {
        saved = brief;
      },
    });
    assert.equal(searched, 1);
    assert.equal(saved.summary.includes("句式"), true);
    assert.equal(result.meta.refreshed, true);
    assert.equal(result.meta.optimized, false);
    assert.match(result.meta.note, /已学习/);
  });

  it("uses a fresh stored brief without searching again", async () => {
    let searched = 0;
    const prior = {
      summary: "## 标题\n库存句式",
      updatedAt: "2026-12-11T06:00:00.000Z",
      samples: [{ platform: "douyin", title: "库存样本标题啊", likes: 1 }],
    };
    const result = await resolveNicheBrief({
      niche: "不露脸饮品制作",
      now,
      loadPrior: async () => prior,
      searchSamples: async () => {
        searched += 1;
        return samples;
      },
      summarize: async () => raw,
      save: async () => {
        throw new Error("新鲜经验不该重写");
      },
    });
    assert.equal(searched, 0);
    assert.equal(result.brief.summary, prior.summary);
    assert.equal(result.meta.cached, true);
    assert.match(result.meta.note, /沿用已存/);
  });

  it("searches again with the stored brief when it is stale", async () => {
    let saved = null;
    const prior = {
      summary: "## 标题\n上一版句式：数字加结果",
      updatedAt: "2026-12-10T00:00:00.000Z",
      searchCount: 2,
      samples: [],
    };
    const result = await resolveNicheBrief({
      niche: "不露脸饮品制作",
      now,
      loadPrior: async () => prior,
      searchSamples: async ({ prior: given }) => {
        assert.match(given.summary, /上一版句式/);
        return samples;
      },
      summarize: async ({ prior: given }) => {
        assert.match(given.summary, /上一版句式/);
        return raw;
      },
      save: async (brief) => {
        saved = brief;
      },
    });
    assert.equal(result.meta.optimized, true);
    assert.equal(saved.searchCount, 3);
    assert.match(result.meta.note, /库存经验/);
  });

  it("keeps the stored brief when a refresh finds nothing", async () => {
    const prior = {
      summary: "## 标题\n库存",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    const result = await resolveNicheBrief({
      niche: "饮品",
      now,
      loadPrior: async () => prior,
      searchSamples: async () => [{ platform: "douyin", title: "关注", likes: 1 }],
      summarize: async () => {
        throw new Error("不该归纳");
      },
    });
    assert.equal(result.brief, prior);
    assert.match(result.meta.note, /沿用已存经验/);
  });

  it("does not invent a brief when search finds nothing", async () => {
    const result = await resolveNicheBrief({
      niche: "冷门赛道",
      now,
      loadPrior: async () => null,
      searchSamples: async () => {
        throw new Error("未登录");
      },
      summarize: async () => raw,
    });
    assert.equal(result.brief, null);
    assert.match(result.meta.note, /未登录/);
    assert.equal(formatNicheBriefForPrompt(null), EMPTY_NICHE_PRACTICE);
  });
});

describe("appendNichePractice", () => {
  it("adds the learned block only when there is something to follow", () => {
    assert.equal(appendNichePractice("原文", ""), "原文");
    assert.equal(appendNichePractice("原文", EMPTY_NICHE_PRACTICE), "原文");
    assert.match(appendNichePractice("原文", "## 标题\n句式"), /赛道热门做法/);
  });
});
