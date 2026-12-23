import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadKnowledgeCards, loadUserKnowledgeCards } from "./knowledge-files.js";

async function loadShared(name) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(here, "../../shared", name), path.resolve(here, "../shared", name)];
  for (const file of candidates) {
    try { await access(file); return import(pathToFileURL(file).href); } catch { /* next */ }
  }
  throw new Error(`找不到 shared/${name}`);
}

const review = await loadShared("post-review.js");
const knowledge = await loadShared("knowledge.js");
const llm = await loadShared("llm.js");
const providers = await loadShared("providers.js");

function makeRunner({ settings, complete, llmStore, temperature = 0.2, maxTokens = 1800 }) {
  if (complete) return complete;
  const prefs = settings && typeof settings === "object" ? settings : {};
  const apiBaseUrl = providers.resolveApiBaseUrl(prefs);
  const apiKey = String(prefs.apiKey || "").trim();
  const model = String(prefs.model || "").trim();
  if (!apiBaseUrl || !apiKey || !model) {
    const error = new Error("请先在设置里填好对话模型和 API Key，并同步到云端");
    error.code = "NO_LLM";
    throw error;
  }
  return (messages) => llm.chatCompletions({ apiBaseUrl, apiKey, model, temperature, maxTokens, messages, cache: llmStore ? { store: llmStore } : undefined });
}

async function knowledgeBrief(category, query, scope, hidden, maxChars = 2800) {
  const all = typeof scope?.loadCards === "function"
    ? await scope.loadCards()
    : scope?.userId
      ? await loadUserKnowledgeCards(scope.pool, scope.userId, hidden)
      : await loadKnowledgeCards();
  knowledge.assertRetrievableCards(all);
  const retrieved = knowledge.retrieveKnowledge(all, {
    category,
    task: "analyze",
    query: query || category || "",
  });
  return knowledge.buildKnowledgeBrief(retrieved.selected, { maxChars });
}

export async function runPostReview({ body, settings, complete, llmStore, knowledgeScope }) {
  try {
    const run = makeRunner({ settings, complete, llmStore, temperature: 0.2, maxTokens: 2000 });
    const workImages = body?.workImages;
    const dealImages = body?.dealImages;
    let metrics = body?.metrics;
    const hasImages = (Array.isArray(workImages) && workImages.length) || workImages || (Array.isArray(dealImages) && dealImages.length) || dealImages;
    if (!metrics && hasImages) {
      const extracted = await run(review.buildMetricsExtractMessages({ workImages, dealImages }));
      metrics = review.parseReviewMetrics(extracted);
    }
    const known = await knowledgeBrief(body?.category, [body?.productName, body?.postTitle, body?.script].filter(Boolean).join(" "), knowledgeScope, body?.hiddenKnowledge);
    const messages = review.buildPostReviewMessages({
      category: body?.category, script: body?.script, beats: body?.beats,
      postTitle: body?.postTitle, brief: body?.brief, topics: body?.topics,
      metrics, knowledge: known, coverImages: body?.coverImages, keyframeImages: body?.keyframeImages,
    });
    const raw = await run(messages);
    const parsed = review.parsePostReview(raw);
    return { status: 200, json: { ok: true, result: { metrics: metrics || review.parseReviewMetrics(""), analysis: parsed } } };
  } catch (error) {
    if (error?.code === "NO_LLM" || error?.code === "BAD_INPUT" || error?.code === "BAD_OUTPUT") {
      return { status: 400, json: { ok: false, error: error.message } };
    }
    throw error;
  }
}

export async function runPostCompare({ body, settings, complete, llmStore, knowledgeScope }) {
  try {
    const run = makeRunner({ settings, complete, llmStore, temperature: 0.2, maxTokens: 2200 });
    const reviews = Array.isArray(body?.reviews) ? body.reviews : [];
    const known = await knowledgeBrief(body?.category, reviews.map((item) => item?.productName || item?.postTitle || "").join(" "), knowledgeScope, body?.hiddenKnowledge, 1800);
    const raw = await run(review.buildCompareMessages({ reviews, knowledge: known }));
    return { status: 200, json: { ok: true, result: review.parseCompareResult(raw, reviews.length) } };
  } catch (error) {
    if (error?.code === "NO_LLM" || error?.code === "BAD_INPUT" || error?.code === "BAD_OUTPUT") {
      return { status: 400, json: { ok: false, error: error.message } };
    }
    throw error;
  }
}
