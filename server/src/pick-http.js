import { evaluateProductPick } from "../../shared/pick-product.js";
import { chatCompletions } from "../../shared/llm.js";
import { resolveApiBaseUrl } from "../../shared/providers.js";

export async function runPickFromBody({ body, settings, today, complete, llmStore }) {
  const prefs = settings && typeof settings === "object" ? settings : {};
  let run = complete;
  if (!run) {
    const apiBaseUrl = resolveApiBaseUrl(prefs);
    const apiKey = String(prefs.apiKey || "").trim();
    const model = String(prefs.model || "").trim();
    if (!apiBaseUrl || !apiKey || !model) {
      return {
        status: 400,
        json: { ok: false, error: "请先在设置里填好对话模型和 API Key，并同步到云端" },
      };
    }
    run = (messages) =>
      chatCompletions({
        apiBaseUrl,
        apiKey,
        model,
        temperature: 0.1,
        maxTokens: 12000,
        messages,
        cache: llmStore ? { store: llmStore } : undefined,
      });
  }
  try {
    const result = await evaluateProductPick({
      images: body?.images,
      niche: String(body?.niche ?? prefs.defaultNiche ?? "").trim(),
      criteria: body?.criteria,
      today,
      complete: run,
    });
    return { status: 200, json: { ok: true, result } };
  } catch (error) {
    if (error?.code === "BAD_INPUT") {
      return { status: 400, json: { ok: false, error: error.message } };
    }
    throw error;
  }
}
