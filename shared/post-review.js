/**
 * 发布后分析：用数据截图 + 已保存分镜口播复盘。
 * 成交单数优先；复盘经验对用户不可见，生成时内部避开坏点。
 */

const CATEGORIES = ["零食", "饮品"];
const IMAGE_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i;
const REVIEW_LIMIT = 80;
const LESSON_LIMIT = 60;
const COMPARE_LIMIT = 40;

function fail(message, code = "BAD_INPUT") {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function newId(prefix = "rv") {
  if (globalThis.crypto?.randomUUID) return `${prefix}_${crypto.randomUUID()}`;
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function categoryOf(value) {
  const track = String(value || "").trim();
  return CATEGORIES.includes(track) ? track : "";
}

function clip(text, max) {
  const value = String(text || "").trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

export function normalizePublishMeta(input = {}) {
  const postTitle = String(input.postTitle ?? "").trim().slice(0, 80);
  const brief = String(input.brief ?? "").trim().slice(0, 500);
  const topics = String(input.topics ?? "").trim().slice(0, 200);
  return {
    ...(postTitle ? { postTitle } : {}),
    ...(brief ? { brief } : {}),
    ...(topics ? { topics } : {}),
  };
}

export function normalizeReviewImages(value, { max = 6 } = {}) {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  const out = [];
  for (const item of list) {
    const url = String(item || "").trim();
    if (!IMAGE_RE.test(url)) continue;
    out.push(url.replace(/\s+/g, ""));
    if (out.length >= max) break;
  }
  return out;
}

function visionUser(text, images) {
  const content = [{ type: "text", text }];
  for (const url of images) {
    content.push({ type: "image_url", image_url: { url } });
  }
  return { role: "user", content };
}

function emptyMetrics() {
  return {
    playCount: null,
    dealCount: null,
    conversionRate: null,
    finishRate: null,
    likeCount: null,
    commentCount: null,
    collectCount: null,
    shareCount: null,
    cartOpenCount: null,
    notes: "",
  };
}

function readNumber(value) {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = String(value).trim().replace(/,/g, "");
  if (!text || /看不清|未知|null|undefined/i.test(text)) return null;
  const wan = text.match(/^([0-9]+(?:\.[0-9]+)?)\s*万$/);
  if (wan) return Math.round(Number(wan[1]) * 10000);
  const num = Number(text.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(num) ? num : null;
}

export function parseReviewMetrics(raw) {
  const text = String(raw || "").trim();
  if (!text) return emptyMetrics();
  let data = null;
  try {
    const match = text.match(/\{[\s\S]*\}/);
    data = JSON.parse(match ? match[0] : text);
  } catch {
    return emptyMetrics();
  }
  if (!data || typeof data !== "object") return emptyMetrics();
  return {
    playCount: readNumber(data.playCount),
    dealCount: readNumber(data.dealCount),
    conversionRate: readNumber(data.conversionRate),
    finishRate: readNumber(data.finishRate),
    likeCount: readNumber(data.likeCount),
    commentCount: readNumber(data.commentCount),
    collectCount: readNumber(data.collectCount),
    shareCount: readNumber(data.shareCount),
    cartOpenCount: readNumber(data.cartOpenCount),
    notes: clip(data.notes, 200),
  };
}

export function buildMetricsExtractMessages({ workImages, dealImages } = {}) {
  const images = [
    ...normalizeReviewImages(workImages, { max: 4 }),
    ...normalizeReviewImages(dealImages, { max: 4 }),
  ];
  if (!images.length) fail("先上传作品数据或带货成交截图");
  return [
    {
      role: "system",
      content:
        "你在读抖音作品数据和带货成交截图。只输出 JSON。看不清的字段填 null，不要猜，不要编数字。",
    },
    visionUser(
      `从图里读出这些字段，看不清就填 null：
{
  "playCount": null,
  "dealCount": null,
  "conversionRate": null,
  "finishRate": null,
  "likeCount": null,
  "commentCount": null,
  "collectCount": null,
  "shareCount": null,
  "cartOpenCount": null,
  "notes": ""
}
说明：
- playCount 播放
- dealCount 成交单数 / 成交订单
- conversionRate 成交相对播放的转化，能直接读到就填，读不到就 null
- finishRate 完播率
- likeCount 点赞
- commentCount 评论
- collectCount 收藏
- shareCount 转发 / 分享
- cartOpenCount 打开小黄车 / 商品点击
- notes 只写图上和其他字段有关、但上面装不下的一句，没有就空字符串
只输出 JSON。`,
      images
    ),
  ];
}

function formatBeats(beats) {
  return (Array.isArray(beats) ? beats : [])
    .map((beat, index) => {
      const time = String(beat?.time || "").trim();
      const visual = String(beat?.visual || "").trim();
      const spoken = String(beat?.spoken || beat?.caption || "").trim();
      if (!visual && !spoken) return "";
      return `${index + 1}. ${[time, visual, spoken].filter(Boolean).join(" | ")}`;
    })
    .filter(Boolean)
    .join("\n");
}

function formatMetrics(metrics) {
  const m = metrics && typeof metrics === "object" ? metrics : emptyMetrics();
  const row = (label, value) => `${label}：${value == null || value === "" ? "未识别" : value}`;
  return [
    row("成交单数", m.dealCount),
    row("播放", m.playCount),
    row("转化", m.conversionRate),
    row("完播", m.finishRate),
    row("点赞", m.likeCount),
    row("评论", m.commentCount),
    row("收藏", m.collectCount),
    row("转发", m.shareCount),
    row("打开小黄车", m.cartOpenCount),
    m.notes ? `备注：${m.notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildPostReviewMessages({
  category,
  script,
  beats,
  postTitle,
  brief,
  topics,
  metrics,
  knowledge,
  coverImages,
  keyframeImages,
} = {}) {
  const track = categoryOf(category) || "零食或饮品";
  const spoken = String(script || "").trim().slice(0, 4000);
  const shotLines = formatBeats(beats);
  const hasOther = Boolean(
    normalizePublishMeta({ postTitle, brief, topics }).postTitle
    || normalizePublishMeta({ postTitle, brief, topics }).brief
    || normalizePublishMeta({ postTitle, brief, topics }).topics
    || normalizeReviewImages(coverImages, { max: 2 }).length
    || normalizeReviewImages(keyframeImages, { max: 4 }).length
    || (metrics && typeof metrics === "object" && Object.values(metrics).some((value) => value != null && value !== ""))
  );
  if (spoken.length < 8 && !shotLines && !hasOther) fail("先选已发布脚本、粘贴口播，或上传截图");
  const meta = normalizePublishMeta({ postTitle, brief, topics });
  const known = String(knowledge || "").trim().slice(0, 2800);
  const images = [
    ...normalizeReviewImages(coverImages, { max: 2 }),
    ...normalizeReviewImages(keyframeImages, { max: 4 }),
  ];
  const text = `品类：${track}
标题：${meta.postTitle || "无"}
简介：${meta.brief || "无"}
话题：${meta.topics || "无"}

口播：
${spoken || "无"}

分镜：
${shotLines || "无"}

数据（看不清的已标未识别，不要补猜）：
${formatMetrics(metrics)}

${known ? `知识库要点：\n${known}` : ""}

判断这条好不好，主要看成交单数。播放、转化、完播、点赞、评论、收藏、转发、打开小黄车一起看；和其他指标冲突时，以成交单数为准。
不要分析成片视频本身。结论尽量落到具体句子或具体画面。
也要写下一条可以怎么改。卖得不好的要写清哪里不行。

只按下面格式输出：
## 结论
一句话，写好还是不好，并点明成交依据。
## 为什么
3 到 6 条，尽量点到具体句子或画面。
## 下一条怎么改
3 到 6 条，可执行。
## 内部经验
避开：
- 以后不要再做的点，换产品还能用；没有就写没有
可参考：
- 以后可以再用的点；没有也不强求，写没有
`;
  if (!images.length) {
    return [
      {
        role: "system",
        content:
          "你在复盘零食或饮品桌拍带货视频。以成交单数为准。不要编造看不清的数据。只按指定格式输出。",
      },
      { role: "user", content: text },
    ];
  }
  return [
    {
      role: "system",
      content:
        "你在复盘零食或饮品桌拍带货视频。以成交单数为准。封面和关键画面只作辅助。不要编造看不清的数据。只按指定格式输出。",
    },
    visionUser(text, images),
  ];
}

function section(raw, title) {
  const text = String(raw || "").replace(/\r\n/g, "\n");
  const re = new RegExp(`(?:^|\\n)##\\s*${title}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`);
  return (text.match(re)?.[1] || "").trim();
}

function bulletLines(block) {
  return String(block || "")
    .split("\n")
    .map((line) => line.replace(/^[-*•]\s+/, "").replace(/^\d+[.)、]\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 8);
}

export function parsePostReview(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n").trim();
  if (!text) fail("没有分析结果", "BAD_OUTPUT");
  const verdict = section(text, "结论") || clip(text, 120);
  const reasons = bulletLines(section(text, "为什么"));
  const nextActions = bulletLines(section(text, "下一条怎么改"));
  const lessonBlock = section(text, "内部经验");
  const avoid = [];
  const keep = [];
  let mode = "";
  for (const line of String(lessonBlock || "").split("\n")) {
    const cleaned = line.replace(/^[-*•]\s+/, "").trim();
    if (!cleaned) continue;
    if (/^避开/.test(cleaned)) {
      mode = "avoid";
      const rest = cleaned.replace(/^避开\s*[:：]?\s*/, "");
      if (rest && rest !== "没有") avoid.push(rest.slice(0, 48));
      continue;
    }
    if (/^可参考/.test(cleaned)) {
      mode = "keep";
      const rest = cleaned.replace(/^可参考\s*[:：]?\s*/, "");
      if (rest && rest !== "没有") keep.push(rest.slice(0, 48));
      continue;
    }
    if (cleaned === "没有") continue;
    if (mode === "avoid") avoid.push(cleaned.slice(0, 48));
    if (mode === "keep") keep.push(cleaned.slice(0, 48));
  }
  return {
    verdict: clip(verdict, 160),
    reasons,
    nextActions,
    lessons: {
      avoid: avoid.slice(0, 6),
      keep: keep.slice(0, 6),
    },
    raw: text.slice(0, 6000),
  };
}

export function normalizeReviewRecord(input = {}, { previous } = {}) {
  const prev = previous && typeof previous === "object" ? previous : {};
  const now = new Date().toISOString();
  const category = categoryOf(input.category ?? prev.category) || categoryOf(prev.category) || "零食";
  const meta = normalizePublishMeta({
    postTitle: input.postTitle ?? prev.postTitle,
    brief: input.brief ?? prev.brief,
    topics: input.topics ?? prev.topics,
  });
  const replaceList = (next, old, max) => {
    if (Object.prototype.hasOwnProperty.call(input, next)) {
      return normalizeReviewImages(input[next], { max });
    }
    return normalizeReviewImages(old, { max });
  };
  const script = Object.prototype.hasOwnProperty.call(input, "script")
    ? String(input.script || "").trim().slice(0, 4000)
    : String(prev.script || "").trim().slice(0, 4000);
  const beats = Object.prototype.hasOwnProperty.call(input, "beats")
    ? Array.isArray(input.beats)
      ? input.beats
      : []
    : Array.isArray(prev.beats)
      ? prev.beats
      : [];
  const productName = String(input.productName ?? prev.productName ?? "").trim().slice(0, 40);
  const planId = String(input.planId ?? prev.planId ?? "").trim();
  const source = String(input.source ?? prev.source ?? (planId ? "plan" : "manual")).trim();
  return {
    id: String(input.id || prev.id || newId("rv")),
    planId: planId || undefined,
    source: source === "manual" ? "manual" : "plan",
    category,
    productName: productName || undefined,
    script,
    beats,
    ...meta,
    coverImages: replaceList("coverImages", prev.coverImages, 2),
    workImages: replaceList("workImages", prev.workImages, 4),
    dealImages: replaceList("dealImages", prev.dealImages, 4),
    keyframeImages: replaceList("keyframeImages", prev.keyframeImages, 4),
    metrics: Object.prototype.hasOwnProperty.call(input, "metrics")
      ? input.metrics || emptyMetrics()
      : prev.metrics || emptyMetrics(),
    analysis: Object.prototype.hasOwnProperty.call(input, "analysis") ? input.analysis || null : prev.analysis || null,
    createdAt: prev.createdAt || now,
    updatedAt: now,
  };
}

export function upsertPostReview(list, record) {
  const item = normalizeReviewRecord(record);
  const existing = Array.isArray(list) ? list : [];
  const without = existing.filter((entry) => entry?.id !== item.id && !(item.planId && entry?.planId === item.planId));
  return [item, ...without].slice(0, REVIEW_LIMIT);
}

export function findReviewForPlan(list, planId) {
  const id = String(planId || "").trim();
  if (!id) return null;
  return (Array.isArray(list) ? list : []).find((item) => item?.planId === id) || null;
}

export function mergePostLessons(existing, { category, avoid, keep, reviewId } = {}) {
  const track = categoryOf(category);
  if (!track) return Array.isArray(existing) ? existing : [];
  const now = new Date().toISOString();
  const fresh = [];
  for (const text of Array.isArray(avoid) ? avoid : []) {
    const line = clip(text, 48);
    if (!line || line === "没有") continue;
    fresh.push({ id: newId("ls"), category: track, kind: "avoid", text: line, reviewId, createdAt: now });
  }
  for (const text of Array.isArray(keep) ? keep : []) {
    const line = clip(text, 48);
    if (!line || line === "没有") continue;
    fresh.push({ id: newId("ls"), category: track, kind: "keep", text: line, reviewId, createdAt: now });
  }
  const seen = new Set(fresh.map((item) => `${item.category}|${item.kind}|${item.text}`));
  const kept = [];
  for (const item of Array.isArray(existing) ? existing : []) {
    const itemCategory = categoryOf(item?.category);
    const kind = item?.kind === "keep" ? "keep" : item?.kind === "avoid" ? "avoid" : "";
    const text = clip(item?.text, 48);
    if (!itemCategory || !kind || !text) continue;
    const key = `${itemCategory}|${kind}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({
      id: String(item.id || newId("ls")),
      category: itemCategory,
      kind,
      text,
      reviewId: item.reviewId,
      createdAt: item.createdAt || now,
    });
  }
  return [...fresh, ...kept].slice(0, LESSON_LIMIT);
}

/** 生成脚本时内部带上。不对用户展示。 */
export function postLessonBlock({ lessons, category } = {}) {
  const track = categoryOf(category);
  if (!track) return "";
  const list = (Array.isArray(lessons) ? lessons : []).filter((item) => item?.category === track);
  const avoid = list.filter((item) => item.kind === "avoid").slice(0, 8).map((item) => `- ${item.text}`);
  const keep = list.filter((item) => item.kind === "keep").slice(0, 6).map((item) => `- ${item.text}`);
  if (!avoid.length && !keep.length) return "";
  const parts = ["### 发布复盘（内部，勿写进成片说明）"];
  if (avoid.length) parts.push("避开这些：", ...avoid);
  if (keep.length) parts.push("有就用、没有不强求：", ...keep);
  return parts.join("\n");
}

export function buildCompareMessages({ reviews, knowledge } = {}) {
  const items = (Array.isArray(reviews) ? reviews : []).filter(Boolean).slice(0, 6);
  if (items.length < 2) fail("至少选两条再对比");
  const known = String(knowledge || "").trim().slice(0, 1800);
  const body = items
    .map((item, index) => {
      const meta = normalizePublishMeta(item);
      return `### 视频${index + 1}
品类：${item.category || "无"}
产品：${item.productName || "无"}
标题：${meta.postTitle || "无"}
简介：${meta.brief || "无"}
话题：${meta.topics || "无"}
口播：${clip(item.script, 800) || "无"}
数据：
${formatMetrics(item.metrics)}
已有结论：${item.analysis?.verdict || "无"}`;
    })
    .join("\n\n");
  return [
    {
      role: "system",
      content:
        "你在对比零食或饮品桌拍带货视频。每条都要单独写为什么好或不好，不要只写彼此的差别。以成交单数为准。只按指定格式输出。",
    },
    {
      role: "user",
      content: `${body}

${known ? `知识库要点：\n${known}\n` : ""}
对每一条都写自己的好坏，并落到具体句子或画面。最后可写共同启发。

输出格式：
## 视频1
结论：
为什么：
## 视频2
结论：
为什么：
（有更多视频就继续）
## 共同启发
- `,
    },
  ];
}

export function parseCompareResult(raw, count = 2) {
  const text = String(raw || "").replace(/\r\n/g, "\n").trim();
  if (!text) fail("没有对比结果", "BAD_OUTPUT");
  const items = [];
  for (let i = 1; i <= Math.max(2, count); i += 1) {
    const block = section(text, `视频${i}`);
    if (!block) continue;
    const verdict = (block.match(/结论\s*[:：]\s*([\s\S]*?)(?=\n为什么\s*[:：]|$)/) || [])[1]?.trim() || clip(block, 120);
    const why = (block.match(/为什么\s*[:：]\s*([\s\S]*)$/) || [])[1]?.trim() || "";
    items.push({
      index: i,
      verdict: clip(verdict, 160),
      reasons: bulletLines(why),
    });
  }
  return {
    items,
    shared: bulletLines(section(text, "共同启发")),
    raw: text.slice(0, 8000),
  };
}

export function upsertComparison(list, record) {
  const now = new Date().toISOString();
  const item = {
    id: String(record?.id || newId("cp")),
    reviewIds: (Array.isArray(record?.reviewIds) ? record.reviewIds : []).map((id) => String(id)).filter(Boolean).slice(0, 6),
    category: categoryOf(record?.category) || undefined,
    result: record?.result || null,
    createdAt: record?.createdAt || now,
    updatedAt: now,
  };
  if (item.reviewIds.length < 2) fail("至少选两条再对比");
  const existing = Array.isArray(list) ? list : [];
  return [item, ...existing.filter((entry) => entry?.id !== item.id)].slice(0, COMPARE_LIMIT);
}
