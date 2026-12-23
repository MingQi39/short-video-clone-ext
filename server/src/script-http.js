import { buildScriptAnalysisMessages, parseScriptAnalysis, createExperience } from "../../shared/experience.js";
import { chatCompletions } from "../../shared/llm.js";
import { resolveApiBaseUrl } from "../../shared/providers.js";

export async function runScriptAnalysis({ body, settings, complete, llmStore }) {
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
        temperature: 0.2,
        maxTokens: 1200,
        messages,
        cache: llmStore ? { store: llmStore } : undefined,
      });
  }
  try {
    const messages = buildScriptAnalysisMessages({
      category: body?.category,
      title: body?.title,
      script: body?.script,
    });
    const raw = await run(messages);
    const parsed = parseScriptAnalysis(raw);
    const result = createExperience({
      category: body?.category,
      title: body?.title,
      script: body?.script,
      summary: parsed.summary,
      patterns: parsed.patterns,
      concepts: parsed.concepts,
      applicableWhen: parsed.applicableWhen,
      avoidWhen: parsed.avoidWhen,
      entities: parsed.entities,
      evidence: parsed.evidence,
    });
    return { status: 200, json: { ok: true, result } };
  } catch (error) {
    if (error?.code === "BAD_INPUT" || error?.code === "BAD_OUTPUT") {
      return { status: 400, json: { ok: false, error: error.message } };
    }
    throw error;
  }
}
