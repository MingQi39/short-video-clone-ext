import {
  getSettings,
  validateSettingsForGenerate,
  validateAsrSettings,
  saveSettings,
  seedLocalDefaults,
  normalizeMinViralScore,
  resolveApiBaseUrl,
} from "../shared/settings.js";
import { buildFormatRepairPrompt, buildGenerationPrompt } from "../shared/prompt.js";
import { polishCompleteRaw } from "../shared/deai-pass.js";
import {
  buildShootCompliancePrompt,
  collectScriptNoteMisses,
  extractOptimizeNoteChecks,
  noteMissCount,
} from "../shared/optimize-note.js";
import { spokenLengthPhrase } from "../shared/spoken-length.js";
import { formatNicheBriefForPrompt } from "../shared/niche-research.js";
import { ensureNicheBrief, loadNicheBrief } from "./niche-learn.js";
import {
  listEntries,
  buildPlaybookSummary,
  saveDraft,
  createDraftEntry,
  confirmEntry,
  summarizeOwnNoteWithModel,
} from "../shared/playbook.js";
import { chatCompletions } from "../shared/llm.js";
import { evaluateProductPick } from "../shared/pick-product.js";
import { needsFormatRepair, parseGenerationOutput } from "../shared/parse.js";
import { extractReusableKnowledge } from "../shared/analysis.js";
import { attachViralScores, scoreScriptsWithModel } from "../shared/viral-score.js";
import { mergeViralScores } from "../shared/parse-score.js";
import {
  mergeParallelOptimizeResults,
  rewriteOptimizedScripts,
  runScriptOptimizeLoop,
} from "../shared/optimize-run.js";
import { MSG } from "../shared/messages.js";
import { detectPlatform, emptyPageContent } from "../shared/platform.js";
import { guessAudioFormat, isAsrAuthError, transcribeWithCandidates } from "../shared/asr.js";
import { buildAsrProgress } from "../shared/asr-progress.js";
import {
  transcribeCandidatesLocalFirst,
  transcribeExtractedAacFromUrls,
} from "./asr-upload.js";
import { asrCacheKey, resolveAsrCache, persistAsrCache } from "../shared/asr-cache.js";
import { maybePushCloudSync } from "../shared/sync-push.js";
import { autoSyncIfLoggedIn } from "../shared/auth.js";
import {
  normalizeCommentTree,
  countCommentTree,
  mergeCommentTrees,
  commentTreeHasReplies,
} from "../shared/comments.js";
import { parseAwemeIdFromUrl, parseSubtitleText } from "../shared/douyin-aweme.js";
import { harvestDouyinCommentsInPage } from "./douyin-comment-harvest-page.js";
import { extractXhsNoteInPage } from "./xhs-note-page.js";
import { collectCreatorStatsInPage } from "./douyin-creator-page.js";
import { readDouyinWorkListInPage } from "./douyin-creator-api.js";
import { rowsFromCreatorWorks } from "../shared/creator-stats.js";
import {
  listPublished,
  applyCreatorRead,
  savePublished,
  buildMeasuredSummary,
  annotatePublished,
} from "../shared/published.js";
import {
  applyAdviceTips,
  buildAdvicePrompt,
  buildAdviceSummary,
  parseAdviceOutput,
} from "../shared/performance-advice.js";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  seedLocalDefaults().catch(() => {});
  tryStartupSync();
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

function creatorPlatformFromUrl(url) {
  try {
    const host = new URL(url).hostname;
    if (host === "creator.douyin.com") return "douyin";
    if (host === "creator.xiaohongshu.com" || host === "pro.xiaohongshu.com") return "xhs";
    return "";
  } catch {
    return "";
  }
}

async function handleReadCreatorStats() {
  const tab = await getActiveContentTab();
  const platform = creatorPlatformFromUrl(tab.url || "");
  if (!platform) {
    throw new Error("请先打开抖音创作者中心，或小红书创作服务平台的笔记数据页，再读取");
  }
  let results = [];
  let apiWorks = [];
  let apiError = "";
  try {
    const jobs = [
      chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: collectCreatorStatsInPage,
      }),
    ];
    if (platform === "douyin") {
      jobs.push(
        chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: "MAIN",
          func: readDouyinWorkListInPage,
        })
      );
    }
    const settled = await Promise.allSettled(jobs);
    if (settled[0]?.status === "fulfilled") results = settled[0].value || [];
    if (platform === "douyin") {
      if (settled[1]?.status === "fulfilled") {
        const payload = settled[1].value?.[0]?.result || {};
        apiWorks = Array.isArray(payload.works) ? payload.works : [];
        apiError = String(payload.error || "");
      } else {
        apiError = String(settled[1]?.reason?.message || settled[1]?.reason || "");
      }
    }
    if (!results.length && !apiWorks.length && settled[0]?.status === "rejected") {
      throw new Error("无法读取创作者中心，请刷新作品数据页后重试");
    }
  } catch {
    throw new Error("无法读取创作者中心，请刷新作品数据页后重试");
  }
  const blocks = [];
  const metricTexts = [];
  const otherTexts = [];
  let titleHint = "";
  const seen = new Set();
  for (const item of results || []) {
    const payload = item?.result || {};
    for (const block of payload.blocks || []) {
      const key = `${block.title || ""}\n${block.text || ""}`.slice(0, 300);
      if (seen.has(key)) continue;
      seen.add(key);
      blocks.push(block);
    }
    const text = String(payload.plainText || "");
    if (/完播|涨粉|播放量/.test(text)) metricTexts.push(text);
    else if (text) otherTexts.push(text);
    if (!titleHint && payload.titleHint) titleHint = String(payload.titleHint);
  }
  const plainText = [...metricTexts, ...otherTexts].join("\n").slice(0, 20000);
  const current = await listPublished();
  const applied = applyCreatorRead(current, {
    blocks,
    plainText,
    titleHint,
    platform,
    rows: platform === "douyin" ? rowsFromCreatorWorks(apiWorks) : [],
  });
  if (!applied.readCount) {
    const loginFailed = /登录|status_code|不是 JSON/.test(apiError);
    throw new Error(
      applied.hasPageMetrics
        ? "这一页有完播和涨粉，但没找到能对上的作品标题。请把标题滚出来再读一次"
        : loginFailed
          ? "创作者中心登录已失效，请刷新页面登录后再读"
          : platform === "xhs"
            ? "这一页没看到笔记数据。请打开带曝光、观看、收藏或涨粉的笔记列表，或往下滚一点再读"
            : "这一页没读到完播和涨粉。请刷新创作者中心的作品详情后再读一次"
    );
  }
  const works = await attachPerformanceAdvice(applied.works);
  await savePublished(works);
  maybePushCloudSync();
  return {
    matched: applied.matched,
    readCount: applied.readCount,
    view: annotatePublished(works),
  };
}

async function attachPerformanceAdvice(works) {
  const view = annotatePublished(works);
  const weak = view.rows.filter((row) => row.hasWeakMetric).slice(0, 5);
  if (!weak.length) return works;
  const settings = await getSettings();
  const apiBaseUrl = resolveApiBaseUrl(settings);
  if (!String(settings.apiKey || "").trim() || !apiBaseUrl) return works;
  try {
    const raw = await chatCompletions({
      apiBaseUrl,
      apiKey: settings.apiKey,
      model: settings.model,
      temperature: 0.4,
      messages: [
        {
          role: "system",
          content: "你根据短视频的真实完播和涨粉，给下一条可以马上试的改法。只输出 JSON。",
        },
        { role: "user", content: buildAdvicePrompt(weak, view) },
      ],
      cache: { settings },
    });
    return applyAdviceTips(works, parseAdviceOutput(raw));
  } catch {
    return works;
  }
}

async function harvestDouyinCommentsOnTab(tabId, pageUrl, existing = [], limit = 10) {
  if (!tabId) return existing;
  const current = normalizeCommentTree(existing, limit);
  const needsReplies = !commentTreeHasReplies(current);
  if (countCommentTree(current) >= 3 && !needsReplies) return current;
  const awemeId = parseAwemeIdFromUrl(pageUrl || "");
  try {
    const [{ result: harvested }] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: harvestDouyinCommentsInPage,
      args: [awemeId, limit],
    });
    return mergeCommentTrees([current, Array.isArray(harvested) ? harvested : []], limit);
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

const REPAIR_SYSTEM =
  "你是短视频文案格式整理助手。只按用户给出的字段名输出，不要输出推理过程，不要写成标题优化或一篇成稿。";

async function repairUnstructuredOutput({
  settings,
  apiBaseUrl,
  raw,
  parsed,
  platform,
  niche,
  durationSec,
  promptOverride,
}) {
  if (!needsFormatRepair(parsed)) return parsed;
  try {
    const repairRaw = await chatCompletions({
      apiBaseUrl,
      apiKey: settings.apiKey,
      model: settings.model,
      messages: [
        { role: "system", content: REPAIR_SYSTEM },
        {
          role: "user",
          content: buildFormatRepairPrompt({
            raw,
            platform,
            niche,
            durationSec,
            promptOverride,
            settings,
          }),
        },
      ],
      temperature: 0.3,
      cache: { settings },
    });
    const repaired = parseGenerationOutput(repairRaw);
    if (!repaired.scripts?.length) {
      return { ...parsed, formatRepairFailed: true };
    }
    const stillBroken = needsFormatRepair(repaired);
    return {
      ...repaired,
      analysis: repaired.analysis || parsed.analysis,
      formatRepaired: !stillBroken,
      formatRepairFailed: stillBroken,
    };
  } catch (e) {
    return {
      ...parsed,
      formatRepairFailed: true,
      formatRepairError: String(e?.message || e),
    };
  }
}

function publishNicheStatus(text) {
  if (!text) return;
  chrome.runtime.sendMessage({ type: MSG.NICHE_RESEARCH_STATUS, text }).catch(() => {});
}

function createAsrProgressPublisher() {
  let recognizeStartedAt = 0;
  return (event) => {
    if (!event?.phase) return;
    let next = event;
    if (event.phase === "recognize") {
      if (!recognizeStartedAt) recognizeStartedAt = Date.now();
      next = { ...event, elapsedMs: Date.now() - recognizeStartedAt };
    } else {
      recognizeStartedAt = 0;
    }
    try {
      const view = buildAsrProgress(next);
      if (!view) return;
      chrome.runtime.sendMessage({ type: MSG.ASR_PROGRESS, ...view }).catch(() => {});
    } catch {
      /* 进度展示失败不影响转写 */
    }
  };
}

async function learnNicheForGenerate(settings, niche, apiBaseUrl) {
  try {
    return await ensureNicheBrief({
      niche,
      settings: { ...settings, apiBaseUrl: apiBaseUrl || settings.apiBaseUrl },
      onStatus: publishNicheStatus,
    });
  } catch (e) {
    return {
      brief: null,
      meta: { used: false, note: `赛道学习失败：${e?.message || e}` },
    };
  }
}

function shootRepairKeepsScripts(before, after) {
  if (!after?.scripts?.length || after.scripts.length < (before?.scripts || []).length) return false;
  for (const prev of before?.scripts || []) {
    const next = after.scripts.find((script) => script.index === prev.index);
    if (!next) return false;
    if (String(prev.subtitleScript || "").trim() && !String(next.subtitleScript || "").trim()) return false;
    if (String(prev.coverPrompt || "").trim() && !String(next.coverPrompt || "").trim()) return false;
    if (String(prev.coverPromptWide || "").trim() && !String(next.coverPromptWide || "").trim()) return false;
  }
  return true;
}

/** 生成稿的标题没带上微调点名的字时，最多再改两版。改坏了就留上一版。 */
async function enforceShootCompliance(parsed, { settings, apiBaseUrl, promptOverride }) {
  const checks = extractOptimizeNoteChecks(promptOverride);
  if (!checks.titleMustInclude.length && !checks.themeMustInclude.length && !checks.bannedPhrases.length) {
    return parsed;
  }
  let current = parsed;
  for (let round = 0; round < 2; round += 1) {
    const misses = collectScriptNoteMisses(current.scripts, checks);
    if (!misses.length) return current;
    publishNicheStatus(round === 0 ? "标题还没按微调写上，正在改…" : "标题还是没带上，再改一版…");
    try {
      const fixedRaw = await chatCompletions({
        apiBaseUrl,
        apiKey: settings.apiKey,
        model: settings.model,
        messages: [
          {
            role: "system",
            content:
              "你按 Prompt 微调改短视频成稿。点名的标题用字必须出现在每一条抖音标题和封面主文案里。不要输出解释。",
          },
          {
            role: "user",
            content: buildShootCompliancePrompt({
              raw: current.rawModelOutput || "",
              note: promptOverride,
              misses,
            }),
          },
        ],
        temperature: 0.4,
        cache: { settings, force: true },
      });
      const next = parseGenerationOutput(fixedRaw);
      if (!shootRepairKeepsScripts(current, next)) break;
      const nextMisses = collectScriptNoteMisses(next.scripts, checks);
      if (noteMissCount(nextMisses) >= noteMissCount(misses)) break;
      current = {
        ...current,
        ...next,
        shootRepaired: true,
        formatRepaired: current.formatRepaired,
        formatRepairFailed: current.formatRepairFailed,
        deaiPolished: current.deaiPolished,
      };
    } catch {
      break;
    }
  }
  return current;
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

  publishNicheStatus("正在对照抖音、小红书学习这个赛道…");
  const learned = await learnNicheForGenerate(
    settings,
    niche,
    check.apiBaseUrl || settings.apiBaseUrl
  );
  const nichePractice = formatNicheBriefForPrompt(learned.brief);
  publishNicheStatus("正在按这个赛道的热门做法写文案、标题和字幕…");

  const page = emptyPageContent(payload.page || {});
  const entries = await listEntries();
  const playbookSummary = buildPlaybookSummary(entries, { niche });
  const published = await listPublished();
  const measuredSummary = buildMeasuredSummary(published, { niche });
  const adviceSummary = buildAdviceSummary(published, {
    niche,
    platform: page.platform,
  });
  const prompt = buildGenerationPrompt({
    settings,
    page,
    niche,
    durationSec: check.durationSec,
    playbookSummary,
    measuredSummary,
    adviceSummary,
    nichePractice,
    promptOverride: payload.promptOverride,
  });

  const generationCacheMeta = {};
  const scoreCacheMeta = {};
  const raw = await chatCompletions({
    apiBaseUrl: check.apiBaseUrl || settings.apiBaseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    messages: [
      {
        role: "system",
        content:
          `你是短视频爆款分析与文案改写助手，严格按用户要求的中文结构输出。口播要像人说话，不要把镜头指令写进字幕和钩子。五条不要同一个句式。每条字幕文案要写到${spokenLengthPhrase(check.durationSec)}（只数汉字和数字），短了不算写完。Prompt 微调是改法不是台词：点名标题要带的字，五条抖音标题和封面主文案都必须有，这优先于情绪标题句式。`,
      },
      { role: "user", content: prompt },
    ],
    cache: { settings, meta: generationCacheMeta },
  });

  let parsed = await repairUnstructuredOutput({
    settings,
    apiBaseUrl: check.apiBaseUrl || settings.apiBaseUrl,
    raw,
    parsed: parseGenerationOutput(raw),
    platform: page.platform,
    niche,
    durationSec: check.durationSec,
    promptOverride: payload.promptOverride,
  });

  if (parsed.scripts?.length && !needsFormatRepair(parsed)) {
    publishNicheStatus("正在去掉工整和空话…");
    const sourceRaw = parsed.rawModelOutput || raw;
    const polishedRaw = await polishCompleteRaw({
      raw: sourceRaw,
      durationSec: check.durationSec,
      niche,
      optimizeNote: payload.promptOverride,
      complete: ({ messages, temperature }) =>
        chatCompletions({
          apiBaseUrl: check.apiBaseUrl || settings.apiBaseUrl,
          apiKey: settings.apiKey,
          model: settings.model,
          messages,
          temperature,
          cache: { settings },
        }),
    });
    if (polishedRaw && polishedRaw !== sourceRaw) {
      const next = parseGenerationOutput(polishedRaw);
      parsed = {
        ...parsed,
        ...next,
        deaiPolished: true,
        formatRepaired: parsed.formatRepaired,
        formatRepairFailed: parsed.formatRepairFailed,
      };
    }
  }

  if (parsed.scripts?.length) {
    parsed = await enforceShootCompliance(parsed, {
      settings,
      apiBaseUrl: check.apiBaseUrl || settings.apiBaseUrl,
      promptOverride: payload.promptOverride,
    });
  }

  if (parsed.scripts?.length) {
    try {
      parsed.scripts = await attachViralScores({
        settings,
        apiBaseUrl: check.apiBaseUrl || settings.apiBaseUrl,
        page,
        niche,
        durationSec: check.durationSec,
        scripts: parsed.scripts,
        scoreCacheMeta,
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
      contentId: page.contentId || "",
    },
    analysisSummary:
      reusable.summary || (parsed.analysis || "").slice(0, 500),
    patterns: reusable.patterns,
    rawAnalysis: parsed.analysis || raw,
    scripts: parsed.scripts || [],
  });
  await saveDraft(draft);
  maybePushCloudSync();

  return {
    ...parsed,
    draftId: draft.id,
    durationSec: check.durationSec,
    niche,
    minViralScore: minLine.ok ? minLine.value : settings.minViralScore ?? 60,
    generationCached: Boolean(generationCacheMeta.cached),
    generationCacheSource: generationCacheMeta.cacheSource || "",
    scoreCached: Boolean(scoreCacheMeta.cached),
    scoreCacheSource: scoreCacheMeta.cacheSource || "",
    nicheResearch: learned.meta || { used: false },
  };
}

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
  const nichePractice = formatNicheBriefForPrompt(await loadNicheBrief(niche));
  return {
    settings,
    niche,
    check,
    minViralScore,
    page,
    promptOverride: payload.promptOverride,
    optimizeNote: payload.optimizeNote,
    nichePractice,
  };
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
    settings: ctx.settings,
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

function publishOptimizeStatus(text, extra = {}) {
  chrome.runtime.sendMessage({ type: MSG.OPTIMIZE_STATUS, text, ...extra }).catch(() => {});
}

function rewriteForContext(ctx) {
  return (roundItems, round) =>
    rewriteOptimizedScripts({
      complete: ({ messages, temperature }) =>
        chatCompletions({
          apiBaseUrl: ctx.check.apiBaseUrl || ctx.settings.apiBaseUrl,
          apiKey: ctx.settings.apiKey,
          model: ctx.settings.model,
          messages,
          temperature,
          cache: { settings: ctx.settings, force: true },
        }),
      platform: ctx.page.platform,
      niche: ctx.niche,
      durationSec: ctx.check.durationSec,
      minViralScore: ctx.minViralScore,
      promptOverride: ctx.promptOverride,
      optimizeNote: ctx.optimizeNote,
      nichePractice: ctx.nichePractice,
      settings: ctx.settings,
      items: roundItems,
      round,
    });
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

  // 没写修改说明时，只接受分数严格更高的版本。
  // 写了说明时，第一轮只要新稿有正文就换上，免得「不要有过节」被分数门退回原文。
  // 之后每轮仍按分数留下更高的那版，并换一个讲法，直到过线或满 3 轮。
  // 多条分开跑：每一条自己的改写和打分结束就先通知界面，不必等最慢的那条。
  const followNote = Boolean(String(ctx.optimizeNote || "").trim());
  const total = items.length;
  let finished = 0;
  const publishFinished = (lead, extra) => {
    finished += 1;
    if (total <= 1) return;
    const left = total - finished;
    publishOptimizeStatus(left ? `${lead}，还有 ${left} 条在写` : lead, extra);
  };

  const outcomes = await Promise.all(
    items.map(async (item) => {
      try {
        const result = await runScriptOptimizeLoop({
          items: [item],
          minViralScore: ctx.minViralScore,
          followNote,
          optimizeNote: ctx.optimizeNote,
          shootNote: ctx.promptOverride,
          onStatus: (text) => {
            if (total === 1) publishOptimizeStatus(text);
          },
          rewrite: rewriteForContext(ctx),
          score: (scripts) => scoreOptimizedScripts(ctx, scripts),
        });
        publishFinished(`文案 ${item.script.index} 已改完`, {
          items: [
            {
              script: result.scripts?.[0] || item.script,
              result: result.optimization?.results?.[0],
            },
          ],
        });
        return { ok: true, result };
      } catch (error) {
        const message = String(error?.message || error);
        const before = Number.isInteger(item.script.viralScore) ? item.script.viralScore : null;
        publishFinished(`文案 ${item.script.index} 改写失败`, {
          items: [
            {
              script: item.script,
              result: {
                index: item.script.index,
                before,
                after: before,
                candidate: null,
                kept: true,
                error: message,
              },
            },
          ],
        });
        return { ok: false, error: message, script: item.script };
      }
    })
  );

  return mergeParallelOptimizeResults(outcomes, ctx.minViralScore);
}

async function resolveAsrTabId(payload = {}) {
  if (payload.tabId) return payload.tabId;
  try {
    const tab = await getActiveContentTab();
    if (tab?.id) return tab.id;
  } catch {
    /* fall through */
  }
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const douyinTab = tabs.find((t) => /douyin\.com/i.test(String(t.url || "")));
  return douyinTab?.id || tabs[0]?.id || null;
}

async function handleRunAsr(payload = {}) {
  const onProgress = createAsrProgressPublisher();
  onProgress({ phase: "prepare" });
  const settings = await getSettings();
  const check = validateAsrSettings(settings);
  if (!check.ok) throw new Error(check.error);
  const tabId = await resolveAsrTabId(payload);

  let candidates = Array.isArray(payload.mediaCandidates) ? payload.mediaCandidates : [];
  let mediaUrl = String(payload.mediaUrl || "").trim();
  let mediaFormat = String(payload.mediaFormat || "").trim();
  let pageUrl = String(payload.pageUrl || "").trim();

  try {
    const page = await extractActiveTab({ tabId });
    if (page) {
      if (page.mediaCandidates?.length) candidates = page.mediaCandidates;
      mediaUrl = String(page.mediaUrl || mediaUrl).trim();
      mediaFormat = String(page.mediaFormat || mediaFormat).trim();
      pageUrl = String(page.url || pageUrl).trim();
    }
  } catch {
    /* 保留侧边栏传入的候选 */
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

  const isDouyinPage = /douyin\.com/i.test(pageUrl);
  let transcribed;
  if (isDouyinPage) {
    try {
      transcribed = await transcribeCandidatesLocalFirst({
        apiKey: check.apiKey,
        candidates,
        resourceId: check.resourceId,
        tabId,
        onProgress,
      });
    } catch (e) {
      const msg = String(e?.message || e);
      if (isAsrAuthError(msg) || /手动粘贴|超过 20 分钟|超过 20MB|超过 30MB/.test(msg)) throw e;
      try {
        transcribed = await transcribeExtractedAacFromUrls({
          apiKey: check.apiKey,
          candidates,
          resourceId: check.resourceId,
          tabId,
          onProgress,
        });
      } catch (e2) {
        const msg2 = String(e2?.message || e2);
        if (isAsrAuthError(msg2) || /手动粘贴|超过/.test(msg2)) throw e2;
        throw e2;
      }
    }
  } else {
    try {
      transcribed = await transcribeWithCandidates({
        apiKey: check.apiKey,
        candidates,
        resourceId: check.resourceId,
        onProgress,
      });
    } catch (e) {
      const msg = String(e?.message || e);
      if (!/45000151|could not be decoded|declared format/i.test(msg)) throw e;
      transcribed = await transcribeExtractedAacFromUrls({
        apiKey: check.apiKey,
        candidates,
        resourceId: check.resourceId,
        tabId,
        onProgress,
      });
    }
  }
  const { text, requestId, mediaUrl: usedUrl } = transcribed;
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
    if (msg?.type === MSG.LEARN_NICHE) {
      const settings = await getSettings();
      const niche = String(msg.payload?.niche || settings.defaultNiche || "").trim();
      const check = validateSettingsForGenerate(settings, {
        niche,
        durationSec: settings.defaultDurationSec,
      });
      if (!check.ok) return { ok: false, error: check.errors.join("；") };
      const learned = await ensureNicheBrief({
        niche,
        settings: { ...settings, apiBaseUrl: check.apiBaseUrl || settings.apiBaseUrl },
        force: Boolean(msg.payload?.force),
        onStatus: publishNicheStatus,
      });
      return { ok: true, result: learned };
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
    if (msg?.type === MSG.READ_CREATOR_STATS) {
      const result = await handleReadCreatorStats();
      return { ok: true, result };
    }
    if (msg?.type === MSG.CONFIRM_PLAYBOOK) {
      const entry = await confirmEntry(msg.payload?.draftId);
      maybePushCloudSync();
      return { ok: true, entry };
    }
    if (msg?.type === MSG.SUMMARIZE_OWN_NOTE) {
      const settings = await getSettings();
      const apiBaseUrl = resolveApiBaseUrl(settings);
      if (!apiBaseUrl || !String(settings.apiKey || "").trim() || !String(settings.model || "").trim()) {
        return { ok: false, error: "请先在设置里填好对话模型和 API Key" };
      }
      const result = await summarizeOwnNoteWithModel({
        niche: msg.payload?.niche,
        title: msg.payload?.title,
        note: msg.payload?.note,
        complete: (prompt) =>
          chatCompletions({
            apiBaseUrl,
            apiKey: settings.apiKey,
            model: settings.model,
            temperature: 0.3,
            messages: [
              {
                role: "system",
                content: "你把口播和笔记收成可复用经验。只输出「结论」和「套路」两段，不要复述原文。",
              },
              { role: "user", content: prompt },
            ],
          }),
      });
      return { ok: true, result };
    }
    if (msg?.type === MSG.PICK_PRODUCT) {
      const settings = await getSettings();
      const apiBaseUrl = resolveApiBaseUrl(settings);
      if (!apiBaseUrl || !String(settings.apiKey || "").trim() || !String(settings.model || "").trim()) {
        return { ok: false, error: "请先在设置里填好对话模型和 API Key" };
      }
      const result = await evaluateProductPick({
        images: msg.payload?.images,
        niche: String(msg.payload?.niche || settings.defaultNiche || "").trim(),
        criteria: msg.payload?.criteria,
        today: new Date().toISOString().slice(0, 10),
        complete: (messages) =>
          chatCompletions({
            apiBaseUrl,
            apiKey: settings.apiKey,
            model: settings.model,
            temperature: 0.1,
            messages,
          }),
      });
      return { ok: true, result };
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
