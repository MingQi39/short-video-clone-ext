/**
 * 选品：先从截图读出事实，缺了就停；齐了再按笔记里的每一条打分。
 * 数字门槛在这里算，不交给模型改口。
 */

const IMAGE_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i;
const MAX_IMAGES = 6;

const REQUIRED_FACTS = [
  ["productName", "商品名称"],
  ["price", "价格"],
  ["positiveRate", "好评率"],
  ["totalSales", "总销量"],
  ["promoterCount", "带货人数"],
  ["conversionRate", "转化率"],
  ["todaySales", "当天销量"],
  ["sales7d", "近7天销量"],
  ["sales30d", "近30天销量"],
  ["listingAgeDays", "商品已存在多久（要能看出上架天数）"],
  ["trend", "带货曲线是上升、持平还是下滑"],
  ["videoShare", "视频出单占比"],
  ["liveShare", "直播出单占比"],
  ["merchantShare", "商家自营出单占比"],
  ["creatorShare", "达人卖货占比"],
  ["topLinksAreMerchant", "前几个出单链接是不是商家自己的号"],
  ["newbieCanSell", "低等级达人（V0、V1）有没有卖出不错的单"],
  ["bigCreatorCarrying", "有没有大达人在带"],
  ["topVideoSummary", "高销量视频在讲什么"],
  ["productVisual", "这个品长什么样、在什么场景里用"],
];

export function normalizePickImages(images) {
  const list = (Array.isArray(images) ? images : []).map((item) => String(item || "").trim()).filter(Boolean);
  if (!list.length) failInput("请上传至少一张截图");
  if (list.length > MAX_IMAGES) failInput(`一次最多 ${MAX_IMAGES} 张图`);
  for (const url of list) {
    if (!IMAGE_RE.test(url)) failInput("图片格式需要是 jpg、png 或 webp");
    if (url.length > 4_000_000) failInput("有一张图太大了，请换一张清晰但小一点的截图");
  }
  return list;
}

function failInput(message) {
  const error = new Error(message);
  error.code = "BAD_INPUT";
  throw error;
}

export function buildExtractMessages(images) {
  return [
    {
      role: "system",
      content:
        "你只负责从选品截图里抄数据。看不清的字段填 null，禁止估算，禁止用常识补数字。只输出 JSON，不要 markdown。",
    },
    visionUser(EXTRACT_PROMPT, images),
  ];
}

export function buildJudgeMessages({ images, facts, niche, today }) {
  return [
    {
      role: "system",
      content:
        "你只判断内容能不能接住这个品。数字已经定了，不要改销量、好评率、人数、转化率、占比。只输出 JSON，不要 markdown。",
    },
    visionUser(buildJudgePrompt({ facts, niche, today }), images),
  ];
}

const EXTRACT_PROMPT = `这几张图是同一个商品的选品截图（数据页、渠道、达人、视频可能拆在不同张上）。把看得到的信息合成一份 JSON。

规则：
- 看不清、图里没有，就写 null。不要猜。
- 百分数用 0 到 100 的数字：96.2% 写成 96.2，4.8% 写成 4.8，不要写成 0.048。
- 销量、人数写成数字：1.2万 写成 12000。
- 商品卡、店铺自己卖，算商家自营占比。达人短视频算视频占比，达人直播算直播占比。
- 达人卖货占比是达人出的单占总出单的比例。页面如果只给了视频/直播/商品卡，达人占比就填视频加直播。
- 前几个出单链接主体是商家号，topLinksAreMerchant 填 true；主体是达人填 false。
- 上架天数写成数字。三个月写成 90，一年写成 365。
- 带货曲线只允许 up（还在往上）、flat（走平）、down（已经往下）。
- 低等级达人指出单的人里有没有 V0、V1 这种号，而且单量还不差。有就是 true。
- 若这几张图明显是两个以上不同的商品，productCount 写实际个数，其他字段可 null。

JSON 形状：
{
  "productCount": 1,
  "productName": null,
  "price": null,
  "priceText": null,
  "positiveRate": null,
  "totalSales": null,
  "promoterCount": null,
  "conversionRate": null,
  "todaySales": null,
  "sales7d": null,
  "sales30d": null,
  "listingAgeDays": null,
  "listingAgeText": null,
  "trend": null,
  "videoShare": null,
  "liveShare": null,
  "merchantShare": null,
  "creatorShare": null,
  "topLinksAreMerchant": null,
  "newbieCanSell": null,
  "bigCreatorCarrying": null,
  "topVideoSummary": null,
  "productVisual": null,
  "categoryGuess": null
}`;

function buildJudgePrompt({ facts, niche, today }) {
  return `今天是 ${today}。我的赛道是：${niche}。
下面这份是从图里读出来的事实，数字以它为准：
${JSON.stringify(facts)}

只回答这些内容问题，看图，也看上面的事实：
- nicheFit：这个品跟我的赛道 match（就是这一类）、adjacent（挨着、能硬塞）、off（完全另一摊）
- hook3s：能不能在 3 秒里做出视觉冲突或情绪钩子
- angles：至少写得出的场景化、情绪化讲法，字符串数组
- fit：放进我现在的内容里 natural（自然）还是 unnatural（别扭，该放弃）
- weirdVideo：高销量视频是不是稀奇古怪、和正常使用对不上
- seasonal：in（正当时令）、off（应季品但现在反季）、na（这个品不靠季节）
- uncommonUseful：是不是生活里少见、但演示起来确实好用

只输出 JSON。示例只说明字段名，不要照抄里面的词：
{
  "nicheFit": "match、adjacent、off 三选一",
  "nicheReason": "",
  "hook3s": false,
  "hookText": "",
  "angles": [],
  "fit": "natural 或 unnatural",
  "fitReason": "",
  "weirdVideo": false,
  "weirdReason": "",
  "seasonal": "in、off、na 三选一",
  "seasonalReason": "",
  "uncommonUseful": false,
  "uncommonReason": ""
}`;
}

function visionUser(text, images) {
  const content = [{ type: "text", text }];
  for (const url of images) {
    content.push({ type: "image_url", image_url: { url } });
  }
  return { role: "user", content };
}

export async function evaluateProductPick({ images, niche, today, complete }) {
  const urls = normalizePickImages(images);
  const day = String(today || "").trim() || new Date().toISOString().slice(0, 10);
  const track = String(niche || "").trim();
  const extractedRaw = await complete(buildExtractMessages(urls));
  const facts = parseExtractedFacts(extractedRaw);
  if (!facts) throw new Error("没认出图里的数据，请重试");

  if (facts.productCount > 1) {
    return {
      status: "incomplete",
      missing: ["这几张图不是同一个品，请一次只传一个品的截图"],
      seen: summarizeSeen(facts),
      productName: facts.productName || "",
    };
  }

  const missing = listMissing(facts, track);
  if (missing.length) {
    return {
      status: "incomplete",
      missing,
      seen: summarizeSeen(facts),
      productName: facts.productName || "",
    };
  }

  const judgedRaw = await complete(
    buildJudgeMessages({ images: urls, facts, niche: track, today: day })
  );
  const judge = parsePickJudge(judgedRaw);
  if (!judge) throw new Error("内容判断没写全，请重试");
  const scored = scorePick({ facts, judge });
  return {
    status: "scored",
    ...scored,
    seen: summarizeSeen(facts),
  };
}

export function listMissing(facts, niche) {
  const missing = [];
  if (!String(niche || "").trim()) {
    missing.push("你的赛道（先写你平时拍什么，不然没法判断这个品你接不接得住）");
  }
  for (const [key, label] of REQUIRED_FACTS) {
    if (key === "price") {
      if (facts.price == null && !String(facts.priceText || "").trim()) missing.push(label);
      continue;
    }
    const value = facts[key];
    if (value == null) missing.push(label);
    else if (typeof value === "string" && !value.trim()) missing.push(label);
  }
  return missing;
}

export function parseExtractedFacts(raw) {
  const data = parseJson(raw);
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const src = data.facts && typeof data.facts === "object" ? data.facts : data;
  const listingAgeDays = parseDays(src.listingAgeDays) ?? parseDays(src.listingAgeText);
  const price = readCount(src.price);
  const promoters = readCount(src.promoterCount);
  return {
    productCount: parseProductCount(src.productCount),
    productName: cleanText(src.productName),
    price: price.value,
    priceText: cleanText(src.priceText) || (price.value == null ? "" : String(price.value)),
    positiveRate: parseRate(src.positiveRate),
    totalSales: readCount(src.totalSales).value,
    promoterCount: promoters.value,
    promoterCountOpen: promoters.open,
    conversionRate: parseRate(src.conversionRate),
    todaySales: readCount(src.todaySales).value,
    sales7d: readCount(src.sales7d).value,
    sales30d: readCount(src.sales30d).value,
    listingAgeDays,
    listingAgeText: cleanText(src.listingAgeText),
    trend: parseTrend(src.trend),
    videoShare: parseRate(src.videoShare),
    liveShare: parseRate(src.liveShare),
    merchantShare: parseRate(src.merchantShare),
    creatorShare: parseRate(src.creatorShare),
    topLinksAreMerchant: parseMerchantLinks(src.topLinksAreMerchant),
    newbieCanSell: parseYesNo(src.newbieCanSell),
    bigCreatorCarrying: parseYesNo(src.bigCreatorCarrying),
    topVideoSummary: cleanText(src.topVideoSummary),
    productVisual: cleanText(src.productVisual),
    categoryGuess: cleanText(src.categoryGuess),
  };
}

export function parsePickJudge(raw) {
  const data = parseJson(raw);
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const nicheFit = parseNicheFit(data.nicheFit);
  const fit = parseFit(data.fit);
  const seasonal = parseSeasonal(data.seasonal);
  const hook3s = parseYesNo(data.hook3s);
  const weirdVideo = parseYesNo(data.weirdVideo);
  const uncommonUseful = parseYesNo(data.uncommonUseful);
  const angles = parseAngles(data.angles);
  if (!nicheFit || !fit || !seasonal || hook3s == null || weirdVideo == null || uncommonUseful == null) {
    return null;
  }
  return {
    nicheFit,
    nicheReason: cleanText(data.nicheReason),
    hook3s,
    hookText: cleanText(data.hookText),
    angles,
    fit,
    fitReason: cleanText(data.fitReason),
    weirdVideo,
    weirdReason: cleanText(data.weirdReason),
    seasonal,
    seasonalReason: cleanText(data.seasonalReason),
    uncommonUseful,
    uncommonReason: cleanText(data.uncommonReason),
  };
}

export function scorePick({ facts, judge }) {
  const rules = [
    scoreNiche(judge),
    scoreHook(judge),
    scoreAngles(judge),
    scoreFit(judge),
    scoreTrend(facts),
    scorePositive(facts),
    scoreTotalSales(facts),
    scorePromoters(facts),
    scoreConversion(facts),
    scoreChannel(facts),
    scorePerCapita(facts),
    scoreNewbie(facts),
    scoreBigCreator(facts),
    scoreSeasonal(judge),
    scoreStale(facts),
    scoreWeird(judge),
    scoreQuantityReminder(),
    ...scoreSourceReminders(judge),
  ];
  const score = rules.reduce((sum, rule) => sum + rule.score, 0);
  const failed = rules.filter((rule) => rule.status === "不通过");
  const hard = failed.filter((rule) => rule.hardFail);
  let verdict = "可以带";
  let verdictDetail = "每条该打分的规则都过了。前期把这个品拍透，别马上再铺下一个。";
  if (hard.length) {
    verdict = "不建议带";
    verdictDetail = `这些条按你的笔记要放弃：${hard.map((rule) => rule.title).join("、")}。`;
  } else if (failed.length) {
    verdict = "先别急着拍";
    verdictDetail = `还没到写明放弃的程度，但这几条没过：${failed.map((rule) => rule.title).join("、")}。`;
  }
  return {
    productName: facts.productName || "",
    score,
    verdict,
    verdictDetail,
    rules,
  };
}

function scoreNiche(judge) {
  const table = {
    match: [6, "通过", false],
    adjacent: [3, "不通过", false],
    off: [0, "不通过", false],
  };
  const [score, status] = table[judge.nicheFit];
  return rule({
    id: "niche",
    gate: "第一关",
    title: "先定在你的赛道里",
    max: 6,
    score,
    status,
    detail: judge.nicheReason || (judge.nicheFit === "match" ? "这个品就在你现在的赛道里。" : "它和你现在拍的不是一摊。先把品类定住，再在里面挑。"),
  });
}

function scoreHook(judge) {
  return rule({
    id: "hook",
    gate: "第二关",
    title: "3秒里有钩子",
    max: 6,
    score: judge.hook3s ? 6 : 0,
    status: judge.hook3s ? "通过" : "不通过",
    detail: judge.hookText || (judge.hook3s ? "开场能做出视觉冲突或情绪钩子。" : "3 秒内做不出视觉冲突，也没有情绪钩子。"),
  });
}

function scoreAngles(judge) {
  const angles = judge.angles.filter(Boolean);
  const ok = angles.length >= 3;
  return rule({
    id: "angles",
    gate: "第二关",
    title: "至少 3 个故事角度",
    max: 6,
    score: ok ? 6 : 0,
    status: ok ? "通过" : "不通过",
    detail: ok
      ? `可以讲的角度：${angles.join("；")}。`
      : `现在只够 ${angles.length} 个角度${angles.length ? `（${angles.join("；")}）` : ""}。笔记要至少 3 个能场景化、带情绪的讲法。`,
  });
}

function scoreFit(judge) {
  const ok = judge.fit === "natural";
  return rule({
    id: "fit",
    gate: "第二关",
    title: "人群、货、内容放一起自然",
    max: 10,
    score: ok ? 10 : 0,
    status: ok ? "通过" : "不通过",
    hardFail: !ok,
    detail: judge.fitReason || (ok ? "放进你现在的内容里不别扭。" : "放进你现在的内容里不自然。笔记里这条是放弃。"),
  });
}

function scoreTrend(facts) {
  if (facts.trend === "up") {
    return rule({
      id: "trend",
      gate: "第三关",
      title: "带货曲线向上",
      max: 8,
      score: 8,
      status: "通过",
      detail: "销量曲线还在往上，按笔记这是该看的潜力，不是已经凉了的热度。",
    });
  }
  if (facts.trend === "flat") {
    return rule({
      id: "trend",
      gate: "第三关",
      title: "带货曲线向上",
      max: 8,
      score: 4,
      status: "不通过",
      detail: "曲线走平了。笔记要的是还在往上的，走平先别当潜力品。",
    });
  }
  return rule({
    id: "trend",
    gate: "第三关",
    title: "带货曲线向上",
    max: 8,
    score: 0,
    status: "不通过",
    hardFail: true,
    detail: "热度已经在往下。笔记写了这种要避开。",
  });
}

function scorePositive(facts) {
  const ok = facts.positiveRate >= 90;
  return rule({
    id: "positive",
    gate: "第三关",
    title: "好评率不低于 90%",
    max: 6,
    score: ok ? 6 : 0,
    status: ok ? "通过" : "不通过",
    detail: ok
      ? `好评率 ${formatRate(facts.positiveRate)}，过了 90% 这道线。`
      : `好评率 ${formatRate(facts.positiveRate)}，低于 90%。笔记说这种尽量不要；真想拍，先去看评价里的好评和差评。`,
  });
}

function scoreTotalSales(facts) {
  const ok = facts.totalSales < 100000;
  return rule({
    id: "sales",
    gate: "第三关",
    title: "总销量还没爆透",
    max: 6,
    score: ok ? 6 : 0,
    status: ok ? "通过" : "不通过",
    detail: ok
      ? `总销量 ${formatCount(facts.totalSales)}，还不到 10 万。`
      : `总销量 ${formatCount(facts.totalSales)}，已经到了 10 万以上。笔记说这种更容易把新人变成免费种草。`,
  });
}

function scorePromoters(facts) {
  const overLine = facts.promoterCount > 5000 || (facts.promoterCountOpen && facts.promoterCount >= 5000);
  const ok = !overLine;
  return rule({
    id: "promoters",
    gate: "第三关",
    title: "带货人数不超过 5000",
    max: 8,
    score: ok ? 8 : 0,
    status: ok ? "通过" : "不通过",
    hardFail: !ok,
    detail: ok
      ? `带货人数 ${formatCount(facts.promoterCount)}，没过 5000。`
      : `带货人数 ${formatCount(facts.promoterCount)}${facts.promoterCountOpen ? "以上" : ""}，超过 5000。笔记写了这种放弃。`,
  });
}

function scoreConversion(facts) {
  const ok = facts.conversionRate >= 5;
  return rule({
    id: "conversion",
    gate: "第三关",
    title: "转化率不低于 5%",
    max: 8,
    score: ok ? 8 : 0,
    status: ok ? "通过" : "不通过",
    hardFail: !ok,
    detail: ok
      ? `转化率 ${formatRate(facts.conversionRate)}。笔记说越高越好，5% 是放弃线。`
      : `转化率 ${formatRate(facts.conversionRate)}，低于 5%。笔记写了这种放弃。`,
  });
}

function scoreChannel(facts) {
  const video = facts.videoShare;
  const live = facts.liveShare;
  const merchant = facts.merchantShare;
  const shares = `视频 ${formatRate(video)}，直播 ${formatRate(live)}，商家 ${formatRate(merchant)}，达人占比 ${formatRate(facts.creatorShare)}`;
  if (facts.topLinksAreMerchant) {
    return channelRule(0, true, `前几个出单链接是商家自己的号。${shares}。这是品牌自己的盘子，笔记写了直接放弃。`);
  }
  if (merchant > video && merchant >= live) {
    return channelRule(0, true, `商家自营是主渠道（${shares}）。笔记说商家主卖别选。`);
  }
  if (live > video && live >= merchant) {
    return channelRule(0, true, `直播是主渠道（${shares}）。笔记说直播为主的别选。`);
  }
  if (!(video > live && video > merchant)) {
    return channelRule(0, true, `视频没有明显高于直播和商家（${shares}）。笔记要求一定是视频出单为主。`);
  }
  const creatorOk = facts.creatorShare >= 70;
  return channelRule(
    creatorOk ? 10 : 5,
    false,
    creatorOk
      ? `视频为主，达人卖货占 ${formatRate(facts.creatorShare)}，前几个链接也不是商家号。`
      : `视频是主渠道，但达人卖货只占 ${formatRate(facts.creatorShare)}，还没到笔记说的 70% 以上。`,
    creatorOk ? "通过" : "不通过"
  );
}

function channelRule(score, hardFail, detail, status = "不通过") {
  return rule({
    id: "channel",
    gate: "第三关",
    title: "视频出单，而且主要靠达人",
    max: 10,
    score,
    status,
    hardFail,
    detail,
  });
}

function scorePerCapita(facts) {
  if (!(facts.promoterCount > 0)) {
    return rule({
      id: "per-capita",
      gate: "第三关",
      title: "人均单量够高",
      max: 8,
      score: 0,
      status: "不通过",
      detail: "带货人数是 0，当天销量除不开，人均单量算不出来。",
    });
  }
  const ratio = facts.todaySales / facts.promoterCount;
  const line = `当天 ${formatCount(facts.todaySales)} 单，${formatCount(facts.promoterCount)} 个人在带，人均 ${formatRatio(ratio)} 单。`;
  if (ratio <= 2) {
    return rule({
      id: "per-capita",
      gate: "第三关",
      title: "人均单量够高",
      max: 8,
      score: 0,
      status: "不通过",
      hardFail: true,
      detail: `${line}笔记举例大约 2 单就放弃、大约 100 单能打。这个数已经落到放弃那一档。`,
    });
  }
  const score = ratio >= 100 ? 8 : Math.max(1, Math.round(((ratio - 2) / 98) * 8));
  return rule({
    id: "per-capita",
    gate: "第三关",
    title: "人均单量够高",
    max: 8,
    score,
    status: "通过",
    detail: `${line}笔记说数字是举例，逻辑是越高越好。超过 2 单这条算过，满分对齐大约 100 单的例子。`,
  });
}

function scoreNewbie(facts) {
  const ok = facts.newbieCanSell === true;
  return rule({
    id: "newbie",
    gate: "第三关",
    title: "新手也能打",
    max: 4,
    score: ok ? 4 : 0,
    status: ok ? "通过" : "不通过",
    detail: ok
      ? "V0、V1 这种低等级达人也能卖出不错的单，对新手友好。"
      : "低等级达人没有卖出像样的单。笔记没说因此放弃，但这品对新手不友好。",
  });
}

function scoreBigCreator(facts) {
  const riding = facts.bigCreatorCarrying === true;
  return rule({
    id: "big-creator",
    gate: "第三关",
    title: "大达人在带，可以搭",
    max: 4,
    score: 4,
    status: "通过",
    detail: riding
      ? "有大达人在带。笔记的看法是这种可以跟，而且该跟，新品也常常先到他们手里。"
      : "没有大达人在带。笔记说的是「在带就可以跟」，没有大达人本身不放弃。",
  });
}

function scoreSeasonal(judge) {
  if (judge.seasonal === "in") {
    return rule({
      id: "seasonal",
      gate: "第三关",
      title: "应季还会再来",
      max: 4,
      score: 4,
      status: "通过",
      detail: judge.seasonalReason || "正当时令。往年这个季节爆过的，降温或换季还会再来。",
    });
  }
  if (judge.seasonal === "na") {
    return rule({
      id: "seasonal",
      gate: "第三关",
      title: "应季还会再来",
      max: 4,
      score: 4,
      status: "通过",
      detail: judge.seasonalReason || "这个品不靠季节，这条不扣分。",
    });
  }
  return rule({
    id: "seasonal",
    gate: "第三关",
    title: "应季还会再来",
    max: 4,
    score: 0,
    status: "不通过",
    detail: judge.seasonalReason || "它是应季品，但现在不是当季。",
  });
}

function scoreStale(facts) {
  const old = facts.listingAgeDays >= 60;
  const quiet = facts.sales7d <= 50 && facts.sales30d <= 300;
  const dead = old && quiet;
  return rule({
    id: "stale",
    gate: "避坑",
    title: "不是老品还卖不动",
    max: 3,
    score: dead ? 0 : 3,
    status: dead ? "不通过" : "通过",
    hardFail: dead,
    detail: dead
      ? `上架 ${facts.listingAgeDays} 天，近 7 天 ${formatCount(facts.sales7d)} 单，近 30 天 ${formatCount(facts.sales30d)} 单。笔记说存在很久、近期却卖不动的放弃。这里把「满 60 天，而且 7 天不超过 50、30 天不超过 300」当成卖不动。`
      : `上架 ${facts.listingAgeDays} 天，近 7 天 ${formatCount(facts.sales7d)} 单，近 30 天 ${formatCount(facts.sales30d)} 单。没有同时踩中「老品 + 近期销量很低」。`,
  });
}

function scoreWeird(judge) {
  const weird = judge.weirdVideo === true;
  return rule({
    id: "weird",
    gate: "避坑",
    title: "高销量视频讲的是正经用法",
    max: 3,
    score: weird ? 0 : 3,
    status: weird ? "不通过" : "通过",
    hardFail: weird,
    detail: judge.weirdReason || (weird ? "高销量视频稀奇古怪，和正常使用对不上。笔记说这种不做。" : "高销量视频讲的是正常使用，不是歪门邪道。"),
  });
}

function scoreQuantityReminder() {
  return rule({
    id: "quantity",
    gate: "第四关",
    title: "别贪多",
    max: 0,
    score: 0,
    status: "提醒",
    detail: "这条不给单个品打分。前期只留 2 到 5 个品，每个反复拍 10 条以上。没看懂规则就拍，拍一千条也没用。",
  });
}

function scoreSourceReminders(judge) {
  const uncommon = judge.uncommonUseful
    ? judge.uncommonReason || "这个品少见，演示起来有用，短视频吃这一套。"
    : judge.uncommonReason || "它不算「少见但意外好用」。这条是找品方向，不是这种也不否决眼前这个品。";
  return [
    ["demand", "从你自己的近况找", "季节、节气、节假日、开学、旅行、换季、寒潮、回南天，都是选品信号。这条不给单个品打分。"],
    ["cross-platform", "跨平台看要链接的", "别的平台好物帖下面要链接多，说明有人想买。这条不给单个品打分。"],
    ["uncommon", "少见但意外好用", uncommon],
    ["other-shops", "看别的电商在爆什么", "别的平台正在爆、又适合短视频演示的，可以搬过来拍。这条不给单个品打分。"],
    ["merchant-new", "商家新品先拿", "商家愿意第一时间给你的新品，是别人没有的先发。截图看不出有没有这层关系，所以不否决。"],
    ["tools", "蝉妈妈、飞瓜只用来核对", "工具帮忙找数，不代替上面这些规则。"],
  ].map(([id, title, detail]) =>
    rule({ id, gate: "第五关", title, max: 0, score: 0, status: "提醒", detail })
  );
}

function rule(item) {
  return {
    id: item.id,
    gate: item.gate,
    title: item.title,
    max: item.max,
    score: item.score,
    status: item.status,
    hardFail: Boolean(item.hardFail),
    detail: item.detail,
  };
}

export function summarizeSeen(facts) {
  if (!facts) return [];
  const rows = [];
  const put = (label, value) => {
    if (value == null || value === "") return;
    rows.push({ label, value: String(value) });
  };
  put("商品", facts.productName);
  put("价格", facts.price != null ? formatCount(facts.price) : facts.priceText);
  put("好评率", facts.positiveRate == null ? "" : formatRate(facts.positiveRate));
  put("总销量", facts.totalSales == null ? "" : formatCount(facts.totalSales));
  put(
    "带货人数",
    facts.promoterCount == null ? "" : `${formatCount(facts.promoterCount)}${facts.promoterCountOpen ? "以上" : ""}`
  );
  put("转化率", facts.conversionRate == null ? "" : formatRate(facts.conversionRate));
  put("当天销量", facts.todaySales == null ? "" : formatCount(facts.todaySales));
  put("近7天", facts.sales7d == null ? "" : formatCount(facts.sales7d));
  put("近30天", facts.sales30d == null ? "" : formatCount(facts.sales30d));
  put("上架", facts.listingAgeDays == null ? facts.listingAgeText : `${facts.listingAgeDays} 天${facts.listingAgeText ? `（${facts.listingAgeText}）` : ""}`);
  put("曲线", facts.trend === "up" ? "上升" : facts.trend === "flat" ? "持平" : facts.trend === "down" ? "下滑" : "");
  put("视频占比", facts.videoShare == null ? "" : formatRate(facts.videoShare));
  put("直播占比", facts.liveShare == null ? "" : formatRate(facts.liveShare));
  put("商家占比", facts.merchantShare == null ? "" : formatRate(facts.merchantShare));
  put("达人占比", facts.creatorShare == null ? "" : formatRate(facts.creatorShare));
  put("前几个链接是商家号", facts.topLinksAreMerchant == null ? "" : facts.topLinksAreMerchant ? "是" : "否");
  put("新手能出单", facts.newbieCanSell == null ? "" : facts.newbieCanSell ? "是" : "否");
  put("大达人在带", facts.bigCreatorCarrying == null ? "" : facts.bigCreatorCarrying ? "是" : "否");
  put("高销量视频", facts.topVideoSummary);
  put("外观和场景", facts.productVisual);
  return rows;
}

export function renderPickHtml(result) {
  if (!result || result.status === "incomplete") {
    const missing = (result?.missing || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
    const seen = renderSeen(result?.seen);
    const name = result?.productName ? `<p class="pick-name">${escapeHtml(result.productName)}</p>` : "";
    return `<section class="pick-result">
      <p class="pick-verdict is-wait">信息不够，先不打分</p>
      ${name}
      <p class="pick-lead">缺了下面任何一项，就不会按规则往下判。</p>
      <ul class="pick-missing">${missing}</ul>
      ${seen}
    </section>`;
  }
  const verdictClass = result.verdict === "可以带" ? "is-go" : result.verdict === "不建议带" ? "is-no" : "is-wait";
  const groups = groupRules(result.rules || []);
  const body = groups
    .map((group) => {
      const items = group.rules
        .map((item) => {
          const klass = item.status === "通过" ? "is-pass" : item.status === "提醒" ? "is-note" : "is-fail";
          const points = item.max > 0 ? `${item.score}/${item.max}` : "不计分";
          return `<article class="pick-rule ${klass}">
            <header><span>${escapeHtml(item.title)}</span><b>${points}</b></header>
            <p><em>${escapeHtml(item.status)}</em> ${escapeHtml(item.detail)}</p>
          </article>`;
        })
        .join("");
      return `<section class="pick-gate"><h3>${escapeHtml(group.gate)}</h3>${items}</section>`;
    })
    .join("");
  return `<section class="pick-result">
    <p class="pick-verdict ${verdictClass}">${escapeHtml(result.verdict)}</p>
    <p class="pick-score"><strong>${Number(result.score) || 0}</strong><span>分</span></p>
    <p class="pick-name">${escapeHtml(result.productName || "未命名商品")}</p>
    <p class="pick-lead">${escapeHtml(result.verdictDetail || "")}</p>
    ${body}
    ${renderSeen(result.seen)}
  </section>`;
}

function renderSeen(seen) {
  const rows = Array.isArray(seen) ? seen : [];
  if (!rows.length) return `<h3 class="pick-seen-title">图里已经读到的</h3><p class="pick-lead">这几张图里没有读到可用的数据。</p>`;
  const body = rows
    .map((row) => `<div><dt>${escapeHtml(row.label)}</dt><dd>${escapeHtml(row.value)}</dd></div>`)
    .join("");
  return `<h3 class="pick-seen-title">图里已经读到的</h3><dl class="pick-seen">${body}</dl>`;
}

function groupRules(rules) {
  const groups = [];
  for (const item of rules) {
    const last = groups[groups.length - 1];
    if (!last || last.gate !== item.gate) groups.push({ gate: item.gate, rules: [item] });
    else last.rules.push(item);
  }
  return groups;
}

function parseJson(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  let jsonText = text;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) jsonText = fence[1].trim();
  else {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) jsonText = text.slice(start, end + 1);
  }
  try {
    return JSON.parse(jsonText);
  } catch {
    return null;
  }
}

function readCount(value) {
  if (typeof value === "number" && Number.isFinite(value)) return { value, open: false };
  let text = String(value ?? "").trim();
  if (!text || /未知|看不清|没有|未显示|null/i.test(text)) return { value: null, open: false };
  let open = false;
  if (text.endsWith("+") || text.endsWith("＋")) {
    open = true;
    text = text.slice(0, -1).trim();
  }
  text = text.replace(/[,，\s]/g, "");
  let mult = 1;
  if (/(?:万|w)$/i.test(text)) {
    mult = 10000;
    text = text.replace(/(?:万|w)$/i, "");
  } else if (/亿$/.test(text)) {
    mult = 100000000;
    text = text.replace(/亿$/, "");
  }
  const n = Number(text);
  if (!Number.isFinite(n)) return { value: null, open: false };
  return { value: n * mult, open };
}

function parseRate(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = String(value ?? "").trim();
  if (!text || /未知|看不清|null/i.test(text)) return null;
  const n = Number(text.replace(/%|％/g, "").replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  return n;
}

function parseDays(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  const text = String(value ?? "").trim();
  if (!text || /未知|看不清|null/i.test(text)) return null;
  const year = text.match(/(\d+(?:\.\d+)?)\s*年/);
  if (year) return Math.round(Number(year[1]) * 365);
  const month = text.match(/(\d+(?:\.\d+)?)\s*个?月/);
  if (month) return Math.round(Number(month[1]) * 30);
  const day = text.match(/(\d+(?:\.\d+)?)\s*天/);
  if (day) return Math.round(Number(day[1]));
  const n = Number(text);
  if (Number.isFinite(n)) return Math.round(n);
  return null;
}

function parseTrend(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text || /未知|看不清|null/.test(text)) return null;
  if (/up|上升|向上|上涨|走高|攀升/.test(text)) return "up";
  if (/down|下滑|下降|走低|下跌/.test(text)) return "down";
  if (/flat|持平|平稳|横盘|走平/.test(text)) return "flat";
  return null;
}

function parseYesNo(value) {
  if (typeof value === "boolean") return value;
  if (value == null || value === "") return null;
  const text = String(value).trim();
  if (/未知|看不清|不确定/.test(text)) return null;
  if (/^(是|有|对|yes|true|能|可以)$/i.test(text)) return true;
  if (/^(否|没有|无|不|no|false|不能|不可以)$/i.test(text)) return false;
  return null;
}

function parseMerchantLinks(value) {
  if (typeof value === "boolean") return value;
  if (value == null || value === "") return null;
  const text = String(value).trim();
  if (/未知|看不清|不确定/.test(text)) return null;
  if (/不是商家|非商家/.test(text)) return false;
  if (/商家/.test(text) && /达人/.test(text)) return null;
  if (/商家/.test(text)) return true;
  if (/达人/.test(text)) return false;
  return parseYesNo(value);
}

function parseNicheFit(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return "";
  if (text === "off" || /跨赛道|不符|另一|不是/.test(text)) return "off";
  if (text === "adjacent" || /擦边|接近|挨着/.test(text)) return "adjacent";
  if (text === "match" || /同赛道|匹配|一致/.test(text)) return "match";
  return "";
}

function parseFit(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return "";
  if (text === "natural" || text === "自然") return "natural";
  if (text === "unnatural" || text === "不自然" || text === "别扭") return "unnatural";
  if (/不自然|别扭/.test(text)) return "unnatural";
  if (/自然|合适/.test(text) && !/不自然|别扭/.test(text)) return "natural";
  return "";
}

function parseSeasonal(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return "";
  if (text === "na" || /不适用|不靠|无关|不是应季/.test(text)) return "na";
  if (text === "off" || /反季|过季|不是当季/.test(text)) return "off";
  if (text === "in" || /当季|应季|正当时/.test(text)) return "in";
  return "";
}

function parseAngles(value) {
  if (Array.isArray(value)) return value.map((item) => cleanText(item)).filter(Boolean);
  return String(value || "")
    .split(/\n|；|;|、/)
    .map((item) => cleanText(item))
    .filter(Boolean);
}

function parseProductCount(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return 1;
  return n;
}

function cleanText(value) {
  if (value == null) return "";
  const text = String(value).trim();
  if (!text || /^(null|未知|看不清|无)$/i.test(text)) return "";
  return text;
}

function formatCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  const abs = Math.abs(n);
  if (abs >= 10000) {
    const wan = Math.round((n / 10000) * 10) / 10;
    return `${Number.isInteger(wan) ? wan : wan.toFixed(1)}万`;
  }
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

function formatRate(value) {
  const n = Math.round(Number(value) * 10) / 10;
  if (!Number.isFinite(n)) return "";
  return `${Number.isInteger(n) ? n : n.toFixed(1)}%`;
}

function formatRatio(value) {
  const n = Math.round(Number(value) * 10) / 10;
  if (!Number.isFinite(n)) return "算不出";
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
