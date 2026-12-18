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

/** DeepSeek 默认思考，思考 token 按输出计费。文案生成关掉。 */
export function buildChatRequestBody({ model, messages, temperature, maxTokens }) {
  const body = { model, messages, temperature };
  if (Number.isInteger(maxTokens) && maxTokens > 0) body.max_tokens = maxTokens;
  if (String(model || "").toLowerCase().startsWith("deepseek")) {
    body.thinking = { type: "disabled" };
  }
  return body;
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
  maxTokens = 12000,
  cache,
}) {
  const cacheKey = cache?.settings || cache?.store
    ? await llmCacheKey({ model, temperature, maxTokens, messages })
    : "";
  if (cacheKey && !cache?.force) {
    const hit = await readCachedText(cache, cacheKey);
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
    body: JSON.stringify(buildChatRequestBody({ model, messages, temperature, maxTokens })),
    signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`API ${res.status}: ${text.slice(0, 400)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error("API 返回缺少 choices[0].message.content");
  if (cache?.meta && typeof cache.meta === "object" && data?.usage) {
    cache.meta.usage = data.usage;
  }

  if (cacheKey) {
    await writeCachedText(cache, cacheKey, content);
    if (cache.meta && typeof cache.meta === "object") {
      cache.meta.cached = false;
    }
  }

  return content;
}

async function readCachedText(cache, cacheKey) {
  if (cache?.store?.get) {
    try {
      const hit = await cache.store.get(cacheKey);
      if (hit?.text) return { text: String(hit.text).trim(), source: "store" };
    } catch {
      /* 缓存读失败就继续问模型 */
    }
  }
  if (cache?.settings) return resolveLlmCache(cacheKey, cache.settings);
  return null;
}

async function writeCachedText(cache, cacheKey, text) {
  if (cache?.store?.put) {
    try {
      await cache.store.put(cacheKey, { text });
    } catch {
      /* 缓存写失败不挡住结果 */
    }
  }
  if (cache?.settings) await persistLlmCache(cacheKey, { text }, cache.settings);
}
