import { parseAwemeIdFromUrl } from "./douyin-aweme.js";

const STORAGE_KEY = "asrSuccessCache";
const MAX_ENTRIES = 40;

function storageApi(storage) {
  return storage || globalThis.chrome?.storage?.session || globalThis.chrome?.storage?.local;
}

/** 同一作品 / 同一音轨共用缓存键，避免重复计费调用 */
export function asrCacheKey({ pageUrl = "", mediaUrl = "" } = {}) {
  const awemeId = parseAwemeIdFromUrl(pageUrl);
  if (awemeId) return `aweme:${awemeId}`;
  const media = String(mediaUrl || "").trim();
  if (media) {
    // CDN 带签名的 query 常变，尽量用 path
    try {
      const u = new URL(media);
      return `media:${u.origin}${u.pathname}`;
    } catch {
      return `media:${media.slice(0, 180)}`;
    }
  }
  const page = String(pageUrl || "").trim().split(/[?#]/)[0];
  return page ? `page:${page}` : "";
}

export async function getAsrCache(key, storage = storageApi()) {
  if (!key || !storage?.get) return null;
  const data = await storage.get(STORAGE_KEY);
  const map = data?.[STORAGE_KEY] || {};
  const hit = map[key];
  if (!hit || !String(hit.text || "").trim()) return null;
  return {
    text: String(hit.text).trim(),
    mediaUrl: hit.mediaUrl || "",
    at: hit.at || 0,
  };
}

export async function setAsrCache(key, { text, mediaUrl = "" } = {}, storage = storageApi()) {
  if (!key || !String(text || "").trim() || !storage?.get || !storage?.set) return;
  const data = await storage.get(STORAGE_KEY);
  const map = { ...(data?.[STORAGE_KEY] || {}) };
  map[key] = {
    text: String(text).trim(),
    mediaUrl: mediaUrl || "",
    at: Date.now(),
  };
  const keys = Object.keys(map);
  if (keys.length > MAX_ENTRIES) {
    keys
      .sort((a, b) => (map[a].at || 0) - (map[b].at || 0))
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((k) => delete map[k]);
  }
  await storage.set({ [STORAGE_KEY]: map });
}
