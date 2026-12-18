import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

async function loadShared(name) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../shared", name),
    path.resolve(here, "../shared", name),
  ];
  for (const file of candidates) {
    try {
      await access(file);
      return import(pathToFileURL(file).href);
    } catch {
      /* 本地仓库在上两级，Docker 镜像在上一级 */
    }
  }
  throw new Error(`找不到 shared/${name}`);
}

const pick = await loadShared("pick-product.js");
const llm = await loadShared("llm.js");
const providers = await loadShared("providers.js");

export async function runPickFromBody({ body, settings, today, complete, llmStore }) {
  const prefs = settings && typeof settings === "object" ? settings : {};
  let run = complete;
  if (!run) {
    const apiBaseUrl = providers.resolveApiBaseUrl(prefs);
    const apiKey = String(prefs.apiKey || "").trim();
    const model = String(prefs.model || "").trim();
    if (!apiBaseUrl || !apiKey || !model) {
      return {
        status: 400,
        json: { ok: false, error: "请先在电脑扩展里填好对话模型和 API Key，并同步到云端" },
      };
    }
    run = (messages) =>
      llm.chatCompletions({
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
    const result = await pick.evaluateProductPick({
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
