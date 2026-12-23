import {
  voiceStylePlan,
  chunkStyleEntries,
  buildVoiceStyleMergeMessages,
  buildVoiceStyleMessages,
  parseVoiceStyle,
} from "../../shared/exemplars.js";
import { chatCompletions } from "../../shared/llm.js";
import { resolveApiBaseUrl } from "../../shared/providers.js";

/** 库没变就原样返回。变了才调模型，空了就清掉这一品类的旧写法。 */
export async function refreshVoiceStyle({ form, category, library, voiceStyles, settings, complete, llmStore }) {
  const plan = voiceStylePlan({ form, category, exemplars: library, voiceStyles });
  const current = voiceStyles && typeof voiceStyles === "object" ? voiceStyles : {};
  if (plan.action === "keep") return { voiceStyles: current, changed: false };
  if (plan.action === "clear") {
    const next = { ...current };
    delete next[plan.category];
    return { voiceStyles: next, changed: true };
  }
  const source = Array.isArray(plan.entries) && plan.entries.length ? plan.entries : plan.scripts;
  const chunks = chunkStyleEntries(source);
  const summaries = [];
  for (const chunk of chunks) {
    const out = await runVoiceStyle({
      body: { category: plan.category, scripts: chunk.map((item) => (typeof item === "string" ? item : item?.script)), entries: chunk },
      settings,
      complete,
      llmStore,
    });
    if (!out.json?.ok) return { error: out };
    summaries.push(out.json.result.text);
  }
  let text = summaries[0] || "";
  let pending = summaries;
  while (pending.length > 1) {
    const groups = chunkStyleEntries(pending, 8);
    const next = [];
    for (const group of groups) {
      if (group.length === 1) {
        next.push(group[0]);
        continue;
      }
      const merged = await runVoiceStyle({
        body: { category: plan.category, summaries: group },
        settings,
        complete,
        llmStore,
        merge: true,
      });
      if (!merged.json?.ok) return { error: merged };
      next.push(merged.json.result.text);
    }
    if (next.length >= pending.length) break;
    pending = next;
  }
  text = pending[0] || text;
  return {
    changed: true,
    voiceStyles: {
      ...current,
      [plan.category]: {
        text,
        count: plan.scripts.length,
        fingerprint: plan.fingerprint,
        updatedAt: new Date().toISOString(),
      },
    },
  };
}

export async function runVoiceStyle({ body, settings, complete, llmStore, merge = false }) {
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
        temperature: 0.3,
        maxTokens: 1200,
        messages,
        cache: llmStore ? { store: llmStore } : undefined,
      });
  }
  try {
    const messages = merge
      ? buildVoiceStyleMergeMessages({
          category: body?.category,
          summaries: body?.summaries,
        })
      : buildVoiceStyleMessages({
          category: body?.category,
          scripts: body?.scripts,
          entries: body?.entries,
        });
    const raw = await run(messages);
    const text = parseVoiceStyle(raw);
    const count = (Array.isArray(body?.scripts) ? body.scripts : []).filter((item) => String(item || "").trim().length >= 8).length;
    return { status: 200, json: { ok: true, result: { category: body?.category, text, count } } };
  } catch (error) {
    if (error?.code === "BAD_INPUT" || error?.code === "BAD_OUTPUT") {
      return { status: 400, json: { ok: false, error: error.message } };
    }
    throw error;
  }
}
