import { loadKnowledgeCards, loadUserKnowledgeCards } from "./knowledge-files.js";
import {
  buildMetricsExtractMessages,
  parseReviewMetrics,
  buildPostReviewMessages,
  parsePostReview,
  buildCompareMessages,
  parseCompareResult,
} from "../../shared/post-review.js";
import { assertRetrievableCards, retrieveKnowledge, buildKnowledgeBrief } from "../../shared/knowledge.js";
import { chatCompletions } from "../../shared/llm.js";
import { resolveApiBaseUrl } from "../../shared/providers.js";

function makeRunner({ settings, complete, llmStore, temperature = 0.2, maxTokens = 1800 }) {
  if (complete) return complete;
  const prefs = settings && typeof settings === "object" ? settings : {};
  const apiBaseUrl = resolveApiBaseUrl(prefs);
  const apiKey = String(prefs.apiKey || "").trim();
  const model = String(prefs.model || "").trim();
  if (!apiBaseUrl || !apiKey || !model) {
    const error = new Error("请先在设置里填好对话模型和 API Key，并同步到云端");
    error.code = "NO_LLM";
    throw error;
  }
  return (messages) => chatCompletions({ apiBaseUrl, apiKey, model, temperature, maxTokens, messages, cache: llmStore ? { store: llmStore } : undefined });
}

async function knowledgeBrief(category, query, scope, hidden, maxChars = 2800) {
  const all = typeof scope?.loadCards === "function"
    ? await scope.loadCards()
    : scope?.userId
      ? await loadUserKnowledgeCards(scope.pool, scope.userId, hidden)
      : await loadKnowledgeCards();
  assertRetrievableCards(all);
  const retrieved = retrieveKnowledge(all, {
    category,
    task: "analyze",
    query: query || category || "",
  });
  return buildKnowledgeBrief(retrieved.injected || retrieved.selected, { maxChars });
}

export async function runPostReview({ body, settings, complete, llmStore, knowledgeScope }) {
  try {
    const run = makeRunner({ settings, complete, llmStore, temperature: 0.2, maxTokens: 2000 });
    const workImages = body?.workImages;
    const dealImages = body?.dealImages;
    let metrics = body?.metrics;
    const hasImages = (Array.isArray(workImages) && workImages.length) || workImages || (Array.isArray(dealImages) && dealImages.length) || dealImages;
    if (!metrics && hasImages) {
      const extracted = await run(buildMetricsExtractMessages({ workImages, dealImages }));
      metrics = parseReviewMetrics(extracted);
    }
    const known = await knowledgeBrief(body?.category, [body?.productName, body?.postTitle, body?.script].filter(Boolean).join(" "), knowledgeScope, body?.hiddenKnowledge);
    const messages = buildPostReviewMessages({
      category: body?.category, script: body?.script, beats: body?.beats,
      postTitle: body?.postTitle, brief: body?.brief, topics: body?.topics,
      metrics, knowledge: known, coverImages: body?.coverImages, keyframeImages: body?.keyframeImages,
    });
    const raw = await run(messages);
    const parsed = parsePostReview(raw);
    return { status: 200, json: { ok: true, result: { metrics: metrics || parseReviewMetrics(""), analysis: parsed } } };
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
    const raw = await run(buildCompareMessages({ reviews, knowledge: known }));
    return { status: 200, json: { ok: true, result: parseCompareResult(raw, reviews.length) } };
  } catch (error) {
    if (error?.code === "NO_LLM" || error?.code === "BAD_INPUT" || error?.code === "BAD_OUTPUT") {
      return { status: 400, json: { ok: false, error: error.message } };
    }
    throw error;
  }
}
