/** 登录态写入 chrome.storage.sync，便于扩展更新/重载后从 local 丢失时恢复 */

export const AUTH_PERSIST_KEYS = [
  "authAccessToken",
  "authRefreshToken",
  "authExpiresAt",
  "authUserId",
  "authUserName",
  "authUsernameRemember",
  "syncEnabled",
  "syncBaseUrl",
];

/** 退出登录后仍保留，用来回填登录框 */
export const AUTH_REMEMBER_KEYS = ["authUsernameRemember"];

const AUTH_SESSION_KEYS = AUTH_PERSIST_KEYS.filter((k) => !AUTH_REMEMBER_KEYS.includes(k));

function rememberPatch(data) {
  if (!data || typeof data !== "object") return null;
  const patch = {};
  for (const k of AUTH_REMEMBER_KEYS) {
    const value = String(data[k] || "").trim();
    if (value) patch[k] = value;
  }
  return Object.keys(patch).length ? patch : null;
}

function pickAuthPatch(data) {
  if (!data || typeof data !== "object") return null;
  const refresh = String(data.authRefreshToken || "").trim();
  if (!refresh) return null;
  const patch = {};
  for (const k of AUTH_PERSIST_KEYS) {
    if (data[k] !== undefined && data[k] !== null && data[k] !== "") {
      patch[k] = data[k];
    }
  }
  patch.authRefreshToken = refresh;
  patch.syncEnabled = data.syncEnabled !== false;
  return patch;
}

export async function readPersistedAuth(
  syncStorage = globalThis.chrome?.storage?.sync
) {
  if (!syncStorage?.get) return null;
  const data = await syncStorage.get(AUTH_PERSIST_KEYS);
  return pickAuthPatch(data);
}

async function restoreRememberedUsername(localStorage, syncStorage) {
  const local = await localStorage.get(AUTH_REMEMBER_KEYS);
  if (rememberPatch(local)) return;
  if (!syncStorage?.get) return;
  const remote = await syncStorage.get(AUTH_REMEMBER_KEYS);
  const patch = rememberPatch(remote);
  if (!patch) return;
  await localStorage.set(patch);
}

/** local 无 refresh token 时，从 sync 拉回登录态；用户名即使已退出也恢复 */
export async function restoreAuthToLocal(
  localStorage = globalThis.chrome?.storage?.local,
  syncStorage = globalThis.chrome?.storage?.sync
) {
  if (!localStorage?.get || !syncStorage?.get) return false;
  const local = await localStorage.get(["authRefreshToken"]);
  const hasRefresh = Boolean(String(local?.authRefreshToken || "").trim());
  let restored = false;
  if (!hasRefresh) {
    const patch = await readPersistedAuth(syncStorage);
    if (patch) {
      await localStorage.set(patch);
      restored = true;
    }
  }
  await restoreRememberedUsername(localStorage, syncStorage);
  return restored;
}

export async function mirrorAuthToSync(
  partial,
  syncStorage = globalThis.chrome?.storage?.sync
) {
  if (!syncStorage?.set && !syncStorage?.remove) return;

  const clearing = partial && Object.prototype.hasOwnProperty.call(partial, "authRefreshToken");
  const refresh = clearing ? String(partial.authRefreshToken || "").trim() : "";

  if (clearing && !refresh) {
    if (syncStorage.remove) await syncStorage.remove(AUTH_SESSION_KEYS);
    const remembered = rememberPatch(partial);
    if (remembered && syncStorage.set) await syncStorage.set(remembered);
    return;
  }

  const patch = pickAuthPatch(partial);
  if (patch) {
    await syncStorage.set(patch);
    return;
  }

  const remembered = rememberPatch(partial);
  if (remembered && syncStorage.set) await syncStorage.set(remembered);
}

export function isAuthPatch(partial) {
  if (!partial || typeof partial !== "object") return false;
  return AUTH_PERSIST_KEYS.some((k) => Object.prototype.hasOwnProperty.call(partial, k));
}