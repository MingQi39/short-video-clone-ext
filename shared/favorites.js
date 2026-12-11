/** 生成文案的收藏。同一版正文只收一次，再点一次则取消。 */

const STORAGE_KEY = "favoriteScripts";
export const MAX_FAVORITES = 200;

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

export async function listFavorites(storage = globalThis.chrome?.storage?.local) {
  return sortFavorites(await readAll(storage));
}

export async function removeFavorite(id, storage = globalThis.chrome?.storage?.local) {
  const items = await readAll(storage);
  const next = items.filter((item) => item.id !== id);
  if (next.length === items.length) throw new Error("找不到这条收藏");
  await writeAll(next, storage);
  return sortFavorites(next);
}

export async function toggleFavorite(script, meta = {}, storage = globalThis.chrome?.storage?.local) {
  const fingerprint = scriptFingerprint(script);
  if (!fingerprint) throw new Error("这条还没有可收藏的内容");
  const items = await readAll(storage);
  const existing = items.find((item) => scriptFingerprint(item.script) === fingerprint);
  if (existing) {
    const next = items.filter((item) => scriptFingerprint(item.script) !== fingerprint);
    await writeAll(next, storage);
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
