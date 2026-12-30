import { loadKnowledgeCards, loadUserKnowledgeCards } from "./knowledge-files.js";
import { createDeskCover, createDeskPlan, createDeskPublish, wantsSpokenDurationFix } from "../../shared/desk-plan.js";
import { assertRetrievableCards, retrieveKnowledge, buildKnowledgeBrief, assembleGenerationContext, compileKnowledgeRelease } from "../../shared/knowledge.js";
import { analysesAsCards } from "../../shared/experience.js";
import { postLessonBlock } from "../../shared/post-review.js";
import { chatCompletions } from "../../shared/llm.js";
import { resolveApiBaseUrl } from "../../shared/providers.js";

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
    const apiBaseUrl = resolveApiBaseUrl(prefs);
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
      chatCompletions({
        apiBaseUrl,
        apiKey,
        model,
        temperature: (force && !String(body?.extraPrompt || "").trim()) || wantsSpokenDurationFix({ extraPrompt: body?.extraPrompt }) ? 0.9 : 0.4,
        maxTokens: 2400,
        messages,
        cache: cacheStore ? { store: cacheStore, force } : undefined,
      });
  }
  try {
    const category = body?.category || prefs.defaultNiche;
    let known = "";
    let knowledgeCards = Array.isArray(body?.knowledgeCards) ? body.knowledgeCards : [];
    if (!known) {
      const hidden = new Set(Array.isArray(body?.hiddenKnowledge) ? body.hiddenKnowledge : []);
      const allCards = Array.isArray(body?.knowledgeCards)
        ? body.knowledgeCards
        : body?.knowledgeUserId
          ? await loadUserKnowledgeCards(body.knowledgePool, body.knowledgeUserId, body?.hiddenKnowledge)
          : await loadKnowledgeCards();
      assertRetrievableCards(allCards);
      const learned = analysesAsCards(body?.analyses, { category });
      const pool = allCards.concat(learned).filter((card) => !hidden.has(card.file));
      assertRetrievableCards(pool);
      const release = compileKnowledgeRelease(pool);
      const retrieved = retrieveKnowledge(pool, { category, input: { ...body, category }, promptManifest: release.manifest });
      const selected = retrieved.injected || retrieved.selected;
      known = buildKnowledgeBrief(selected);
      knowledgeCards = selected;
      body = { ...body, knowledgeTrace: retrieved.trace, knowledgeRelease: release, knowledgeCompileCards: pool };
    }
    const lessons = postLessonBlock({
      lessons: body?.postLessons,
      category,
    });
    const assembled = assembleGenerationContext({
      knowledgeCards,
      lessons,
    });
    if (assembled.brief) known = assembled.brief;
    if (assembled.injected.length) knowledgeCards = assembled.injected;
    const result = await createDeskPlan({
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
      knowledgeCompileCards: body?.knowledgeCompileCards,
      knowledgeRelease: body?.knowledgeRelease,
      knowledgeTrace: body?.knowledgeTrace,
      exemplars: Array.isArray(body?.exemplars) ? body.exemplars : [],
      exemplarScripts: Array.isArray(body?.exemplarScripts)
        ? body.exemplarScripts
        : (Array.isArray(body?.exemplars) ? body.exemplars.map((item) => item?.script || item).filter(Boolean) : []),
      requireLibrary: body?.requireLibrary === true,
      random: typeof body?.random === "function" ? body.random : undefined,
      complete: run,
    });
    if (llmStore) {
      for (const [key, value] of pendingCache) await llmStore.put(key, value);
    }
    return { status: 200, json: { ok: true, result } };
  } catch (error) {
    if (error?.code === "BAD_INPUT" || error?.code === "BAD_OUTPUT" || error?.code === "BAD_KNOWLEDGE") {
      return { status: 400, json: { ok: false, error: error.message } };
    }
    throw error;
  }
}

function deskPartRunner({ body, settings, complete, llmStore, pendingCache }) {
  if (complete) return { run: complete };
  const prefs = settings && typeof settings === "object" ? settings : {};
  const apiBaseUrl = resolveApiBaseUrl(prefs);
  const apiKey = String(prefs.apiKey || "").trim();
  const model = String(prefs.model || "").trim();
  if (!apiBaseUrl || !apiKey || !model) {
    return {
      error: {
        status: 400,
        json: { ok: false, error: "请先在设置里填好对话模型和 API Key，并同步到云端" },
      },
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
  return {
    run: (messages) =>
      chatCompletions({
        apiBaseUrl,
        apiKey,
        model,
        temperature: force && !String(body?.extraPrompt || "").trim() ? 0.9 : 0.4,
        maxTokens: 800,
        messages,
        cache: cacheStore ? { store: cacheStore, force } : undefined,
      }),
  };
}

async function runDeskPartFromBody({ body, settings, complete, llmStore, generate }) {
  const pendingCache = [];
  const ready = deskPartRunner({ body, settings, complete, llmStore, pendingCache });
  if (ready.error) return ready.error;
  try {
    const plan = body?.plan && typeof body.plan === "object" ? body.plan : body;
    const result = await generate({
      complete: ready.run,
      plan,
      extraPrompt: body?.extraPrompt,
    });
    if (llmStore) {
      for (const [key, value] of pendingCache) await llmStore.put(key, value);
    }
    return { status: 200, json: { ok: true, result } };
  } catch (error) {
    if (error?.code === "BAD_INPUT" || error?.code === "BAD_OUTPUT" || error?.code === "BAD_KNOWLEDGE") {
      return { status: 400, json: { ok: false, error: error.message } };
    }
    throw error;
  }
}

export async function runDeskCoverFromBody(args) {
  return runDeskPartFromBody({ ...args, generate: createDeskCover });
}

export async function runDeskPublishFromBody(args) {
  return runDeskPartFromBody({ ...args, generate: createDeskPublish });
}
