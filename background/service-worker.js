import { getSettings, resolveApiBaseUrl, seedLocalDefaults } from "../shared/settings.js";
import { chatCompletions } from "../shared/llm.js";
import { evaluateProductPick } from "../shared/pick-product.js";
import { createDeskPlan } from "../shared/desk-plan.js";
import { voiceStyleBlock } from "../shared/exemplars.js";
import {
  analysesAsCards,
  buildScriptAnalysisMessages,
  createExperience,
  findSameScript,
  parseScriptAnalysis,
  prependExperience,
} from "../shared/experience.js";
import { publishLocalChange } from "../shared/sync.js";
import { buildKnowledgeBrief, knowledgeQuery, selectKnowledgeCards } from "../shared/knowledge.js";
import { validateSyncConfig } from "../shared/sync.js";
import { MSG } from "../shared/messages.js";
import { autoSyncIfLoggedIn } from "../shared/auth.js";
import { installPageTabTracking, readCurrentPageScript } from "./page-script.js";

installPageTabTracking();

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  seedLocalDefaults().catch(() => {});
  autoSyncIfLoggedIn().catch(() => {});
});

chrome.runtime.onStartup?.addListener?.(() => {
  autoSyncIfLoggedIn().catch(() => {});
});

async function knowledgeBrief(settings, payload) {
  const cfg = validateSyncConfig(settings);
  if (!cfg.ok) return "";
  try {
    const res = await fetch(`${cfg.baseUrl}/v1/knowledge?use=generate`, {
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: "application/json" },
    });
    const json = await res.json();
    if (!res.ok || !json?.ok) return { brief: "", voiceStyles: {} };
    const cards = selectKnowledgeCards(json.cards, {
      category: payload?.category,
      query: knowledgeQuery(payload),
    });
    const stored = await chrome.storage.local.get(["experiences", "removedExperienceIds"]);
    const removed = new Set(Array.isArray(stored.removedExperienceIds) ? stored.removedExperienceIds : []);
    const learned = analysesAsCards(
      (Array.isArray(stored.experiences) ? stored.experiences : []).filter((item) => item && !removed.has(String(item.id))),
      { category: payload?.category }
    );
    const titles = new Set(cards.map((card) => card.title));
    return {
      brief: buildKnowledgeBrief(cards.concat(learned.filter((card) => !titles.has(card.title)))),
      voiceStyles: json.voiceStyles && typeof json.voiceStyles === "object" ? json.voiceStyles : {},
    };
  } catch {
    return { brief: "", voiceStyles: {} };
  }
}

async function previewScriptKnowledge(settings, payload) {
  const category = payload?.category === "饮品" ? "饮品" : "零食";
  const script = String(payload?.script || "").trim();
  const title = String(payload?.title || "").trim() || script.slice(0, 18);
  const stored = await chrome.storage.local.get("experiences");
  const existing = findSameScript(stored.experiences, { category, script });
  if (existing) return { entry: existing, already: true };
  const raw = await chatFrom(settings, 0.2, 1200)(buildScriptAnalysisMessages({ category, title, script }));
  const parsed = parseScriptAnalysis(raw);
  const entry = createExperience({ category, title, script, summary: parsed.summary, patterns: parsed.patterns });
  return { entry, already: false };
}

async function saveScriptKnowledge(payload) {
  const category = payload?.category === "饮品" ? "饮品" : "零食";
  const script = String(payload?.script || "").trim();
  const stored = await chrome.storage.local.get("experiences");
  const existing = findSameScript(stored.experiences, { category, script });
  let entry = existing;
  if (!existing) {
    entry = createExperience({
      id: payload?.id,
      category,
      script,
      summary: payload?.summary,
      patterns: payload?.patterns,
    });
    const experiences = prependExperience(stored.experiences, entry);
    await chrome.storage.local.set({ experiences });
  }
  const published = await publishLocalChange(await getSettings());
  if (!published?.ok) {
    const raw = String(published?.error || "");
    throw new Error(/登录/.test(raw) ? "请先在插件设置里登录，网页知识库才会出现这条" : raw || "没同步到网页知识库");
  }
  return { entry, already: Boolean(existing) };
}

function chatFrom(settings, temperature, maxTokens = 2000) {
  const apiBaseUrl = resolveApiBaseUrl(settings);
  if (!apiBaseUrl || !String(settings.apiKey || "").trim() || !String(settings.model || "").trim()) {
    const error = new Error("请先在设置里填好对话模型和 API Key");
    error.code = "NO_MODEL";
    throw error;
  }
  return (messages) =>
    chatCompletions({
      apiBaseUrl,
      apiKey: settings.apiKey,
      model: settings.model,
      temperature,
      maxTokens,
      messages,
      cache: { settings },
    });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    const settings = await getSettings();
    if (msg?.type === MSG.PICK_PRODUCT) {
      const result = await evaluateProductPick({
        images: msg.payload?.images,
        niche: String(msg.payload?.niche || settings.defaultNiche || "").trim(),
        criteria: msg.payload?.criteria,
        today: new Date().toISOString().slice(0, 10),
        complete: chatFrom(settings, 0.1, 12000),
      });
      return { ok: true, result };
    }
    if (msg?.type === MSG.READ_PAGE_SCRIPT) {
      const result = await readCurrentPageScript(settings);
      return { ok: true, result };
    }
    if (msg?.type === MSG.PREVIEW_SCRIPT_KNOWLEDGE) {
      const preview = await previewScriptKnowledge(settings, msg.payload);
      return { ok: true, result: preview.entry, already: preview.already };
    }
    if (msg?.type === MSG.SAVE_SCRIPT_KNOWLEDGE) {
      const saved = await saveScriptKnowledge(msg.payload);
      return { ok: true, result: saved.entry, already: saved.already };
    }
    if (msg?.type === MSG.DESK_PLAN) {
      const known = await knowledgeBrief(settings, msg.payload);
      const style = voiceStyleBlock({
        styles: known.voiceStyles,
        category: msg.payload?.category,
        form: msg.payload?.form,
      });
      const result = await createDeskPlan({
        category: msg.payload?.category,
        name: msg.payload?.name,
        sellingPoint: msg.payload?.sellingPoint,
        durationSec: msg.payload?.durationSec,
        form: msg.payload?.form,
        visibleFacts: msg.payload?.visibleFacts,
        shots: msg.payload?.shots,
        knowledge: [style, known.brief].filter(Boolean).join("\n\n"),
        complete: chatFrom(settings, 0.4),
      });
      return { ok: true, result };
    }
    return { ok: false, error: "未知消息类型" };
  })()
    .then((result) => sendResponse(result))
    .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
  return true;
});
