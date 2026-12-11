const PREFIX = "pageCache:";
const INDEX_KEY = "pageCache:index";
const MAX_ENTRIES = 40;

/** 同一个作品可能带不同的 tracking 参数；只保留能标识内容的查询参数。 */
const KEEP_QUERY_KEYS = ["modal_id", "aweme_id", "note_id", "vid", "id"];

function storageApi(storage) {
  return storage || globalThis.chrome?.storage?.local;
}

export function normalizePageCacheKey(rawUrl, contentId = "") {
  let url;
  try {
    url = new URL(String(rawUrl || ""));
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";

  const host = url.hostname.toLowerCase().replace(/^(?:www|m)\./, "");
  let path = url.pathname || "/";
  path = path.replace(/\/+$/, "") || "/";

  const extraId = String(contentId || "").trim();
  // 抖音作品弹层可能出现在用户页/搜索页，URL 不同但 modal_id 是同一个作品。
  const douyinContentId =
    extraId || url.searchParams.get("modal_id") || url.searchParams.get("aweme_id");
  if (
    host === "douyin.com" &&
    douyinContentId &&
    !/^\/(?:video|note)\/[^/]+$/.test(path)
  ) {
    const base = `douyin.com/video/${douyinContentId}`;
    return extraId && extraId !== douyinContentId ? `${base}#aweme:${extraId}` : base;
  }

  const kept = [];
  for (const key of KEEP_QUERY_KEYS) {
    const value = url.searchParams.get(key);
    if (value) kept.push(`${key}=${value}`);
  }
  let base = `${host}${path}${kept.length ? `?${kept.join("&")}` : ""}`;
  if (
    extraId &&
    host.includes("douyin") &&
    !/^\/(?:video|note)\/\d+/.test(path)
  ) {
    base += `#aweme:${extraId}`;
  }
  return base;
}

export async function loadCachedPage(url, storage = storageApi(), contentId = "") {
  const key = normalizePageCacheKey(url, contentId);
  if (!key || !storage?.get) return null;
  const data = await storage.get(PREFIX + key);
  const entry = data?.[PREFIX + key];
  if (!entry || entry.key !== key || !entry.workspace) return null;
  return entry;
}

export async function saveCachedPage(url, workspace, storage = storageApi()) {
  const key = normalizePageCacheKey(url, workspace?.contentId || "");
  if (!key || !workspace || !storage?.set) return null;

  const entry = {
    key,
    url: String(url || ""),
    savedAt: Date.now(),
    workspace,
  };
  await storage.set({ [PREFIX + key]: entry });

  const indexData = await storage.get(INDEX_KEY);
  const oldIndex = Array.isArray(indexData?.[INDEX_KEY])
    ? indexData[INDEX_KEY]
    : [];
  const nextIndex = [key, ...oldIndex.filter((k) => k !== key)].slice(
    0,
    MAX_ENTRIES
  );
  const staleKeys = oldIndex.filter((k) => !nextIndex.includes(k));
  if (staleKeys.length && storage.remove) {
    await storage.remove(staleKeys.map((k) => PREFIX + k));
  }
  await storage.set({ [INDEX_KEY]: nextIndex });
  return entry;
}

export async function removeCachedPage(url, storage = storageApi(), contentId = "") {
  const key = normalizePageCacheKey(url, contentId);
  if (!key || !storage?.remove) return false;
  await storage.remove(PREFIX + key);
  const indexData = await storage.get(INDEX_KEY);
  const oldIndex = Array.isArray(indexData?.[INDEX_KEY])
    ? indexData[INDEX_KEY]
    : [];
  await storage.set({
    [INDEX_KEY]: oldIndex.filter((k) => k !== key),
  });
  return true;
}
