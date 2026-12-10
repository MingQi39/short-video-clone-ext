import {
  DEFAULT_PROVIDER_ID,
  getProvider,
  resolveApiBaseUrl,
  inferProviderId,
  listProviders,
} from "./providers.js";

export const DEFAULT_SETTINGS = {
  providerId: DEFAULT_PROVIDER_ID,
  apiBaseUrl: "",
  apiKey: "",
  model: "deepseek-chat",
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
  const baseUrl = resolveApiBaseUrl(s);
  if (!baseUrl) errors.push("请选择服务商或填写 API Base URL");
  if (!String(s.apiKey || "").trim()) errors.push("请填写 API Key");
  if (!String(s.model || "").trim()) errors.push("请选择模型");
  if (!String(s.defaultNiche || s.niche || "").trim()) errors.push("请填写赛道");
  const dur = normalizeDurationSec(s.durationSec ?? s.defaultDurationSec);
  if (!dur.ok) errors.push(dur.error);
  return {
    ok: errors.length === 0,
    errors,
    durationSec: dur.ok ? dur.value : undefined,
    apiBaseUrl: baseUrl,
  };
}

/** @param {{ get: Function, set: Function }} storage chrome.storage.local-like */
export async function getSettings(storage = globalThis.chrome?.storage?.local) {
  const keys = [...Object.keys(DEFAULT_SETTINGS)];
  const data = await storage.get(keys);
  const merged = { ...DEFAULT_SETTINGS, ...data };
  if (!merged.providerId) {
    merged.providerId = inferProviderId(merged.apiBaseUrl) || DEFAULT_PROVIDER_ID;
  }
  // 非自定义时用预设 URL，避免用户旧配置残留错误地址
  const provider = getProvider(merged.providerId);
  if (provider.id !== "custom") {
    merged.apiBaseUrl = provider.apiBaseUrl;
  }
  return merged;
}

export async function saveSettings(partial, storage = globalThis.chrome?.storage?.local) {
  const next = { ...partial };
  if ("defaultDurationSec" in next) {
    const d = normalizeDurationSec(next.defaultDurationSec);
    if (!d.ok) throw new Error(d.error);
    next.defaultDurationSec = d.value;
  }
  if (next.providerId && next.providerId !== "custom") {
    next.apiBaseUrl = getProvider(next.providerId).apiBaseUrl;
  }
  await storage.set(next);
  return getSettings(storage);
}

export { resolveApiBaseUrl, getProvider, listProviders };
