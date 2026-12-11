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

const GENERATION_FIELDS = [
  "generateResult",
  "analysisText",
  "rawOutput",
  "draftId",
  "draftConfirmed",
];

export function generationScore(workspace) {
  if (!workspace || typeof workspace !== "object") return 0;
  const scripts = workspace.generateResult?.scripts;
  if (Array.isArray(scripts) && scripts.length) return 3;
  const analysis = String(
    workspace.analysisText ||
      workspace.rawOutput ||
      workspace.generateResult?.analysis ||
      workspace.generateResult?.rawModelOutput ||
      ""
  ).trim();
  if (analysis) return 2;
  if (workspace.draftId) return 1;
  return 0;
}

/** 新工作区还没有拆解/文案时，保留同一作品缓存里已经生成过的结果。 */
export function mergeWorkspaceKeepGeneration(previous, next) {
  if (!previous) return next;
  if (!next) return previous;
  if (generationScore(next) >= generationScore(previous)) return next;
  const merged = { ...next };
  for (const key of GENERATION_FIELDS) {
    const value = previous[key];
    if (value == null || value === "") continue;
    merged[key] = value;
  }
  return merged;
}

export function workspaceToGenerateResult(workspace) {
  if (!workspace || typeof workspace !== "object") return null;
  const base =
    workspace.generateResult && typeof workspace.generateResult === "object"
      ? workspace.generateResult
      : {};
  const analysis = String(base.analysis || workspace.analysisText || "").trim();
  const rawModelOutput = String(
    base.rawModelOutput || workspace.rawOutput || ""
  ).trim();
  const scripts = Array.isArray(base.scripts) ? base.scripts : [];
  if (!scripts.length && !analysis && !rawModelOutput) return null;
  return { ...base, analysis, rawModelOutput, scripts };
}

export function pageCacheCandidateKeys(url, contentId = "") {
  const keys = [];
  const add = (key) => {
    if (key && !keys.includes(key)) keys.push(key);
  };
  const id = String(contentId || "").trim();
  add(normalizePageCacheKey(url, id));
  add(normalizePageCacheKey(url, ""));
  if (/^\d{6,}$/.test(id)) add(`douyin.com/video/${id}`);
  return keys;
}

function keyHasContentId(key, id) {
  const safe = String(id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:/video/|/note/|#aweme:)${safe}(?:$|[#?])`).test(String(key || ""));
}

function entryMatchesContent(entry, contentId) {
  const id = String(contentId || "").trim();
  if (!id) return true;
  const wsId = String(entry?.workspace?.contentId || "").trim();
  if (wsId && wsId !== id) return false;
  if (wsId === id) return true;
  return keyHasContentId(entry?.key, id);
}

async function readCachedEntry(storage, key) {
  if (!key || !storage?.get) return null;
  const data = await storage.get(PREFIX + key);
  const entry = data?.[PREFIX + key];
  if (!entry || entry.key !== key || !entry.workspace) return null;
  return entry;
}

export async function loadCachedPage(url, storage = storageApi(), contentId = "") {
  const key = normalizePageCacheKey(url, contentId);
  return readCachedEntry(storage, key);
}

/**
 * 推荐流 URL 和 /video/id 会落到不同的 key。
 * 有作品 id 时，在这些 key 里挑拆解/文案最完整的一条。
 */
export async function loadBestCachedPage(url, storage = storageApi(), contentId = "") {
  if (!storage?.get) return null;
  const id = String(contentId || "").trim();
  const keys = new Set(pageCacheCandidateKeys(url, id));
  if (id) {
    const indexData = await storage.get(INDEX_KEY);
    const index = Array.isArray(indexData?.[INDEX_KEY]) ? indexData[INDEX_KEY] : [];
    for (const key of index) {
      if (keyHasContentId(key, id)) keys.add(key);
    }
  }
  let best = null;
  let bestScore = -1;
  for (const key of keys) {
    const entry = await readCachedEntry(storage, key);
    if (!entry) continue;
    if (id && !entryMatchesContent(entry, id)) continue;
    const score = generationScore(entry.workspace);
    const at = Number(entry.savedAt) || 0;
    const bestAt = Number(best?.savedAt) || 0;
    if (!best || score > bestScore || (score === bestScore && at > bestAt)) {
      best = entry;
      bestScore = score;
    }
  }
  return best;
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

async function dropCacheKeys(keys, storage) {
  const list = [...keys].filter(Boolean);
  if (!list.length || !storage?.remove) return false;
  await storage.remove(list.map((key) => PREFIX + key));
  const indexData = await storage.get(INDEX_KEY);
  const oldIndex = Array.isArray(indexData?.[INDEX_KEY])
    ? indexData[INDEX_KEY]
    : [];
  await storage.set({
    [INDEX_KEY]: oldIndex.filter((key) => !list.includes(key)),
  });
  return true;
}

export async function removeCachedPage(url, storage = storageApi(), contentId = "") {
  const key = normalizePageCacheKey(url, contentId);
  if (!key) return false;
  return dropCacheKeys([key], storage);
}

/** 重新获取时清掉这条作品在各个 URL 下的缓存，避免空结果把拆解又合并回来。 */
export async function removeCachedPagesForContent(
  url,
  storage = storageApi(),
  contentId = ""
) {
  const id = String(contentId || "").trim();
  const keys = new Set(pageCacheCandidateKeys(url, id));
  if (id && storage?.get) {
    const indexData = await storage.get(INDEX_KEY);
    const index = Array.isArray(indexData?.[INDEX_KEY]) ? indexData[INDEX_KEY] : [];
    for (const key of index) {
      const entry = await readCachedEntry(storage, key);
      if (entry && entryMatchesContent(entry, id)) keys.add(key);
    }
  }
  return dropCacheKeys(keys, storage);
}
