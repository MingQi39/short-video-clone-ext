import { validateAsrSettings } from "../shared/settings.js";
import { detectPlatform } from "../shared/platform.js";
import { guessAudioFormat, isAsrAuthError, transcribeWithCandidates } from "../shared/asr.js";
import { buildAsrProgress } from "../shared/asr-progress.js";
import { transcribeCandidatesLocalFirst, transcribeExtractedAacFromUrls } from "./asr-upload.js";
import { asrCacheKey, resolveAsrCache, persistAsrCache } from "../shared/asr-cache.js";
import { MSG } from "../shared/messages.js";

let trackedContentTabId = null;

function isUsableContentTab(tab) {
  if (!tab?.id || !tab.url) return false;
  const url = tab.url;
  return !/^(chrome|chrome-extension|devtools|edge|about):/.test(url);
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

export function installPageTabTracking() {
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    trackContentTab(tabId);
  });
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (tab?.active && (changeInfo.url || changeInfo.status === "complete")) trackContentTab(tabId);
  });
  chrome.windows.onFocusChanged.addListener(async (windowId) => {
    if (windowId === chrome.windows.WINDOW_ID_NONE) return;
    try {
      const [tab] = await chrome.tabs.query({ active: true, windowId });
      if (tab?.id) trackContentTab(tab.id);
    } catch {
      /* 侧栏聚焦时忽略 */
    }
  });
}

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
  if (platform === "douyin") return ["content/extract.js", "content/douyin-caption.js", "content/douyin.js"];
  if (platform === "xhs") return ["content/extract.js", "content/xhs.js"];
  return [];
}

async function extractActiveTab() {
  const tab = await getActiveContentTab();
  trackedContentTabId = tab.id;
  let platform = "unknown";
  try {
    platform = detectPlatform(new URL(tab.url || "https://example.com").hostname);
  } catch {
    platform = "unknown";
  }
  if (platform === "unknown") throw new Error("请先打开抖音或小红书作品页");

  const run = async () => {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "EXTRACT_PAGE" });
    if (!res?.ok) throw new Error(res?.error || "页面读取失败");
    const payload = res.payload || {};
    if (tab.url) payload.url = tab.url;
    return payload;
  };

  try {
    return { tab, page: await run() };
  } catch (error) {
    const msg = String(error?.message || error);
    const needInject = msg.includes("Could not establish connection") || msg.includes("Receiving end does not exist");
    if (!needInject) throw error;
    const files = contentScriptFilesFor(platform);
    if (!files.length) throw new Error("请刷新作品页后再识别");
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files });
    return { tab, page: await run() };
  }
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
      /* 进度失败不影响识别 */
    }
  };
}

/** 只要平台字幕里的口播稿。作品文案、贴纸都不算脚本。 */
function spokenScriptText(page) {
  if (page?.scriptSource !== "caption_track") return "";
  const spoken = String(page?.scriptText || "").trim();
  return spoken.length >= 8 ? spoken : "";
}

export async function readCurrentPageScript(settings) {
  const onProgress = createAsrProgressPublisher();
  onProgress({ phase: "prepare" });
  const { tab, page } = await extractActiveTab();
  const pageScript = spokenScriptText(page);
  const pageUrlEarly = String(page.url || tab.url || "").trim();
  if (pageScript) {
    return {
      text: pageScript,
      title: page.title || "",
      pageUrl: pageUrlEarly,
      cached: false,
      source: "page",
    };
  }
  const check = validateAsrSettings(settings);
  if (!check.ok) throw new Error(check.error);
  const candidates = Array.isArray(page.mediaCandidates) ? page.mediaCandidates : [];
  const mediaUrl = String(page.mediaUrl || candidates[0]?.url || "").trim();
  const pageUrl = pageUrlEarly;
  if (!candidates.length && !mediaUrl) {
    throw new Error("这一页没有找到视频。请打开作品页，等视频加载出来再识别");
  }
  const list = candidates.length
    ? candidates
    : [{ url: mediaUrl, format: page.mediaFormat || guessAudioFormat(mediaUrl, "video"), kind: "video" }];

  const cacheKey = asrCacheKey({ pageUrl, mediaUrl: mediaUrl || list[0]?.url || "" });
  if (cacheKey) {
    const hit = await resolveAsrCache(cacheKey, settings);
    if (hit?.text) {
      return { text: hit.text, title: page.title || "", pageUrl, cached: true, source: "asr" };
    }
  }

  const isDouyinPage = /douyin\.com/i.test(pageUrl);
  let transcribed;
  if (isDouyinPage) {
    try {
      transcribed = await transcribeCandidatesLocalFirst({
        apiKey: check.apiKey,
        candidates: list,
        resourceId: check.resourceId,
        tabId: tab.id,
        onProgress,
      });
    } catch (error) {
      const msg = String(error?.message || error);
      if (isAsrAuthError(msg) || /手动粘贴|超过/.test(msg)) throw error;
      transcribed = await transcribeExtractedAacFromUrls({
        apiKey: check.apiKey,
        candidates: list,
        resourceId: check.resourceId,
        tabId: tab.id,
        onProgress,
      });
    }
  } else {
    try {
      transcribed = await transcribeWithCandidates({
        apiKey: check.apiKey,
        candidates: list,
        resourceId: check.resourceId,
        onProgress,
      });
    } catch (error) {
      const msg = String(error?.message || error);
      if (!/45000151|could not be decoded|declared format/i.test(msg)) throw error;
      transcribed = await transcribeExtractedAacFromUrls({
        apiKey: check.apiKey,
        candidates: list,
        resourceId: check.resourceId,
        tabId: tab.id,
        onProgress,
      });
    }
  }

  const text = String(transcribed?.text || "").trim();
  if (!text) throw new Error("没有识别到人声");
  if (cacheKey) await persistAsrCache(cacheKey, { text, mediaUrl: transcribed.mediaUrl || mediaUrl }, settings);
  onProgress({ phase: "done" });
  return { text, title: page.title || "", pageUrl, cached: false, source: "asr" };
}
