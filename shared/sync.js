/** 云同步：设置 + 经验库 + 收藏文案 + 已发布实测 + 侧栏会话；连接凭据仅留本地 */

import { REMOVED_FAVORITES_KEY, rememberRemoval, withoutRemoved } from "./favorites.js";

export const SYNC_META_KEYS = [
  "syncEnabled",
  "syncBaseUrl",
  "authAccessToken",
  "authRefreshToken",
  "authExpiresAt",
  "authUserId",
  "authUserName",
  "authUsernameRemember",
  "syncRevision",
  "syncUpdatedAt",
  "syncLastPulledAt",
  "syncLastPushedAt",
];

export const DEFAULT_SYNC_BASE_URL = "https://ops.houmq.cn/sv-sync";

function resolveSyncBearer(settings) {
  const access = String(settings?.authAccessToken || "").trim();
  if (access) return access;
  return String(settings?.syncToken || "").trim();
}

export function isSyncActive(settings) {
  if (String(settings?.authAccessToken || "").trim()) return true;
  if (String(settings?.syncToken || "").trim().length >= 16 && settings?.syncEnabled) return true;
  return false;
}

/** 参与云端快照的设置字段（含 API Key） */
export const SYNC_SETTING_KEYS = [
  "providerId",
  "apiBaseUrl",
  "apiKey",
  "model",
  "asrApiKey",
  "asrResourceId",
  "asrAutoOnExtract",
  "defaultNiche",
  "defaultDurationSec",
  "minViralScore",
  "customPrompt",
  "promptMode",
  "useBuiltinPrompt",
];

const PLAYBOOK_KEY = "playbookEntries";
const PUBLISHED_KEY = "publishedWorks";
const FAVORITES_KEY = "favoriteScripts";
const SESSION_KEY = "panelWorkingSession";
const ASR_KEY = "asrSuccessCache";
const NICHE_RESEARCH_KEY = "nicheResearch";
const REVISION_KEY = "syncRevision";

export function normalizeSyncBaseUrl(url) {
  return String(url || "")
    .trim()
    .replace(/\/+$/, "");
}

export function validateSyncConfig(settings) {
  if (!isSyncActive(settings)) {
    return { ok: false, error: "请先登录云同步账号" };
  }
  const baseUrl = normalizeSyncBaseUrl(settings?.syncBaseUrl || DEFAULT_SYNC_BASE_URL);
  const token = resolveSyncBearer(settings);
  if (!baseUrl) return { ok: false, error: "请填写同步服务地址" };
  try {
    const u = new URL(baseUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") {
      return { ok: false, error: "同步地址须为 http(s)" };
    }
  } catch {
    return { ok: false, error: "同步地址无效" };
  }
  if (!token) return { ok: false, error: "请先登录云同步账号" };
  return { ok: true, baseUrl, token };
}

export function pickSyncedSettings(settings) {
  const out = {};
  for (const k of SYNC_SETTING_KEYS) {
    if (settings && k in settings) out[k] = settings[k];
  }
  return out;
}

function blankText(value) {
  return value == null || (typeof value === "string" && !String(value).trim());
}

/** 云端这些字段是空的时候，不能把本机已经写上的内容清掉。 */
const KEEP_LOCAL_TEXT_KEYS = [
  "customPrompt",
  "defaultNiche",
  "apiKey",
  "model",
  "asrApiKey",
  "apiBaseUrl",
  "providerId",
  "asrResourceId",
];

export function mergeSyncedSettings(localSettings, remoteSettings) {
  const local = pickSyncedSettings(localSettings || {});
  const remote = pickSyncedSettings(remoteSettings || {});
  const settings = { ...local, ...remote };
  let preserved = false;
  for (const key of KEEP_LOCAL_TEXT_KEYS) {
    if (blankText(remote[key]) && !blankText(local[key])) {
      settings[key] = local[key];
      preserved = true;
    }
  }
  if (blankText(remote.customPrompt) && !blankText(local.customPrompt)) {
    if (local.promptMode) settings.promptMode = local.promptMode;
    if (typeof local.useBuiltinPrompt === "boolean") {
      settings.useBuiltinPrompt = local.useBuiltinPrompt;
    }
  }
  return { settings, preserved };
}

function mergeList(localList, remoteList, remoteHasField) {
  const local = Array.isArray(localList) ? localList : [];
  if (!remoteHasField) return { list: local, preserved: local.length > 0 };
  const remote = Array.isArray(remoteList) ? remoteList : [];
  if (!remote.length) return { list: local, preserved: local.length > 0 };
  const seen = new Set();
  for (const item of remote) {
    if (item && item.id != null) seen.add(String(item.id));
  }
  const extras = local.filter((item) => item && item.id != null && !seen.has(String(item.id)));
  if (!extras.length) return { list: remote, preserved: false };
  return { list: [...remote, ...extras], preserved: true };
}

function preferPlaybookEntry(localItem, remoteItem) {
  const localConfirmed = localItem?.status === "confirmed";
  const remoteConfirmed = remoteItem?.status === "confirmed";
  if (localConfirmed !== remoteConfirmed) return localConfirmed ? localItem : remoteItem;
  const localTime = String(localItem?.confirmedAt || localItem?.createdAt || "");
  const remoteTime = String(remoteItem?.confirmedAt || remoteItem?.createdAt || "");
  if (localTime && remoteTime && localTime !== remoteTime) {
    return localTime > remoteTime ? localItem : remoteItem;
  }
  return remoteItem;
}

/** 同一条经验：已采纳的不能被云端旧草稿盖回去。 */
function mergePlaybookList(localList, remoteList, remoteHasField) {
  const local = Array.isArray(localList) ? localList : [];
  if (!remoteHasField) return { list: local, preserved: local.length > 0 };
  const remote = Array.isArray(remoteList) ? remoteList : [];
  if (!remote.length) return { list: local, preserved: local.length > 0 };
  const localById = new Map();
  for (const item of local) {
    if (item && item.id != null) localById.set(String(item.id), item);
  }
  const seen = new Set();
  let preserved = false;
  const merged = remote.map((item) => {
    if (!item || item.id == null) return item;
    const id = String(item.id);
    seen.add(id);
    const localItem = localById.get(id);
    if (!localItem) return item;
    const next = preferPlaybookEntry(localItem, item);
    if (next !== item) preserved = true;
    return next;
  });
  for (const item of local) {
    if (!item || item.id == null || seen.has(String(item.id))) continue;
    merged.push(item);
    preserved = true;
  }
  return { list: merged, preserved };
}

function mergeNicheResearch(localResearch, remoteResearch, remoteHasField) {
  const local =
    localResearch && typeof localResearch === "object" && !Array.isArray(localResearch)
      ? localResearch
      : {};
  if (!remoteHasField) return { research: local, preserved: Object.keys(local).length > 0 };
  const remote =
    remoteResearch && typeof remoteResearch === "object" && !Array.isArray(remoteResearch)
      ? remoteResearch
      : {};
  if (!Object.keys(remote).length && Object.keys(local).length) {
    return { research: local, preserved: true };
  }
  const keptLocalKey = Object.keys(local).some((key) => !(key in remote));
  return { research: { ...local, ...remote }, preserved: keptLocalKey };
}

function sessionHasWork(session) {
  if (!session || typeof session !== "object") return false;
  const scripts = session.generateResult?.scripts;
  if (Array.isArray(scripts) && scripts.length) return true;
  return Boolean(
    String(session.title || "").trim() ||
      String(session.scriptText || "").trim() ||
      String(session.analysisText || "").trim() ||
      String(session.rawOutput || "").trim() ||
      String(session.promptOverride || "").trim()
  );
}

function mergePanelSession(localSession, remoteSession, remoteHasField) {
  const local = localSession && typeof localSession === "object" ? localSession : null;
  if (!remoteHasField) return { session: local, preserved: sessionHasWork(local) };
  const remote = remoteSession && typeof remoteSession === "object" ? remoteSession : null;
  if (!remote) return { session: local, preserved: sessionHasWork(local) };
  if (!sessionHasWork(remote) && sessionHasWork(local)) {
    return { session: local, preserved: true };
  }
  const promptOverride = blankText(remote.promptOverride)
    ? local?.promptOverride || ""
    : remote.promptOverride;
  const preserved = blankText(remote.promptOverride) && !blankText(local?.promptOverride);
  return {
    session: preserved ? { ...remote, promptOverride } : remote,
    preserved,
  };
}

export function mergeAsrMaps(localMap = {}, remoteMap = {}) {
  const out = { ...(localMap && typeof localMap === "object" ? localMap : {}) };
  for (const [k, v] of Object.entries(remoteMap && typeof remoteMap === "object" ? remoteMap : {})) {
    if (!v || !String(v.text || "").trim()) continue;
    const cur = out[k];
    if (!cur || (Number(v.at) || 0) >= (Number(cur.at) || 0)) {
      out[k] = {
        text: String(v.text).trim(),
        mediaUrl: v.mediaUrl || "",
        at: Number(v.at) || Date.now(),
      };
    }
  }
  return out;
}

function unionRemoved(localRemoved, remoteRemoved, remoteHasRemoved) {
  let ids = rememberRemoval(localRemoved, "");
  if (!remoteHasRemoved) return ids;
  for (const id of Array.isArray(remoteRemoved) ? remoteRemoved : []) {
    ids = rememberRemoval(ids, id);
  }
  return ids;
}

function mergeFavorites(localList, remoteList, remoteHasField, localRemoved, remoteRemoved, remoteHasRemoved) {
  const removed = unionRemoved(localRemoved, remoteRemoved, remoteHasRemoved);
  const local = withoutRemoved(localList, removed);
  const localCount = (Array.isArray(localList) ? localList : []).filter((item) => item && item.id != null).length;
  if (!remoteHasField) {
    return { list: local, removed, preserved: local.length !== localCount };
  }
  const remoteRaw = Array.isArray(remoteList) ? remoteList : [];
  if (!remoteRaw.length && !removed.length) {
    return { list: local, removed, preserved: local.length > 0 };
  }
  const remote = withoutRemoved(remoteRaw, removed);
  const seen = new Set(remote.map((item) => String(item.id)));
  const extras = local.filter((item) => item && item.id != null && !seen.has(String(item.id)));
  const remoteDropped = remoteRaw.some((item) => item && item.id != null && !remote.includes(item));
  return {
    list: [...remote, ...extras],
    removed,
    preserved: extras.length > 0 || remoteDropped,
  };
}

export function buildSyncPayload({
  settings,
  playbookEntries,
  publishedWorks,
  favoriteScripts,
  removedFavoriteIds,
  panelSession,
  asrSuccessCache,
  nicheResearch,
}) {
  return {
    version: 1,
    settings: pickSyncedSettings(settings || {}),
    playbookEntries: Array.isArray(playbookEntries) ? playbookEntries : [],
    publishedWorks: Array.isArray(publishedWorks) ? publishedWorks : [],
    favoriteScripts: Array.isArray(favoriteScripts) ? favoriteScripts : [],
    removedFavoriteIds: rememberRemoval(removedFavoriteIds, ""),
    panelSession: panelSession && typeof panelSession === "object" ? panelSession : null,
    asrSuccessCache:
      asrSuccessCache && typeof asrSuccessCache === "object" ? asrSuccessCache : {},
    nicheResearch:
      nicheResearch && typeof nicheResearch === "object" && !Array.isArray(nicheResearch)
        ? nicheResearch
        : {},
    clientUpdatedAt: new Date().toISOString(),
  };
}

export async function collectLocalPayload(storage = globalThis.chrome?.storage?.local) {
  const keys = [
    ...SYNC_SETTING_KEYS,
    PLAYBOOK_KEY,
    PUBLISHED_KEY,
    FAVORITES_KEY,
    REMOVED_FAVORITES_KEY,
    SESSION_KEY,
    ASR_KEY,
    NICHE_RESEARCH_KEY,
    REVISION_KEY,
  ];
  const data = await storage.get(keys);
  const settings = {};
  for (const k of SYNC_SETTING_KEYS) settings[k] = data[k];
  return {
    revision: Number(data[REVISION_KEY]) || 0,
    payload: buildSyncPayload({
      settings,
      playbookEntries: data[PLAYBOOK_KEY],
      publishedWorks: data[PUBLISHED_KEY],
      favoriteScripts: data[FAVORITES_KEY],
      removedFavoriteIds: data[REMOVED_FAVORITES_KEY],
      panelSession: data[SESSION_KEY],
      asrSuccessCache: data[ASR_KEY],
      nicheResearch: data[NICHE_RESEARCH_KEY],
    }),
  };
}

export async function applyRemotePayload(payload, storage = globalThis.chrome?.storage?.local, meta = {}) {
  if (!payload || typeof payload !== "object") {
    throw new Error("远端快照为空");
  }
  const local = await storage.get([
    ASR_KEY,
    PLAYBOOK_KEY,
    PUBLISHED_KEY,
    FAVORITES_KEY,
    REMOVED_FAVORITES_KEY,
    SESSION_KEY,
    NICHE_RESEARCH_KEY,
    ...SYNC_SETTING_KEYS,
  ]);
  const localSettings = {};
  for (const key of SYNC_SETTING_KEYS) {
    if (local && key in local) localSettings[key] = local[key];
  }
  const mergedSettings = mergeSyncedSettings(localSettings, payload.settings || {});
  const playbook = mergePlaybookList(
    local?.[PLAYBOOK_KEY],
    payload.playbookEntries,
    Array.isArray(payload.playbookEntries)
  );
  const published = mergeList(
    local?.[PUBLISHED_KEY],
    payload.publishedWorks,
    Array.isArray(payload.publishedWorks)
  );
  const favorites = mergeFavorites(
    local?.[FAVORITES_KEY],
    payload.favoriteScripts,
    Array.isArray(payload.favoriteScripts),
    local?.[REMOVED_FAVORITES_KEY],
    payload.removedFavoriteIds,
    Array.isArray(payload.removedFavoriteIds)
  );
  const niche = mergeNicheResearch(
    local?.[NICHE_RESEARCH_KEY],
    payload.nicheResearch,
    payload.nicheResearch &&
      typeof payload.nicheResearch === "object" &&
      !Array.isArray(payload.nicheResearch)
  );
  const session = mergePanelSession(
    local?.[SESSION_KEY],
    payload.panelSession,
    payload.panelSession && typeof payload.panelSession === "object"
  );
  const mergedAsr = mergeAsrMaps(local?.[ASR_KEY], payload.asrSuccessCache);
  const patch = {
    ...mergedSettings.settings,
    [PLAYBOOK_KEY]: playbook.list,
    [PUBLISHED_KEY]: published.list,
    [FAVORITES_KEY]: favorites.list,
    [REMOVED_FAVORITES_KEY]: favorites.removed,
    [ASR_KEY]: mergedAsr,
  };
  if (session.session) patch[SESSION_KEY] = session.session;
  if (niche.research && Object.keys(niche.research).length) {
    patch[NICHE_RESEARCH_KEY] = niche.research;
  }
  if (meta.revision != null) patch[REVISION_KEY] = Number(meta.revision) || 0;
  if (meta.updatedAt) patch.syncUpdatedAt = meta.updatedAt;
  if (meta.pulledAt) patch.syncLastPulledAt = meta.pulledAt;
  await storage.set(patch);
  const preserved = Boolean(
    mergedSettings.preserved ||
      playbook.preserved ||
      published.preserved ||
      favorites.preserved ||
      niche.preserved ||
      session.preserved
  );
  return { patch, preserved };
}

async function apiFetch(baseUrl, token, path, { method = "GET", body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { res, json };
}

export async function pingSyncServer(settings) {
  const cfg = validateSyncConfig({ ...settings, syncEnabled: true });
  if (!cfg.ok) return cfg;
  // 兼容地址带/不带尾斜杠；优先 /health，其次根路径
  const paths = ["/health", "/", ""];
  let lastErr = "";
  for (const path of paths) {
    try {
      const urlPath = path || "/";
      const { res, json } = await apiFetch(cfg.baseUrl, cfg.token, urlPath);
      if (res.ok && (json?.ok || json?.service === "short-video-clone-sync")) {
        return { ok: true, json, baseUrl: cfg.baseUrl };
      }
      lastErr = `HTTP ${res.status}${json?.error ? `：${json.error}` : ""}`;
    } catch (e) {
      lastErr = String(e?.message || e);
    }
  }
  return {
    ok: false,
    error: `无法连接 ${cfg.baseUrl}（${lastErr || "未知错误"}）。请确认地址与账号登录状态`,
  };
}

export async function pullFromCloud(settings, storage = globalThis.chrome?.storage?.local) {
  const cfg = validateSyncConfig(settings);
  if (!cfg.ok) return cfg;

  const { res, json } = await apiFetch(cfg.baseUrl, cfg.token, "/v1/snapshot");
  if (res.status === 401) return { ok: false, error: "登录已失效，请重新登录" };
  if (!res.ok || !json?.ok) {
    return { ok: false, error: json?.error || `拉取失败 HTTP ${res.status}` };
  }

  if (!json.payload) {
    await storage.set({
      [REVISION_KEY]: Number(json.revision) || 0,
      syncUpdatedAt: json.updatedAt || null,
      syncLastPulledAt: Date.now(),
    });
    return { ok: true, empty: true, revision: Number(json.revision) || 0 };
  }

  const applied = await applyRemotePayload(json.payload, storage, {
    revision: json.revision,
    updatedAt: json.updatedAt,
    pulledAt: Date.now(),
  });
  if (applied.preserved) {
    const pushed = await pushToCloud(settings, storage, { force: true });
    if (!pushed.ok) {
      return {
        ok: true,
        empty: false,
        preserved: true,
        pushFailed: true,
        error: pushed.error,
        revision: Number(json.revision) || 0,
      };
    }
    return {
      ok: true,
      empty: false,
      preserved: true,
      revision: pushed.revision,
      updatedAt: pushed.updatedAt,
    };
  }
  return {
    ok: true,
    empty: false,
    revision: Number(json.revision) || 0,
    updatedAt: json.updatedAt,
  };
}

export async function pushToCloud(
  settings,
  storage = globalThis.chrome?.storage?.local,
  { force = false } = {}
) {
  const cfg = validateSyncConfig(settings);
  if (!cfg.ok) return cfg;

  const local = await collectLocalPayload(storage);
  let revision = force ? undefined : local.revision;

  if (force) {
    const cur = await apiFetch(cfg.baseUrl, cfg.token, "/v1/snapshot");
    if (cur.res.status === 401) return { ok: false, error: "Token 无效" };
    if (!cur.res.ok || !cur.json?.ok) {
      return { ok: false, error: cur.json?.error || `读取修订号失败 HTTP ${cur.res.status}` };
    }
    revision = Number(cur.json.revision) || 0;
  }

  const { res, json } = await apiFetch(cfg.baseUrl, cfg.token, "/v1/snapshot", {
    method: "PUT",
    body: { revision, payload: local.payload },
  });

  if (res.status === 401) return { ok: false, error: "登录已失效，请重新登录" };
  if (res.status === 409) {
    return {
      ok: false,
      conflict: true,
      revision: Number(json?.revision) || 0,
      error: "云端有更新，请先拉取或强制推送",
    };
  }
  if (!res.ok || !json?.ok) {
    return { ok: false, error: json?.error || `推送失败 HTTP ${res.status}` };
  }

  await storage.set({
    [REVISION_KEY]: Number(json.revision) || local.revision + 1,
    syncUpdatedAt: json.updatedAt || null,
    syncLastPushedAt: Date.now(),
  });
  return { ok: true, revision: Number(json.revision), updatedAt: json.updatedAt };
}

/** 启动时：若本地 revision 落后则拉；若云端空则推 */
export async function syncOnStartup(settings, storage = globalThis.chrome?.storage?.local) {
  const cfg = validateSyncConfig(settings);
  if (!cfg.ok) return { ok: true, skipped: true, reason: cfg.error };

  const { res, json } = await apiFetch(cfg.baseUrl, cfg.token, "/v1/snapshot");
  if (res.status === 401) return { ok: false, error: "登录已失效，请重新登录" };
  if (!res.ok || !json?.ok) {
    return { ok: false, error: json?.error || `同步失败 HTTP ${res.status}` };
  }

  const remoteRev = Number(json.revision) || 0;
  const local = await collectLocalPayload(storage);
  const localRev = local.revision;

  if (!json.payload) {
    if (!hasMeaningfulPayload(local.payload)) {
      return { ok: true, action: "noop", revision: remoteRev };
    }
    return pushToCloud(settings, storage, { force: remoteRev > 0 });
  }

  const applied = await applyRemotePayload(json.payload, storage, {
    revision: remoteRev,
    updatedAt: json.updatedAt,
    pulledAt: Date.now(),
  });
  if (applied.preserved) {
    const pushed = await pushToCloud(settings, storage, { force: true });
    if (!pushed.ok) {
      return {
        ok: true,
        action: "kept-local",
        revision: remoteRev,
        error: pushed.error,
      };
    }
    return { ok: true, action: "kept-local", revision: pushed.revision };
  }

  let action = "aligned";
  if (remoteRev > localRev) action = "pulled";
  else if (remoteRev < localRev) action = "repaired";
  return { ok: true, action, revision: remoteRev };
}

function hasMeaningfulPayload(payload) {
  if (!payload) return false;
  const s = payload.settings || {};
  if (String(s.apiKey || "").trim() || String(s.asrApiKey || "").trim()) return true;
  if (String(s.defaultNiche || "").trim() || String(s.customPrompt || "").trim()) return true;
  if (Array.isArray(payload.playbookEntries) && payload.playbookEntries.length) return true;
  if (Array.isArray(payload.publishedWorks) && payload.publishedWorks.length) return true;
  if (Array.isArray(payload.favoriteScripts) && payload.favoriteScripts.length) return true;
  if (payload.nicheResearch && typeof payload.nicheResearch === "object") {
    if (Object.values(payload.nicheResearch).some((item) => String(item?.summary || "").trim())) {
      return true;
    }
  }
  return false;
}
