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

/** local 无 refresh token 时，从 sync 拉回登录态 */
export async function restoreAuthToLocal(
  localStorage = globalThis.chrome?.storage?.local,
  syncStorage = globalThis.chrome?.storage?.sync
) {
  if (!localStorage?.get || !syncStorage?.get) return false;
  const local = await localStorage.get(["authRefreshToken"]);
  if (String(local?.authRefreshToken || "").trim()) return false;

  const patch = await readPersistedAuth(syncStorage);
  if (!patch) return false;

  await localStorage.set(patch);
  return true;
}

export async function mirrorAuthToSync(
  partial,
  syncStorage = globalThis.chrome?.storage?.sync
) {
  if (!syncStorage?.set && !syncStorage?.remove) return;

  const clearing = partial && Object.prototype.hasOwnProperty.call(partial, "authRefreshToken");
  const refresh = clearing ? String(partial.authRefreshToken || "").trim() : "";

  if (clearing && !refresh) {
    if (syncStorage.remove) await syncStorage.remove(AUTH_PERSIST_KEYS);
    return;
  }

  const patch = pickAuthPatch(partial);
  if (!patch) return;
  await syncStorage.set(patch);
}

export function isAuthPatch(partial) {
  if (!partial || typeof partial !== "object") return false;
  return AUTH_PERSIST_KEYS.some((k) => Object.prototype.hasOwnProperty.call(partial, k));
}