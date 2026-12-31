/**
 * 选品到出单的闭环状态。
 * 截图识榜、打分、申样、测试、复盘三选一都记在候选品上。
 */

export const LOOP_LIMIT = 80;
export const TEST_DAYS = 2;
export const SAMPLE_CHECKS = [
  { id: "ordered", label: "已经申样或下单" },
  { id: "arrived", label: "样品到了，货对板" },
  { id: "tasted", label: "自己吃过或用过，能讲真实感受" },
];

const SOURCES = new Set(["rank", "peer", "manual", "pick"]);
const DECISIONS = new Set(["reshoot", "amplify", "drop"]);
const STATUSES = new Set([
  "candidate",
  "picked",
  "sampled",
  "shooting",
  "testing",
  "review",
  "amplify",
  "dropped",
]);

function clip(text, max) {
  const value = String(text || "").trim();
  if (value.length <= max) return value;
  return value.slice(0, max);
}

function newId() {
  if (globalThis.crypto?.randomUUID) return `lp_${crypto.randomUUID()}`;
  return `lp_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export function productKey(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
}

function categoryOf(value) {
  return String(value || "").trim() === "饮品" ? "饮品" : "零食";
}

function sourceOf(value) {
  const source = String(value || "").trim();
  return SOURCES.has(source) ? source : "manual";
}

function statusOf(value) {
  const status = String(value || "").trim();
  return STATUSES.has(status) ? status : "candidate";
}

function decisionOf(value) {
  const decision = String(value || "").trim();
  return DECISIONS.has(decision) ? decision : "";
}

function emptySample() {
  return { ordered: false, arrived: false, tasted: false, note: "" };
}

function normalizeSample(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    ordered: src.ordered === true,
    arrived: src.arrived === true,
    tasted: src.tasted === true,
    note: clip(src.note, 200),
  };
}

function normalizePick(raw) {
  if (!raw || typeof raw !== "object") return null;
  const verdict = clip(raw.verdict, 20);
  const score = Number(raw.score);
  const maxScore = Number(raw.maxScore);
  return {
    status: raw.status === "incomplete" ? "incomplete" : raw.status === "scored" ? "scored" : "",
    verdict,
    score: Number.isFinite(score) ? score : null,
    maxScore: Number.isFinite(maxScore) ? maxScore : null,
    productName: clip(raw.productName, 40),
    sellingPoint: clip(raw.sellingPoint, 300),
    visibleFacts: clip(raw.visibleFacts, 300),
  };
}

export function sampleReady(item) {
  const sample = normalizeSample(item?.sample);
  return sample.ordered && sample.arrived && sample.tasted;
}

export function normalizeLoopItem(raw = {}, { previous } = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const prev = previous && typeof previous === "object" ? previous : {};
  const name = clip(src.name || prev.name, 40);
  const now = new Date().toISOString();
  return {
    id: clip(src.id || prev.id, 80) || newId(),
    name,
    category: categoryOf(src.category || prev.category),
    source: sourceOf(src.source || prev.source),
    sourceNote: clip(src.sourceNote ?? prev.sourceNote, 200),
    status: statusOf(src.status || prev.status),
    pick: Object.prototype.hasOwnProperty.call(src, "pick") ? normalizePick(src.pick) : normalizePick(prev.pick),
    sample: Object.prototype.hasOwnProperty.call(src, "sample") ? normalizeSample(src.sample) : normalizeSample(prev.sample || emptySample()),
    planId: clip(src.planId ?? prev.planId, 80),
    publishedAt: clip(src.publishedAt ?? prev.publishedAt, 40),
    reviewId: clip(src.reviewId ?? prev.reviewId, 80),
    decision: Object.prototype.hasOwnProperty.call(src, "decision") ? decisionOf(src.decision) : decisionOf(prev.decision),
    decisionReason: clip(src.decisionReason ?? prev.decisionReason, 200),
    createdAt: clip(src.createdAt || prev.createdAt, 40) || now,
    updatedAt: clip(src.updatedAt, 40) || now,
  };
}

export function normalizeLoopItems(list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const item = normalizeLoopItem(raw);
    if (!item.name || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    if (out.length >= LOOP_LIMIT) break;
  }
  return out;
}

export function findLoopItem(list, id) {
  const key = String(id || "").trim();
  return normalizeLoopItems(list).find((item) => item.id === key) || null;
}

export function findLoopItemByName(list, name, category) {
  const key = productKey(name);
  if (!key) return null;
  const track = category ? categoryOf(category) : "";
  return (
    normalizeLoopItems(list).find((item) => productKey(item.name) === key && (!track || item.category === track) && item.status !== "dropped") ||
    null
  );
}

export function upsertLoopItem(list, item) {
  const next = normalizeLoopItem(item);
  const current = normalizeLoopItems(list).filter((row) => row.id !== next.id);
  return [next, ...current].slice(0, LOOP_LIMIT);
}

export function addCandidatesFromScan(list, products, { source = "rank", category = "零食" } = {}) {
  let next = normalizeLoopItems(list);
  const added = [];
  for (const product of Array.isArray(products) ? products : []) {
    const name = clip(product?.name, 40);
    if (!name) continue;
    const existing = findLoopItemByName(next, name, category);
    if (existing) continue;
    const item = normalizeLoopItem({
      name,
      category,
      source,
      sourceNote: [product.salesText, product.creator, product.hook, product.note].filter(Boolean).join(" · "),
      status: "candidate",
    });
    next = upsertLoopItem(next, item);
    added.push(item);
  }
  return { items: next, added };
}

function seenValue(seen, label) {
  const row = (Array.isArray(seen) ? seen : []).find((item) => item?.label === label);
  return row?.value ? String(row.value) : "";
}

export function pickSummaryFromResult(result) {
  const seen = Array.isArray(result?.seen) ? result.seen : [];
  const facts = [
    seenValue(seen, "价格") && `价格 ${seenValue(seen, "价格")}`,
    seenValue(seen, "好评率") && `好评 ${seenValue(seen, "好评率")}`,
    seenValue(seen, "近7天") && `近7天 ${seenValue(seen, "近7天")}`,
    seenValue(seen, "外观和场景"),
  ].filter(Boolean);
  return {
    status: result?.status === "incomplete" ? "incomplete" : result?.status === "scored" ? "scored" : "",
    verdict: clip(result?.verdict, 20),
    score: Number.isFinite(Number(result?.score)) ? Number(result.score) : null,
    maxScore: Number.isFinite(Number(result?.maxScore)) ? Number(result.maxScore) : null,
    productName: clip(result?.productName, 40),
    sellingPoint: clip(seenValue(seen, "外观和场景") || result?.verdictDetail, 300),
    visibleFacts: clip(facts.join("，"), 300),
  };
}

export function pickPassed(item) {
  return item?.pick?.status === "scored" && item?.pick?.verdict === "可以带";
}

export function readyToShoot(item) {
  return pickPassed(item) && sampleReady(item);
}

export function shootBlockReason(item) {
  if (!pickPassed(item)) return "还没通过选品。先打分，结论是可以带，才能写脚本。";
  if (!sampleReady(item)) return "申样三步还没勾完。勾完才能写脚本。";
  return "";
}

export function applyPickResult(item, result) {
  const pick = pickSummaryFromResult(result);
  const name = pick.productName || item.name;
  const passed = pick.status === "scored" && pick.verdict === "可以带";
  const later = new Set(["shooting", "testing", "review", "amplify", "dropped"]);
  let status = item.status || "candidate";
  if (status === "dropped") status = "dropped";
  else if (later.has(status)) status = item.status;
  else if (passed) status = sampleReady(item) ? "sampled" : "picked";
  else status = sampleReady(item) ? "sampled" : "candidate";
  return normalizeLoopItem(
    {
      ...item,
      name,
      pick,
      status,
      updatedAt: new Date().toISOString(),
    },
    { previous: item }
  );
}

export function applySample(item, sample) {
  const nextSample = normalizeSample(sample);
  const ready = nextSample.ordered && nextSample.arrived && nextSample.tasted;
  let status = item.status;
  if (item.status === "dropped") status = "dropped";
  else if (ready && (status === "candidate" || status === "picked" || status === "sampled")) status = "sampled";
  else if (!ready && status === "sampled") status = item.pick?.verdict === "可以带" ? "picked" : "candidate";
  return normalizeLoopItem({ ...item, sample: nextSample, status, updatedAt: new Date().toISOString() }, { previous: item });
}

export function deskFieldsFromItem(item) {
  const pick = item?.pick || {};
  return {
    name: clip(item?.name || pick.productName, 40),
    category: categoryOf(item?.category),
    sellingPoint: clip(pick.sellingPoint || item?.sourceNote, 300),
    visibleFacts: clip(pick.visibleFacts, 300),
    extraPrompt:
      item?.decision === "reshoot" || item?.decision === "amplify" || item?.status === "amplify"
        ? "这是同一商品的下一条。换一个开头动作和封面句子，不要重复上一条。"
        : "",
  };
}

export function markLoopPlan(list, { itemId, planId, productName, category }) {
  const items = normalizeLoopItems(list);
  const hit =
    (itemId && items.find((item) => item.id === itemId)) ||
    findLoopItemByName(items, productName, category);
  if (!hit) return items;
  return upsertLoopItem(items, {
    ...hit,
    planId: clip(planId, 80),
    status: hit.status === "testing" || hit.status === "review" ? hit.status : "shooting",
    updatedAt: new Date().toISOString(),
  });
}

export function markLoopPublished(list, { planId, productName, category, publishedAt, published }) {
  const items = normalizeLoopItems(list);
  const hit =
    items.find((item) => planId && item.planId === planId) ||
    findLoopItemByName(items, productName, category);
  if (!hit) return items;
  if (published === false) {
    return upsertLoopItem(items, {
      ...hit,
      publishedAt: "",
      status: hit.planId ? "shooting" : hit.status,
      updatedAt: new Date().toISOString(),
    });
  }
  return upsertLoopItem(items, {
    ...hit,
    planId: clip(planId || hit.planId, 80),
    publishedAt: clip(publishedAt, 40) || new Date().toISOString(),
    status: "testing",
    decision: "",
    decisionReason: "",
    updatedAt: new Date().toISOString(),
  });
}

export function daysBetween(fromIso, today) {
  const start = Date.parse(`${String(fromIso || "").slice(0, 10)}T00:00:00Z`);
  const end = Date.parse(`${String(today || "").slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.floor((end - start) / 86400000);
}

export function reviewDue(item, today) {
  if (!item || item.status === "dropped" || item.decision) return false;
  if (!item.publishedAt) return false;
  return daysBetween(item.publishedAt, today) >= TEST_DAYS;
}

function readCount(value) {
  if (value == null || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function suggestDecision(metrics = {}) {
  const deals = readCount(metrics.dealCount);
  const carts = readCount(metrics.cartOpenCount);
  const plays = readCount(metrics.playCount);
  if (deals != null && deals >= 1) {
    return { decision: "amplify", reason: "已经出单，同品再拍放大。" };
  }
  if (carts != null && carts > 0 && (deals == null || deals === 0)) {
    return { decision: "drop", reason: "有人点了小黄车但没付款，更像选品问题。" };
  }
  if ((plays != null && plays > 0 && (carts == null || carts === 0)) || (carts != null && carts === 0)) {
    return { decision: "reshoot", reason: "点开小黄车的人少，先换开头和封面再拍。" };
  }
  return { decision: "", reason: "数据还不够，先看复盘结论再选。" };
}

export function applyDecision(item, decision, reason = "") {
  const next = decisionOf(decision);
  if (!next) return normalizeLoopItem(item);
  return normalizeLoopItem(
    {
      ...item,
      decision: next,
      decisionReason: clip(reason, 200),
      status: next === "drop" ? "dropped" : "amplify",
      updatedAt: new Date().toISOString(),
    },
    { previous: item }
  );
}

/** 历史版本的复盘记的是「产品 id:版本 id」，也算这个产品。 */
export function loopPlanMatches(loopPlanId, reviewPlanId) {
  if (!loopPlanId || !reviewPlanId) return false;
  return loopPlanId === reviewPlanId || String(reviewPlanId).startsWith(loopPlanId + ":");
}

export function attachReviewToLoop(list, review) {
  const items = normalizeLoopItems(list);
  if (!review || typeof review !== "object") return items;
  const hit =
    items.find((item) => loopPlanMatches(item.planId, review.planId)) ||
    findLoopItemByName(items, review.productName, review.category);
  if (!hit) return items;
  return upsertLoopItem(items, {
    ...hit,
    reviewId: clip(review.id, 80),
    status: hit.decision ? hit.status : "review",
    updatedAt: new Date().toISOString(),
  });
}

export function dailyBoard(list, { today } = {}) {
  const day = String(today || new Date().toISOString().slice(0, 10));
  const items = normalizeLoopItems(list).map((item) => {
    if (reviewDue(item, day) && item.status === "testing") {
      return { ...item, status: "review" };
    }
    return item;
  });
  const groups = {
    score: [],
    sample: [],
    shoot: [],
    wait: [],
    review: [],
    decide: [],
    amplify: [],
  };
  for (const item of items) {
    if (item.status === "dropped") continue;
    if (item.decision === "reshoot" || item.decision === "amplify" || item.status === "amplify") {
      groups.amplify.push(item);
      continue;
    }
    if (item.reviewId && !item.decision) {
      groups.decide.push(item);
      continue;
    }
    if (item.status === "review" || reviewDue(item, day)) {
      groups.review.push(item);
      continue;
    }
    if (item.status === "testing") {
      groups.wait.push(item);
      continue;
    }
    if ((item.status === "sampled" || item.status === "shooting") && (pickPassed(item) || item.planId)) {
      groups.shoot.push(item);
      continue;
    }
    if (pickPassed(item) && !sampleReady(item)) {
      groups.sample.push(item);
      continue;
    }
    groups.score.push(item);
  }
  return { today: day, items, groups };
}

export function statusLabel(item) {
  if (!item) return "";
  if (item.status === "dropped" || item.decision === "drop") return "已放弃";
  if (item.decision === "amplify") return "同品放大";
  if (item.decision === "reshoot") return "同品再拍";
  if (item.reviewId && !item.decision) return "待三选一";
  if (item.status === "review") return "该复盘";
  if (item.status === "testing") return "测试中";
  if (item.status === "shooting") return "待发布";
  if (item.status === "sampled" && pickPassed(item)) return "待拍摄";
  if (pickPassed(item)) return "待申样";
  return "待打分";
}
