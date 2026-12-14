import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateProductPick,
  listMissing,
  normalizePickCriteria,
  parseExtractedFacts,
  PICK_CRITERIA,
  criteriaSelectionLabel,
  renderCriteriaFields,
  renderPickHtml,
  scorePick,
} from "../shared/pick-product.js";

const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

function facts(over = {}) {
  return {
    productCount: 1,
    productName: "电热杯",
    price: 39.9,
    priceText: "39.9",
    positiveRate: 98,
    totalSales: 8000,
    promoterCount: 10,
    promoterCountOpen: false,
    conversionRate: 12,
    todaySales: 1000,
    sales7d: 2000,
    sales30d: 6000,
    listingAgeDays: 20,
    listingAgeText: "上架20天",
    trend: "up",
    videoShare: 80,
    liveShare: 10,
    merchantShare: 10,
    creatorShare: 85,
    topLinksAreMerchant: false,
    newbieCanSell: true,
    bigCreatorCarrying: true,
    topVideoSummary: "倒进冷水，几秒冒热气",
    productVisual: "杯子，桌面上能看到热气",
    categoryGuess: "杯具",
    ...over,
  };
}

function judge(over = {}) {
  return {
    nicheFit: "match",
    nicheReason: "你拍居家好物，杯子就在这个赛道里。",
    hook3s: true,
    hookText: "冷水倒进去马上冒热气。",
    angles: ["加班没热水", "宿舍限电", "夜里冲奶"],
    fit: "natural",
    fitReason: "生活场景里出现杯子不别扭。",
    weirdVideo: false,
    weirdReason: "高销量视频都在演示加热。",
    seasonal: "in",
    seasonalReason: "现在是冬天，保暖用得上。",
    uncommonUseful: true,
    uncommonReason: "加热速度有画面。",
    ...over,
  };
}

describe("选品打分", () => {
  it("信息齐、规则都过时是 100 分，并且每一条都在", () => {
    const scored = scorePick({ facts: facts(), judge: judge() });
    assert.equal(scored.score, 100);
    assert.equal(scored.verdict, "可以带");
    const ids = scored.rules.map((item) => item.id);
    assert.deepEqual(ids, [
      "niche",
      "hook",
      "angles",
      "fit",
      "trend",
      "positive",
      "sales",
      "promoters",
      "conversion",
      "channel",
      "per-capita",
      "newbie",
      "big-creator",
      "seasonal",
      "stale",
      "weird",
      "quantity",
      "demand",
      "cross-platform",
      "uncommon",
      "other-shops",
      "merchant-new",
      "tools",
    ]);
    assert.equal(scored.rules.find((item) => item.id === "quantity").status, "提醒");
    assert.equal(scored.rules.find((item) => item.id === "uncommon").status, "提醒");
    assert.equal(scored.rules.find((item) => item.id === "tools").status, "提醒");
    assert.equal(
      scored.rules.filter((item) => item.max > 0).reduce((sum, item) => sum + item.max, 0),
      100
    );
  });

  it("笔记里写了放弃的项会把结论打成不建议带", () => {
    const cases = [
      [facts({ promoterCount: 5001 }), "promoters"],
      [facts({ promoterCount: 5000, promoterCountOpen: true }), "promoters"],
      [facts({ conversionRate: 4.9 }), "conversion"],
      [facts({ videoShare: 20, liveShare: 70, merchantShare: 10 }), "channel"],
      [facts({ topLinksAreMerchant: true }), "channel"],
      [facts({ videoShare: 20, liveShare: 20, merchantShare: 60, topLinksAreMerchant: false }), "channel"],
      [facts({ trend: "down" }), "trend"],
      [facts({ listingAgeDays: 120, sales7d: 10, sales30d: 40 }), "stale"],
      [facts({ todaySales: 20, promoterCount: 10 }), "per-capita"],
    ];
    for (const [row, id] of cases) {
      const scored = scorePick({ facts: row, judge: judge() });
      const item = scored.rules.find((rule) => rule.id === id);
      assert.equal(item.status, "不通过", id);
      assert.equal(item.hardFail, true, id);
      assert.equal(item.score, 0, id);
      assert.equal(scored.verdict, "不建议带", id);
    }
    const unfit = scorePick({ facts: facts(), judge: judge({ fit: "unnatural", fitReason: "你的内容里出现它很怪。" }) });
    assert.equal(unfit.rules.find((item) => item.id === "fit").hardFail, true);
    assert.equal(unfit.verdict, "不建议带");
    const weird = scorePick({
      facts: facts(),
      judge: judge({ weirdVideo: true, weirdReason: "高播放的几条都在整蛊，不是在用。" }),
    });
    assert.equal(weird.rules.find((item) => item.id === "weird").hardFail, true);
    assert.equal(weird.verdict, "不建议带");
  });

  it("没写放弃、但没满分的，停在先别急着拍", () => {
    const lowRating = scorePick({ facts: facts({ positiveRate: 89 }), judge: judge() });
    assert.equal(lowRating.verdict, "先别急着拍");
    assert.equal(lowRating.rules.find((item) => item.id === "positive").hardFail, false);

    const flat = scorePick({ facts: facts({ trend: "flat" }), judge: judge() });
    assert.equal(flat.rules.find((item) => item.id === "trend").score, 4);
    assert.equal(flat.verdict, "先别急着拍");

    const tied = scorePick({
      facts: facts({ videoShare: 40, liveShare: 40, merchantShare: 40 }),
      judge: judge(),
    });
    const tiedChannel = tied.rules.find((item) => item.id === "channel");
    assert.equal(tiedChannel.hardFail, true);
    assert.doesNotMatch(tiedChannel.detail, /商家自营是主渠道/);

    const creators = scorePick({ facts: facts({ creatorShare: 60 }), judge: judge() });
    assert.equal(creators.rules.find((item) => item.id === "channel").score, 5);
    assert.equal(creators.rules.find((item) => item.id === "channel").hardFail, false);

    const newbie = scorePick({ facts: facts({ newbieCanSell: false }), judge: judge() });
    assert.equal(newbie.verdict, "先别急着拍");
    assert.equal(newbie.rules.find((item) => item.id === "newbie").hardFail, false);

    const noBig = scorePick({ facts: facts({ bigCreatorCarrying: false }), judge: judge() });
    assert.equal(noBig.verdict, "可以带");
    assert.equal(noBig.score, 100);
    assert.match(noBig.rules.find((item) => item.id === "big-creator").detail, /不放弃/);

    const blown = scorePick({ facts: facts({ totalSales: 180000 }), judge: judge() });
    assert.equal(blown.rules.find((item) => item.id === "sales").score, 0);
    assert.equal(blown.verdict, "先别急着拍");
  });

  it("人均单量按笔记里的两极例子打分", () => {
    const strong = scorePick({ facts: facts({ todaySales: 1000, promoterCount: 10 }), judge: judge() });
    assert.equal(strong.rules.find((item) => item.id === "per-capita").score, 8);
    const weak = scorePick({ facts: facts({ todaySales: 1000, promoterCount: 500 }), judge: judge() });
    const item = weak.rules.find((rule) => rule.id === "per-capita");
    assert.equal(item.score, 0);
    assert.equal(item.hardFail, true);
    assert.match(item.detail, /人均 2 单/);
    const decent = scorePick({ facts: facts({ todaySales: 200, promoterCount: 10 }), judge: judge() });
    assert.equal(decent.rules.find((rule) => rule.id === "per-capita").status, "通过");
    assert.equal(decent.verdict, "可以带");
    assert.ok(decent.score < 100);
  });

  it("上架不久、近期单少，不按老品卖不动否决", () => {
    const fresh = scorePick({
      facts: facts({ listingAgeDays: 12, sales7d: 8, sales30d: 20 }),
      judge: judge(),
    });
    assert.equal(fresh.rules.find((item) => item.id === "stale").status, "通过");
  });

  it("缺字段就停，不再打分", async () => {
    let calls = 0;
    const result = await evaluateProductPick({
      images: [JPEG],
      niche: "居家好物",
      today: "2026-12-14",
      complete: async () => {
        calls += 1;
        return JSON.stringify(facts({ positiveRate: null, conversionRate: null }));
      },
    });
    assert.equal(calls, 1);
    assert.equal(result.status, "incomplete");
    assert.equal(result.score, undefined);
    assert.ok(result.missing.includes("好评率"));
    assert.ok(result.missing.includes("转化率"));
    assert.equal(result.seen.find((row) => row.label === "商品").value, "电热杯");
    const html = renderPickHtml(result);
    assert.match(html, /信息不够，先不打分/);
    assert.match(html, /好评率/);
    assert.doesNotMatch(html, /第一关/);
  });

  it("没写赛道、或一张图里有两个品，也不往下打分", async () => {
    const noNiche = listMissing(facts(), "");
    assert.match(noNiche.join(" "), /赛道/);

    let calls = 0;
    const mixed = await evaluateProductPick({
      images: [JPEG, JPEG],
      niche: "居家好物",
      today: "2026-12-14",
      complete: async () => {
        calls += 1;
        return JSON.stringify(facts({ productCount: 2 }));
      },
    });
    assert.equal(calls, 1);
    assert.equal(mixed.status, "incomplete");
    assert.match(mixed.missing[0], /同一个品/);
  });

  it("数据齐了才进入第二条内容判断", async () => {
    const prompts = [];
    const result = await evaluateProductPick({
      images: [JPEG],
      niche: "居家好物",
      today: "2026-12-14",
      complete: async (messages) => {
        prompts.push(messages[1].content[0].text);
        if (prompts.length === 1) return JSON.stringify(facts());
        return JSON.stringify(judge());
      },
    });
    assert.equal(prompts.length, 2);
    assert.match(prompts[0], /看不清/);
    assert.match(prompts[1], /居家好物/);
    assert.match(prompts[1], /2026-12-14/);
    assert.equal(result.status, "scored");
    assert.equal(result.verdict, "可以带");
    const html = renderPickHtml(result);
    assert.match(html, /100/);
    assert.match(html, /可以带/);
    assert.match(html, /接着找/);
    assert.match(html, /别贪多/);
    assert.match(html, /少见但意外好用/);
    assert.match(html, /蝉妈妈/);
  });

  it("认图时接受万、百分号、上架时长，5000+ 按超过 5000", () => {
    const parsed = parseExtractedFacts(`\`\`\`json
      {
        "productName": "电热杯",
        "priceText": "39.9",
        "positiveRate": "96%",
        "totalSales": "1.2万",
        "promoterCount": "5000+",
        "conversionRate": 8,
        "todaySales": 100,
        "sales7d": 400,
        "sales30d": 2000,
        "listingAgeText": "上架3个月",
        "trend": "上升",
        "videoShare": 70,
        "liveShare": 20,
        "merchantShare": 10,
        "creatorShare": 80,
        "topLinksAreMerchant": "达人",
        "newbieCanSell": "有",
        "bigCreatorCarrying": "没有",
        "topVideoSummary": "演示烧水",
        "productVisual": "金属杯"
      }
    \`\`\``);
    assert.equal(parsed.positiveRate, 96);
    assert.equal(parsed.totalSales, 12000);
    assert.equal(parsed.promoterCount, 5000);
    assert.equal(parsed.promoterCountOpen, true);
    assert.equal(parsed.listingAgeDays, 90);
    assert.equal(parsed.trend, "up");
    assert.equal(parsed.topLinksAreMerchant, false);
    assert.equal(
      parseExtractedFacts(JSON.stringify({ topLinksAreMerchant: "不是商家" })).topLinksAreMerchant,
      false
    );
    assert.equal(parsed.newbieCanSell, true);
    assert.equal(parsed.bigCreatorCarrying, false);
    assert.deepEqual(listMissing(parsed, "居家"), []);
    const scored = scorePick({ facts: parsed, judge: judge() });
    assert.equal(scored.rules.find((item) => item.id === "promoters").hardFail, true);
  });

  it("结果页不把模型原文当成 HTML", () => {
    const html = renderPickHtml({
      status: "scored",
      productName: "<script>alert(1)</script>",
      score: 10,
      verdict: "先别急着拍",
      verdictDetail: "a<b",
      rules: [],
      seen: [{ label: "商品", value: "<b>杯</b>" }],
    });
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /<script>/);
    assert.match(html, /&lt;b&gt;杯/);
  });

  it("推广数据、商品详情、达人列表这三张就能打分", async () => {
    const parsed = parseExtractedFacts(JSON.stringify({
      productCount: 1,
      productName: "百乐洋凤梨汁",
      price: 15.9,
      positiveRate: "95.1%",
      totalSales: "100万+",
      promoterCount: "1万+",
      orderingCreators30d: "2,173",
      conversionRate: "20%~25%",
      sales30d: "21.58万",
      trend: "上升",
      topLinksAreMerchant: true,
      liveLedHint: true,
      topSellerSummary: "官方旗舰店直属号，关联直播，本店销量5万+",
      newbieCanSell: false,
      bigCreatorCarrying: false,
      productVisual: "黄色凤梨汁十盒装",
    }));
    assert.equal(parsed.totalSales, 1000000);
    assert.equal(parsed.promoterCount, 10000);
    assert.equal(parsed.promoterCountOpen, true);
    assert.equal(parsed.orderingCreators30d, 2173);
    assert.equal(parsed.sales30d, 215800);
    assert.equal(parsed.conversionRate, 20);
    assert.equal(parsed.conversionText, "20%~25%");
    assert.equal(parsed.todaySales, null);
    assert.equal(parsed.sales7d, null);
    assert.equal(parsed.listingAgeDays, null);
    assert.equal(parsed.videoShare, null);
    assert.deepEqual(listMissing(parsed, "饮品"), []);

    const scored = scorePick({ facts: parsed, judge: judge() });
    assert.equal(scored.verdict, "不建议带");
    assert.equal(scored.rules.find((item) => item.id === "promoters").hardFail, true);
    assert.equal(scored.rules.find((item) => item.id === "channel").hardFail, true);
    assert.equal(scored.rules.find((item) => item.id === "conversion").status, "通过");
    assert.match(scored.rules.find((item) => item.id === "conversion").detail, /20%~25%/);
    assert.equal(scored.rules.find((item) => item.id === "per-capita").hardFail, false);
    assert.equal(scored.rules.find((item) => item.id === "stale").status, "通过");
    assert.equal(scored.rules.find((item) => item.id === "weird").status, "通过");

    let calls = 0;
    const result = await evaluateProductPick({
      images: [JPEG, JPEG, JPEG],
      niche: "饮品",
      today: "2026-12-14",
      complete: async () => {
        calls += 1;
        if (calls === 1) return JSON.stringify(parsed);
        return JSON.stringify(judge());
      },
    });
    assert.equal(calls, 2);
    assert.equal(result.status, "scored");
    assert.equal(result.verdict, "不建议带");
    const html = renderPickHtml(result);
    assert.match(html, /下一个怎么筛/);
    assert.match(html, /5000/);
    assert.match(html, /旗舰店、专营店、直属号/);
  });

  it("达人列表按页面上的等级、视频和橱窗来认", () => {
    const parsed = parseExtractedFacts(JSON.stringify({
      productName: "厚椰乳",
      price: 19.9,
      positiveRate: "96%",
      totalSales: "8万",
      promoterCount: "800",
      orderingCreators30d: "104个达人带过",
      conversionRate: "12%",
      sales30d: "5000",
      trend: "上升",
      topLinksAreMerchant: false,
      liveLedHint: true,
      topSellerSummary: "三夫食品专营店 LV2 关联视频1·橱窗1 本店销量1千+；清阳麻麻打酱油 LV1 关联视频16·图文1 100+",
      sellerLevels: ["LV2", "LV1", "LV1", "LV1"],
      newbieCanSell: false,
      bigCreatorCarrying: true,
      productCount: 1,
    }));
    assert.equal(parsed.orderingCreators30d, 104);
    assert.equal(parsed.newbieCanSell, true);
    assert.deepEqual(parsed.sellerLevels, ["LV2", "LV1"]);
    assert.equal(parsed.liveLedHint, false);
    assert.equal(parsed.bigCreatorCarrying, false);
    assert.equal(parsed.topLinksAreMerchant, true);
    assert.equal(parseExtractedFacts(JSON.stringify({ totalSales: "1千+" })).totalSales, 1000);

    const creatorsOnly = parseExtractedFacts(JSON.stringify({
      topLinksAreMerchant: true,
      liveLedHint: true,
      topSellerSummary: "清阳麻麻打酱油 LV1 关联视频16·图文1 100+；涓涓爱生活 LV1 关联视频1·橱窗1 100+",
      sellerLevels: ["LV1"],
      newbieCanSell: false,
      bigCreatorCarrying: true,
    }));
    assert.equal(creatorsOnly.newbieCanSell, true);
    assert.equal(creatorsOnly.liveLedHint, false);
    assert.equal(creatorsOnly.topLinksAreMerchant, false);
    assert.equal(creatorsOnly.bigCreatorCarrying, false);
    const scored = scorePick({
      facts: facts({
        ...creatorsOnly,
        videoShare: null,
        liveShare: null,
        merchantShare: null,
        creatorShare: null,
        todaySales: null,
      }),
      judge: judge(),
    });
    assert.equal(scored.rules.find((item) => item.id === "newbie").status, "通过");
    assert.match(scored.rules.find((item) => item.id === "newbie").detail, /LV1/);
    assert.equal(scored.rules.find((item) => item.id === "channel").hardFail, false);

    const highOnly = parseExtractedFacts(JSON.stringify({
      sellerLevels: ["LV3", "LV4"],
      newbieCanSell: true,
      topSellerSummary: "某账号 LV3 关联视频 5万+",
    }));
    assert.equal(highOnly.newbieCanSell, false);
    assert.equal(scorePick({ facts: facts(highOnly), judge: judge() }).rules.find((item) => item.id === "newbie").status, "不通过");
  });

  it("只按勾选的标准打分，没勾的硬否决不生效", async () => {
    const scored = scorePick({
      facts: facts({ promoterCount: 8000, conversionRate: 4 }),
      judge: judge(),
      criteria: ["conversion", "positive"],
    });
    assert.deepEqual(scored.criteria, ["conversion", "positive"]);
    assert.equal(scored.maxScore, 14);
    assert.equal(scored.score, 6);
    assert.equal(scored.verdict, "不建议带");
    assert.deepEqual(
      scored.rules.map((item) => item.id),
      ["positive", "conversion"]
    );
    assert.equal(scored.rules.find((item) => item.id === "promoters"), undefined);

    const onlyPositive = scorePick({
      facts: facts({ promoterCount: 8000, trend: "down" }),
      judge: judge({ fit: "unnatural" }),
      criteria: ["positive"],
    });
    assert.equal(onlyPositive.score, 6);
    assert.equal(onlyPositive.maxScore, 6);
    assert.equal(onlyPositive.verdict, "可以带");
    assert.match(onlyPositive.verdictDetail, /没选的标准/);

    const missing = listMissing(
      facts({ positiveRate: null, conversionRate: null, trend: null, price: null }),
      "",
      ["positive"]
    );
    assert.deepEqual(missing, ["好评率"]);

    let calls = 0;
    const result = await evaluateProductPick({
      images: [JPEG],
      niche: "",
      criteria: ["conversion"],
      today: "2026-12-14",
      complete: async () => {
        calls += 1;
        return JSON.stringify(facts({ positiveRate: null, price: null, trend: null }));
      },
    });
    assert.equal(calls, 1);
    assert.equal(result.status, "scored");
    assert.equal(result.score, 8);
    assert.equal(result.maxScore, 8);
    assert.equal(result.verdict, "可以带");
    const html = renderPickHtml(result);
    assert.match(html, /8/);
    assert.doesNotMatch(html, /别贪多/);
    assert.match(renderCriteriaFields(["conversion"]), /value="conversion" checked/);
    assert.doesNotMatch(renderCriteriaFields(["conversion"]), /value="positive" checked/);
    assert.throws(() => normalizePickCriteria([]), /至少选一条/);
    assert.throws(() => normalizePickCriteria(["不存在"]), /至少选一条/);
  });

  it("没有图或图太多会停在输入", async () => {
    await assert.rejects(
      () => evaluateProductPick({ images: [], niche: "居家", complete: async () => "{}" }),
      /至少一张/
    );
    await assert.rejects(
      () =>
        evaluateProductPick({
          images: Array.from({ length: 7 }, () => JPEG),
          niche: "居家",
          complete: async () => "{}",
        }),
      /最多 6/
    );
  });
});

describe("criteriaSelectionLabel", () => {
  it("默认全选、部分选、空选文案正确", () => {
    assert.equal(criteriaSelectionLabel(undefined), "已全选 " + PICK_CRITERIA.length + " 项");
    assert.equal(criteriaSelectionLabel(PICK_CRITERIA.map((item) => item.id)), "已全选 " + PICK_CRITERIA.length + " 项");
    assert.equal(criteriaSelectionLabel(["conversion"]), "已选 1/" + PICK_CRITERIA.length);
    assert.equal(criteriaSelectionLabel(["conversion", "positive"]), "已选 2/" + PICK_CRITERIA.length);
    assert.equal(criteriaSelectionLabel([]), "未选任何项");
    assert.equal(criteriaSelectionLabel(["conversion", "conversion", "不存在"]), "已选 1/" + PICK_CRITERIA.length);
  });
});

