import { parseAwemeIdFromUrl } from "./douyin-aweme.js";
import { fetchAsrFromCloud, putAsrToCloud } from "./asr-cloud.js";

export const ASR_STORAGE_KEY = "asrSuccessCache";
const STORAGE_KEY = ASR_STORAGE_KEY;
const MAX_ENTRIES = 200;

function storageApi(storage) {
  // 用 local 持久化，便于跨会话与云端对齐（不再优先 session）
  return storage || globalThis.chrome?.storage?.local;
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

export async function setAsrCache(key, { text, mediaUrl = "", at } = {}, storage = storageApi()) {
  if (!key || !String(text || "").trim() || !storage?.get || !storage?.set) return;
  const data = await storage.get(STORAGE_KEY);
  const map = { ...(data?.[STORAGE_KEY] || {}) };
  map[key] = {
    text: String(text).trim(),
    mediaUrl: mediaUrl || "",
    at: Number(at) || Date.now(),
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

/**
 * 本地 → 云端 查找 ASR。
 * 云端命中会回写本地，避免下次再打接口。
 */
export async function resolveAsrCache(key, settings, storage = storageApi()) {
  if (!key) return null;
  const local = await getAsrCache(key, storage);
  if (local?.text) return { ...local, source: "local" };

  const cloud = await fetchAsrFromCloud(key, settings);
  if (cloud?.text) {
    await setAsrCache(key, cloud, storage);
    return { ...cloud, source: "cloud" };
  }
  return null;
}

/** 写入本地，并在开启云同步时上传服务端 */
export async function persistAsrCache(key, entry, settings, storage = storageApi()) {
  if (!key || !entry?.text) return;
  await setAsrCache(key, entry, storage);
  // 云端失败不阻断主流程
  putAsrToCloud(key, entry, settings).catch(() => {});
}
