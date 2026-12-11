import {
  blocksFromPlainText,
  detailBlockFromPlainText,
  normalizeTitle,
  parseCreatorBlocks,
  titlesMatch,
} from "./creator-stats.js";

const STORAGE_KEY = "publishedWorks";
export const MIN_MEASURED_SAMPLE = 3;

function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `pub_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

async function readAll(storage) {
  const data = await storage.get([STORAGE_KEY]);
  return Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
}

async function writeAll(works, storage) {
  await storage.set({ [STORAGE_KEY]: works });
}

export function normalizePublishPlatform(value) {
  const platform = String(value || "").toLowerCase();
  if (platform === "xhs" || platform === "xiaohongshu" || platform === "小红书") return "xhs";
  return "douyin";
}

export function heatScore(metrics) {
  const source = metrics || {};
  const known = ["likes", "collects", "comments", "shares"].some(
    (key) => typeof source[key] === "number"
  );
  if (!known) return null;
  return (
    (source.likes || 0) +
    (source.collects || 0) +
    (source.comments || 0) * 4 +
    (source.shares || 0) * 4
  );
}

export function clickRateOf(metrics) {
  const source = metrics || {};
  if (typeof source.clickRate === "number") return source.clickRate;
  if (
    typeof source.views === "number" &&
    typeof source.exposure === "number" &&
    source.exposure > 0
  ) {
    return Math.round((source.views / source.exposure) * 1000) / 10;
  }
  return null;
}

export function publishTitleOf(script) {
  return String(script?.douyinTitle || "").trim();
}

export function snapshotFromScript(script, { niche, platform } = {}) {
  const title = publishTitleOf(script);
  const publishPlatform = normalizePublishPlatform(platform);
  if (!title) {
    throw new Error(
      publishPlatform === "xhs"
        ? "这条没有笔记标题，发布后对不上数据"
        : "这条没有抖音标题，发布后对不上数据"
    );
  }
  return {
    title,
    platform: publishPlatform,
    niche: String(niche || "").trim(),
    scriptIndex: script?.index ?? null,
    subtitleScript: String(script?.subtitleScript || ""),
    hook: String(script?.hook || ""),
    coverHeadline: String(script?.coverHeadline || ""),
    coverSubline: String(script?.coverSubline || ""),
    douyinDescription: String(script?.douyinDescription || ""),
    douyinTopics: String(script?.douyinTopics || ""),
  };
}

export async function listPublished(storage = globalThis.chrome?.storage?.local) {
  return readAll(storage);
}

export async function markPublished(snapshot, storage = globalThis.chrome?.storage?.local) {
  if (!snapshot?.title) throw new Error("这条没有抖音标题，发布后对不上数据");
  const works = await readAll(storage);
  const key = normalizeTitle(snapshot.title);
  const idx = works.findIndex((work) => normalizeTitle(work.title) === key);
  if (idx >= 0) {
    works[idx] = {
      ...works[idx],
      ...snapshot,
      title: snapshot.title,
      id: works[idx].id,
      observed: false,
      markedAt: works[idx].markedAt || new Date().toISOString(),
    };
    await writeAll(works, storage);
    return { work: works[idx], updated: true };
  }
  const work = {
    id: newId(),
    ...snapshot,
    markedAt: new Date().toISOString(),
    metrics: null,
    lesson: null,
  };
  works.unshift(work);
  await writeAll(works, storage);
  return { work, updated: false };
}

function signalCount(row) {
  return [
    "completionRate",
    "fiveSecondRate",
    "twoSecondBounce",
    "followerGain",
    "likes",
    "collects",
    "comments",
    "shares",
    "views",
    "exposure",
    "clickRate",
  ].filter((key) => typeof row?.[key] === "number").length;
}

function rowsFromRead(read) {
  const blocks = [...(read?.blocks || [])];
  const detail = detailBlockFromPlainText(read?.plainText, read?.titleHint);
  if (detail) blocks.push(detail);
  if (!blocks.length && read?.plainText) blocks.push(...blocksFromPlainText(read.plainText));
  const rows = [
    ...parseCreatorBlocks(blocks),
    ...(Array.isArray(read?.rows) ? read.rows : []),
  ];
  const best = new Map();
  for (const row of rows) {
    const key = normalizeTitle(row.title);
    if (!key) continue;
    const prev = best.get(key);
    if (!prev || signalCount(row) > signalCount(prev)) best.set(key, row);
  }
  return [...best.values()];
}

function assignRows(works, rows) {
  const pairs = [];
  for (const work of works) {
    for (const row of rows) {
      const titleHit = titlesMatch(work.title, row.title);
      const descHit = !titleHit && titlesMatch(work.title, row.description || "");
      if (!titleHit && !descHit) continue;
      const exact = titleHit && normalizeTitle(work.title) === normalizeTitle(row.title);
      pairs.push({
        id: work.id,
        row,
        score: exact ? 2 : 1,
        len: Math.min(normalizeTitle(work.title).length, normalizeTitle(row.title).length),
      });
    }
  }
  pairs.sort((a, b) => b.score - a.score || b.len - a.len);
  const usedWorks = new Set();
  const usedRows = new Set();
  const assigned = new Map();
  for (const pair of pairs) {
    if (usedWorks.has(pair.id) || usedRows.has(pair.row)) continue;
    usedWorks.add(pair.id);
    usedRows.add(pair.row);
    assigned.set(pair.id, pair.row);
  }
  return assigned;
}

function samePublishPlatform(work, platform) {
  return normalizePublishPlatform(work?.platform) === platform;
}

function metricsFromRow(row, now) {
  return {
    completionRate: row.completionRate ?? null,
    fiveSecondRate: row.fiveSecondRate ?? null,
    twoSecondBounce: row.twoSecondBounce ?? null,
    followerGain: row.followerGain ?? null,
    likes: row.likes ?? null,
    collects: row.collects ?? null,
    comments: row.comments ?? null,
    shares: row.shares ?? null,
    views: row.views ?? null,
    exposure: row.exposure ?? null,
    clickRate: row.clickRate ?? null,
    trafficSource: row.trafficSource || "",
    workTitle: row.title,
    readAt: now,
  };
}

export function applyCreatorRead(works, read, now = new Date().toISOString()) {
  const platform = normalizePublishPlatform(read?.platform || "douyin");
  const rows = rowsFromRead(read);
  const list = works || [];
  const marked = list.filter((work) => !work.observed && samePublishPlatform(work, platform));
  const assigned = assignRows(marked, rows);
  const used = new Set(assigned.values());
  let matched = 0;
  const next = [];
  for (const work of list) {
    if (work.observed && samePublishPlatform(work, platform)) continue;
    const row = assigned.get(work.id);
    if (!row) {
      next.push(work);
      continue;
    }
    matched += 1;
    next.push({
      ...work,
      platform,
      observed: false,
      metrics: metricsFromRow(row, now),
    });
  }
  const oldObserved = list.filter((work) => work.observed && samePublishPlatform(work, platform));
  const leftovers = rows.filter((row) => !used.has(row));
  for (const row of leftovers) {
    const key = normalizeTitle(row.title);
    const prev = oldObserved.find((work) => normalizeTitle(work.title) === key);
    next.unshift({
      id: prev?.id || newId(),
      title: row.title,
      platform,
      observed: true,
      niche: prev?.niche || "",
      markedAt: now,
      metrics: metricsFromRow(row, now),
      lesson: null,
    });
  }
  for (const prev of oldObserved) {
    const key = normalizeTitle(prev.title);
    if (leftovers.some((row) => normalizeTitle(row.title) === key)) continue;
    if (marked.some((work) => titlesMatch(work.title, prev.title))) continue;
    next.push(prev);
  }
  const rawText = `${read?.plainText || ""}\n${(read?.blocks || []).map((block) => block?.text || "").join("\n")}`;
  const hasPageMetrics = /完播率|播放量|曝光/.test(rawText) && /涨粉/.test(rawText);
  return { works: next, matched, readCount: rows.length, hasPageMetrics };
}

export async function savePublished(works, storage = globalThis.chrome?.storage?.local) {
  await writeAll(works, storage);
  return works;
}

export function formatCompletion(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 10) / 10;
  return `${rounded}%`;
}

export function formatFollower(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  if (Math.abs(value) >= 10000) {
    const wan = Math.round((value / 10000) * 10) / 10;
    return `${sign}${wan}万`;
  }
  return `${sign}${Math.round(value)}`;
}

export function formatCount(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 10000) {
    const wan = Math.round((value / 10000) * 10) / 10;
    return `${wan}万`;
  }
  return String(Math.round(value));
}

function hasDouyinSample(work) {
  return (
    typeof work?.metrics?.completionRate === "number" &&
    typeof work?.metrics?.followerGain === "number"
  );
}

function hasXhsSample(work) {
  return typeof work?.metrics?.followerGain === "number" && heatScore(work.metrics) != null;
}

function inPlatformSample(work) {
  if (work?.observed) return false;
  return normalizePublishPlatform(work?.platform) === "xhs"
    ? hasXhsSample(work)
    : hasDouyinSample(work);
}

function hasAnyMetric(work) {
  const metrics = work?.metrics;
  if (!metrics) return false;
  return [
    "completionRate",
    "fiveSecondRate",
    "twoSecondBounce",
    "followerGain",
    "views",
    "exposure",
    "likes",
    "collects",
    "comments",
    "shares",
    "clickRate",
  ].some((key) => typeof metrics[key] === "number");
}

function average(nums) {
  if (!nums.length) return null;
  return nums.reduce((sum, n) => sum + n, 0) / nums.length;
}

function numbersOf(works, pick) {
  return works.map(pick).filter((value) => typeof value === "number");
}

function benchmarkFor(works) {
  const sample = works.filter(inPlatformSample);
  const ready = sample.length >= MIN_MEASURED_SAMPLE;
  const five = numbersOf(sample, (work) => work.metrics.fiveSecondRate);
  const bounce = numbersOf(sample, (work) => work.metrics.twoSecondBounce);
  const heats = numbersOf(sample, (work) => heatScore(work.metrics));
  const clicks = numbersOf(sample, (work) => clickRateOf(work.metrics));
  return {
    ready,
    sampleSize: sample.length,
    avgCompletion: ready
      ? average(numbersOf(sample, (work) => work.metrics.completionRate))
      : null,
    avgFollower: ready ? average(numbersOf(sample, (work) => work.metrics.followerGain)) : null,
    avgFiveSecond: five.length >= MIN_MEASURED_SAMPLE ? average(five) : null,
    avgTwoSecondBounce: bounce.length >= MIN_MEASURED_SAMPLE ? average(bounce) : null,
    avgHeat: heats.length >= MIN_MEASURED_SAMPLE ? average(heats) : null,
    avgClick: clicks.length >= MIN_MEASURED_SAMPLE ? average(clicks) : null,
  };
}

function judgeWork(work, stats) {
  const metrics = work?.metrics || {};
  const collected = Boolean(work?.lesson?.text);
  if (work?.observed || !stats.ready) {
    return {
      above: false,
      weak: false,
      finishWeak: false,
      fansWeak: false,
      fiveWeak: false,
      bounceWeak: false,
      heatWeak: false,
      clickWeak: false,
    };
  }
  if (normalizePublishPlatform(work?.platform) === "xhs") {
    const heat = heatScore(metrics);
    const click = clickRateOf(metrics);
    const heatAbove = heat != null && stats.avgHeat != null && heat > stats.avgHeat;
    const fansAbove =
      typeof metrics.followerGain === "number" &&
      stats.avgFollower != null &&
      metrics.followerGain > stats.avgFollower;
    const heatWeak = heat != null && stats.avgHeat != null && heat <= stats.avgHeat;
    const fansWeak =
      typeof metrics.followerGain === "number" &&
      stats.avgFollower != null &&
      metrics.followerGain <= stats.avgFollower;
    const clickWeak = click != null && stats.avgClick != null && click <= stats.avgClick;
    return {
      above: !collected && (heatAbove || fansAbove),
      weak: heatWeak || fansWeak || clickWeak,
      finishWeak: false,
      fansWeak,
      fiveWeak: false,
      bounceWeak: false,
      heatWeak,
      clickWeak,
    };
  }
  const both = hasDouyinSample(work);
  const finishWeak = both && metrics.completionRate <= stats.avgCompletion;
  const fansWeak = both && metrics.followerGain <= stats.avgFollower;
  const fiveWeak =
    typeof metrics.fiveSecondRate === "number" &&
    stats.avgFiveSecond != null &&
    metrics.fiveSecondRate <= stats.avgFiveSecond;
  const bounceWeak =
    typeof metrics.twoSecondBounce === "number" &&
    stats.avgTwoSecondBounce != null &&
    metrics.twoSecondBounce >= stats.avgTwoSecondBounce;
  return {
    above:
      !collected &&
      both &&
      (metrics.completionRate > stats.avgCompletion || metrics.followerGain > stats.avgFollower),
    weak: finishWeak || fansWeak || fiveWeak || bounceWeak,
    finishWeak,
    fansWeak,
    fiveWeak,
    bounceWeak,
    heatWeak: false,
    clickWeak: false,
  };
}

export function annotatePublished(works) {
  const list = Array.isArray(works) ? works : [];
  const douyinWorks = list.filter((work) => normalizePublishPlatform(work.platform) === "douyin");
  const xhsWorks = list.filter((work) => normalizePublishPlatform(work.platform) === "xhs");
  const byPlatform = {
    douyin: benchmarkFor(douyinWorks),
    xhs: benchmarkFor(xhsWorks),
  };
  const rows = list.filter(hasAnyMetric).map((work) => {
    const platform = normalizePublishPlatform(work.platform);
    const benchmark = byPlatform[platform];
    const judged = judgeWork(work, benchmark);
    return {
      ...work,
      platform,
      observed: Boolean(work.observed),
      benchmark,
      aboveAverage: judged.above,
      collected: Boolean(work.lesson?.text),
      hasWeakMetric: judged.weak,
      finishWeak: judged.finishWeak,
      fansWeak: judged.fansWeak,
      fiveWeak: judged.fiveWeak,
      bounceWeak: judged.bounceWeak,
      heatWeak: judged.heatWeak,
      clickWeak: judged.clickWeak,
    };
  });
  rows.sort((a, b) => {
    const rank = (row) => {
      if (row.aboveAverage) return 0;
      if (row.hasWeakMetric && !row.collected) return 1;
      if (row.collected) return 2;
      return 3;
    };
    const diff = rank(a) - rank(b);
    if (diff) return diff;
    return String(b.markedAt || "").localeCompare(String(a.markedAt || ""));
  });
  const pendingCount = list.filter((work) => !hasAnyMetric(work)).length;
  return {
    rows,
    pendingCount,
    ready: byPlatform.douyin.ready || byPlatform.xhs.ready,
    sampleSize: byPlatform.douyin.sampleSize,
    avgCompletion: byPlatform.douyin.avgCompletion,
    avgFollower: byPlatform.douyin.avgFollower,
    byPlatform,
  };
}

export function buildLesson(work, averages = {}) {
  const metrics = work?.metrics || {};
  const bits = [];
  if (normalizePublishPlatform(work?.platform) === "xhs") {
    const heat = heatScore(metrics);
    if (heat != null) {
      const avg =
        typeof averages.avgHeat === "number" ? `，近期平均 ${Math.round(averages.avgHeat)}` : "";
      bits.push(`互动热度 ${Math.round(heat)}${avg}（收藏和评论权重大于点赞）`);
    }
    if (typeof metrics.collects === "number") bits.push(`收藏 ${formatCount(metrics.collects)}`);
    if (typeof metrics.comments === "number") bits.push(`评论 ${formatCount(metrics.comments)}`);
  } else if (typeof metrics.completionRate === "number") {
    const avg =
      typeof averages.avgCompletion === "number"
        ? `，近期平均 ${formatCompletion(averages.avgCompletion)}`
        : "";
    bits.push(`完播 ${formatCompletion(metrics.completionRate)}${avg}`);
  }
  if (typeof metrics.followerGain === "number") {
    const avg =
      typeof averages.avgFollower === "number"
        ? `，近期平均 ${formatFollower(averages.avgFollower)}`
        : "";
    bits.push(`涨粉 ${formatFollower(metrics.followerGain)}${avg}`);
  }
  const lines = [];
  const head = bits.join("；");
  const source = metrics.trafficSource
    ? `${normalizePublishPlatform(work?.platform) === "xhs" ? "流量来源" : "播放来源"}：${metrics.trafficSource}`
    : "";
  const first = [head, source].filter(Boolean).join("。");
  if (first) lines.push(first);
  if (work?.title) lines.push(`标题：${work.title}`);
  if (String(work?.hook || "").trim()) lines.push(`钩子：${String(work.hook).trim()}`);
  if (String(work?.coverHeadline || "").trim()) {
    lines.push(`封面：${String(work.coverHeadline).trim()}`);
  }
  return lines.join("\n");
}

export async function confirmMeasured(id, storage = globalThis.chrome?.storage?.local) {
  const works = await readAll(storage);
  const view = annotatePublished(works);
  const row = view.rows.find((item) => item.id === id);
  if (!row) throw new Error("还没有读到这条的数据");
  if (row.observed) throw new Error("这条还没对上已发布文案");
  if (!row.aboveAverage) throw new Error("这条还没有高于近期平均");
  const lesson = {
    text: buildLesson(row, row.benchmark || view),
    confirmedAt: new Date().toISOString(),
  };
  const next = works.map((work) => (work.id === id ? { ...work, lesson } : work));
  await writeAll(next, storage);
  return next.find((work) => work.id === id);
}

export async function removeMeasured(id, storage = globalThis.chrome?.storage?.local) {
  const works = await readAll(storage);
  const idx = works.findIndex((work) => work.id === id);
  if (idx < 0) throw new Error("找不到这条作品");
  works[idx] = { ...works[idx], lesson: null };
  await writeAll(works, storage);
  return works[idx];
}

export function buildMeasuredSummary(works, { niche, maxChars = 2000 } = {}) {
  const confirmed = (works || []).filter((work) => work.lesson?.text);
  if (!confirmed.length) return "暂无实测";
  const same = confirmed.filter((work) => work.niche === niche);
  const others = confirmed.filter((work) => work.niche !== niche);
  const ordered = [...same, ...others].slice(0, 8);
  let out = ordered
    .map((work, index) => `${index + 1}. [${work.niche || "未分赛道"}]\n${work.lesson.text}`)
    .join("\n");
  if (out.length > maxChars) out = `${out.slice(0, maxChars)}…`;
  return out;
}

export function isTitleMarked(works, title) {
  const key = normalizeTitle(title);
  if (!key) return false;
  return (works || []).some((work) => normalizeTitle(work.title) === key);
}
