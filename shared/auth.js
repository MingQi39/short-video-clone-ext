import {
  normalizeSyncBaseUrl,
  syncOnStartup,
  DEFAULT_SYNC_BASE_URL,
} from "./sync.js";
import { saveSettings, getSettings } from "./settings.js";

export { DEFAULT_SYNC_BASE_URL };

const REFRESH_SKEW_MS = 5 * 60 * 1000;

function isTokenFresh(settings) {
  const exp = Number(settings?.authExpiresAt) || 0;
  if (!exp) return Boolean(String(settings?.authAccessToken || "").trim());
  return exp - Date.now() > REFRESH_SKEW_MS;
}

async function authFetch(baseUrl, path, { method = "GET", body, accessToken } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Accept: "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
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

export function isLoggedIn(settings) {
  return Boolean(String(settings?.authAccessToken || "").trim());
}

/** 上次成功登录的用户名。当前会话名优先于更早记住的名字。 */
export function rememberedUsername(settings) {
  return (
    String(settings?.authUserName || "").trim() ||
    String(settings?.authUsernameRemember || "").trim()
  );
}

function rememberedUsernamePatch(settings) {
  const name = rememberedUsername(settings);
  return name ? { authUsernameRemember: name } : {};
}

/** 刷新 access token；失败时清空登录态 */
export async function refreshSession(
  settings,
  storage = globalThis.chrome?.storage?.local
) {
  const baseUrl = normalizeSyncBaseUrl(settings?.syncBaseUrl || DEFAULT_SYNC_BASE_URL);
  const refreshToken = String(settings?.authRefreshToken || "").trim();
  if (!refreshToken) return { ok: false, error: "无 refresh token" };

  const { res, json } = await authFetch(baseUrl, "/v1/auth/refresh", {
    method: "POST",
    body: { refresh_token: refreshToken },
  });
  if (!res.ok || !json?.ok || !json?.access_token) {
    const fatal =
      res.status === 401 ||
      res.status === 403 ||
      /invalid|expired|revoked|未授权|无效/i.test(String(json?.error || ""));
    if (!fatal) {
      return {
        ok: false,
        error: json?.error || `刷新失败 HTTP ${res.status}`,
        retryable: true,
      };
    }
    await saveSettings(
      {
        authAccessToken: "",
        authRefreshToken: "",
        authExpiresAt: null,
        authUserId: null,
        authUserName: "",
        syncEnabled: false,
        ...rememberedUsernamePatch(settings),
      },
      storage
    );
    return { ok: false, error: json?.error || `登录已失效，请重新登录` };
  }

  await saveSettings(
    {
      authAccessToken: json.access_token,
      authRefreshToken: json.refresh_token || refreshToken,
      authExpiresAt: Number(json.expires_at) || null,
      authUserId: json.user_id ?? settings.authUserId,
      authUserName: json.user_name || settings.authUserName || "",
      syncEnabled: true,
    },
    storage
  );
  return { ok: true };
}

/** 保证 access token 可用；必要时刷新 */
export async function ensureAuthSession(
  settings,
  storage = globalThis.chrome?.storage?.local
) {
  if (!isLoggedIn(settings)) {
    if (String(settings?.syncToken || "").trim().length >= 16) {
      return {
        ok: true,
        legacy: true,
        settings: {
          ...settings,
          syncEnabled: Boolean(settings.syncEnabled),
        },
      };
    }
    return { ok: false, error: "未登录" };
  }
  if (isTokenFresh(settings)) return { ok: true, settings };
  const refreshed = await refreshSession(settings, storage);
  if (!refreshed.ok) {
    if (refreshed.retryable && isLoggedIn(settings)) {
      return { ok: true, settings, syncDeferred: true };
    }
    return refreshed;
  }
  const next = await getSettings(storage);
  return { ok: true, settings: next };
}

export async function loginWithPassword(
  { username, password, syncBaseUrl },
  storage = globalThis.chrome?.storage?.local
) {
  const baseUrl = normalizeSyncBaseUrl(syncBaseUrl || DEFAULT_SYNC_BASE_URL);
  const name = String(username || "").trim();
  const pw = String(password || "");
  if (!name || !pw) return { ok: false, error: "请输入用户名和密码" };

  const { res, json } = await authFetch(baseUrl, "/v1/auth/login", {
    method: "POST",
    body: { username: name, password: pw },
  });
  if (!res.ok || !json?.ok || !json?.access_token) {
    return { ok: false, error: json?.error || `登录失败 HTTP ${res.status}` };
  }

  await saveSettings(
    {
      syncBaseUrl: baseUrl,
      syncEnabled: true,
      authAccessToken: json.access_token,
      authRefreshToken: json.refresh_token || "",
      authExpiresAt: Number(json.expires_at) || null,
      authUserId: json.user_id ?? null,
      authUserName: json.user_name || name,
      authUsernameRemember: name,
      syncToken: "",
    },
    storage
  );

  const settings = await getSettings(storage);
  const sync = await syncOnStartup(settings, storage);
  return { ok: true, settings, sync };
}

export async function logoutAccount(storage = globalThis.chrome?.storage?.local) {
  const settings = await getSettings(storage);
  const baseUrl = normalizeSyncBaseUrl(settings.syncBaseUrl || DEFAULT_SYNC_BASE_URL);
  const refreshToken = String(settings.authRefreshToken || "").trim();
  if (refreshToken) {
    try {
      await authFetch(baseUrl, "/v1/auth/logout", {
        method: "POST",
        body: { refresh_token: refreshToken },
        accessToken: settings.authAccessToken,
      });
    } catch {
      /* ignore */
    }
  }
  await saveSettings(
    {
      authAccessToken: "",
      authRefreshToken: "",
      authExpiresAt: null,
      authUserId: null,
      authUserName: "",
      syncEnabled: false,
      ...rememberedUsernamePatch(settings),
    },
    storage
  );
  // 退出后本机不留下这个账号的脚本、知识、接口配置等，换账号登录时不会看到上一个账号的数据。
  // 云端仍按账号保存，重新登录会再拉下来。dataUserId 留着，用来判断下次登录是不是换了账号。
  const { clearUserData } = await import("./sync.js");
  const owner = storage?.get ? (await storage.get(["dataUserId"]))?.dataUserId : "";
  await clearUserData(storage);
  if (owner && storage?.set) await storage.set({ dataUserId: String(owner) });
  return { ok: true };
}

/** 登录后或启动时拉齐云端 */
export async function autoSyncIfLoggedIn(storage = globalThis.chrome?.storage?.local) {
  let settings = await getSettings(storage);
  const session = await ensureAuthSession(settings, storage);
  if (!session.ok) return session;
  settings = session.settings || (await getSettings(storage));
  if (!settings.syncEnabled && !String(settings.syncToken || "").trim()) {
    return { ok: true, skipped: true };
  }
  return syncOnStartup(settings, storage);
}