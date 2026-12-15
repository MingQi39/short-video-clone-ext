/** 网页设置：校验后合并进云端快照。只改设置字段，收藏、数据、经验库原样保留。 */

export const WEB_SETTING_KEYS = [
  "providerId",
  "apiBaseUrl",
  "apiKey",
  "model",
  "asrApiKey",
  "asrResourceId",
  "asrAutoOnExtract",
  "defaultNiche",
  "defaultDurationSec",
  "minViralScore",
  "customPrompt",
  "promptMode",
  "useBuiltinPrompt",
];

const ASR_RESOURCE_IDS = new Set(["volc.seedasr.auc", "volc.bigasr.auc"]);
const CUSTOM_MODEL = "__custom__";

export function normalizeDurationSec(value) {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isInteger(n) || n < 1 || n > 300) {
    return { ok: false, error: "时长须为 1–300 的正整数秒" };
  }
  return { ok: true, value: n };
}

export function normalizeMinViralScore(value, fallback = 60) {
  const raw = value === undefined || value === null || String(value).trim() === "" ? fallback : value;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isInteger(n) || n < 0 || n > 100) {
    return { ok: false, error: "合格线须为 0–100 的整数" };
  }
  return { ok: true, value: n };
}

export function normalizeWebSettings(raw, getProvider) {
  const input = raw && typeof raw === "object" ? raw : {};
  const requested = String(input.providerId || "").trim() || "deepseek";
  const provider = getProvider(requested) || { id: "custom", apiBaseUrl: "" };
  const providerId = provider.id || "custom";
  const apiBaseUrl =
    providerId === "custom"
      ? String(input.apiBaseUrl || "").trim()
      : String(provider.apiBaseUrl || "").trim();
  if (providerId === "custom" && !apiBaseUrl) {
    return { ok: false, error: "自定义服务商请填写 Base URL" };
  }
  const selected = String(input.model || "").trim();
  const model = selected === CUSTOM_MODEL ? String(input.customModel || "").trim() : selected;
  if (!model) return { ok: false, error: "请选择或填写对话模型" };
  const duration = normalizeDurationSec(input.defaultDurationSec);
  if (!duration.ok) return duration;
  const score = normalizeMinViralScore(input.minViralScore);
  if (!score.ok) return score;
  const promptMode = input.promptMode === "replace" ? "replace" : "append";
  const asrResourceId = ASR_RESOURCE_IDS.has(input.asrResourceId)
    ? input.asrResourceId
    : "volc.seedasr.auc";
  return {
    ok: true,
    settings: {
      providerId,
      apiBaseUrl,
      apiKey: String(input.apiKey || "").trim(),
      model,
      asrApiKey: String(input.asrApiKey || "").trim(),
      asrResourceId,
      asrAutoOnExtract: input.asrAutoOnExtract !== false && input.asrAutoOnExtract !== "false",
      defaultNiche: String(input.defaultNiche || "").trim(),
      defaultDurationSec: duration.value,
      minViralScore: score.value,
      customPrompt: String(input.customPrompt ?? ""),
      promptMode,
      useBuiltinPrompt: promptMode !== "replace",
    },
  };
}

export function applySettingsToPayload(payload, settings) {
  const base = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
  const prev =
    base.settings && typeof base.settings === "object" && !Array.isArray(base.settings)
      ? base.settings
      : {};
  const next = { ...prev };
  const patch = settings && typeof settings === "object" ? settings : {};
  for (const key of WEB_SETTING_KEYS) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = patch[key];
  }
  return {
    ...base,
    version: 1,
    playbookEntries: Array.isArray(base.playbookEntries) ? base.playbookEntries : [],
    publishedWorks: Array.isArray(base.publishedWorks) ? base.publishedWorks : [],
    favoriteScripts: Array.isArray(base.favoriteScripts) ? base.favoriteScripts : [],
    panelSession: base.panelSession && typeof base.panelSession === "object" ? base.panelSession : null,
    asrSuccessCache:
      base.asrSuccessCache && typeof base.asrSuccessCache === "object" ? base.asrSuccessCache : {},
    nicheResearch:
      base.nicheResearch && typeof base.nicheResearch === "object" && !Array.isArray(base.nicheResearch)
        ? base.nicheResearch
        : {},
    settings: next,
    clientUpdatedAt: new Date().toISOString(),
  };
}
