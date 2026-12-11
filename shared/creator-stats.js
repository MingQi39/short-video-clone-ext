const TRAFFIC_SOURCES = ["推荐", "搜索", "关注", "个人主页", "主页", "朋友", "同城", "消息", "其他"];

export function normalizeTitle(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[#＃][^\s#＃]+/g, "")
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

export function titlesMatch(saved, page) {
  const a = normalizeTitle(saved);
  const b = normalizeTitle(page);
  if (!a || !b) return false;
  if (a === b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length < 6) return false;
  return longer.includes(shorter);
}

function parsePercentValue(match) {
  if (!match) return null;
  let n = Number(match[1]);
  if (!Number.isFinite(n)) return null;
  if (!match[2] && n <= 1) n *= 100;
  if (n < 0 || n > 100) return null;
  return Math.round(n * 10) / 10;
}

function parseLabeledPercent(text, label) {
  const match = String(text || "").match(
    new RegExp(`${label}\\s*[:：]?\\s*(\\d+(?:\\.\\d+)?)\\s*(%?)`)
  );
  return parsePercentValue(match);
}

function parseLabeledCount(text, label) {
  const match = String(text || "").match(
    new RegExp(`${label}(?:量|数|人数)?\\s*[:：]?\\s*([+-]?\\d+(?:\\.\\d+)?)\\s*(万)?`)
  );
  if (!match) return null;
  let n = Number(match[1]);
  if (!Number.isFinite(n)) return null;
  if (match[2]) n *= 10000;
  return Math.round(n);
}

function parseFiveSecond(text) {
  const match = String(text || "").match(/5\s*秒完播率?\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(%?)/);
  return parsePercentValue(match);
}

function parseTwoSecondBounce(text) {
  const match = String(text || "").match(
    /2\s*s?\s*秒?(?:跳出|退出)率?\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(%?)/i
  );
  return parsePercentValue(match);
}

function parseCompletion(text) {
  const cleaned = String(text || "").replace(
    /\d+\s*秒完播率?\s*[:：]?\s*\d+(?:\.\d+)?\s*%?/g,
    " "
  );
  return parseLabeledPercent(cleaned, "完播率?");
}

function parseFollower(text) {
  return parseLabeledCount(text, "(?:涨粉|新增粉丝|净增粉丝|吸粉|粉丝变化)");
}

function parseTraffic(text) {
  const raw = String(text || "");
  const labeled = raw.match(/(?:播放来源|流量来源)\s*[:：]?\s*([^\n，,。]{1,32})/);
  if (labeled) {
    const piece = labeled[1].trim();
    if (piece && !/完播|涨粉|播放量/.test(piece)) return piece;
  }
  const found = [];
  for (const name of TRAFFIC_SOURCES) {
    const match = raw.match(new RegExp(`${name}\\s*(\\d+(?:\\.\\d+)?)?\\s*%?`));
    if (!match) continue;
    found.push({
      name,
      pct: match[1] != null && match[1] !== "" ? Number(match[1]) : null,
    });
  }
  if (!found.length) return "";
  found.sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  const top = found[0];
  return top.pct != null ? `${top.name} ${top.pct}%` : top.name;
}

const CHROME_LINES = new Set([
  "首页",
  "总览",
  "流量",
  "粉丝",
  "流量分析",
  "观众分析",
  "评论热词",
  "评论管理",
  "作品诊断",
  "作品管理",
  "作品详情",
  "内容管理",
  "数据中心",
  "数据详情",
  "创作者中心",
  "抖音创作者中心",
  "导出",
  "新增",
  "累计",
  "每小时",
  "每天",
  "指标说明",
  "AI分身",
  "随变",
  "世界书",
  "造世界",
  "AI工坊",
]);

function isChromeLine(line) {
  const text = String(line || "").trim();
  if (!text) return true;
  if (CHROME_LINES.has(text)) return true;
  if (/较往期|比往期|数据表现|表现非常|流量上涨|上涨较多/.test(text)) return true;
  if (/^\d{4}[-/.年]/.test(text)) return true;
  if (/^\d{1,2}[:：]\d{2}/.test(text)) return true;
  if (/^\d+(?:\.\d+)?%?$/.test(text)) return true;
  return false;
}

function guessTitle(title, text) {
  const direct = String(title || "")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line && !isMetricLine(line) && !isChromeLine(line));
  if (direct && direct.length >= 2 && direct.length <= 80) return direct;
  const lines = String(text || "")
    .split("\n")
    .map((item) => item.trim())
    .filter(Boolean);
  const cut = lines.findIndex((item) => /完播率|涨粉量|播放量|曝光/.test(item));
  const pool = cut > 0 ? lines.slice(0, cut) : lines;
  const line = pool.find(
    (item) => item.length >= 2 && item.length <= 80 && !isMetricLine(item) && !isChromeLine(item)
  );
  if (line) return line;
  const glued = String(text || "").match(/([^\n]{4,40}?)(?=播放量|完播率|涨粉量|曝光)/);
  const candidate = glued?.[1]?.trim() || "";
  if (
    candidate.length >= 2 &&
    candidate.length <= 40 &&
    !isMetricLine(candidate) &&
    !isChromeLine(candidate)
  ) {
    return candidate;
  }
  return "";
}

function isMetricLine(line) {
  return /完播|涨粉|新增粉丝|净增粉丝|吸粉|粉丝变化|脱粉|跳出|退出|播放量|播放来源|流量来源|平均播放|点赞|评论|分享|转发|收藏|弹幕|曝光|观看|阅读|点击率|小眼睛|^\d+(?:\.\d+)?%?$/.test(
    line
  );
}

export function parseCreatorBlock(block) {
  const text = String(block?.text || "");
  const title = guessTitle(block?.title, text);
  const completionRate = parseCompletion(text);
  const fiveSecondRate = parseFiveSecond(text);
  const twoSecondBounce = parseTwoSecondBounce(text);
  const followerGain = parseFollower(text);
  const likes = parseLabeledCount(text, "点赞(?!率)");
  const collects = parseLabeledCount(text, "收藏(?!率)");
  const comments = parseLabeledCount(text, "评论(?!率)");
  const shares = parseLabeledCount(text, "(?:分享|转发)(?!率)");
  const views = parseLabeledCount(text, "(?:观看|阅读量|播放量|小眼睛)");
  const exposure = parseLabeledCount(text, "曝光");
  const clickRate = parseLabeledPercent(text, "点击率");
  if (!title) return null;
  const hasSignal = [
    completionRate,
    fiveSecondRate,
    twoSecondBounce,
    followerGain,
    likes,
    collects,
    comments,
    shares,
    views,
    exposure,
    clickRate,
  ].some((value) => typeof value === "number");
  if (!hasSignal) return null;
  return {
    title,
    completionRate,
    fiveSecondRate,
    twoSecondBounce,
    followerGain,
    likes,
    collects,
    comments,
    shares,
    views,
    exposure,
    clickRate,
    trafficSource: parseTraffic(text),
  };
}

export function parseCreatorBlocks(blocks) {
  const out = [];
  for (const block of blocks || []) {
    const row = parseCreatorBlock(block);
    if (row) out.push(row);
  }
  return out;
}

function asPercentRatio(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const ratio = n >= 0 && n <= 1 ? n * 100 : n;
  if (ratio < 0 || ratio > 100) return null;
  return Math.round(ratio * 10) / 10;
}

function asCount(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.round(n);
}

function creatorWorkTitle(work) {
  const direct = String(work?.title || "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
  if (direct) return direct.slice(0, 80);
  const line = String(work?.description || "")
    .split("\n")
    .map((item) => item.trim())
    .find(Boolean);
  return line ? line.slice(0, 80) : "";
}

export function rowsFromCreatorWorks(works) {
  const out = [];
  for (const work of works || []) {
    const metrics = work?.metrics || {};
    const stats = work?.statistics || {};
    const title = creatorWorkTitle(work);
    if (!title) continue;
    const row = {
      title,
      description: String(work?.description || ""),
      completionRate: asPercentRatio(metrics.completion_rate),
      fiveSecondRate: asPercentRatio(metrics.completion_rate_5s),
      twoSecondBounce: asPercentRatio(metrics.bounce_rate_2s),
      followerGain: asCount(metrics.subscribe_count),
      likes: asCount(metrics.like_count ?? stats.digg_count),
      collects: asCount(metrics.favorite_count ?? stats.collect_count),
      comments: asCount(metrics.comment_count ?? stats.comment_count),
      shares: asCount(metrics.share_count ?? stats.share_count),
      views: asCount(metrics.view_count ?? stats.play_count),
      exposure: asCount(metrics.cover_show),
      clickRate: asPercentRatio(metrics.cover_click_rate),
      trafficSource: "",
    };
    const hasSignal = [
      row.completionRate,
      row.fiveSecondRate,
      row.twoSecondBounce,
      row.followerGain,
      row.views,
      row.likes,
    ].some((value) => typeof value === "number");
    if (hasSignal) out.push(row);
  }
  return out;
}

export function detailBlockFromPlainText(text, titleHint = "") {
  const raw = String(text || "")
    .replace(/\u00a0/g, " ")
    .trim();
  if (raw.length < 12 || raw.length > 20000) return null;
  if (!/完播率|播放量|曝光/.test(raw) || !/涨粉/.test(raw)) return null;
  const fanHits = raw.match(/涨粉量|涨粉\s*[:：]?\s*[+-]?\d/g);
  if ((fanHits?.length || 0) !== 1) return null;
  if ((raw.match(/完播率/g) || []).length > 1) return null;
  if ((raw.match(/曝光/g) || []).length > 1) return null;
  const title = guessTitle(titleHint, raw);
  if (!title) return null;
  return { title, text: raw.slice(0, 12000) };
}

export function blocksFromPlainText(text) {
  return String(text || "")
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(
      (part) =>
        part.length >= 12 &&
        part.length <= 700 &&
        /完播|曝光|观看|播放量|阅读/.test(part) &&
        /涨粉|新增粉丝|净增粉丝|吸粉|粉丝变化|收藏|评论/.test(part)
    )
    .map((part) => ({ title: "", text: part }));
}
