const SESSION_KEY = "sv-web-auth";
const SNAPSHOT_KEY = "sv-web-snapshot";

export function loadSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (!raw?.accessToken || !raw?.refreshToken) return null;
    return raw;
  } catch {
    return null;
  }
}

export function saveSession(next) {
  if (!next) localStorage.removeItem(SESSION_KEY);
  else localStorage.setItem(SESSION_KEY, JSON.stringify(next));
}

export function loadCachedSnapshot(userName, userId) {
  try {
    const raw = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) || "null");
    if (!raw || !raw.snapshot || typeof raw.snapshot !== "object") return null;
    if (userId && raw.userId && String(raw.userId) !== String(userId)) return null;
    if (raw.userName !== userName) return null;
    return raw.snapshot;
  } catch {
    return null;
  }
}

export function saveCachedSnapshot(userName, snapshot, userId) {
  if (!userName || !snapshot) return;
  localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ userName, userId: userId || "", snapshot }));
}

export function clearCachedSnapshot() {
  localStorage.removeItem(SNAPSHOT_KEY);
}

function apiRoot() {
  const matched = location.pathname.match(/^(.*)\/app(?:\/|$)/);
  const prefix = matched ? matched[1] : "";
  return `${location.origin}${prefix}`;
}

export function createClient(sessionRef, onAuthDead) {
  async function refresh() {
    const current = sessionRef.current;
    if (!current?.refreshToken) return false;
    try {
      const data = await request("/v1/auth/refresh", {
        method: "POST",
        body: { refresh_token: current.refreshToken },
        retry: false,
      });
      const accessToken = String(data.access_token || "").trim();
      const refreshToken = String(data.refresh_token || current.refreshToken).trim();
      if (!accessToken || !refreshToken) throw Object.assign(new Error("登录已失效"), { status: 401 });
      sessionRef.current = {
        accessToken,
        refreshToken,
        expiresAt: data.expires_at,
        userName: data.user_name || current.userName || "",
      };
      saveSession(sessionRef.current);
      return true;
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        sessionRef.current = null;
        saveSession(null);
        onAuthDead?.();
      }
      return false;
    }
  }

  async function request(path, { method = "GET", body, token, retry = true } = {}) {
    const headers = { Accept: "application/json" };
    if (body) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = `Bearer ${token}`;
    let res;
    try {
      res = await fetch(`${apiRoot()}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw Object.assign(new Error("连不上同步服务"), { status: 0 });
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && token && retry) {
      const ok = await refresh();
      if (ok) return request(path, { method, body, token: sessionRef.current.accessToken, retry: false });
    }
    if (!res.ok || data.ok === false) {
      throw Object.assign(new Error(data.error || `请求失败（${res.status}）`), { status: res.status });
    }
    return data;
  }

  return { request, refresh };
}
