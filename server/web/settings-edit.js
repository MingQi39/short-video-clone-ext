/** 网页设置：只改桌拍要用的模型字段，方案列表原样保留。 */

export const WEB_SETTING_KEYS = [
  "providerId",
  "apiBaseUrl",
  "apiKey",
  "model",
  "defaultNiche",
  "defaultDurationSec",
  "asrApiKey",
];

const CUSTOM_MODEL = "__custom__";
const NICHES = new Set(["零食", "饮品"]);
const DURATIONS = new Set([15, 28]);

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
  const niche = String(input.defaultNiche || "零食").trim();
  if (!NICHES.has(niche)) return { ok: false, error: "品类只能是零食或饮品" };
  const duration = Number(input.defaultDurationSec);
  if (!DURATIONS.has(duration)) return { ok: false, error: "时长只能是 15 秒或 28 秒" };
  return {
    ok: true,
    settings: {
      providerId,
      apiBaseUrl,
      apiKey: String(input.apiKey || "").trim(),
      model,
      defaultNiche: niche,
      defaultDurationSec: duration,
      asrApiKey: String(input.asrApiKey || "").trim(),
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
    version: 2,
    settings: next,
    deskPlans: Array.isArray(base.deskPlans) ? base.deskPlans : [],
    experiences: Array.isArray(base.experiences) ? base.experiences : [],
    hiddenKnowledge: Array.isArray(base.hiddenKnowledge) ? base.hiddenKnowledge : [],
    removedExperienceIds: Array.isArray(base.removedExperienceIds) ? base.removedExperienceIds : [],
    exemplars: Array.isArray(base.exemplars) ? base.exemplars : [],
    voiceStyles: base.voiceStyles && typeof base.voiceStyles === "object" ? base.voiceStyles : {},
    postReviews: Array.isArray(base.postReviews) ? base.postReviews : [],
    postLessons: Array.isArray(base.postLessons) ? base.postLessons : [],
    postComparisons: Array.isArray(base.postComparisons) ? base.postComparisons : [],
    loopItems: Array.isArray(base.loopItems) ? base.loopItems : [],
    clientUpdatedAt: new Date().toISOString(),
  };
}
