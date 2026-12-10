import { validateSyncConfig } from "./sync.js";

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

/** 从云端按缓存键查 ASR；未开同步或失败时返回 null */
export async function fetchAsrFromCloud(cacheKey, settings) {
  const key = String(cacheKey || "").trim();
  if (!key) return null;
  const cfg = validateSyncConfig(settings);
  if (!cfg.ok) return null;
  try {
    const q = encodeURIComponent(key);
    const { res, json } = await apiFetch(cfg.baseUrl, cfg.token, `/v1/asr?key=${q}`);
    if (!res.ok || !json?.ok) return null;
    const entry = json.entry;
    if (!entry || !String(entry.text || "").trim()) return null;
    return {
      text: String(entry.text).trim(),
      mediaUrl: entry.mediaUrl || "",
      at: entry.at || 0,
    };
  } catch {
    return null;
  }
}

/** 写入云端 ASR；未开同步时跳过 */
export async function putAsrToCloud(cacheKey, entry, settings) {
  const key = String(cacheKey || "").trim();
  const text = String(entry?.text || "").trim();
  if (!key || !text) return { ok: false, skipped: true };
  const cfg = validateSyncConfig(settings);
  if (!cfg.ok) return { ok: false, skipped: true, error: cfg.error };
  try {
    const { res, json } = await apiFetch(cfg.baseUrl, cfg.token, "/v1/asr", {
      method: "PUT",
      body: {
        key,
        text,
        mediaUrl: entry?.mediaUrl || "",
        at: entry?.at || Date.now(),
      },
    });
    if (!res.ok || !json?.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}` };
    }
    return { ok: true, entry: json.entry };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
