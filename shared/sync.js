/** 云同步：桌拍设置、已生成的脚本方案和爆单经验。登录凭据只留在本机。 */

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

export const SYNC_SETTING_KEYS = [
  "providerId",
  "apiBaseUrl",
  "apiKey",
  "model",
  "defaultNiche",
  "defaultDurationSec",
];

const PLANS_KEY = "deskPlans";
const EXPERIENCES_KEY = "experiences";
const HIDDEN_KEY = "hiddenKnowledge";
const REMOVED_KEY = "removedExperienceIds";
const EXEMPLARS_KEY = "exemplars";
const VOICE_STYLES_KEY = "voiceStyles";
const POST_REVIEWS_KEY = "postReviews";
const POST_LESSONS_KEY = "postLessons";
const POST_COMPARISONS_KEY = "postComparisons";
const DATA_USER_KEY = "dataUserId";
const REVISION_KEY = "syncRevision";

/** 换账号时清掉上一个账号留在本机的业务数据，避免串号。 */
export const USER_DATA_KEYS = [
  PLANS_KEY, EXPERIENCES_KEY, HIDDEN_KEY, REMOVED_KEY,
  EXEMPLARS_KEY, VOICE_STYLES_KEY, POST_REVIEWS_KEY, POST_LESSONS_KEY, POST_COMPARISONS_KEY,
  REVISION_KEY, "syncUpdatedAt", "syncLastPulledAt", "syncLastPushedAt", DATA_USER_KEY,
  // 接口配置和默认设置也是账号维度的；换账号后由新账号云端的设置重新填。
  ...SYNC_SETTING_KEYS, "pickCriteria",
];

export async function clearUserData(storage) {
  if (!storage) return;
  if (storage.remove) { await storage.remove(USER_DATA_KEYS); return; }
  if (!storage.set) return;
  await storage.set({
    [PLANS_KEY]: [], [EXPERIENCES_KEY]: [], [HIDDEN_KEY]: [], [REMOVED_KEY]: [],
    [EXEMPLARS_KEY]: [], [VOICE_STYLES_KEY]: {}, [POST_REVIEWS_KEY]: [], [POST_LESSONS_KEY]: [],
    [POST_COMPARISONS_KEY]: [], [REVISION_KEY]: 0, syncUpdatedAt: "", syncLastPulledAt: "",
    syncLastPushedAt: "", [DATA_USER_KEY]: "",
  });
}

export async function ensureUserDataScope(storage, userId) {
  const uid = String(userId || "").trim();
  if (!uid || !storage?.get || !storage?.set) return { switched: false, userId: uid };
  const local = await storage.get([DATA_USER_KEY]);
  const prev = String(local?.[DATA_USER_KEY] || "").trim();
  if (prev && prev !== uid) {
    await clearUserData(storage);
    await storage.set({ [DATA_USER_KEY]: uid });
    return { switched: true, userId: uid, previousUserId: prev };
  }
  if (!prev) await storage.set({ [DATA_USER_KEY]: uid });
  return { switched: false, userId: uid };
}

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
  for (const key of SYNC_SETTING_KEYS) {
    if (settings && key in settings) out[key] = settings[key];
  }
  return out;
}

function blankText(value) {
  return value == null || (typeof value === "string" && !String(value).trim());
}

const KEEP_LOCAL_TEXT_KEYS = ["defaultNiche", "apiKey", "model", "apiBaseUrl", "providerId"];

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
  return { settings, preserved };
}

function mergePlans(localList, remoteList, remoteHasField) {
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

function unionTexts(localList, remoteList) {
  const seen = new Set();
  const out = [];
  for (const item of [...(Array.isArray(localList) ? localList : []), ...(Array.isArray(remoteList) ? remoteList : [])]) {
    const text = String(item || "").trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

export function buildSyncPayload({
  settings, deskPlans, experiences, hiddenKnowledge, removedExperienceIds,
  exemplars, voiceStyles, postReviews, postLessons, postComparisons,
} = {}) {
  const payload = {
    version: 2,
    settings: pickSyncedSettings(settings || {}),
    deskPlans: Array.isArray(deskPlans) ? deskPlans : [],
    experiences: Array.isArray(experiences) ? experiences : [],
    exemplars: Array.isArray(exemplars) ? exemplars : [],
    voiceStyles: voiceStyles && typeof voiceStyles === "object" ? voiceStyles : {},
    postReviews: Array.isArray(postReviews) ? postReviews : [],
    postLessons: Array.isArray(postLessons) ? postLessons : [],
    postComparisons: Array.isArray(postComparisons) ? postComparisons : [],
    clientUpdatedAt: new Date().toISOString(),
  };
  if (Array.isArray(hiddenKnowledge)) payload.hiddenKnowledge = hiddenKnowledge;
  if (Array.isArray(removedExperienceIds)) payload.removedExperienceIds = removedExperienceIds;
  return payload;
}

export async function collectLocalPayload(storage = globalThis.chrome?.storage?.local) {
  const keys = [
    ...SYNC_SETTING_KEYS, PLANS_KEY, EXPERIENCES_KEY, HIDDEN_KEY, REMOVED_KEY,
    EXEMPLARS_KEY, VOICE_STYLES_KEY, POST_REVIEWS_KEY, POST_LESSONS_KEY, POST_COMPARISONS_KEY, REVISION_KEY,
  ];
  const data = await storage.get(keys);
  const settings = {};
  for (const key of SYNC_SETTING_KEYS) settings[key] = data[key];
  return {
    revision: Number(data[REVISION_KEY]) || 0,
    payload: buildSyncPayload({
      settings,
      deskPlans: data[PLANS_KEY],
      experiences: data[EXPERIENCES_KEY],
      hiddenKnowledge: Array.isArray(data[HIDDEN_KEY]) ? data[HIDDEN_KEY] : undefined,
      removedExperienceIds: Array.isArray(data[REMOVED_KEY]) ? data[REMOVED_KEY] : undefined,
      exemplars: data[EXEMPLARS_KEY],
      voiceStyles: data[VOICE_STYLES_KEY],
      postReviews: data[POST_REVIEWS_KEY],
      postLessons: data[POST_LESSONS_KEY],
      postComparisons: data[POST_COMPARISONS_KEY],
    }),
  };
}

export async function applyRemotePayload(payload, storage = globalThis.chrome?.storage?.local, meta = {}) {
  if (!payload || typeof payload !== "object") {
    throw new Error("远端快照为空");
  }
  const local = await storage.get([
    PLANS_KEY, EXPERIENCES_KEY, HIDDEN_KEY, REMOVED_KEY,
    EXEMPLARS_KEY, VOICE_STYLES_KEY, POST_REVIEWS_KEY, POST_LESSONS_KEY, POST_COMPARISONS_KEY,
    ...SYNC_SETTING_KEYS,
  ]);
  const localSettings = {};
  for (const key of SYNC_SETTING_KEYS) {
    if (local && key in local) localSettings[key] = local[key];
  }
  const mergedSettings = mergeSyncedSettings(localSettings, payload.settings || {});
  const plans = mergePlans(local?.[PLANS_KEY], payload.deskPlans, Array.isArray(payload.deskPlans));
  const removed = unionTexts(local?.[REMOVED_KEY], payload.removedExperienceIds);
  const hidden = unionTexts(local?.[HIDDEN_KEY], payload.hiddenKnowledge);
  const experiences = mergePlans(local?.[EXPERIENCES_KEY], payload.experiences, Array.isArray(payload.experiences));
  if (removed.length) {
    experiences.list = experiences.list.filter((item) => item && !removed.includes(String(item.id)));
  }
  const exemplars = Array.isArray(payload.exemplars) ? payload.exemplars : Array.isArray(local?.[EXEMPLARS_KEY]) ? local[EXEMPLARS_KEY] : [];
  const voiceStyles = payload.voiceStyles && typeof payload.voiceStyles === "object"
    ? payload.voiceStyles
    : local?.[VOICE_STYLES_KEY] && typeof local[VOICE_STYLES_KEY] === "object"
      ? local[VOICE_STYLES_KEY]
      : {};
  const postReviews = Array.isArray(payload.postReviews) ? payload.postReviews : Array.isArray(local?.[POST_REVIEWS_KEY]) ? local[POST_REVIEWS_KEY] : [];
  const postLessons = Array.isArray(payload.postLessons) ? payload.postLessons : Array.isArray(local?.[POST_LESSONS_KEY]) ? local[POST_LESSONS_KEY] : [];
  const postComparisons = Array.isArray(payload.postComparisons) ? payload.postComparisons : Array.isArray(local?.[POST_COMPARISONS_KEY]) ? local[POST_COMPARISONS_KEY] : [];
  const patch = {
    ...mergedSettings.settings,
    [PLANS_KEY]: plans.list,
    [EXPERIENCES_KEY]: experiences.list,
    [EXEMPLARS_KEY]: exemplars,
    [VOICE_STYLES_KEY]: voiceStyles,
    [POST_REVIEWS_KEY]: postReviews,
    [POST_LESSONS_KEY]: postLessons,
    [POST_COMPARISONS_KEY]: postComparisons,
  };
  if (Array.isArray(local?.[HIDDEN_KEY]) || Array.isArray(payload.hiddenKnowledge)) patch[HIDDEN_KEY] = hidden;
  if (Array.isArray(local?.[REMOVED_KEY]) || Array.isArray(payload.removedExperienceIds)) patch[REMOVED_KEY] = removed;
  if (meta.revision != null) patch[REVISION_KEY] = Number(meta.revision) || 0;
  if (meta.updatedAt) patch.syncUpdatedAt = meta.updatedAt;
  if (meta.pulledAt) patch.syncLastPulledAt = meta.pulledAt;
  if (meta.userId) patch[DATA_USER_KEY] = String(meta.userId);
  await storage.set(patch);
  return { patch, preserved: Boolean(mergedSettings.preserved || plans.preserved || experiences.preserved) };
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
  const paths = ["/health", "/", ""];
  let lastErr = "";
  for (const path of paths) {
    try {
      const { res, json } = await apiFetch(cfg.baseUrl, cfg.token, path || "/");
      if (res.ok && json?.ok) return { ok: true, json, baseUrl: cfg.baseUrl };
      lastErr = `HTTP ${res.status}${json?.error ? `：${json.error}` : ""}`;
    } catch (error) {
      lastErr = String(error?.message || error);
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
  const userId = String(settings?.authUserId || "").trim();
  if (userId) await ensureUserDataScope(storage, userId);
  const { res, json } = await apiFetch(cfg.baseUrl, cfg.token, "/v1/snapshot");
  if (res.status === 401) return { ok: false, error: "登录已失效，请重新登录" };
  if (!res.ok || !json?.ok) return { ok: false, error: json?.error || `拉取失败 HTTP ${res.status}` };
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
      return { ok: true, empty: false, preserved: true, pushFailed: true, error: pushed.error, revision: Number(json.revision) || 0 };
    }
    return { ok: true, empty: false, preserved: true, revision: pushed.revision, updatedAt: pushed.updatedAt };
  }
  return { ok: true, empty: false, revision: Number(json.revision) || 0, updatedAt: json.updatedAt };
}

export async function pushToCloud(settings, storage = globalThis.chrome?.storage?.local, { force = false } = {}) {
  const cfg = validateSyncConfig(settings);
  if (!cfg.ok) return cfg;
  const userId = String(settings?.authUserId || "").trim();
  if (userId) await ensureUserDataScope(storage, userId);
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
    return { ok: false, conflict: true, revision: Number(json?.revision) || 0, error: "云端有更新，请先拉取或强制推送" };
  }
  if (!res.ok || !json?.ok) return { ok: false, error: json?.error || `推送失败 HTTP ${res.status}` };
  await storage.set({
    [REVISION_KEY]: Number(json.revision) || local.revision + 1,
    syncUpdatedAt: json.updatedAt || null,
    syncLastPushedAt: Date.now(),
  });
  return { ok: true, revision: Number(json.revision), updatedAt: json.updatedAt };
}

/** 把本机快照写上云端。修订号冲突时先合并再推，空快照则强制推。 */
export async function publishLocalChange(settings, storage = globalThis.chrome?.storage?.local) {
  const cfg = validateSyncConfig(settings);
  if (!cfg.ok) return cfg;
  const pushed = await pushToCloud(settings, storage);
  if (pushed.ok || !pushed.conflict) return pushed;
  const pulled = await pullFromCloud(settings, storage);
  if (!pulled.ok) return { ok: false, error: pulled.error || "云端有更新，没存上" };
  if (pulled.pushFailed) return { ok: false, error: pulled.error || "云端有更新，没存上" };
  if (pulled.empty) return pushToCloud(settings, storage, { force: true });
  return { ok: true, revision: pulled.revision, updatedAt: pulled.updatedAt };
}

function hasMeaningfulPayload(payload) {
  if (!payload) return false;
  const settings = payload.settings || {};
  if (String(settings.apiKey || "").trim() || String(settings.defaultNiche || "").trim()) return true;
  if (Array.isArray(payload.deskPlans) && payload.deskPlans.length > 0) return true;
  return Array.isArray(payload.experiences) && payload.experiences.length > 0;
}

export async function syncOnStartup(settings, storage = globalThis.chrome?.storage?.local) {
  const cfg = validateSyncConfig(settings);
  if (!cfg.ok) return { ok: true, skipped: true, reason: cfg.error };
  const scopeUserId = String(settings?.authUserId || "").trim();
  if (scopeUserId) await ensureUserDataScope(storage, scopeUserId);
  const { res, json } = await apiFetch(cfg.baseUrl, cfg.token, "/v1/snapshot");
  if (res.status === 401) return { ok: false, error: "登录已失效，请重新登录" };
  if (!res.ok || !json?.ok) return { ok: false, error: json?.error || `同步失败 HTTP ${res.status}` };
  const remoteRev = Number(json.revision) || 0;
  const local = await collectLocalPayload(storage);
  if (!json.payload) {
    if (!hasMeaningfulPayload(local.payload)) return { ok: true, action: "noop", revision: remoteRev };
    return pushToCloud(settings, storage, { force: remoteRev > 0 });
  }
  const applied = await applyRemotePayload(json.payload, storage, {
    revision: remoteRev,
    updatedAt: json.updatedAt,
    pulledAt: Date.now(),
  });
  if (applied.preserved) {
    const pushed = await pushToCloud(settings, storage, { force: true });
    if (!pushed.ok) return { ok: true, action: "kept-local", revision: remoteRev, error: pushed.error };
    return { ok: true, action: "kept-local", revision: pushed.revision };
  }
  let action = "aligned";
  if (remoteRev > local.revision) action = "pulled";
  else if (remoteRev < local.revision) action = "repaired";
  return { ok: true, action, revision: remoteRev };
}
