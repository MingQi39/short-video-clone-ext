export function buildChatCompletionsUrl(apiBaseUrl) {
  const base = String(apiBaseUrl || "").replace(/\/+$/, "");
  if (base.endsWith("/chat/completions")) return base;
  return `${base}/chat/completions`;
}

export async function chatCompletions({ apiBaseUrl, apiKey, model, messages, signal, temperature = 0.8 }) {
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
  return content;
}
