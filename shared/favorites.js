/** 生成文案的收藏。同一版正文只收一次，再点一次则取消。 */

const STORAGE_KEY = "favoriteScripts";
export const REMOVED_FAVORITES_KEY = "removedFavoriteIds";
export const MAX_FAVORITES = 200;
const MAX_REMOVED = 500;

const TEXT_KEYS = [
  "douyinTitle",
  "douyinDescription",
  "subtitleScript",
  "douyinTopics",
  "hook",
  "suspenseAt",
  "emotionalConflictAt",
  "commentCta",
  "coverHeadline",
  "coverSubline",
  "coverPrompt",
  "coverPromptWide",
  "coverVisual",
  "coverHowTo",
];

function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `fav_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function rememberPlatform(value) {
  const platform = String(value || "").toLowerCase();
  if (platform === "xhs" || platform === "xiaohongshu" || platform === "小红书") return "xhs";
  if (platform === "douyin") return "douyin";
  return "";
}

export function scriptFingerprint(script) {
  const parts = TEXT_KEYS.map((key) => String(script?.[key] ?? "").replace(/\r\n/g, "\n").trim());
  if (parts.every((part) => !part)) return "";
  return parts.join("\u0001");
}

function snapshotScript(script) {
  const snapshot = {};
  for (const key of TEXT_KEYS) snapshot[key] = String(script?.[key] ?? "");
  if (Number.isInteger(script?.index)) snapshot.index = script.index;
  if (Number.isInteger(script?.viralScore)) snapshot.viralScore = script.viralScore;
  if (String(script?.viralReason || "").trim()) {
    snapshot.viralReason = String(script.viralReason).trim();
  }
  return snapshot;
}

export function favoriteTitle(item) {
  const script = item?.script || {};
  const raw = String(
    script.douyinTitle || script.coverHeadline || script.hook || script.subtitleScript || ""
  ).trim();
  const line = raw
    .split("\n")
    .map((part) => part.trim())
    .find(Boolean);
  return line || "未命名文案";
}

export function favoriteSummary(item) {
  const script = item?.script || {};
  const raw = String(script.subtitleScript || script.hook || script.douyinDescription || "").trim();
  return (
    raw
      .split("\n")
      .map((part) => part.trim())
      .find(Boolean) || ""
  );
}

export function favoritePlatformLabel(platform) {
  if (platform === "xhs") return "小红书";
  if (platform === "douyin") return "抖音";
  return "";
}

export function formatFavoriteTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`;
}

function sortFavorites(items) {
  return [...items].sort((a, b) => String(b.savedAt || "").localeCompare(String(a.savedAt || "")));
}

async function readAll(storage) {
  const data = await storage.get([STORAGE_KEY]);
  const list = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
  return list.filter((item) => item && item.id && item.script);
}

async function writeAll(items, storage) {
  await storage.set({ [STORAGE_KEY]: items });
}

export function isScriptFavorited(favorites, script) {
  const fingerprint = scriptFingerprint(script);
  if (!fingerprint) return false;
  return (favorites || []).some((item) => scriptFingerprint(item?.script) === fingerprint);
}

export function rememberRemoval(ids, id) {
  const next = [];
  const seen = new Set();
  const push = (value) => {
    const key = String(value || "").trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    next.push(key);
  };
  for (const value of Array.isArray(ids) ? ids : []) push(value);
  push(id);
  return next.slice(-MAX_REMOVED);
}

export function withoutRemoved(items, removedIds) {
  const gone = new Set(rememberRemoval(removedIds, ""));
  return (Array.isArray(items) ? items : []).filter(
    (item) => item && item.id != null && !gone.has(String(item.id))
  );
}

export function replaceFavoriteScript(items, id, script, { savedAt = new Date().toISOString() } = {}) {
  if (!scriptFingerprint(script)) {
    const error = new Error("改写结果没有可收藏的正文");
    error.code = "BAD_INPUT";
    throw error;
  }
  let found = false;
  const next = (Array.isArray(items) ? items : []).map((item) => {
    if (!item || item.id !== id) return item;
    found = true;
    return {
      ...item,
      savedAt,
      script: snapshotScript(script),
    };
  });
  if (!found) {
    const error = new Error("找不到这条收藏");
    error.code = "NOT_FOUND";
    throw error;
  }
  return next;
}

export function dropFavoriteFromPayload(payload, id) {
  const body = payload && typeof payload === "object" ? payload : {};
  const list = Array.isArray(body.favoriteScripts) ? body.favoriteScripts : [];
  const next = list.filter((item) => item && item.id !== id);
  if (next.length === list.length) {
    const error = new Error("找不到这条收藏");
    error.code = "NOT_FOUND";
    throw error;
  }
  return {
    ...body,
    favoriteScripts: next,
    removedFavoriteIds: rememberRemoval(body.removedFavoriteIds, id),
  };
}

async function readRemoved(storage) {
  const data = await storage.get([REMOVED_FAVORITES_KEY]);
  return data?.[REMOVED_FAVORITES_KEY];
}

async function writeRemoved(id, storage) {
  const removed = rememberRemoval(await readRemoved(storage), id);
  await storage.set({ [REMOVED_FAVORITES_KEY]: removed });
  return removed;
}

export async function listFavorites(storage = globalThis.chrome?.storage?.local) {
  const items = withoutRemoved(await readAll(storage), await readRemoved(storage));
  return sortFavorites(items);
}

export async function updateFavoriteScript(id, script, storage = globalThis.chrome?.storage?.local) {
  const items = await readAll(storage);
  const next = replaceFavoriteScript(items, id, script);
  await writeAll(next, storage);
  return next.find((item) => item.id === id) || null;
}

export async function removeFavorite(id, storage = globalThis.chrome?.storage?.local) {
  const items = await readAll(storage);
  const next = items.filter((item) => item.id !== id);
  if (next.length === items.length) throw new Error("找不到这条收藏");
  await writeAll(next, storage);
  await writeRemoved(id, storage);
  return sortFavorites(withoutRemoved(next, await readRemoved(storage)));
}

export async function toggleFavorite(script, meta = {}, storage = globalThis.chrome?.storage?.local) {
  const fingerprint = scriptFingerprint(script);
  if (!fingerprint) throw new Error("这条还没有可收藏的内容");
  const items = await readAll(storage);
  const existing = items.find((item) => scriptFingerprint(item.script) === fingerprint);
  if (existing) {
    const next = items.filter((item) => scriptFingerprint(item.script) !== fingerprint);
    await writeAll(next, storage);
    await writeRemoved(existing.id, storage);
    return { favorited: false, item: existing };
  }
  const item = {
    id: newId(),
    savedAt: new Date().toISOString(),
    niche: String(meta.niche || "").trim(),
    platform: rememberPlatform(meta.platform),
    sourceTitle: String(meta.sourceTitle || "").trim().slice(0, 200),
    script: snapshotScript(script),
  };
  const next = [item, ...items].slice(0, MAX_FAVORITES);
  await writeAll(next, storage);
  return { favorited: true, item };
}
