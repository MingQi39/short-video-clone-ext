import { loadKnowledgeCards, loadUserKnowledgeCards } from "./knowledge-files.js";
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

const desk = await loadShared("desk-plan.js");
const knowledge = await loadShared("knowledge.js");
const experience = await loadShared("experience.js");
const exemplars = await loadShared("exemplars.js");
const reviewMod = await loadShared("post-review.js");
const llm = await loadShared("llm.js");
const providers = await loadShared("providers.js");

export async function runDeskFromBody({ body, settings, complete, llmStore }) {
  const first = await runDeskOnce({ body, settings, complete, llmStore });
  // 上次失败的模型结果如果还在缓存里，再点生成会原样失败。不合格时跳过缓存再跑一轮。
  if (
    first.status === 400 &&
    body?.force !== true &&
    !complete &&
    llmStore &&
    /这次没有保存/.test(String(first.json?.error || ""))
  ) {
    return runDeskOnce({ body: { ...body, force: true }, settings, complete, llmStore });
  }
  return first;
}

async function runDeskOnce({ body, settings, complete, llmStore }) {
  const prefs = settings && typeof settings === "object" ? settings : {};
  let run = complete;
  const pendingCache = [];
  if (!run) {
    const apiBaseUrl = providers.resolveApiBaseUrl(prefs);
    const apiKey = String(prefs.apiKey || "").trim();
    const model = String(prefs.model || "").trim();
    if (!apiBaseUrl || !apiKey || !model) {
      return {
        status: 400,
        json: { ok: false, error: "请先在设置里填好对话模型和 API Key，并同步到云端" },
      };
    }
    const force = body?.force === true;
    const cacheStore = llmStore
      ? {
          get: (key) => llmStore.get(key),
          put: (key, value) => {
            pendingCache.push([key, value]);
          },
        }
      : null;
    run = (messages) =>
      llm.chatCompletions({
        apiBaseUrl,
        apiKey,
        model,
        temperature: force && !String(body?.extraPrompt || "").trim() ? 0.9 : 0.4,
        maxTokens: 2000,
        messages,
        cache: cacheStore ? { store: cacheStore, force } : undefined,
      });
  }
  try {
    const category = body?.category || prefs.defaultNiche;
    let known = String(body?.knowledge || "").trim();
    let knowledgeCards = Array.isArray(body?.knowledgeCards) ? body.knowledgeCards : [];
    if (!known) {
      const hidden = new Set(Array.isArray(body?.hiddenKnowledge) ? body.hiddenKnowledge : []);
      const allCards = Array.isArray(body?.knowledgeCards)
        ? body.knowledgeCards
        : body?.knowledgeUserId
          ? await loadUserKnowledgeCards(body.knowledgePool, body.knowledgeUserId, body?.hiddenKnowledge)
          : await loadKnowledgeCards();
      knowledge.assertRetrievableCards(allCards);
      const learned = experience.analysesAsCards(body?.analyses, { category });
      const pool = allCards.concat(learned);
      knowledge.assertRetrievableCards(pool);
      const retrieved = knowledge.retrieveKnowledge(pool, { category, input: { ...body, category } });
      const selected = retrieved.selected.filter((card) => !hidden.has(card.file));
      known = knowledge.buildKnowledgeBrief(selected);
      knowledgeCards = selected;
    }
    const style = exemplars.voiceStyleBlock({
      styles: body?.voiceStyles,
      category,
      form: body?.form,
    });
    const lessons = reviewMod.postLessonBlock({
      lessons: body?.postLessons,
      category,
    });
    if (style) known = [style, known].filter(Boolean).join("\n\n");
    if (lessons) known = [lessons, known].filter(Boolean).join("\n\n");
    const result = await desk.createDeskPlan({
      category,
      name: body?.name,
      sellingPoint: body?.sellingPoint,
      durationSec: body?.durationSec ?? prefs.defaultDurationSec,
      form: body?.form,
      visibleFacts: body?.visibleFacts,
      shots: body?.shots,
      extraPrompt: body?.extraPrompt,
      sourceScript: body?.sourceScript,
      previousVoice: body?.previousVoice,
      basedOnVersion: body?.basedOnVersion === true,
      previousPlan: body?.previousPlan,
      knowledge: known,
      knowledgeCards,
      complete: run,
    });
    if (llmStore) {
      for (const [key, value] of pendingCache) await llmStore.put(key, value);
    }
    return { status: 200, json: { ok: true, result } };
  } catch (error) {
    if (error?.code === "BAD_INPUT" || error?.code === "BAD_OUTPUT") {
      return { status: 400, json: { ok: false, error: error.message } };
    }
    throw error;
  }
}
