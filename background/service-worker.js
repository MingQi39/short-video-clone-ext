import {
  getSettings,
  validateSettingsForGenerate,
  validateAsrSettings,
  saveSettings,
  seedLocalDefaults,
  normalizeMinViralScore,
} from "../shared/settings.js";
import { buildGenerationPrompt } from "../shared/prompt.js";
import {
  listEntries,
  buildPlaybookSummary,
  saveDraft,
  createDraftEntry,
  confirmEntry,
} from "../shared/playbook.js";
import { chatCompletions } from "../shared/llm.js";
import { parseGenerationOutput } from "../shared/parse.js";
import { extractReusableKnowledge } from "../shared/analysis.js";
import {
  buildRegenerateScriptPrompt,
  buildBatchOptimizeScriptsPrompt,
} from "../shared/score-prompt.js";
import {
  attachViralScores,
  pickScriptFromModelOutput,
  scoreScriptsWithModel,
} from "../shared/viral-score.js";
import { mergeViralScores } from "../shared/parse-score.js";
import { pickBetterScript, fillMissingFields } from "../shared/optimize-best.js";
import { MSG } from "../shared/messages.js";
import { detectPlatform, emptyPageContent } from "../shared/platform.js";
import { transcribeWithCandidates, guessAudioFormat } from "../shared/asr.js";
import { asrCacheKey, resolveAsrCache, persistAsrCache } from "../shared/asr-cache.js";
import { maybePushCloudSync } from "../shared/sync-push.js";
import { autoSyncIfLoggedIn } from "../shared/auth.js";
import { normalizeCommentTree, countCommentTree } from "../shared/comments.js";
import { parseAwemeIdFromUrl, parseSubtitleText } from "../shared/douyin-aweme.js";
import { harvestDouyinCommentsInPage } from "./douyin-comment-harvest-page.js";
import { extractXhsNoteInPage } from "./xhs-note-page.js";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  seedLocalDefaults().catch(() => {});
});

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
seedLocalDefaults().catch(() => {});

async function tryStartupSync() {
  try {
    await autoSyncIfLoggedIn();
  } catch {
    /* ignore */
  }
}
tryStartupSync();
chrome.runtime.onStartup?.addListener?.(() => {
  tryStartupSync();
});

/** 侧栏获焦时 currentWindow 可能不准，跟踪最近激活的内容页标签 */
let trackedContentTabId = null;

function isUsableContentTab(tab) {
  if (!tab?.id || !tab.url) return false;
  const u = tab.url;
  if (
    u.startsWith("chrome://") ||
    u.startsWith("chrome-extension://") ||
    u.startsWith("devtools://") ||
    u.startsWith("edge://") ||
    u.startsWith("about:")
  ) {
    return false;
  }
  return true;
}

async function trackContentTab(tabId) {
  if (tabId == null) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (isUsableContentTab(tab)) trackedContentTabId = tab.id;
  } catch {
    if (trackedContentTabId === tabId) trackedContentTabId = null;
  }
}

chrome.tabs.onActivated.addListener(({ tabId }) => {
  trackContentTab(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tab?.active && (changeInfo.url || changeInfo.status === "complete")) {
    trackContentTab(tabId);
  }
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (tab?.id) trackContentTab(tab.id);
  } catch {
    /* ignore */
  }
});

async function getActiveContentTab() {
  if (trackedContentTabId != null) {
    try {
      const tab = await chrome.tabs.get(trackedContentTabId);
      if (isUsableContentTab(tab)) return tab;
    } catch {
      trackedContentTabId = null;
    }
  }
  for (const query of [
    { active: true, lastFocusedWindow: true },
    { active: true, currentWindow: true },
  ]) {
    const [tab] = await chrome.tabs.query(query);
    if (isUsableContentTab(tab)) {
      trackedContentTabId = tab.id;
      return tab;
    }
  }
  throw new Error("未找到当前标签页");
}

function contentScriptFilesFor(platform) {
  if (platform === "douyin") return ["content/extract.js", "content/douyin.js"];
  if (platform === "xhs") return ["content/extract.js", "content/xhs.js"];
  return [];
}

async function sendExtract(tabId) {
  return chrome.tabs.sendMessage(tabId, { type: MSG.EXTRACT_PAGE });
}

async function harvestDouyinCommentsOnTab(tabId, pageUrl, existing = [], limit = 10) {
  if (!tabId) return existing;
  const current = normalizeCommentTree(existing, limit);
  if (countCommentTree(current) >= 3) return current;
  const awemeId = parseAwemeIdFromUrl(pageUrl || "");
  try {
    const [{ result: rawTexts }] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: harvestDouyinCommentsInPage,
      args: [awemeId, limit],
    });
    return normalizeCommentTree([...current, ...(Array.isArray(rawTexts) ? rawTexts : [])], limit);
  } catch {
    return current;
  }
}

async function enrichPayloadComments(tabId, payload) {
  if (!payload || payload.platform !== "douyin") return payload;
  const hotComments = await harvestDouyinCommentsOnTab(
    tabId,
    payload.url || "",
    payload.hotComments || [],
    10
  );
  return { ...payload, hotComments };
}

function sortSubtitleTracks(tracks) {
  return [...(tracks || [])].sort((a, b) => {
    const rank = (track) => {
      const lang = String(track?.lang || "").toLowerCase();
      if (lang.includes("zh") || track?.group === "source") return 0;
      if (!lang) return 1;
      return 2;
    };
    return rank(a) - rank(b);
  });
}

async function fetchSubtitleText(tracks) {
  for (const track of sortSubtitleTracks(tracks).slice(0, 4)) {
    if (!track?.url) continue;
    try {
      const res = await fetch(track.url);
      if (!res.ok) continue;
      const text = parseSubtitleText(await res.text());
      if (text.trim()) return text.trim();
    } catch {
      /* try next track */
    }
  }
  return "";
}

async function enrichXhsPayload(tabId, payload) {
  if (!payload || payload.platform !== "xhs" || !tabId) return payload;
  let result = null;
  try {
    const [entry] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: extractXhsNoteInPage,
    });
    result = entry?.result;
  } catch {
    return payload;
  }
  if (!result) return payload;

  const next = { ...payload };
  const subtitleText =
    (await fetchSubtitleText(result.subtitleTracks)) ||
    String(result.domSubtitleText || "").trim();
  if (subtitleText) {
    next.scriptText = subtitleText;
    next.scriptSource = "caption_track";
  }
  if (!String(next.title || "").trim() && result.title) next.title = result.title;
  if (!String(next.description || "").trim() && result.description) {
    next.description = result.description;
  }
  if (!String(next.author || "").trim() && result.author) next.author = result.author;

  const candidates = Array.isArray(next.mediaCandidates)
    ? [...next.mediaCandidates]
    : [];
  const seen = new Set(candidates.map((c) => c?.url).filter(Boolean));
  for (const item of result.mediaCandidates || []) {
    if (!item?.url || seen.has(item.url)) continue;
    seen.add(item.url);
    candidates.push(item);
  }
  if (candidates.length) {
    next.mediaCandidates = candidates.slice(0, 8);
    if (!next.mediaUrl) {
      next.mediaUrl = candidates[0].url;
      next.mediaFormat = candidates[0].format || "mp4";
    }
  }
  return next;
}

async function extractActiveTab(payload = {}) {
  let tab = null;
  if (Number.isInteger(payload?.tabId)) {
    try {
      const candidate = await chrome.tabs.get(payload.tabId);
      if (candidate?.id) tab = candidate;
    } catch {
      /* fall back to tracked active tab */
    }
  }
  if (!tab) tab = await getActiveContentTab();
  if (!tab?.id) throw new Error("未找到当前标签页");
  trackedContentTabId = tab.id;
  const platform = detectPlatform(new URL(tab.url || "https://example.com").hostname);
  if (platform === "unknown") {
    throw new Error("当前站点暂不支持自动读取，请粘贴原文后生成");
  }

  const run = async () => {
    const res = await sendExtract(tab.id);
    if (!res?.ok) throw new Error(res?.error || "页面抽取失败");
    const payload = res.payload || {};
    // 以标签页真实 URL 为准，避免 SPA/缓存读到旧页
    if (tab.url) payload.url = tab.url;
    const withComments = await enrichPayloadComments(tab.id, payload);
    return enrichXhsPayload(tab.id, withComments);
  };

  try {
    return await run();
  } catch (e) {
    const msg = String(e?.message || e);
    const needInject =
      msg.includes("Could not establish connection") ||
      msg.includes("Receiving end does not exist");
    if (!needInject) throw e;
    try {
      const files = contentScriptFilesFor(platform);
      if (files.length) {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files });
      }
      return await run();
    } catch {
      throw new Error("无法注入内容脚本，请刷新页面后重试，或粘贴原文");
    }
  }
}

async function handleGenerate(payload) {
  const settings = await getSettings();
  const niche = (payload.niche || settings.defaultNiche || "").trim();
  const check = validateSettingsForGenerate(settings, {
    niche,
    durationSec: payload.durationSec,
  });
  if (!check.ok) throw new Error(check.errors.join("；"));

  if (payload.saveNiche) await saveSettings({ defaultNiche: niche });
  if (payload.saveDuration) await saveSettings({ defaultDurationSec: check.durationSec });

  const page = emptyPageContent(payload.page || {});
  const entries = await listEntries();
  const playbookSummary = buildPlaybookSummary(entries, { niche });
  const prompt = buildGenerationPrompt({
    settings,
    page,
    niche,
    durationSec: check.durationSec,
    playbookSummary,
    promptOverride: payload.promptOverride,
  });

  const raw = await chatCompletions({
    apiBaseUrl: check.apiBaseUrl || settings.apiBaseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    messages: [
      {
        role: "system",
        content: "你是短视频爆款分析与文案改写助手，严格按用户要求的中文结构输出。",
      },
      { role: "user", content: prompt },
    ],
  });

  const parsed = parseGenerationOutput(raw);

  if (parsed.scripts?.length) {
    try {
      parsed.scripts = await attachViralScores({
        settings,
        apiBaseUrl: check.apiBaseUrl || settings.apiBaseUrl,
        page,
        niche,
        durationSec: check.durationSec,
        scripts: parsed.scripts,
      });
      parsed.viralScoringOk = true;
    } catch (e) {
      parsed.viralScoringOk = false;
      parsed.viralScoringError = String(e?.message || e);
    }
  }

  const minLine = normalizeMinViralScore(
    payload.minViralScore,
    settings.minViralScore
  );
  const reusable = extractReusableKnowledge(parsed.analysis);
  const draft = createDraftEntry({
    niche,
    source: {
      platform: page.platform,
      url: page.url,
      title: page.title,
    },
    analysisSummary:
      reusable.summary || (parsed.analysis || "").slice(0, 500),
    patterns: reusable.patterns,
    rawAnalysis: parsed.analysis || raw,
  });
  await saveDraft(draft);
  maybePushCloudSync();

  return {
    ...parsed,
    draftId: draft.id,
    durationSec: check.durationSec,
    niche,
    minViralScore: minLine.ok ? minLine.value : settings.minViralScore ?? 60,
  };
}

const OPTIMIZE_SYSTEM =
  "你是短视频文案优化助手：根据评审扣分原因针对性补强，严格按用户要求的字段名与结构输出，不要输出推理过程。";

async function resolveGenerateContext(payload) {
  const settings = await getSettings();
  const niche = (payload.niche || settings.defaultNiche || "").trim();
  const check = validateSettingsForGenerate(settings, {
    niche,
    durationSec: payload.durationSec,
  });
  if (!check.ok) throw new Error(check.errors.join("；"));
  const minLine = normalizeMinViralScore(
    payload.minViralScore,
    settings.minViralScore
  );
  const minViralScore = minLine.ok ? minLine.value : 60;
  const page = emptyPageContent(payload.page || {});
  return { settings, niche, check, minViralScore, page };
}

async function scoreOptimizedScripts(ctx, scripts) {
  const scores = await scoreScriptsWithModel({
    apiBaseUrl: ctx.check.apiBaseUrl || ctx.settings.apiBaseUrl,
    apiKey: ctx.settings.apiKey,
    model: ctx.settings.model,
    platform: ctx.page.platform,
    niche: ctx.niche,
    durationSec: ctx.check.durationSec,
    scripts,
  });
  return mergeViralScores(scripts, scores);
}

async function handleRegenerateScript(payload) {
  const multi = await handleRegenerateScripts({
    ...payload,
    indices: [Number(payload.index)],
    scripts: payload.scripts || (payload.script ? [payload.script] : []),
  });
  const script = multi.scripts?.[0];
  if (!script) throw new Error("未能优化文案");
  return {
    script,
    viralScoringOk: multi.viralScoringOk,
    viralScoringError: multi.viralScoringError,
    minViralScore: multi.minViralScore,
  };
}

const MAX_OPTIMIZE_ROUNDS = 2;

async function generateOptimizedScripts(ctx, items, indices) {
  let userPrompt;
  if (items.length === 1) {
    const one = items[0];
    userPrompt = buildRegenerateScriptPrompt({
      platform: ctx.page.platform,
      niche: ctx.niche,
      durationSec: ctx.check.durationSec,
      script: one.script,
      previousScore: one.previousScore,
      previousReason: one.previousReason,
      minViralScore: ctx.minViralScore,
    });
  } else {
    userPrompt = buildBatchOptimizeScriptsPrompt({
      platform: ctx.page.platform,
      niche: ctx.niche,
      durationSec: ctx.check.durationSec,
      items,
      minViralScore: ctx.minViralScore,
    });
  }

  const raw = await chatCompletions({
    apiBaseUrl: ctx.check.apiBaseUrl || ctx.settings.apiBaseUrl,
    apiKey: ctx.settings.apiKey,
    model: ctx.settings.model,
    messages: [
      { role: "system", content: OPTIMIZE_SYSTEM },
      { role: "user", content: userPrompt },
    ],
    temperature: 0.7,
  });

  const parsed = parseGenerationOutput(raw);
  const out = [];
  for (const index of indices) {
    const next =
      parsed.scripts.find((s) => s.index === index) ||
      pickScriptFromModelOutput(raw, index);
    if (!next) throw new Error(`未能解析优化后的文案 ${index}，请重试`);
    const previous = items.find((x) => x.script.index === index)?.script;
    out.push(previous ? fillMissingFields(previous, next) : next);
  }
  return out;
}

async function handleRegenerateScripts(payload) {
  const ctx = await resolveGenerateContext(payload);
  const allScripts = Array.isArray(payload.scripts) ? payload.scripts : [];
  const indices = [...new Set((payload.indices || []).map(Number))].filter(
    (i) => Number.isInteger(i) && i >= 1 && i <= 5
  );
  indices.sort((a, b) => a - b);
  if (!indices.length) throw new Error("请选择要优化的文案");

  const items = indices.map((index) => {
    const script =
      allScripts.find((s) => s.index === index) ||
      (payload.script?.index === index ? payload.script : null);
    if (!script) throw new Error(`缺少文案 ${index}`);
    return { script };
  });

  // 以原稿为基线，后续每轮只接受严格更高分的版本，避免越优化越低。
  const bestById = new Map(items.map(({ script }) => [script.index, script]));
  const baselineById = new Map(bestById);
  let pending = [...items];
  let attempts = 0;
  let scoringOk = false;
  let scoringError = "";

  while (pending.length && attempts < MAX_OPTIMIZE_ROUNDS) {
    attempts += 1;
    const roundItems = pending.map(({ script }) => {
      const best = bestById.get(script.index) || script;
      return {
        script: best,
        previousScore: best.viralScore,
        previousReason: best.viralReason,
      };
    });

    let nextScripts;
    try {
      nextScripts = await generateOptimizedScripts(
        ctx,
        roundItems,
        roundItems.map((x) => x.script.index)
      );
    } catch (e) {
      // 第一轮就失败则报错；重试轮失败则保留上一轮较好的结果。
      if (attempts === 1) throw e;
      break;
    }

    let scored;
    try {
      scored = await scoreOptimizedScripts(ctx, nextScripts);
      scoringOk = true;
      scoringError = "";
    } catch (e) {
      scoringError = String(e?.message || e);
      break;
    }

    for (const candidate of scored) {
      const previous = bestById.get(candidate.index);
      if (!previous) continue;
      const picked = pickBetterScript(previous, candidate);
      bestById.set(candidate.index, picked.script || previous);
    }

    pending = pending.filter(({ script }) => {
      const best = bestById.get(script.index);
      return (
        !Number.isInteger(best?.viralScore) || best.viralScore < ctx.minViralScore
      );
    });
  }

  const scripts = indices
    .map((index) => bestById.get(index))
    .filter(Boolean);
  const keptPrevious = items.filter(({ script }) => {
    const before = baselineById.get(script.index)?.viralScore;
    const after = bestById.get(script.index)?.viralScore;
    return (
      Number.isInteger(before) &&
      Number.isInteger(after) &&
      after <= before
    );
  }).length;

  return {
    scripts,
    viralScoringOk: scoringOk,
    viralScoringError: scoringOk ? "" : scoringError,
    minViralScore: ctx.minViralScore,
    optimization: {
      attempts,
      keptPrevious,
      results: items.map(({ script }) => {
        const best = bestById.get(script.index);
        return {
          index: script.index,
          before: Number.isInteger(script.viralScore) ? script.viralScore : null,
          after: Number.isInteger(best?.viralScore) ? best.viralScore : null,
        };
      }),
    },
  };
}

async function handleRunAsr(payload = {}) {
  const settings = await getSettings();
  const check = validateAsrSettings(settings);
  if (!check.ok) throw new Error(check.error);

  let candidates = Array.isArray(payload.mediaCandidates) ? payload.mediaCandidates : [];
  let mediaUrl = String(payload.mediaUrl || "").trim();
  let mediaFormat = String(payload.mediaFormat || "").trim();
  let pageUrl = String(payload.pageUrl || "").trim();

  if (!candidates.length && !mediaUrl) {
    const page = await extractActiveTab();
    candidates = Array.isArray(page?.mediaCandidates) ? page.mediaCandidates : [];
    mediaUrl = String(page?.mediaUrl || "").trim();
    mediaFormat = String(page?.mediaFormat || "").trim();
    pageUrl = pageUrl || String(page?.url || "").trim();
  }

  const cacheKey = asrCacheKey({
    pageUrl,
    mediaUrl: mediaUrl || candidates[0]?.url || "",
  });
  if (!payload.force && cacheKey) {
    // 本机 → 云端：命中则不再调 ASR
    const hit = await resolveAsrCache(cacheKey, settings);
    if (hit?.text) {
      return {
        text: hit.text,
        mediaUrl: hit.mediaUrl || mediaUrl,
        requestId: "",
        scriptSource: "asr",
        cached: true,
        cacheSource: hit.source || "local",
      };
    }
  }

  if (!candidates.length && mediaUrl) {
    candidates = [
      {
        url: mediaUrl,
        format: mediaFormat || guessAudioFormat(mediaUrl, "video"),
        kind: "video",
      },
    ];
  }
  if (!candidates.length) {
    throw new Error("未找到可转写的音视频地址。请刷新抖音页后重试，或手动粘贴口播");
  }

  const { text, requestId, mediaUrl: usedUrl } = await transcribeWithCandidates({
    apiKey: check.apiKey,
    candidates,
    resourceId: check.resourceId,
  });
  const finalUrl = usedUrl || mediaUrl;
  if (cacheKey) {
    await persistAsrCache(cacheKey, { text, mediaUrl: finalUrl }, settings);
  }
  return { text, mediaUrl: finalUrl, requestId, scriptSource: "asr", cached: false };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg?.type === MSG.GET_TAB_EXTRACT) {
      const payload = await extractActiveTab(msg.payload || {});
      const skipAsrCache = Boolean(msg.payload?.skipAsrCache);
      // 无字幕：先查本机/云端 ASR，命中则直接用，避免重复计费
      if (!skipAsrCache && !String(payload.scriptText || "").trim()) {
        const key = asrCacheKey({
          pageUrl: payload.url || "",
          mediaUrl: payload.mediaUrl || "",
        });
        const settings = await getSettings();
        const hit = key ? await resolveAsrCache(key, settings) : null;
        if (hit?.text) {
          payload.scriptText = hit.text;
          payload.scriptSource = "asr";
          payload.asrCached = true;
          payload.asrCacheSource = hit.source || "local";
          if (hit.mediaUrl) payload.mediaUrl = hit.mediaUrl;
        }
      }
      return { ok: true, payload };
    }
    if (msg?.type === MSG.GENERATE) {
      const result = await handleGenerate(msg.payload || {});
      return { ok: true, result };
    }
    if (msg?.type === MSG.REGENERATE_SCRIPT) {
      const result = await handleRegenerateScript(msg.payload || {});
      return { ok: true, result };
    }
    if (msg?.type === MSG.REGENERATE_SCRIPTS) {
      const result = await handleRegenerateScripts(msg.payload || {});
      return { ok: true, result };
    }
    if (msg?.type === MSG.CONFIRM_PLAYBOOK) {
      const entry = await confirmEntry(msg.payload?.draftId);
      maybePushCloudSync();
      return { ok: true, entry };
    }
    if (msg?.type === MSG.RUN_ASR) {
      const result = await handleRunAsr(msg.payload || {});
      return { ok: true, result };
    }
    return { ok: false, error: "未知消息类型" };
  })()
    .then((result) => sendResponse(result))
    .catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
  return true;
});
