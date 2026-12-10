export const DEFAULT_SETTINGS = {
  apiBaseUrl: "",
  apiKey: "",
  model: "",
  defaultNiche: "",
  defaultDurationSec: 30,
  customPrompt: "",
  useBuiltinPrompt: true,
};

export function normalizeDurationSec(value) {
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < 1 || n > 300) {
    return { ok: false, error: "时长须为 1–300 的正整数秒" };
  }
  return { ok: true, value: n };
}

export function validateSettingsForGenerate(settings, overrides = {}) {
  const s = { ...settings, ...overrides };
  const errors = [];
  if (!String(s.apiBaseUrl || "").trim()) errors.push("请填写 API Base URL");
  if (!String(s.apiKey || "").trim()) errors.push("请填写 API Key");
  if (!String(s.model || "").trim()) errors.push("请填写模型名");
  if (!String(s.defaultNiche || s.niche || "").trim()) errors.push("请填写赛道");
  const dur = normalizeDurationSec(s.durationSec ?? s.defaultDurationSec);
  if (!dur.ok) errors.push(dur.error);
  return { ok: errors.length === 0, errors, durationSec: dur.ok ? dur.value : undefined };
}

/** @param {{ get: Function, set: Function }} storage chrome.storage.local-like */
export async function getSettings(storage = globalThis.chrome?.storage?.local) {
  const data = await storage.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...data };
}

export async function saveSettings(partial, storage = globalThis.chrome?.storage?.local) {
  const next = { ...partial };
  if ("defaultDurationSec" in next) {
    const d = normalizeDurationSec(next.defaultDurationSec);
    if (!d.ok) throw new Error(d.error);
    next.defaultDurationSec = d.value;
  }
  await storage.set(next);
  return getSettings(storage);
}
