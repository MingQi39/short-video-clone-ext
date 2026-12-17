/** OpenAI 兼容服务商预设：选服务商即可带出 Base URL + 模型列表 */
export const PROVIDERS = {
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    apiBaseUrl: "https://api.deepseek.com/v1",
    models: [
      { id: "deepseek-flash", label: "deepseek-flash（V4.1 Flash 1214）" },
      { id: "deepseek-v4-pro", label: "deepseek-v4-pro（V4 Pro）" },
    ],
  },
  doubao: {
    id: "doubao",
    label: "豆包 / 火山方舟",
    // 方舟 OpenAI 兼容入口；具体模型 ID 以控制台接入点为准
    apiBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    models: [
      { id: "doubao-seed-1-6-250615", label: "doubao-seed-1.6（示例，请按控制台改）" },
      { id: "doubao-1-5-pro-32k-250115", label: "doubao-1.5-pro-32k（示例）" },
      { id: "doubao-1-5-lite-32k-250115", label: "doubao-1.5-lite-32k（示例）" },
    ],
    note: "豆包模型名请填火山方舟控制台的「推理接入点 ID」；下列为常见命名示例。",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    apiBaseUrl: "https://api.openai.com/v1",
    models: [
      { id: "gpt-4o-mini", label: "gpt-4o-mini" },
      { id: "gpt-4o", label: "gpt-4o" },
      { id: "gpt-4.1-mini", label: "gpt-4.1-mini" },
      { id: "gpt-4.1", label: "gpt-4.1" },
    ],
  },
  moonshot: {
    id: "moonshot",
    label: "Kimi / Moonshot",
    apiBaseUrl: "https://api.moonshot.cn/v1",
    models: [
      { id: "moonshot-v1-8k", label: "moonshot-v1-8k" },
      { id: "moonshot-v1-32k", label: "moonshot-v1-32k" },
      { id: "moonshot-v1-128k", label: "moonshot-v1-128k" },
    ],
  },
  quickrouter: {
    id: "quickrouter",
    label: "QuickRouter",
    apiBaseUrl: "https://api.quickrouter.ai/v1",
    models: [{ id: "gemini-4-neon", label: "Gemini 4 Neon" }],
    note: "OpenAI 兼容入口。Gemini 4 Neon 也可走原生 generateContent。",
  },
  custom: {
    id: "custom",
    label: "自定义（手动填 Base URL）",
    apiBaseUrl: "",
    models: [],
  },
};

export const DEFAULT_PROVIDER_ID = "deepseek";

export function listProviders() {
  return Object.values(PROVIDERS);
}

export function getProvider(providerId) {
  return PROVIDERS[providerId] || PROVIDERS.custom;
}

export function resolveApiBaseUrl(settings) {
  const provider = getProvider(settings.providerId || DEFAULT_PROVIDER_ID);
  if (provider.id === "custom") {
    return String(settings.apiBaseUrl || "").trim();
  }
  return provider.apiBaseUrl;
}

export function inferProviderId(apiBaseUrl) {
  const url = String(apiBaseUrl || "").toLowerCase();
  if (!url) return DEFAULT_PROVIDER_ID;
  if (url.includes("deepseek.com")) return "deepseek";
  if (url.includes("volces.com") || url.includes("doubao")) return "doubao";
  if (url.includes("openai.com")) return "openai";
  if (url.includes("moonshot.cn")) return "moonshot";
  if (url.includes("quickrouter.ai")) return "quickrouter";
  return "custom";
}
