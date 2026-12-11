/** 云同步：设置 + 经验库 + 收藏文案 + 已发布实测 + 侧栏会话；连接凭据仅留本地 */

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

export function buildSyncPayload({
  settings,
  playbookEntries,
  publishedWorks,
  favoriteScripts,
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
  const local = await storage.get([ASR_KEY]);
  const mergedAsr = mergeAsrMaps(local?.[ASR_KEY], payload.asrSuccessCache);
  const patch = {
    ...pickSyncedSettings(payload.settings || {}),
    [PLAYBOOK_KEY]: Array.isArray(payload.playbookEntries) ? payload.playbookEntries : [],
    [ASR_KEY]: mergedAsr,
  };
  if (Array.isArray(payload.publishedWorks)) {
    patch[PUBLISHED_KEY] = payload.publishedWorks;
  }
  if (Array.isArray(payload.favoriteScripts)) {
    patch[FAVORITES_KEY] = payload.favoriteScripts;
  }
  if (payload.panelSession && typeof payload.panelSession === "object") {
    patch[SESSION_KEY] = payload.panelSession;
  }
  if (
    payload.nicheResearch &&
    typeof payload.nicheResearch === "object" &&
    !Array.isArray(payload.nicheResearch)
  ) {
    patch[NICHE_RESEARCH_KEY] = payload.nicheResearch;
  }
  if (meta.revision != null) patch[REVISION_KEY] = Number(meta.revision) || 0;
  if (meta.updatedAt) patch.syncUpdatedAt = meta.updatedAt;
  if (meta.pulledAt) patch.syncLastPulledAt = meta.pulledAt;
  await storage.set(patch);
  return patch;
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

  await applyRemotePayload(json.payload, storage, {
    revision: json.revision,
    updatedAt: json.updatedAt,
    pulledAt: Date.now(),
  });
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

  if (!json.payload && remoteRev === 0) {
    if (!hasMeaningfulPayload(local.payload)) {
      return { ok: true, action: "noop" };
    }
    return pushToCloud(settings, storage);
  }

  if (remoteRev > localRev) {
    await applyRemotePayload(json.payload, storage, {
      revision: remoteRev,
      updatedAt: json.updatedAt,
      pulledAt: Date.now(),
    });
    return { ok: true, action: "pulled", revision: remoteRev };
  }

  if (remoteRev < localRev) {
    // 本地声明更高 revision 异常：以云端为准拉回，避免覆盖
    await applyRemotePayload(json.payload, storage, {
      revision: remoteRev,
      updatedAt: json.updatedAt,
      pulledAt: Date.now(),
    });
    return { ok: true, action: "repaired", revision: remoteRev };
  }

  // revision 相同：仍用云端覆盖，保证多设备一致（后写入已体现在 revision）
  if (json.payload) {
    await applyRemotePayload(json.payload, storage, {
      revision: remoteRev,
      updatedAt: json.updatedAt,
      pulledAt: Date.now(),
    });
  }
  return { ok: true, action: "aligned", revision: remoteRev };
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
