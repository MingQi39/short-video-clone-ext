import {
  DEFAULT_PROVIDER_ID,
  getProvider,
  resolveApiBaseUrl,
  inferProviderId,
  listProviders,
} from "./providers.js";
import { DEFAULT_ASR_RESOURCE_ID } from "./asr.js";

export const DEFAULT_SETTINGS = {
  // —— 对话改写（Chat）——
  providerId: DEFAULT_PROVIDER_ID,
  apiBaseUrl: "",
  apiKey: "",
  model: "deepseek-chat",
  // —— 口播 ASR（豆包语音）——
  asrApiKey: "",
  asrResourceId: DEFAULT_ASR_RESOURCE_ID,
  asrAutoOnExtract: true,
  // —— 业务默认 ——
  defaultNiche: "",
  defaultDurationSec: 30,
  customPrompt: "",
  useBuiltinPrompt: true,
};

/** 本机密钥（动态导入，避免 SW 顶层 await；文件缺失则空） */
async function loadLocalDefaults() {
  try {
    const mod = await import("./local-defaults.js");
    return mod.LOCAL_DEFAULTS && typeof mod.LOCAL_DEFAULTS === "object"
      ? mod.LOCAL_DEFAULTS
      : {};
  } catch {
    return {};
  }
}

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
  if (!baseUrl) errors.push("请选择对话服务商或填写 API Base URL");
  if (!String(s.apiKey || "").trim()) errors.push("请填写对话 API Key");
  if (!String(s.model || "").trim()) errors.push("请选择对话模型");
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

export function validateAsrSettings(settings) {
  const key = String(settings?.asrApiKey || "").trim();
  if (!key) return { ok: false, error: "请先在设置里填写「ASR API Key」（豆包语音）" };
  return {
    ok: true,
    apiKey: key,
    resourceId: String(settings?.asrResourceId || DEFAULT_ASR_RESOURCE_ID).trim(),
  };
}

function isBlank(v) {
  return v === undefined || v === null || String(v).trim() === "";
}

/** 首次安装或本地为空时，用 local-defaults 写入 storage（不覆盖已有非空值） */
export async function seedLocalDefaults(storage = globalThis.chrome?.storage?.local) {
  const local = await loadLocalDefaults();
  if (!local || !Object.keys(local).length) return null;
  const keys = Object.keys(local);
  const data = await storage.get(keys);
  const patch = {};
  for (const k of keys) {
    if (isBlank(data[k]) && !isBlank(local[k])) {
      patch[k] = local[k];
    }
  }
  if (Object.keys(patch).length) await storage.set(patch);
  return patch;
}

/** @param {{ get: Function, set: Function }} storage chrome.storage.local-like */
export async function getSettings(storage = globalThis.chrome?.storage?.local) {
  const local = await loadLocalDefaults();
  const base = { ...DEFAULT_SETTINGS, ...local };
  const keys = Object.keys(base);
  const data = await storage.get(keys);
  // storage 空串不覆盖本机默认，方便个人装载即用
  const merged = { ...base };
  for (const k of keys) {
    if (!isBlank(data[k])) merged[k] = data[k];
  }
  if (!merged.providerId) {
    merged.providerId = inferProviderId(merged.apiBaseUrl) || DEFAULT_PROVIDER_ID;
  }
  const provider = getProvider(merged.providerId);
  if (provider.id !== "custom") {
    merged.apiBaseUrl = provider.apiBaseUrl;
  }
  if (!merged.asrResourceId) merged.asrResourceId = DEFAULT_ASR_RESOURCE_ID;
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
