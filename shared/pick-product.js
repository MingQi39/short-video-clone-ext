/**
 * 选品：先从截图读出事实，缺了就停；齐了再按笔记里的每一条打分。
 * 数字门槛在这里算，不交给模型改口。
 */

const IMAGE_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i;
const MAX_IMAGES = 6;

/** 可选的打分标准。没勾的不进分数，也不会因此否决。 */
export const PICK_CRITERIA = [
  { id: "niche", gate: "第一关", title: "先定在你的赛道里", max: 6, hint: "品不在你现在拍的赛道里就扣分" },
  { id: "hook", gate: "第二关", title: "开头 3 秒有看得见的动作", max: 6, hint: "撕开、倒出、拉丝、冒气、掉渣、气泡这类动作做不出来就不过" },
  { id: "angles", gate: "第二关", title: "至少 3 个桌拍特写", max: 6, hint: "包装、断面、入口或倒杯，能拍的特写少于 3 个就不过" },
  { id: "fit", gate: "第二关", title: "人群、货、内容放一起自然", max: 10, hint: "放进现有内容里别扭，直接放弃" },
  { id: "trend", gate: "第三关", title: "带货曲线向上", max: 8, hint: "曲线往下直接放弃，走平只给一半分" },
  { id: "positive", gate: "第三关", title: "好评率不低于 90%", max: 6, hint: "低于 90% 不过" },
  { id: "sales", gate: "第三关", title: "总销量还没爆透", max: 6, hint: "已售或近30天到 10 万以上不过" },
  { id: "promoters", gate: "第三关", title: "带货人数不超过 5000", max: 8, hint: "超过 5000 直接放弃" },
  { id: "conversion", gate: "第三关", title: "转化率不低于 5%", max: 8, hint: "低于 5% 直接放弃" },
  { id: "channel", gate: "第三关", title: "视频出单，而且主要靠达人", max: 10, hint: "商家号或直播为主直接放弃" },
  { id: "per-capita", gate: "第三关", title: "人均单量够高", max: 8, hint: "每天人均大约 2 单及以下直接放弃" },
  { id: "newbie", gate: "第三关", title: "新手也能打", max: 4, hint: "没有 LV1、LV2 出单就不过，但不因此放弃" },
  { id: "big-creator", gate: "第三关", title: "大达人在带，可以搭", max: 4, hint: "没有大达人也不扣分" },
  { id: "seasonal", gate: "第三关", title: "应季还会再来", max: 4, hint: "应季品反季不过；不靠季节不扣分" },
  { id: "stale", gate: "避坑", title: "不是老品还卖不动", max: 3, hint: "上架满 60 天且近期几乎没单，直接放弃" },
  { id: "weird", gate: "避坑", title: "高销量视频讲的是正经用法", max: 3, hint: "高播放在整蛊、对不上用法，直接放弃" },
];

const JUDGE_IDS = new Set(["niche", "hook", "angles", "fit", "seasonal", "weird"]);

export function normalizePickCriteria(criteria) {
  if (criteria == null) return PICK_CRITERIA.map((item) => item.id);
  if (!Array.isArray(criteria)) failInput("打分标准格式不对");
  const known = new Set(PICK_CRITERIA.map((item) => item.id));
  const picked = [];
  const seen = new Set();
  for (const id of criteria) {
    const key = String(id || "").trim();
    if (!known.has(key) || seen.has(key)) continue;
    seen.add(key);
    picked.push(key);
  }
  if (!picked.length) failInput("至少选一条打分标准");
  return picked;
}

export function renderCriteriaFields(selected) {
  const on = new Set(Array.isArray(selected) ? selected : PICK_CRITERIA.map((item) => item.id));
  let html = "";
  let gate = "";
  for (const item of PICK_CRITERIA) {
    if (item.gate !== gate) {
      if (gate) html += "</div>";
      gate = item.gate;
      html += `<p class="pick-criteria-gate">${escapeHtml(gate)}</p><div class="pick-criteria-list">`;
    }
    html += `<label class="pick-check">
      <input type="checkbox" name="pick-criterion" value="${escapeHtml(item.id)}" ${on.has(item.id) ? "checked" : ""} />
      <span><b>${escapeHtml(item.title)}</b><small>${item.max} 分 · ${escapeHtml(item.hint)}</small></span>
    </label>`;
  }
  if (gate) html += "</div>";
  return html;
}

/** 收起时摘要：已选几条打分标准。 */
export function criteriaSelectionLabel(selected) {
  const total = PICK_CRITERIA.length;
  const known = new Set(PICK_CRITERIA.map((item) => item.id));
  const ids = Array.isArray(selected)
    ? selected.map((id) => String(id || "").trim()).filter((id) => known.has(id))
    : PICK_CRITERIA.map((item) => item.id);
  const unique = [...new Set(ids)];
  const n = unique.length;
  if (n === total) return `已全选 ${total} 项`;
  if (n === 0) return "未选任何项";
  return `已选 ${n}/${total}`;
}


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

const EXTRACT_PROMPT = `这几张图是同一个商品的选品截图。常见就是这三张，齐了就够打分，没有的字段写 null，不要为了填满去猜：
1. 商品详情：名称、到手价、好评率、已售/总销量、带货人数、主图长什么样。
2. 推广数据（热度，一般是近30天）：销量、出单达人数、下单转化率、销量曲线。
3. 达人/内容：最上面几个出单账号是不是商家自己的旗舰店或直属号，挂的是直播还是视频，等级徽章原样抄下来（这页写的是 LV1、LV2、LV3，不是 V0）。

规则：
- 看不清就 null。禁止估算页面上没写的数。
- 百分数用 0 到 100：95.1% 写成 95.1。转化率如果是区间，conversionRate 写下限，conversionText 保留原文，例如 20%~25%。
- 销量、人数写成数字：21.58万 写成 215800，1万+ 写成 10000，1千+ 写成 1000，100万+ 写成 1000000，2,173 写成 2173，104个 写成 104。
- 已售、总销量写 totalSales。推广数据里带「30天」的销量写 sales30d。两个都有就都写，不要互相覆盖。达人每一行的「本店销量」是这个账号自己卖了多少，不要写成总销量。
- 商品页的「带货人数」写 promoterCount。推广数据的「出单达人数」，以及达人页的「N个达人带过」，都写 orderingCreators30d，不要写进 promoterCount。
- 曲线末尾在往上冲写 up，走平写 flat，往下掉写 down。
- 销量最高、排在最上面的如果是官方旗舰店、直属号、专营店、专卖店这种店铺自己的号，topLinksAreMerchant 写 true。后面的达人昵称不要算成商家号。排在前面的都是达人昵称就写 false。
- 关联直播才是直播。关联视频、图文、橱窗都不是直播。只有销量最高的那一行主要是直播，liveLedHint 才写 true，否则写 false。
- sellerLevels 按从上到下写下等级徽章，例如 ["LV2","LV1","LV1","LV1"]。这页的 LV1、LV2 就是低等级，对应笔记里的 V0、V1。有 LV1 或 LV2（或 V0、V1）并且这一行写了本店销量（30+、100+、1千+ 都算），newbieCanSell 写 true。出单的全是 LV3 或更高才写 false。没有等级徽章才写 null。
- LV1、LV2、LV3 只是带货等级，不是大达人。页面没写粉丝量特别大、头部、大达人，bigCreatorCarrying 写 false。
- 内容页最上面那段画面在做什么，写进 topVideoSummary，例如撕开、倒出、冒气、拉丝。没有画面描述才留 null，不要编。
- 页面没写当天销量、近7天销量、上架天数、渠道百分比时，对应字段留 null。这不影响打分。
- 底部「店铺热销」是这家店的其他商品，忽略，productCount 仍写 1。只有用户明显传了两个不同商品的详情，productCount 才大于 1。

JSON 形状：
{
  "productCount": 1,
  "productName": null,
  "price": null,
  "priceText": null,
  "positiveRate": null,
  "totalSales": null,
  "promoterCount": null,
  "orderingCreators30d": null,
  "conversionRate": null,
  "conversionText": null,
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
  "liveLedHint": null,
  "topSellerSummary": null,
  "sellerLevels": [],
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
- hook3s：能不能在 3 秒里拍到撕开、倒出、拉丝、冒气、掉渣或气泡
- angles：至少写得出的桌拍特写，字符串数组，例如包装、断面、液面、入口
- fit：放进我现在的内容里 natural（自然）还是 unnatural（别扭，该放弃）
- weirdVideo：高销量视频是不是稀奇古怪、和正常使用对不上。正常的吃法、喝法、做法不算稀奇古怪。事实里没有视频内容就填 false，不要编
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

export async function evaluateProductPick({ images, niche, today, criteria, complete }) {
  const urls = normalizePickImages(images);
  const selected = normalizePickCriteria(criteria);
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

  const missing = criteria == null ? listMissing(facts, track) : listMissing(facts, track, selected);
  if (missing.length) {
    return {
      status: "incomplete",
      missing,
      seen: summarizeSeen(facts),
      productName: facts.productName || "",
    };
  }

  let judge;
  if (selected.some((id) => JUDGE_IDS.has(id))) {
    const judgedRaw = await complete(
      buildJudgeMessages({ images: urls, facts, niche: track, today: day })
    );
    judge = parsePickJudge(judgedRaw);
    if (!judge) throw new Error("内容判断没写全，请重试");
  } else {
    judge = {
      nicheFit: "off",
      nicheReason: "",
      hook3s: false,
      hookText: "",
      angles: [],
      fit: "unnatural",
      fitReason: "",
      weirdVideo: false,
      weirdReason: "",
      seasonal: "na",
      seasonalReason: "",
      uncommonUseful: false,
      uncommonReason: "",
    };
  }
  const scored = scorePick({ facts, judge, criteria: criteria == null ? undefined : selected });
  return {
    status: "scored",
    ...scored,
    seen: summarizeSeen(facts),
  };
}

export function listMissing(facts, niche, criteria) {
  if (criteria != null) return listMissingForCriteria(facts, niche, criteria);
  const missing = [];
  if (!String(niche || "").trim()) {
    missing.push("你的赛道（先写你平时拍什么，不然没法判断这个品你接不接得住）");
  }
  if (!facts.productName) missing.push("商品名称");
  if (facts.price == null && !String(facts.priceText || "").trim()) missing.push("价格");
  if (facts.positiveRate == null) missing.push("好评率");
  if (facts.totalSales == null && facts.sales30d == null) missing.push("销量（总销量或近30天销量，有一个就行）");
  if (!(facts.promoterCount > 0) && !(facts.orderingCreators30d > 0)) missing.push("带货人数或出单达人数");
  if (facts.conversionRate == null) missing.push("转化率");
  if (!facts.trend) missing.push("带货曲线是上升、持平还是下滑");
  if (facts.topLinksAreMerchant == null) missing.push("前几个出单的是不是商家自己的号（达人列表最上面那几个）");
  return missing;
}

function listMissingForCriteria(facts, niche, criteria) {
  const need = new Set(normalizePickCriteria(criteria));
  const missing = [];
  if (!facts.productName) missing.push("商品名称");
  if ((need.has("niche") || need.has("fit")) && !String(niche || "").trim()) {
    missing.push("你的赛道（先写你平时拍什么，不然没法判断这个品你接不接得住）");
  }
  if (need.has("positive") && facts.positiveRate == null) missing.push("好评率");
  if (need.has("sales") && facts.totalSales == null && facts.sales30d == null) {
    missing.push("销量（总销量或近30天销量，有一个就行）");
  }
  if (need.has("promoters") && !(facts.promoterCount > 0) && !(facts.orderingCreators30d > 0)) {
    missing.push("带货人数或出单达人数");
  }
  if (need.has("conversion") && facts.conversionRate == null) missing.push("转化率");
  if (need.has("trend") && !facts.trend) missing.push("带货曲线是上升、持平还是下滑");
  if (need.has("channel") && facts.topLinksAreMerchant == null) {
    missing.push("前几个出单的是不是商家自己的号（达人列表最上面那几个）");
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
    orderingCreators30d: readCount(src.orderingCreators30d).value,
    conversionRate: parseRate(src.conversionRate),
    conversionText: cleanText(src.conversionText) || rangeLabel(src.conversionRate),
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
    topLinksAreMerchant: resolveMerchant(src),
    liveLedHint: resolveLiveLed(src),
    topSellerSummary: cleanText(src.topSellerSummary),
    sellerLevels: parseSellerLevels(src.sellerLevels, src.topSellerSummary),
    newbieCanSell: resolveNewbie(src),
    bigCreatorCarrying: resolveBigCreator(src),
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

export function scorePick({ facts, judge, criteria } = {}) {
  const selected = normalizePickCriteria(criteria);
  const fullSet = criteria == null || selected.length === PICK_CRITERIA.length;
  const allow = new Set(selected);
  const rules = collectRules(facts, judge).filter((item) => allow.has(item.id) || (fullSet && item.max === 0));
  const score = rules.reduce((sum, rule) => sum + rule.score, 0);
  const maxScore = rules.reduce((sum, rule) => sum + rule.max, 0);
  const failed = rules.filter((rule) => rule.status === "不通过");
  const hard = failed.filter((rule) => rule.hardFail);
  let verdict = "可以带";
  let verdictDetail = fullSet
    ? "每条该打分的规则都过了。前期把这个品拍透，别马上再铺下一个。"
    : "勾选的标准都过了。没选的标准不计入这次分数，也不会因此否决。";
  if (hard.length) {
    verdict = "不建议带";
    verdictDetail = fullSet
      ? `这些条按你的笔记要放弃：${hard.map((rule) => rule.title).join("、")}。`
      : `勾选的标准里这些要放弃：${hard.map((rule) => rule.title).join("、")}。`;
  } else if (failed.length) {
    verdict = "先别急着拍";
    verdictDetail = fullSet
      ? `还没到写明放弃的程度，但这几条没过：${failed.map((rule) => rule.title).join("、")}。`
      : `勾选的标准里这几条没过：${failed.map((rule) => rule.title).join("、")}。`;
  }
  return {
    productName: facts.productName || "",
    score,
    maxScore,
    criteria: selected,
    verdict,
    verdictDetail,
    rules,
  };
}

function collectRules(facts, judge) {
  return [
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
    scoreWeird(judge, facts),
    scoreQuantityReminder(),
    ...scoreSourceReminders(judge),
  ];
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
    title: "开头 3 秒有看得见的动作",
    max: 6,
    score: judge.hook3s ? 6 : 0,
    status: judge.hook3s ? "通过" : "不通过",
    detail: judge.hookText || (judge.hook3s ? "开场能拍到撕开、倒出、拉丝、冒气或掉渣。" : "开头 3 秒没有看得见的动作。"),
  });
}

function scoreAngles(judge) {
  const angles = judge.angles.filter(Boolean);
  const ok = angles.length >= 3;
  return rule({
    id: "angles",
    gate: "第二关",
    title: "至少 3 个桌拍特写",
    max: 6,
    score: ok ? 6 : 0,
    status: ok ? "通过" : "不通过",
    detail: ok
      ? `可以拍的特写：${angles.join("；")}。`
      : `现在只够 ${angles.length} 个特写${angles.length ? `（${angles.join("；")}）` : ""}。至少要有 3 个能拍的桌拍画面。`,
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
  if (facts.totalSales == null) {
    if (facts.sales30d != null && facts.sales30d >= 100000) {
      return rule({
        id: "sales",
        gate: "第三关",
        title: "总销量还没爆透",
        max: 6,
        score: 0,
        status: "不通过",
        detail: `近30天销量 ${formatCount(facts.sales30d)}，已经超过 10 万。总销量只会更高。笔记说这种更容易把新人变成免费种草。`,
      });
    }
    return rule({
      id: "sales",
      gate: "第三关",
      title: "总销量还没爆透",
      max: 6,
      score: 6,
      status: "通过",
      detail: "页面没写累计总销量，近30天也还没到 10 万。看不出已经爆透，这条先算过。",
    });
  }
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
  const count = facts.promoterCount != null ? facts.promoterCount : facts.orderingCreators30d;
  const open = facts.promoterCount != null && facts.promoterCountOpen;
  const label = facts.promoterCount != null ? "带货人数" : "出单达人数";
  const overLine = count > 5000 || (open && count >= 5000);
  const shown = `${formatCount(count)}${open ? "以上" : ""}`;
  return rule({
    id: "promoters",
    gate: "第三关",
    title: "带货人数不超过 5000",
    max: 8,
    score: overLine ? 0 : 8,
    status: overLine ? "不通过" : "通过",
    hardFail: overLine,
    detail: overLine
      ? `${label} ${shown}，超过 5000。笔记写了这种放弃。`
      : `${label} ${shown}，没过 5000。`,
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
      ? `转化率 ${facts.conversionText || formatRate(facts.conversionRate)}。笔记说越高越好，5% 是放弃线。`
      : `转化率 ${facts.conversionText || formatRate(facts.conversionRate)}，低于 5%。笔记写了这种放弃。`,
  });
}

function scoreChannel(facts) {
  const video = facts.videoShare;
  const live = facts.liveShare;
  const merchant = facts.merchantShare;
  const hasShares = video != null && live != null && merchant != null;
  const shares = hasShares
    ? `视频 ${formatRate(video)}，直播 ${formatRate(live)}，商家 ${formatRate(merchant)}，达人占比 ${formatRate(facts.creatorShare)}`
    : "";
  const seller = facts.topSellerSummary ? `${facts.topSellerSummary}。` : "";
  if (facts.topLinksAreMerchant) {
    return channelRule(0, true, `前几个出单的是商家自己的号。${seller}${shares}。这是品牌自己的盘子，笔记写了直接放弃。`);
  }
  if (!hasShares) {
    if (facts.liveLedHint === true) {
      return channelRule(0, true, `销量靠前的是直播。${seller}笔记说直播为主的别选。`);
    }
    if (facts.creatorShare != null && facts.creatorShare < 70) {
      return channelRule(
        5,
        false,
        `${seller}没有完整渠道占比，达人卖货只占 ${formatRate(facts.creatorShare)}，还没到 70%。`,
        "不通过"
      );
    }
    return channelRule(8, false, `${seller}截图没有视频、直播、商家的百分比。前几个出单链接不是商家自己的号。`, "通过");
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
  const sample = perCapitaSample(facts);
  if (!sample) {
    return rule({
      id: "per-capita",
      gate: "第三关",
      title: "人均单量够高",
      max: 8,
      score: 4,
      status: "通过",
      detail: "截图没有当天销量，也没有近30天销量配出单人数。这条对不齐笔记里的人均，不因此放弃。",
    });
  }
  const ratio = sample.daily;
  const line = sample.line;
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

function perCapitaSample(facts) {
  if (facts.todaySales != null && facts.promoterCount > 0) {
    const ratio = facts.todaySales / facts.promoterCount;
    return {
      daily: ratio,
      line: `当天 ${formatCount(facts.todaySales)} 单，${formatCount(facts.promoterCount)} 个人在带，人均 ${formatRatio(ratio)} 单。`,
    };
  }
  const people = facts.orderingCreators30d > 0 ? facts.orderingCreators30d : facts.promoterCount;
  if (facts.sales30d != null && people > 0) {
    const period = facts.sales30d / people;
    const daily = period / 30;
    return {
      daily,
      line: `近30天 ${formatCount(facts.sales30d)} 单，${formatCount(people)} 个人出单，30天人均 ${formatRatio(period)} 单，折合每天大约 ${formatRatio(daily)} 单。笔记比的是当天人均，这里用30天销量除以30来对齐。`,
    };
  }
  return null;
}

function scoreNewbie(facts) {
  const levels = Array.isArray(facts.sellerLevels) ? facts.sellerLevels : [];
  const verdict = levels.length ? levels.some(levelIsLow) : facts.newbieCanSell;
  if (verdict == null) {
    return rule({
      id: "newbie",
      gate: "第三关",
      title: "新手也能打",
      max: 4,
      score: 4,
      status: "通过",
      detail: "达人列表没有标等级。看不出就不因此否决。",
    });
  }
  const shown = levels.join("、");
  return rule({
    id: "newbie",
    gate: "第三关",
    title: "新手也能打",
    max: 4,
    score: verdict ? 4 : 0,
    status: verdict ? "通过" : "不通过",
    detail: verdict
      ? shown
        ? `达人列表里有低等级（${shown}），而且写了本店销量。这页的 LV1、LV2 就是笔记里的低等级，对新手友好。`
        : "低等级达人也能卖出不错的单，对新手友好。"
      : shown
        ? `能看到等级（${shown}），但没有 LV1、LV2 这种低等级带出单。笔记没说因此放弃，但这品对新手不友好。`
        : "低等级达人没有带出单。笔记没说因此放弃，但这品对新手不友好。",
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
  const hasAge = facts.listingAgeDays != null;
  const has7 = facts.sales7d != null;
  const has30 = facts.sales30d != null;
  if (has30 && facts.sales30d > 300) {
    return rule({
      id: "stale",
      gate: "避坑",
      title: "不是老品还卖不动",
      max: 3,
      score: 3,
      status: "通过",
      detail: `近30天 ${formatCount(facts.sales30d)} 单，不是近期卖不动。${hasAge ? "" : "页面没写上架多久，但近期销量已经不低，这条不放弃。"}`,
    });
  }
  if (hasAge && has7 && has30) {
    const dead = facts.listingAgeDays >= 60 && facts.sales7d <= 50 && facts.sales30d <= 300;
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
  return rule({
    id: "stale",
    gate: "避坑",
    title: "不是老品还卖不动",
    max: 3,
    score: 3,
    status: "通过",
    detail: "页面没有同时给出上架天数、近7天和近30天销量。看不出「存在很久还卖不动」，这条不放弃。",
  });
}

function scoreWeird(judge, facts) {
  if (!String(facts?.topVideoSummary || "").trim()) {
    return rule({
      id: "weird",
      gate: "避坑",
      title: "高销量视频讲的是正经用法",
      max: 3,
      score: 3,
      status: "通过",
      detail: "这几张图没有高销量视频的内容。看不到就不因此否决。",
    });
  }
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
  put("转化率", facts.conversionText || (facts.conversionRate == null ? "" : formatRate(facts.conversionRate)));
  put("30天出单达人", facts.orderingCreators30d == null ? "" : formatCount(facts.orderingCreators30d));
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
  put("前列出单", facts.topSellerSummary);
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
  const max = Number(result.maxScore);
  const points =
    Number.isFinite(max) && max > 0
      ? `<strong>${Number(result.score) || 0}</strong><span>/ ${max}</span>`
      : `<strong>${Number(result.score) || 0}</strong><span>分</span>`;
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
    <p class="pick-score">${points}</p>
    <p class="pick-name">${escapeHtml(result.productName || "未命名商品")}</p>
    <p class="pick-lead">${escapeHtml(result.verdictDetail || "")}</p>
    ${renderNextFilters(result)}
    ${body}
    ${renderSeen(result.seen)}
  </section>`;
}

const FILTER_BY_RULE = {
  niche: "先只翻你赛道里的品，跨类的直接划走。",
  hook: "主图 3 秒内做不出冲突画面的，先放一放。",
  angles: "一个品至少能想到 3 个场景再截图。",
  fit: "放进你现在的内容里别扭的，不要硬带。",
  trend: "热度页只留曲线末尾还在往上的，往下或走平的划走。",
  positive: "商品页好评率低于 90% 的划走。",
  sales: "已售已经 10 万以上的划走，优先还没爆透的。",
  promoters: "带货人数超过 5000，或写着 5000+、1万+ 的划走。",
  conversion: "下单转化率看区间下限，低于 5% 的划走。",
  channel: "达人列表最上面如果是旗舰店、专营店、直属号，或者第一名主要是直播，划走。要第一名是达人的视频。",
  "per-capita": "近 30 天销量除以出单达人数、再除以 30，每天人均不到 2 单的划走，越高越好。",
  newbie: "达人列表里要有 LV1 或 LV2，并且那一行写了本店销量。全是 LV3 以上的先放一放。",
  seasonal: "应季品只在当季翻。",
  stale: "上架很久、近期却几乎没单的划走。",
  weird: "高销量视频在整蛊、和正常用法对不上的划走。",
};

const FILTER_ORDER = [
  "promoters",
  "conversion",
  "trend",
  "sales",
  "positive",
  "channel",
  "newbie",
  "per-capita",
  "fit",
  "niche",
  "hook",
  "angles",
  "seasonal",
  "stale",
  "weird",
];

function renderNextFilters(result) {
  if (result.verdict === "可以带") {
    return `<section class="pick-filters">
      <h3>接着找</h3>
      <p>这个能带。同类里继续按这三眼划：曲线还在往上、带货人数没过 5000、达人列表最上面不是店铺自己的号。</p>
    </section>`;
  }
  const failed = new Set((result.rules || []).filter((item) => item.status === "不通过").map((item) => item.id));
  const tips = FILTER_ORDER.map((id) => (failed.has(id) ? FILTER_BY_RULE[id] : "")).filter(Boolean);
  const items = tips.map((tip) => `<li>${escapeHtml(tip)}</li>`).join("");
  return `<section class="pick-filters">
    <h3>下一个怎么筛</h3>
    <p>先别截图。按这个顺序看，中了就划走；热度、商品、达人这三眼都过，再截那三张。</p>
    ${items ? `<ol>${items}</ol>` : ""}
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
  if (!text || /^(未知|看不清|没有|未显示|null|无)$/i.test(text)) return { value: null, open: false };
  const open = /[+＋]|以上/.test(text);
  text = text.replace(/以上/g, "").replace(/[,，\s]/g, "");
  const matched = text.match(/(\d+(?:\.\d+)?)(万|w|亿|千)?/i);
  if (!matched) return { value: null, open: false };
  const unit = matched[2] || "";
  const mult = /万|w/i.test(unit) ? 10000 : unit === "亿" ? 100000000 : unit === "千" ? 1000 : 1;
  return { value: Math.round(Number(matched[1]) * mult), open };
}

function rangeLabel(value) {
  if (typeof value === "number") return "";
  const text = String(value ?? "").trim();
  if (!text || !/[~～\-至到]/.test(text) || !/\d/.test(text)) return "";
  return text;
}

function parseRate(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = String(value ?? "").trim();
  if (!text || /未知|看不清|null/i.test(text)) return null;
  const range = text.match(/(\d+(?:\.\d+)?)\s*%?\s*[~～\-至到]\s*(\d+(?:\.\d+)?)/);
  if (range) return Number(range[1]);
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

function parseSellerLevels(...values) {
  const tokens = [];
  const seen = new Set();
  const re = /LV\s*(\d+)|(?<![A-Za-z])V\s*(\d+)/gi;
  for (const value of values) {
    const text = Array.isArray(value) ? value.join(" ") : String(value ?? "");
    for (const match of text.matchAll(re)) {
      const token = match[1] != null ? `LV${match[1]}` : `V${match[2]}`;
      if (seen.has(token)) continue;
      seen.add(token);
      tokens.push(token);
    }
  }
  return tokens;
}

function levelIsLow(token) {
  const lv = String(token).match(/^LV(\d+)$/i);
  if (lv) return Number(lv[1]) <= 2;
  const v = String(token).match(/^V(\d+)$/i);
  if (v) return Number(v[1]) <= 1;
  return false;
}

function resolveNewbie(src) {
  const levels = parseSellerLevels(src.sellerLevels, src.topSellerSummary);
  if (levels.length) return levels.some(levelIsLow);
  return parseYesNo(src.newbieCanSell);
}

function resolveLiveLed(src) {
  const summary = cleanText(src.topSellerSummary);
  const live = /关联直播|直播为主/.test(summary);
  const videoish = /关联视频|图文|橱窗/.test(summary);
  if (videoish && !live) return false;
  if (live && !videoish) return true;
  return parseYesNo(src.liveLedHint);
}

function resolveMerchant(src) {
  const summary = cleanText(src.topSellerSummary);
  const rawText = typeof src.topLinksAreMerchant === "string" ? src.topLinksAreMerchant : "";
  const blob = `${summary} ${rawText}`.trim();
  if (/不是商家|非商家|不是旗舰|不是直属|不是店铺/.test(blob)) return false;
  if (/旗舰店|直属号|专营店|专卖店|官方店/.test(blob)) return true;
  if (summary && /LV\s*\d|关联视频|图文|橱窗|达人/.test(summary)) return false;
  if (typeof src.topLinksAreMerchant === "boolean") return src.topLinksAreMerchant;
  return parseMerchantLinks(src.topLinksAreMerchant);
}

function resolveBigCreator(src) {
  const summary = cleanText(src.topSellerSummary);
  if (/大达人|头部达人|百万粉|千万粉|超头/.test(summary)) return true;
  const levels = parseSellerLevels(src.sellerLevels, summary);
  if (levels.length && !/大达人|头部达人|百万粉|千万粉|超头/.test(summary)) return false;
  return parseYesNo(src.bigCreatorCarrying);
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
