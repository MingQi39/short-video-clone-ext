import {
  llmCacheKey,
  persistLlmCache,
  resolveLlmCache,
} from "./llm-cache.js";

export function buildChatCompletionsUrl(apiBaseUrl) {
  const base = String(apiBaseUrl || "").replace(/\/+$/, "");
  if (base.endsWith("/chat/completions")) return base;
  return `${base}/chat/completions`;
}

/**
 * @param {object} params
 * @param {object} [params.cache] - `{ settings, force?, meta? }` 开启本机/云端 LLM 结果缓存
 */
export async function chatCompletions({
  apiBaseUrl,
  apiKey,
  model,
  messages,
  signal,
  temperature = 0.8,
  cache,
}) {
  const cacheKey = cache?.settings
    ? await llmCacheKey({ model, temperature, messages })
    : "";
  if (cacheKey && cache?.settings && !cache.force) {
    const hit = await resolveLlmCache(cacheKey, cache.settings);
    if (hit?.text) {
      if (cache.meta && typeof cache.meta === "object") {
        cache.meta.cached = true;
        cache.meta.cacheSource = hit.source || "local";
      }
      return hit.text;
    }
  }

  const url = buildChatCompletionsUrl(apiBaseUrl);
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, messages, temperature }),
    signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`API ${res.status}: ${text.slice(0, 400)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error("API 返回缺少 choices[0].message.content");

  if (cacheKey && cache?.settings) {
    await persistLlmCache(cacheKey, { text: content }, cache.settings);
    if (cache.meta && typeof cache.meta === "object") {
      cache.meta.cached = false;
    }
  }

  return content;
}
