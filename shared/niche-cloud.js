import { validateSyncConfig } from "./sync.js";
import { nicheKey } from "./niche-research.js";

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

/** 按赛道从云端取热门做法；未登录、旧服务或失败时返回 null */
export async function fetchNicheFromCloud(niche, settings) {
  const key = nicheKey(niche);
  if (!key) return null;
  const cfg = validateSyncConfig(settings);
  if (!cfg.ok) return null;
  try {
    const q = encodeURIComponent(key);
    const { res, json } = await apiFetch(
      cfg.baseUrl,
      cfg.token,
      `/v1/niche-research?niche=${q}`
    );
    if (res.status === 404) return null;
    if (!res.ok || !json?.ok) return null;
    const brief = json.brief;
    if (!brief || !String(brief.summary || "").trim()) return null;
    return brief;
  } catch {
    return null;
  }
}

/** 写入云端赛道经验；未登录或服务还没有这个接口时跳过 */
export async function putNicheToCloud(brief, settings) {
  const key = nicheKey(brief?.key || brief?.niche);
  const summary = String(brief?.summary || "").trim();
  if (!key || !summary) return { ok: false, skipped: true };
  const cfg = validateSyncConfig(settings);
  if (!cfg.ok) return { ok: false, skipped: true, error: cfg.error };
  try {
    const { res, json } = await apiFetch(cfg.baseUrl, cfg.token, "/v1/niche-research", {
      method: "PUT",
      body: { niche: key, brief },
    });
    if (res.status === 404) return { ok: false, skipped: true };
    if (!res.ok || !json?.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}` };
    }
    return { ok: true, brief: json.brief };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
