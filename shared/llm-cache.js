import { fetchLlmFromCloud, putLlmToCloud } from "./llm-cloud.js";

export const LLM_STORAGE_KEY = "llmSuccessCache";
const STORAGE_KEY = LLM_STORAGE_KEY;
const MAX_ENTRIES = 120;

function storageApi(storage) {
  return storage || globalThis.chrome?.storage?.local;
}

export async function sha256Hex(text) {
  const raw = String(text ?? "");
  if (globalThis.crypto?.subtle?.digest) {
    const buf = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(raw)
    );
    return [...new Uint8Array(buf)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Node 单测环境
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

/** 同一模型 + 温度 + 输出上限 + 完整 messages 命中同一条缓存 */
export async function llmCacheKey({ model, temperature = 0.8, maxTokens, messages } = {}) {
  const normalized = {
    model: String(model || "").trim(),
    temperature: Number(temperature),
    maxTokens: Number(maxTokens) || 0,
    messages: (messages || []).map((m) => ({
      role: String(m?.role || ""),
      content: String(m?.content || ""),
    })),
  };
  const digest = await sha256Hex(JSON.stringify(normalized));
  return digest ? `llm:${digest}` : "";
}

export async function getLlmCache(key, storage = storageApi()) {
  if (!key || !storage?.get) return null;
  const data = await storage.get(STORAGE_KEY);
  const map = data?.[STORAGE_KEY] || {};
  const hit = map[key];
  if (!hit || !String(hit.text || "").trim()) return null;
  return {
    text: String(hit.text).trim(),
    at: hit.at || 0,
  };
}

export async function setLlmCache(
  key,
  { text, at } = {},
  storage = storageApi()
) {
  if (!key || !String(text || "").trim() || !storage?.get || !storage?.set) return;
  const data = await storage.get(STORAGE_KEY);
  const map = { ...(data?.[STORAGE_KEY] || {}) };
  map[key] = {
    text: String(text).trim(),
    at: Number(at) || Date.now(),
  };
  const keys = Object.keys(map);
  if (keys.length > MAX_ENTRIES) {
    keys
      .sort((a, b) => (map[a].at || 0) - (map[b].at || 0))
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((k) => delete map[k]);
  }
  await storage.set({ [STORAGE_KEY]: map });
}

export async function resolveLlmCache(key, settings, storage = storageApi()) {
  if (!key) return null;
  const local = await getLlmCache(key, storage);
  if (local?.text) return { ...local, source: "local" };

  const cloud = await fetchLlmFromCloud(key, settings);
  if (cloud?.text) {
    await setLlmCache(key, cloud, storage);
    return { ...cloud, source: "cloud" };
  }
  return null;
}

export async function persistLlmCache(key, entry, settings, storage = storageApi()) {
  if (!key || !entry?.text) return;
  await setLlmCache(key, entry, storage);
  putLlmToCloud(key, entry, settings).catch(() => {});
}