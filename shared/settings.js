import {
  DEFAULT_PROVIDER_ID,
  getProvider,
  resolveApiBaseUrl,
  inferProviderId,
  listProviders,
} from "./providers.js";
import { DEFAULT_ASR_RESOURCE_ID } from "./asr.js";
import { LOCAL_DEFAULTS as FILE_LOCAL_DEFAULTS } from "./local-defaults.js";
import {
  restoreAuthToLocal,
  mirrorAuthToSync,
  isAuthPatch,
  readPersistedAuth,
} from "./auth-persist.js";

const LOCAL_DEFAULTS =
  FILE_LOCAL_DEFAULTS && typeof FILE_LOCAL_DEFAULTS === "object" ? FILE_LOCAL_DEFAULTS : {};

export const DEFAULT_SETTINGS = {
  // —— 对话改写（Chat）——
  providerId: DEFAULT_PROVIDER_ID,
  apiBaseUrl: "",
  apiKey: "",
  model: "deepseek-flash",
  // —— 口播 ASR（豆包语音）——
  asrApiKey: "",
  asrResourceId: DEFAULT_ASR_RESOURCE_ID,
  asrAutoOnExtract: true,
  // —— 业务默认 ——
  defaultNiche: "",
  defaultDurationSec: 30,
  /** 爆款概率合格线，低于此分侧栏标红并可单条重写 */
  minViralScore: 60,
  customPrompt: "",
  /** append：内置 Prompt + customPrompt 补充；replace：完全使用 customPrompt，并按变量拼入素材 */
  promptMode: "append",
  useBuiltinPrompt: true,
  // —— 云同步（登录态仅本地；业务字段与 Key 进快照）——
  syncEnabled: false,
  syncBaseUrl: "https://ops.houmq.cn/sv-sync",
  authAccessToken: "",
  authRefreshToken: "",
  authExpiresAt: null,
  authUserId: null,
  authUserName: "",
  authUsernameRemember: "",
  /** @deprecated 旧版 Bearer Token，仅兼容只读迁移 */
  syncToken: "",
  syncRevision: 0,
  syncUpdatedAt: null,
  syncLastPulledAt: null,
  syncLastPushedAt: null,
};

export function normalizeDurationSec(value) {
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < 1 || n > 300) {
    return { ok: false, error: "时长须为 1–300 的正整数秒" };
  }
  return { ok: true, value: n };
}

export function normalizeMinViralScore(value, fallback = DEFAULT_SETTINGS.minViralScore) {
  const raw = value === undefined || value === null || String(value).trim() === ""
    ? fallback
    : value;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isInteger(n) || n < 0 || n > 100) {
    return { ok: false, error: "合格线须为 0–100 的整数" };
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

const CHAT_CHOICE_KEYS = ["providerId", "apiKey", "model"];
/** 这个键不能随首次补种写入，否则已保存的旧模型不会被换掉。 */
const SEED_SKIP = new Set(["chatDefaultsRevision"]);

function chatOverrideRevision() {
  const n = Number(LOCAL_DEFAULTS.chatDefaultsRevision);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * local-defaults 调高 chatDefaultsRevision 后，用其中的服务商、密钥和模型盖掉已保存的对话配置。
 * 用户在设置里另存过对话模型后不再覆盖。
 */
export async function applyPendingChatDefaults(storage = globalThis.chrome?.storage?.local) {
  const rev = chatOverrideRevision();
  if (!rev || !storage?.get || !storage?.set) return null;
  const data = await storage.get(["chatDefaultsRevision"]);
  if (Number(data?.chatDefaultsRevision) >= rev) return null;
  const patch = {};
  for (const key of CHAT_CHOICE_KEYS) {
    if (!isBlank(LOCAL_DEFAULTS[key])) patch[key] = LOCAL_DEFAULTS[key];
  }
  if (!Object.keys(patch).length) return null;
  if (patch.providerId && patch.providerId !== "custom") {
    patch.apiBaseUrl = getProvider(patch.providerId).apiBaseUrl;
  }
  await storage.set(patch);
  return patch;
}

/** 首次安装或本地为空时，用 local-defaults 写入 storage（不覆盖已有非空值） */
export async function seedLocalDefaults(storage = globalThis.chrome?.storage?.local) {
  if (!LOCAL_DEFAULTS || !Object.keys(LOCAL_DEFAULTS).length) return null;
  const keys = Object.keys(LOCAL_DEFAULTS).filter((k) => !SEED_SKIP.has(k));
  const data = await storage.get(keys);
  const patch = {};
  for (const k of keys) {
    if (isBlank(data[k]) && !isBlank(LOCAL_DEFAULTS[k])) {
      patch[k] = LOCAL_DEFAULTS[k];
    }
  }
  if (Object.keys(patch).length) await storage.set(patch);
  return patch;
}

/** @param {{ get: Function, set: Function }} storage chrome.storage.local-like */
export async function getSettings(storage = globalThis.chrome?.storage?.local) {
  await restoreAuthToLocal(storage);
  // 每次读取前补种，避免 SW 冷启动时 storage 仍为空
  await seedLocalDefaults(storage);
  await applyPendingChatDefaults(storage);

  const base = { ...DEFAULT_SETTINGS, ...LOCAL_DEFAULTS };
  const keys = Object.keys(base);
  const data = await storage.get(keys);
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
  if (isBlank(data.promptMode)) {
    merged.promptMode = merged.useBuiltinPrompt === false ? "replace" : "append";
  }
  if (String(merged.authRefreshToken || "").trim()) {
    const synced = await readPersistedAuth();
    if (!synced) await mirrorAuthToSync(merged);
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
  if ("minViralScore" in next) {
    const m = normalizeMinViralScore(next.minViralScore);
    if (!m.ok) throw new Error(m.error);
    next.minViralScore = m.value;
  }
  if (next.providerId && next.providerId !== "custom") {
    next.apiBaseUrl = getProvider(next.providerId).apiBaseUrl;
  }
  if (chatOverrideRevision() && CHAT_CHOICE_KEYS.some((k) => Object.prototype.hasOwnProperty.call(next, k))) {
    next.chatDefaultsRevision = chatOverrideRevision();
  }
  await storage.set(next);
  if (isAuthPatch(next)) {
    const snapshot = await storage.get([
      "authAccessToken",
      "authRefreshToken",
      "authExpiresAt",
      "authUserId",
      "authUserName",
      "authUsernameRemember",
      "syncEnabled",
      "syncBaseUrl",
    ]);
    await mirrorAuthToSync(snapshot);
  }
  return getSettings(storage);
}

export { resolveApiBaseUrl, getProvider, listProviders, LOCAL_DEFAULTS };
