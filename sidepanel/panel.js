import {
  getSettings,
  saveSettings,
  normalizeDurationSec,
  normalizeMinViralScore,
} from "../shared/settings.js";
import { MSG } from "../shared/messages.js";
import { detectPlatform, emptyPageContent } from "../shared/platform.js";
import { loadPanelSession, savePanelSession } from "../shared/panel-session.js";
import {
  loadBestCachedPage,
  saveCachedPage,
  removeCachedPagesForContent,
  normalizePageCacheKey,
  generationScore,
  mergeWorkspaceKeepGeneration,
  workspaceToGenerateResult,
} from "../shared/page-cache.js";
import {
  listEntries,
  pickGenerationEntry,
  generationFromEntry,
  confirmAnalysisEntry,
} from "../shared/playbook.js";
import { renderMarkdownLite } from "../shared/markdown-lite.js";
import { autoSyncIfLoggedIn } from "../shared/auth.js";
import { maybePushCloudSync } from "../shared/sync-push.js";
import { buildDouyinTitleAndDescription } from "../shared/douyin-caption.js";
import {
  isTitleMarked,
  listPublished,
  markPublished,
  snapshotFromScript,
} from "../shared/published.js";
import {
  isScriptFavorited,
  listFavorites,
  toggleFavorite,
} from "../shared/favorites.js";
import {
  scriptCoverLine,
  scriptDetailMarkdown,
  scriptPlainText,
  scriptSummaryLine,
} from "../shared/script-text.js";
import { formatSpokenLengthHint } from "../shared/spoken-length.js";
import {
  describeOptimizeResult,
  summarizeOptimizeRun,
} from "../shared/optimize-best.js";
import {
  PROMPT_OVERRIDE_KEY,
  mergePromptOverride,
} from "../shared/prompt-override.js";
import {
  cleanCommentBody,
  normalizeCommentTree,
  countCommentTree,
  commentTreeToText,
  formatCommentTreeForPrompt,
} from "../shared/comments.js";
import { createGenerateFlights } from "../shared/generate-flight.js";

const $ = (id) => document.getElementById(id);
const statusEl = $("status");
let lastDraftId = null;
/** 当前 draftId 是否已采纳进正式经验库 */
let lastDraftConfirmed = false;
let confirmBusy = false;
let reconcileSeq = 0;
let lastPlatform = "unknown";
let lastUrl = "";
let lastMediaUrl = "";
let lastMediaFormat = "";
let lastMediaCandidates = [];
/** 最近一次读取作品页的标签 id（侧边栏焦点时也能回退下载） */
let lastContentTabId = null;
/** 抖音推荐流等同 URL 下区分作品（aweme_id） */
let lastContentId = "";
let lastAnalysisText = "";
let lastRawOutput = "";
let lastGenerateResult = null;
/** 本轮优化：{ phase: "running"|"done", indices, message, ok } */
let optimizeRun = null;
/** index -> { tone, text }，标在对应卡片上 */
let optimizeMarks = new Map();
let optimizeBusy = false;
/** 「重新生成所选」旁的这次修改说明，和扣分原因一起送给模型。 */
let optimizeNote = "";
/**
 * 用户改过勾选后记住的文案序号。
 * null 表示还没动过，渲染时未达标默认勾选、达标默认不勾选。
 * 一旦有值，重绘（重新生成、收藏、改达标线）都沿用，不再把用户勾上的达标项清掉。
 */
let pickedScriptIndices = null;
/** 本次 Prompt 微调的正文。页面工作区重置不能把它清掉。 */
let keptPromptOverride = "";
let promptOverrideExplicitClear = false;
let editorContext = null;
let persistTimer = null;
let activeTabSyncTimer = null;
/** 当前显示的页面 key；用于在切换链接时保存/恢复对应工作区 */
let currentPageKey = "";
/** 当前链接是否真正读取过（即使字段被清空也可缓存空工作区） */
let pageRead = false;
/** 当前页面的结构化热评：{ text, likes, collects, replies[] } */
let lastCommentsTree = [];
/** 用户在本页手动改过目标时长后才恢复会话里的时长，避免覆盖设置页默认 */
let durationUserSet = false;
/** 用户手动改过面板里的爆款合格线后，不再被设置页默认值覆盖 */
let minViralScoreUserSet = false;
/** 已点过「这条已发布」的抖音标题 */
let publishedWorks = [];
/** 已收藏的生成文案 */
let favoriteScripts = [];
/**
 * 分析生成按发起时的页面加锁。
 * 切到别的作品后，新页面的按钮要能点；旧任务结束时写回原来那一页。
 */
const generateFlights = createGenerateFlights();
/** 切走之后才跑完的生成结果。写缓存和切页保存会抢同一页，这里先记在内存里。 */
const parkedGenerations = new Map();
let asrInFlight = false;

const FIELD_MAP = {
  title: "field-title",
  description: "field-description",
  script: "field-script",
  comments: "field-comments",
  "prompt-override": "field-prompt-override",
};

function setStatus(text, kind = "") {
  statusEl.textContent = text;
  statusEl.className = kind ? kind : "";
  statusEl.id = "status";
  if (kind) statusEl.classList.add(kind);
  schedulePersist();
}

let asrProgressRevealTimer = 0;
let asrProgressQueued = null;

function hideAsrProgress() {
  if (asrProgressRevealTimer) {
    clearTimeout(asrProgressRevealTimer);
    asrProgressRevealTimer = 0;
  }
  asrProgressQueued = null;
  const root = $("asr-progress");
  if (root) {
    root.hidden = true;
    root.classList.remove("is-indeterminate");
  }
  const fill = $("asr-progress-fill");
  if (fill) fill.style.width = "0%";
  statusEl?.classList.remove("is-asr");
}

function applyAsrProgress(view) {
  const root = $("asr-progress");
  if (!root || !asrInFlight || !view) return;
  root.hidden = false;
  const indeterminate = Boolean(view.indeterminate);
  root.classList.toggle("is-indeterminate", indeterminate);
  const percent = Math.max(0, Math.min(100, Number(view.percent) || 0));
  const fill = $("asr-progress-fill");
  const track = $("asr-progress-track");
  const detail = $("asr-progress-detail");
  const pct = $("asr-progress-pct");
  const meta = $("asr-progress-meta");
  if (fill && !indeterminate) fill.style.width = `${percent}%`;
  if (pct) {
    pct.hidden = indeterminate;
    pct.textContent = indeterminate ? "" : `${Math.round(percent)}%`;
  }
  if (detail) {
    detail.hidden = !view.detail;
    detail.textContent = view.detail || "";
  }
  if (meta) meta.hidden = indeterminate && !view.detail;
  if (track) {
    track.setAttribute("aria-valuenow", String(Math.round(percent)));
    track.setAttribute(
      "aria-valuetext",
      [view.label, view.detail].filter(Boolean).join("，")
    );
    if (indeterminate) track.setAttribute("aria-busy", "true");
    else track.removeAttribute("aria-busy");
  }
  if (view.label && statusEl) {
    statusEl.textContent = view.label;
    statusEl.className = "is-asr";
    statusEl.id = "status";
  }
}

function showAsrProgress(view) {
  if (!asrInFlight || !view) return;
  asrProgressQueued = view;
  const root = $("asr-progress");
  if (!root) return;
  if (root.hidden) {
    if (!asrProgressRevealTimer) {
      asrProgressRevealTimer = setTimeout(() => {
        asrProgressRevealTimer = 0;
        if (asrInFlight && asrProgressQueued) applyAsrProgress(asrProgressQueued);
      }, 280);
    }
    return;
  }
  applyAsrProgress(view);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === MSG.NICHE_RESEARCH_STATUS && msg.text && generateFlights.isLocked(currentPageKey)) {
    setStatus(msg.text);
  }
  if (msg?.type === MSG.ASR_PROGRESS) showAsrProgress(msg);
  if (msg?.type === MSG.OPTIMIZE_STATUS && optimizeRun?.phase === "running") {
    if (Array.isArray(msg.items) && msg.items.length) {
      applySettledOptimizeItems(msg.items, msg.text);
      return;
    }
    if (msg.text) {
      optimizeRun.message = msg.text;
      setStatus(msg.text);
      const el = $("script-opt-status");
      if (el) el.textContent = msg.text;
    }
  }
});

function updatePlaybookDraftCallout() {
  const el = $("playbook-draft-callout");
  const btn = $("btn-confirm-playbook");
  if (!el) return;
  const pending = Boolean(String(lastAnalysisText || "").trim() && !lastDraftConfirmed);
  el.hidden = !pending;
  if (btn) btn.disabled = confirmBusy || !pending;
}

/** 以经验库里的真实状态为准。本地记过「已采纳」但条目仍是草稿或已丢失时，按钮要能再点。 */
async function reconcilePlaybookDraft() {
  if (confirmBusy) return;
  const seq = ++reconcileSeq;
  const analysis = String(lastAnalysisText || "").trim();
  if (!analysis) {
    updatePlaybookDraftCallout();
    return;
  }
  try {
    const entries = await listEntries();
    if (confirmBusy || seq !== reconcileSeq) return;
    if (lastDraftId) {
      const entry = entries.find((item) => item.id === lastDraftId);
      lastDraftConfirmed = entry?.status === "confirmed";
    } else {
      lastDraftConfirmed = false;
    }
  } catch {
    /* 读不到经验库时保留当前按钮状态 */
  }
  if (confirmBusy || seq !== reconcileSeq) return;
  updatePlaybookDraftCallout();
}

function collectSessionSnapshot() {
  return {
    niche: $("field-niche")?.value || "",
    durationSec: $("field-duration")?.value || "",
    durationUserSet,
    saveNiche: Boolean($("chk-save-niche")?.checked),
    saveDuration: Boolean($("chk-save-duration")?.checked),
    author: $("field-author")?.value || "",
    title: $("field-title")?.value || "",
    description: $("field-description")?.value || "",
    scriptText: $("field-script")?.value || "",
    comments: $("field-comments")?.value || "",
    commentsTree: lastCommentsTree,
    promptOverride: currentPromptOverride(),
    platform: lastPlatform,
    url: lastUrl,
    contentId: lastContentId,
    pageRead,
    mediaUrl: lastMediaUrl,
    mediaFormat: lastMediaFormat,
    mediaCandidates: lastMediaCandidates,
    draftId: lastDraftId,
    draftConfirmed: lastDraftConfirmed,
    analysisText: lastAnalysisText,
    rawOutput: lastRawOutput,
    generateResult: lastGenerateResult,
    minViralScore: $("field-min-viral-score")?.value ?? "",
    minViralScoreUserSet,
    optimizeNote: currentOptimizeNote(),
    statusText: statusEl?.textContent || "",
    statusKind: statusEl?.classList.contains("error")
      ? "error"
      : statusEl?.classList.contains("ok")
        ? "ok"
        : "",
  };
}

const GLOBAL_SESSION_KEYS = new Set([
  "niche",
  "durationSec",
  "durationUserSet",
  "saveNiche",
  "saveDuration",
  "minViralScore",
  "minViralScoreUserSet",
  "promptOverride",
  "optimizeNote",
]);

function workspaceFromSession(session) {
  const workspace = { ...session };
  for (const key of GLOBAL_SESSION_KEYS) delete workspace[key];
  return workspace;
}

function workspaceHasContent(workspace) {
  return Boolean(
    workspace?.author ||
      workspace?.title ||
      workspace?.description ||
      workspace?.scriptText ||
      workspace?.comments ||
      workspace?.promptOverride ||
      workspace?.generateResult?.scripts?.length ||
      workspace?.analysisText
  );
}

function hasPageContent() {
  return Boolean(
    $("field-author")?.value.trim() ||
      $("field-title")?.value.trim() ||
      $("field-description")?.value.trim() ||
      $("field-script")?.value.trim() ||
      $("field-comments")?.value.trim() ||
      currentPromptOverride().trim() ||
      lastGenerateResult?.scripts?.length ||
      lastAnalysisText
  );
}

function schedulePersist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistNow().catch(() => {});
  }, 120);
}

/** 勾选「存为默认」时立即写入 chrome.storage，设置页与下次打开侧栏可读到 */
async function syncCheckedDefaultsToSettings() {
  const partial = {};
  if ($("chk-save-niche")?.checked) {
    const niche = ($("field-niche")?.value || "").trim();
    if (niche) partial.defaultNiche = niche;
  }
  if ($("chk-save-duration")?.checked) {
    const dur = normalizeDurationSec($("field-duration")?.value);
    if (dur.ok) partial.defaultDurationSec = dur.value;
  }
  if (!Object.keys(partial).length) return;
  await saveSettings(partial);
  maybePushCloudSync();
}

function setPromptOverride(value, { explicit = false } = {}) {
  keptPromptOverride = mergePromptOverride(keptPromptOverride, value, { explicit });
  if (explicit) promptOverrideExplicitClear = !String(keptPromptOverride || "").trim();
  else if (String(keptPromptOverride || "").trim()) promptOverrideExplicitClear = false;
  const el = $("field-prompt-override");
  if (el) el.value = keptPromptOverride;
  return keptPromptOverride;
}

function restorePromptOverride() {
  const el = $("field-prompt-override");
  if (!el) return keptPromptOverride;
  if (!String(el.value || "").trim() && keptPromptOverride.trim()) {
    el.value = keptPromptOverride;
  } else if (String(el.value || "").trim()) {
    keptPromptOverride = el.value;
  }
  return keptPromptOverride;
}

function currentPromptOverride() {
  return restorePromptOverride();
}

async function persistNow() {
  clearTimeout(persistTimer);
  const session = collectSessionSnapshot();
  const jobs = [savePanelSession(session)];
  const prompt = session.promptOverride || "";
  // 空串不能覆盖已经记住的微调；只有用户在编辑框里亲手清空才写空。
  if (chrome?.storage?.local?.set && (prompt.trim() || promptOverrideExplicitClear)) {
    jobs.push(chrome.storage.local.set({ [PROMPT_OVERRIDE_KEY]: prompt }));
  }
  if (lastUrl && (pageRead || hasPageContent())) {
    let workspace = workspaceFromSession(session);
    try {
      const cached = await loadBestCachedPage(
        lastUrl,
        undefined,
        workspace.contentId || ""
      );
      workspace = mergeWorkspaceKeepGeneration(cached?.workspace, workspace);
      if (generationScore(workspace) < 3) {
        const entry = pickGenerationEntry(await listEntries(), {
          url: lastUrl,
          contentId: workspace.contentId || lastContentId,
          draftId: workspace.draftId || lastDraftId,
        });
        const fields = generationFromEntry(entry);
        if (fields && generationScore(fields) > generationScore(workspace)) {
          workspace = {
            ...workspace,
            analysisText: fields.analysisText,
            rawOutput: fields.rawOutput,
            generateResult: fields.generateResult,
          };
          if (fields.draftId) {
            workspace.draftId = fields.draftId;
            workspace.draftConfirmed = Boolean(fields.draftConfirmed);
          }
        }
      }
    } catch {
      /* 读缓存失败时仍保存当前工作区 */
    }
    try {
      // 切页和生成收尾会同时写同一页。写之前再并一次，避免把刚写回的拆解盖掉。
      const latest = await loadBestCachedPage(
        lastUrl,
        undefined,
        workspace.contentId || ""
      );
      workspace = mergeWorkspaceKeepGeneration(latest?.workspace, workspace);
    } catch {
      /* 再用刚才合并好的工作区 */
    }
    workspace = mergeParkedGeneration(lastUrl, workspace.contentId || "", workspace);
    jobs.push(saveCachedPage(lastUrl, workspace));
  }
  return Promise.all(jobs)
    .then(() => syncCheckedDefaultsToSettings())
    .catch(() => {});
}

function resetPageWorkspace() {
  lastPlatform = "unknown";
  lastUrl = "";
  lastMediaUrl = "";
  lastMediaFormat = "";
  lastMediaCandidates = [];
  lastContentTabId = null;
  lastContentId = "";
  lastDraftId = null;
  lastDraftConfirmed = false;
  lastGenerateResult = null;
  lastAnalysisText = "";
  lastRawOutput = "";
  pickedScriptIndices = null;
  pageRead = false;
  lastCommentsTree = [];
  updatePlaybookDraftCallout();

  $("field-author").value = "";
  $("field-title").value = "";
  $("field-description").value = "";
  $("field-script").value = "";
  $("field-comments").value = "";
  restorePromptOverride();
  refreshAllPreviews();

  const tile = $("analysis-tile");
  const preview = $("preview-analysis");
  if (tile && preview) {
    tile.disabled = true;
    preview.textContent = "尚未生成";
    preview.classList.add("is-empty");
    const action = tile.querySelector(".preview-action");
    if (action) action.textContent = "未生成";
  }
  const scriptsEl = $("scripts");
  if (scriptsEl) {
    scriptsEl.innerHTML = '<p class="empty-hint">生成后将展示 5 条结构化文案，每条可复制竖版和横版提示词</p>';
  }
}

function syncMinViralScoreField(defaultFromSettings) {
  const el = $("field-min-viral-score");
  if (!el) return;
  if (!String(el.value || "").trim() && defaultFromSettings != null) {
    el.value = String(defaultFromSettings);
  }
}

function applyGlobalSession(session) {
  if (!session) return;
  durationUserSet = Boolean(session.durationUserSet);
  minViralScoreUserSet = Boolean(session.minViralScoreUserSet);
  if (session.niche != null) $("field-niche").value = session.niche;
  if (session.minViralScore != null && $("field-min-viral-score")) {
    $("field-min-viral-score").value = session.minViralScore;
  }
  if ($("chk-save-niche")) $("chk-save-niche").checked = Boolean(session.saveNiche);
  if ($("chk-save-duration")) $("chk-save-duration").checked = Boolean(session.saveDuration);
  setPromptOverride(session.promptOverride);
  if (session.optimizeNote != null) optimizeNote = String(session.optimizeNote);
}

function currentOptimizeNote() {
  const el = $("field-optimize-note");
  if (el) optimizeNote = el.value;
  return String(optimizeNote || "");
}

function applyPageWorkspace(workspace) {
  resetPageWorkspace();
  if (!workspace) return false;

  const polished = polishDouyinPage({
    platform: workspace.platform,
    title: workspace.title,
    description: workspace.description,
    author: workspace.author,
  });
  workspace = { ...workspace, ...polished };

  pageRead = Boolean(workspace.pageRead);
  lastPlatform = workspace.platform || "unknown";
  lastUrl = workspace.url || "";
  lastContentId = String(workspace.contentId || "").trim();
  lastMediaUrl = workspace.mediaUrl || "";
  lastMediaFormat = workspace.mediaFormat || "";
  lastMediaCandidates = Array.isArray(workspace.mediaCandidates)
    ? workspace.mediaCandidates
    : [];
  lastDraftId = workspace.draftId || null;
  lastDraftConfirmed = Boolean(workspace.draftConfirmed);
  updatePlaybookDraftCallout();

  $("field-author").value = workspace.author || "";
  $("field-title").value = workspace.title || "";
  $("field-description").value = workspace.description || "";
  $("field-script").value = workspace.scriptText || "";
  lastCommentsTree =
    Array.isArray(workspace.commentsTree) && workspace.commentsTree.length
      ? normalizeCommentTree(workspace.commentsTree, 20)
      : normalizeCommentTree(parseCommentsField(workspace.comments || ""), 20);
  $("field-comments").value = lastCommentsTree.length
    ? commentTreeToText(lastCommentsTree)
    : workspace.comments || "";
  if (workspace.promptOverride) setPromptOverride(workspace.promptOverride);
  restorePromptOverride();
  refreshAllPreviews();

  const cachedResult = workspaceToGenerateResult(workspace);
  if (cachedResult) {
    renderResult(cachedResult, { skipPersist: true });
  }

  if (workspace.statusText) {
    statusEl.textContent = workspace.statusText;
    statusEl.className = workspace.statusKind || "";
    statusEl.id = "status";
    if (workspace.statusKind) statusEl.classList.add(workspace.statusKind);
  }
  return true;
}

async function getActiveTabInfo() {
  const queries = [
    { active: true, lastFocusedWindow: true },
    { active: true, currentWindow: true },
  ];
  for (const query of queries) {
    try {
      const [tab] = await chrome.tabs.query(query);
      if (!tab?.url || tab.url.startsWith("chrome-extension://")) continue;
      let parsed;
      try {
        parsed = new URL(tab.url);
      } catch {
        continue;
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      return {
        id: tab.id,
        url: tab.url,
        platform: detectPlatform(parsed.hostname),
      };
    } catch {
      /* try next query */
    }
  }
  return null;
}

function syncGenerateButton() {
  const gen = $("btn-generate");
  if (!gen) return;
  const busy = generateFlights.isLocked(currentPageKey);
  gen.disabled = busy;
  if (busy) gen.setAttribute("aria-busy", "true");
  else gen.removeAttribute("aria-busy");
}

function releaseToolbarLocks() {
  syncGenerateButton();
  const asr = $("btn-asr");
  if (asr && !asrInFlight) asr.disabled = false;
}

function showGenerateStillRunning() {
  if (!generateFlights.isLocked(currentPageKey) || !statusEl) return;
  statusEl.textContent = "这条还在生成，完成后会显示在这里。";
  statusEl.className = "";
  statusEl.id = "status";
}

function parkGeneration(flight, patch) {
  if (!flight?.pageKey) return;
  parkedGenerations.set(flight.pageKey, patch);
}

function mergeParkedGeneration(url, contentId, workspace, pageKey = "") {
  const key = pageKey || pageKeyFor(url, contentId);
  const parked = key ? parkedGenerations.get(key) : null;
  if (!parked) return workspace;
  const next = { ...(workspace || {}), ...parked };
  return generationScore(next) >= generationScore(workspace) ? next : workspace;
}

function applyParkedGeneration(pageKey) {
  const parked = pageKey ? parkedGenerations.get(pageKey) : null;
  if (!parked) return false;
  if (parked.generateResult) {
    const currentScore = generationScore({
      generateResult: lastGenerateResult,
      analysisText: lastAnalysisText,
      rawOutput: lastRawOutput,
    });
    if (generationScore(parked) <= currentScore) return false;
    applyGenerateSuccess(parked.generateResult);
    return true;
  }
  if (!parked.statusText || !statusEl || generateFlights.isLocked(pageKey)) return false;
  statusEl.textContent = parked.statusText;
  statusEl.className = parked.statusKind || "";
  statusEl.id = "status";
  if (parked.statusKind) statusEl.classList.add(parked.statusKind);
  return true;
}

function pageKeyFor(url, contentId = "") {
  return normalizePageCacheKey(url, contentId) || normalizePageCacheKey(url) || "";
}

async function probeDouyinContentId(tabId) {
  if (!tabId) return "";
  try {
    const res = await chrome.tabs.sendMessage(tabId, {
      type: MSG.GET_DOUYIN_CONTENT_ID,
    });
    return res?.ok ? String(res.contentId || "").trim() : "";
  } catch {
    return "";
  }
}

async function switchToActiveUrl(active) {
  const liveContentId =
    active?.platform === "douyin" && active?.id
      ? await probeDouyinContentId(active.id)
      : "";
  const nextKey = pageKeyFor(active?.url, liveContentId);
  if (!nextKey) return false;
  if (nextKey === currentPageKey) {
    lastUrl = active.url || lastUrl;
    lastPlatform = active.platform || lastPlatform;
    if (liveContentId) lastContentId = liveContentId;
    syncGenerateButton();
    return false;
  }

  // 先换页面身份，进行中的生成就不会画到新页面上。按钮等作品区换完再放开。
  currentPageKey = nextKey;

  if (lastUrl && (pageRead || hasPageContent())) {
    await persistNow();
  } else {
    clearTimeout(persistTimer);
  }

  const cached = await loadBestCachedPage(active.url, undefined, liveContentId);
  currentPageKey = nextKey;
  lastContentId = liveContentId || "";
  if (cached?.workspace) {
    applyPageWorkspace(cached.workspace);
    lastUrl = active.url;
    lastPlatform = active.platform;
    pageRead = Boolean(cached.workspace.pageRead);
    setStatus("已从本地缓存恢复该作品上次读取的数据", "ok");
  } else {
    resetPageWorkspace();
    lastUrl = active.url;
    lastPlatform = active.platform;
    lastContentId = liveContentId || "";
    pageRead = false;
    setStatus("已切换作品，请先点「读取本页」再分析或转写。", "ok");
  }
  if (!lastGenerateResult?.scripts?.length && (lastUrl || lastDraftId)) {
    await restoreGenerationFromPlaybook();
  }
  applyParkedGeneration(nextKey);
  await persistNow();
  showGenerateStillRunning();
  releaseToolbarLocks();
  return true;
}

async function syncWithActiveTab() {
  const active = await getActiveTabInfo();
  if (!active) return false;
  return switchToActiveUrl(active);
}

let activeTabWatchBound = false;
function bindActiveTabWatcher() {
  if (activeTabWatchBound) return;
  activeTabWatchBound = true;
  const scheduleActiveTabSync = () => {
    clearTimeout(activeTabSyncTimer);
    activeTabSyncTimer = setTimeout(() => {
      syncWithActiveTab().catch(() => {});
    }, 250);
  };
  chrome.tabs?.onActivated?.addListener(scheduleActiveTabSync);
  chrome.tabs?.onUpdated?.addListener((_tabId, changeInfo, tab) => {
    // 赛道学习会在后台打开搜索页。未激活的标签不能把当前作品工作区重置掉。
    if (tab?.active === false) return;
    if (changeInfo.url) {
      scheduleActiveTabSync();
      return;
    }
    if (
      changeInfo.status === "complete" &&
      /douyin\.com/i.test(String(tab?.url || ""))
    ) {
      scheduleActiveTabSync();
    }
  });
  chrome.windows?.onFocusChanged?.addListener((windowId) => {
    if (windowId !== chrome.windows.WINDOW_ID_NONE) scheduleActiveTabSync();
  });
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function formatScriptForDisplay(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/([。！？!?；;])\s*/g, "$1\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseCommentsField(value) {
  return String(value || "")
    .split(/\n+/)
    .map((line) => line.replace(/^\d+\.\s*/, "").trim())
    .filter(Boolean)
    .map((line) => cleanCommentBody(line))
    .filter(Boolean);
}


function formatCount(n) {
  const value = Number(n) || 0;
  if (value >= 10000) {
    const w = value / 10000;
    return `${w >= 10 ? w.toFixed(0) : w.toFixed(1)}万`;
  }
  return String(value);
}

function renderCommentNode(node, depth = 0) {
  const stats = [];
  if (node.likes) stats.push(`赞 ${formatCount(node.likes)}`);
  if (node.collects) stats.push(`收藏 ${formatCount(node.collects)}`);
  const statsHtml = stats.length
    ? `<span class="hot-comment-stats">${stats
        .map((s) => `<span class="hot-comment-stat">${escapeHtml(s)}</span>`)
        .join("")}</span>`
    : "";
  const replies = Array.isArray(node.replies) ? node.replies : [];
  const loadedReplies = replies.length ? countCommentTree(replies) : 0;
  const replyCount = Math.max(loadedReplies, Number(node.replyTotal) || 0);
  const hasReplies = replyCount > 0;
  const className = `${depth === 0 ? "hot-comment-item" : "hot-comment-reply"}${
    hasReplies ? " has-replies" : ""
  }`;
  const toggleHtml = hasReplies
    ? `<span class="hot-comment-toggle">展开 ${replyCount} 条回复</span>`
    : "";
  const replyHtml =
    loadedReplies > 0
      ? `<ul class="hot-comment-replies" hidden>${replies
          .map((reply) => renderCommentNode(reply, depth + 1))
          .join("")}</ul>`
      : replyCount > 0
        ? `<ul class="hot-comment-replies" hidden><li class="hot-comment-reply"><span class="hot-comment-body empty-hint">子评论未加载，请在抖音页点「读取本页」重试</span></li></ul>`
        : "";
  return `<li class="${className}" data-comment-node${
    hasReplies
      ? ` data-has-replies="1" data-reply-count="${replyCount}" role="button" tabindex="0" aria-expanded="false"`
      : ""
  }>
    <div class="hot-comment-main">
      <span class="hot-comment-body">${escapeHtml(node.text)}</span>
      ${statsHtml}
      ${toggleHtml}
    </div>
    ${replyHtml}
  </li>`;
}

function renderCommentsHtml(tree) {
  const list = Array.isArray(tree) ? tree : [];
  if (!list.length) return '<p class="empty-hint">暂无热评</p>';
  const total = countCommentTree(list);
  const hasReplies = list.some(
    (node) => Array.isArray(node.replies) && node.replies.length
  );
  return `<div class="comments-summary">
    <span><strong>${total}</strong> 条评论</span>
    <span>${hasReplies ? "点击评论展开回复" : "可复制 / 编辑"}</span>
  </div><ul class="hot-comment-list">${list
    .map((node) => renderCommentNode(node))
    .join("")}</ul>`;
}

function summarizeCommentsPreview(tree) {
  const list = Array.isArray(tree) ? tree : [];
  if (!list.length) return { text: "未填写", empty: true };
  const first = list[0].text || "";
  const lead = first.length > 72 ? `${first.slice(0, 72)}…` : first;
  const total = countCommentTree(list);
  const extra = total > 1 ? `（共 ${total} 条）` : "";
  return { text: `${lead}${extra}`, empty: false };
}

function summarizeText(text, emptyLabel = "未填写") {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return { text: emptyLabel, empty: true };
  return { text: t, empty: false };
}

function updatePreviewAction(fieldKey, empty) {
  const tile = document.querySelector(`.preview-tile[data-field="${fieldKey}"]`);
  const action = tile?.querySelector(".preview-action");
  if (!action) return;
  if (fieldKey === "prompt-override") {
    action.textContent = empty ? "设置" : "编辑";
  } else {
    action.textContent = empty ? "填写" : "查看";
  }
}

function syncPreview(fieldKey, value, emptyLabel) {
  const el = $(`preview-${fieldKey}`);
  if (!el) return;
  const { text, empty } = summarizeText(value, emptyLabel);
  el.textContent = text;
  el.classList.toggle("is-empty", empty);
  updatePreviewAction(fieldKey, empty);
}

function refreshAllPreviews() {
  const author = $("field-author")?.value || "";
  $("preview-author").textContent = author || "—";
  syncPreview("title", $("field-title").value, "未填写");
  syncPreview("description", $("field-description").value, "未填写");
  syncPreview("script", $("field-script").value, "未填写 · 可语音转口播");
  const commentsEl = $("preview-comments");
  if (commentsEl) {
    const tree = lastCommentsTree.length
      ? lastCommentsTree
      : normalizeCommentTree(parseCommentsField($("field-comments").value), 20);
    const { text, empty } = summarizeCommentsPreview(tree);
    commentsEl.textContent = text;
    commentsEl.classList.toggle("is-empty", empty);
    updatePreviewAction("comments", empty);
  }
  syncPreview("prompt-override", currentPromptOverride(), "未使用");
}

function openEditor({
  title,
  value,
  placeholder = "",
  readonly = false,
  markdown = false,
  variant = null,
  commentsTree = null,
  onSave = null,
}) {
  const dialog = $("editor-dialog");
  const body = $("editor-body");
  const view = $("editor-view");
  const saveBtn = $("btn-editor-save");
  const editTextBtn = $("btn-editor-edit-text");
  const raw = value || "";
  $("editor-heading").textContent = title;
  $("btn-editor-copy-cover")?.setAttribute("hidden", "");
  $("btn-editor-copy-cover-wide")?.setAttribute("hidden", "");

  const useCommentsView = variant === "comments" && !readonly;
  const useMarkdownView = Boolean(readonly && markdown);
  const tree = useCommentsView
    ? normalizeCommentTree(
        Array.isArray(commentsTree) && commentsTree.length
          ? commentsTree
          : parseCommentsField(raw),
        20
      )
    : [];
  const copyText = useCommentsView
    ? formatCommentTreeForPrompt(tree) || raw
    : raw;

  editorContext = {
    onSave,
    readonly,
    markdown,
    variant,
    commentsTree: tree,
    commentsText: useCommentsView ? commentTreeToText(tree) : "",
    rawText: copyText,
    commentsEditing: false,
  };

  if (useCommentsView) {
    body.classList.remove("comments-edit-area");
    body.hidden = true;
    view.hidden = false;
    view.className = "md-view comments-view";
    view.innerHTML = renderCommentsHtml(tree);
    body.value = commentTreeToText(tree);
    body.placeholder = placeholder;
    body.readOnly = false;
    saveBtn.hidden = false;
    saveBtn.textContent = "完成";
    editTextBtn?.removeAttribute("hidden");
  } else if (useMarkdownView) {
    editTextBtn?.setAttribute("hidden", "");
    body.hidden = true;
    view.hidden = false;
    view.className = "md-view";
    view.innerHTML = renderMarkdownLite(raw);
    saveBtn.hidden = true;
  } else {
    editTextBtn?.setAttribute("hidden", "");
    view.hidden = true;
    view.innerHTML = "";
    view.className = "md-view";
    body.hidden = false;
    body.value = raw;
    body.placeholder = placeholder;
    body.readOnly = Boolean(readonly);
    saveBtn.hidden = Boolean(readonly);
    saveBtn.textContent = readonly ? "关闭" : "完成";
  }

  if (typeof dialog.showModal === "function") {
    if (!dialog.open) dialog.showModal();
  } else if (!dialog.hasAttribute("open")) {
    dialog.setAttribute("open", "true");
  }

  // 同一弹层换下一条时，滚动位置会留在上一条的底部
  dialog.scrollTop = 0;
  if (useCommentsView || useMarkdownView) {
    pinScrollTop(view);
    view.focus({ preventScroll: true });
  } else {
    body.focus();
    body.setSelectionRange(body.value.length, body.value.length);
  }
}

function pinScrollTop(el) {
  if (!el) return;
  el.scrollTop = 0;
  requestAnimationFrame(() => {
    el.scrollTop = 0;
  });
}

function closeEditor() {
  const dialog = $("editor-dialog");
  if (dialog.open) dialog.close();
  $("btn-editor-edit-text")?.setAttribute("hidden", "");
  $("btn-editor-edit-text").textContent = "编辑文本";
  $("btn-editor-copy-cover")?.setAttribute("hidden", "");
  $("btn-editor-copy-cover-wide")?.setAttribute("hidden", "");
  editorContext = null;
}

function toggleCommentNode(node) {
  const replies = [...node.children].find((child) =>
    child.classList?.contains("hot-comment-replies")
  );
  if (!replies) return;
  const willExpand = replies.hidden;
  replies.hidden = !willExpand;
  node.setAttribute("aria-expanded", String(willExpand));
  const toggle = node.querySelector(
    ":scope > .hot-comment-main .hot-comment-toggle"
  );
  const count = Number(node.dataset.replyCount || 0);
  if (toggle) {
    toggle.textContent = willExpand ? "收起回复" : `展开 ${count} 条回复`;
  }
}

function bindEditor() {
  const dialog = $("editor-dialog");
  const form = $("editor-form");
  const view = $("editor-view");
  view.addEventListener("click", (ev) => {
    const node = ev.target.closest?.(".hot-comment-item, .hot-comment-reply");
    if (!node || !view.contains(node)) return;
    if (node.dataset.hasReplies !== "1") return;
    toggleCommentNode(node);
  });
  view.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    if (ev.target.dataset?.hasReplies !== "1") return;
    ev.preventDefault();
    toggleCommentNode(ev.target);
  });
  $("btn-editor-copy").addEventListener("click", async () => {
    const text = editorContext?.rawText ?? $("editor-body").value ?? "";
    await copyText(text);
    setStatus("已复制全文", "ok");
  });
  $("btn-editor-edit-text")?.addEventListener("click", () => {
    if (editorContext?.variant !== "comments") return;
    const body = $("editor-body");
    const view = $("editor-view");
    const editing = !editorContext.commentsEditing;
    editorContext.commentsEditing = editing;
    body.hidden = !editing;
    view.hidden = editing;
    $("btn-editor-edit-text").textContent = editing ? "返回列表" : "编辑文本";
    if (editing) {
      body.classList.add("comments-edit-area");
      body.focus();
    } else {
      const text = body.value;
      const originalText =
        editorContext.commentsText ||
        commentTreeToText(editorContext.commentsTree || []);
      if (text !== originalText) {
        editorContext.commentsTree = normalizeCommentTree(
          parseCommentsField(text),
          20
        );
        editorContext.commentsText = commentTreeToText(
          editorContext.commentsTree
        );
        body.value = editorContext.commentsText;
      }
      view.innerHTML = renderCommentsHtml(editorContext.commentsTree || []);
      editorContext.rawText =
        formatCommentTreeForPrompt(editorContext.commentsTree || []) ||
        editorContext.commentsText;
      view.focus();
    }
  });
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const submitter = ev.submitter;
    const action = submitter?.value || "save";
    if (action === "save" && editorContext?.onSave && !editorContext.readonly) {
      let next = $("editor-body").value;
      let nextTree = editorContext.commentsTree || null;
      if (editorContext.variant === "comments") {
        const originalText =
          editorContext.commentsText ||
          commentTreeToText(editorContext.commentsTree || []);
        if (next !== originalText) {
          nextTree = normalizeCommentTree(parseCommentsField(next), 20);
          next = commentTreeToText(nextTree);
        } else {
          next = originalText;
        }
        editorContext.commentsTree = nextTree;
      }
      editorContext.onSave(next, nextTree);
    }
    closeEditor();
  });
  dialog.addEventListener("click", (ev) => {
    if (ev.target === dialog) closeEditor();
  });
  dialog.addEventListener("cancel", (ev) => {
    ev.preventDefault();
    closeEditor();
  });
}

function openFieldEditor(fieldKey) {
  const tile = document.querySelector(`.preview-tile[data-field="${fieldKey}"]`);
  const inputId = FIELD_MAP[fieldKey];
  const input = $(inputId);
  if (!tile || !input) return;
  const hasComments =
    fieldKey === "comments"
      ? lastCommentsTree.length > 0 || input.value.trim().length > 0
      : false;
  openEditor({
    title: tile.dataset.label || fieldKey,
    value: fieldKey === "prompt-override" ? currentPromptOverride() : input.value,
    placeholder: tile.dataset.placeholder || "",
    readonly: false,
    variant: hasComments ? "comments" : null,
    commentsTree: fieldKey === "comments" ? lastCommentsTree : null,
    onSave: (next, nextTree) => {
      if (fieldKey === "comments") {
        lastCommentsTree = Array.isArray(nextTree)
          ? normalizeCommentTree(nextTree, 20)
          : normalizeCommentTree(parseCommentsField(next), 20);
        input.value = commentTreeToText(lastCommentsTree);
      } else {
        if (fieldKey === "prompt-override") {
          setPromptOverride(next, { explicit: true });
        } else {
          input.value =
            fieldKey === "script" ? formatScriptForDisplay(next) : String(next || "");
        }
      }
      refreshAllPreviews();
      schedulePersist();
    },
  });
}

function readPageFromForm() {
  const commentsTree = lastCommentsTree.length
    ? lastCommentsTree
    : normalizeCommentTree(parseCommentsField($("field-comments").value), 20);
  return emptyPageContent({
    platform: lastPlatform,
    url: lastUrl,
    contentId: lastContentId,
    title: $("field-title").value.trim(),
    description: $("field-description").value.trim(),
    scriptText: $("field-script").value.trim(),
    mediaUrl: lastMediaUrl,
    mediaFormat: lastMediaFormat,
    mediaCandidates: lastMediaCandidates,
    hotComments: commentsTree,
  });
}

function scrubAuthorDisplay(name) {
  return String(name || "")
    .replace(/认证徽章|官方认证|企业认证|个人认证|已认证/g, "")
    .replace(/^@+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function polishDouyinPage(page) {
  if (page.platform !== "douyin") return page;
  const raw = String(page.description || page.title || "").trim();
  const next = { ...page, author: scrubAuthorDisplay(page.author) };
  if (!raw) return next;
  const blob =
    String(page.description || "").length >= String(page.title || "").length
      ? String(page.description || page.title || "").trim()
      : String(page.title || page.description || "").trim();
  const { title, description } = buildDouyinTitleAndDescription(blob);
  if (title) next.title = title;
  if (description) next.description = description;
  return next;
}

function fillPage(page, { skipStatus = false } = {}) {
  page = polishDouyinPage(page || {});
  lastPlatform = page.platform || "unknown";
  lastUrl = page.url || "";
  const incomingId = String(page.contentId || "").trim();
  if (incomingId) lastContentId = incomingId;
  lastMediaUrl = page.mediaUrl || "";
  lastMediaFormat = page.mediaFormat || "";
  lastMediaCandidates = Array.isArray(page.mediaCandidates) ? page.mediaCandidates : [];
  $("field-author").value = page.author || "";
  $("field-title").value = page.title || "";
  $("field-description").value = page.description || "";
  $("field-script").value = formatScriptForDisplay(page.scriptText || "");
  lastCommentsTree = normalizeCommentTree(page.hotComments || [], 10);
  $("field-comments").value = commentTreeToText(lastCommentsTree);
  refreshAllPreviews();
  schedulePersist();
  if (skipStatus) return;
  if (!page.scriptText && !page.title && !page.description) {
    setStatus(
      "已连接当前页面，但没有取到标题、简介或字幕。请确认笔记详情已展开，或手动粘贴文案。",
      "error"
    );
  } else if (!page.scriptText) {
    const hasMedia =
      Boolean(String(page.mediaUrl || "").trim()) ||
      (Array.isArray(page.mediaCandidates) &&
        page.mediaCandidates.some((c) => String(c?.url || "").trim()));
    if (page.platform === "douyin" && (page.title || page.description)) {
      setStatus(
        hasMedia
          ? "已读取本页作品文案。无平台字幕时可点「语音转口播」。"
          : "已读取本页作品文案。无平台字幕时可点「语音转口播」，或手动粘贴口播。",
        "ok"
      );
    } else {
      setStatus(
        hasMedia
          ? "已读作品文案，但无平台字幕。可点「语音转口播」，或手动粘贴口播。"
          : "已读作品文案。未找到字幕轨与音视频地址；请粘贴口播，或刷新页面后重试。",
        "error"
      );
    }
  } else if (page.scriptSource === "text_stickers") {
    setStatus("已读到部分画面文字贴纸（非完整口播）。完整口播可点「语音转口播」或粘贴。", "ok");
  } else if (page.scriptSource === "asr") {
    const fromCloud = page.asrCacheSource === "cloud";
    setStatus(
      page.asrCached
        ? fromCloud
          ? "已读取本页（命中云端 ASR，未重复调用）"
          : "已读取本页（复用本机 ASR 口播，未重复调用）"
        : "已用 ASR 写入口播文案",
      "ok"
    );
  } else {
    setStatus("已读取本页（含平台字幕/口播）", "ok");
  }
}

async function runAsr({ mediaUrl, force = false } = {}) {
  if (!force && $("field-script").value.trim()) return false;
  setStatus(force ? "正在重新语音转口播…" : "正在语音转口播…");
  asrInFlight = true;
  hideAsrProgress();
  $("btn-asr").disabled = true;
  $("btn-asr").setAttribute("aria-busy", "true");
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.RUN_ASR,
      payload: {
        pageUrl: lastUrl || "",
        mediaUrl: mediaUrl || lastMediaUrl || "",
        mediaFormat: lastMediaFormat || "",
        mediaCandidates: lastMediaCandidates,
        tabId: lastContentTabId,
        force: Boolean(force),
      },
    });
    if (!res?.ok) throw new Error(res?.error || "ASR 失败");
    $("field-script").value = formatScriptForDisplay(res.result.text || "");
    if (res.result.mediaUrl) lastMediaUrl = res.result.mediaUrl;
    refreshAllPreviews();
    asrInFlight = false;
    hideAsrProgress();
    setStatus(
      res.result.cached ? "本作品已转写过，已复用结果（未重复调用 ASR）" : "转写完成，已写入口播文案",
      "ok"
    );
    await persistNow();
    return true;
  } catch (e) {
    asrInFlight = false;
    hideAsrProgress();
    setStatus(String(e?.message || e), "error");
    return false;
  } finally {
    asrInFlight = false;
    hideAsrProgress();
    $("btn-asr").disabled = false;
    $("btn-asr").removeAttribute("aria-busy");
  }
}

async function copyText(text) {
  await navigator.clipboard.writeText(text);
}

function getMinViralScore() {
  const m = normalizeMinViralScore($("field-min-viral-score")?.value, 60);
  return m.ok ? m.value : 60;
}

/** 展示用：爆款概率从高到低；无分的排后，同分按文案序号 */
function sortScriptsByViralScore(scripts) {
  return [...(scripts || [])].sort((a, b) => {
    const sa = Number.isInteger(a.viralScore) ? a.viralScore : -1;
    const sb = Number.isInteger(b.viralScore) ? b.viralScore : -1;
    if (sb !== sa) return sb - sa;
    return a.index - b.index;
  });
}

function isScriptBelowMin(s, minScore) {
  return Number.isInteger(s.viralScore) && s.viralScore < minScore;
}

function collectPickedScriptIndices() {
  return [
    ...($("scripts")?.querySelectorAll(".script-row-pick:checked") || []),
  ]
    .map((el) => Number(el.dataset.index))
    .filter((i) => i >= 1 && i <= 5);
}

function snapshotScriptPicks() {
  const picks = new Map();
  for (const el of $("scripts")?.querySelectorAll(".script-row-pick") || []) {
    picks.set(Number(el.dataset.index), el.checked);
  }
  return picks;
}

function restoreScriptPicks(picks) {
  if (!picks?.size) return;
  for (const el of $("scripts")?.querySelectorAll(".script-row-pick") || []) {
    const idx = Number(el.dataset.index);
    if (picks.has(idx)) el.checked = picks.get(idx);
  }
  syncPickAllFailCheckbox();
}

/** 把当前勾选写进内存。达标项默认不勾，但用户勾上之后重绘不能再清掉。 */
function rememberPickedScriptIndices() {
  const boxes = [...($("scripts")?.querySelectorAll(".script-row-pick") || [])];
  if (!boxes.length) return;
  pickedScriptIndices = new Set(
    boxes
      .filter((el) => el.checked)
      .map((el) => Number(el.dataset.index))
      .filter((i) => i >= 1 && i <= 5)
  );
}

function scriptPickChecked(index, fail) {
  if (!pickedScriptIndices) return fail;
  return pickedScriptIndices.has(index);
}

function syncPickAllFailCheckbox() {
  const master = $("chk-pick-all-fail");
  if (!master) return;
  const fails = [...($("scripts")?.querySelectorAll('.script-row-pick[data-fail="1"]') || [])];
  if (!fails.length) {
    master.checked = false;
    master.indeterminate = false;
    return;
  }
  const checked = fails.filter((el) => el.checked).length;
  master.checked = checked === fails.length;
  master.indeterminate = checked > 0 && checked < fails.length;
}

function scriptCardHtml(s, minScore, displayRank) {
  const summary = summarizeText(scriptSummaryLine(s), "暂无摘要，点开查看详情");
  const hasScore = Number.isInteger(s.viralScore);
  const fail = hasScore && s.viralScore < minScore;
  const scoreText = hasScore ? `${s.viralScore}%` : s.viralScorePending ? "评分中…" : "";
  const reasonRaw = String(s.viralReason || "").trim();
  const reason = reasonRaw ? summarizeText(`评分：${reasonRaw}`, "").text : "";
  const coverLine = scriptCoverLine(s);
  const length = formatSpokenLengthHint(s?.subtitleScript, currentScriptDurationSec());
  const marked = isTitleMarked(publishedWorks, s.douyinTitle);
  const favored = isScriptFavorited(favoriteScripts, s);
  const runLocked = optimizeRun?.phase === "running";
  const optimizing = runLocked && optimizeRun.indices?.includes(s.index);
  const mark = optimizeMarks.get(s.index);

  const pickChecked = scriptPickChecked(s.index, fail);
  const pickCell = hasScore
    ? `<div class="script-card-pick"><input type="checkbox" class="script-row-pick" data-index="${s.index}" data-fail="${fail ? "1" : "0"}" ${pickChecked ? "checked" : ""} aria-label="选中重新生成文案 ${s.index}" /></div>`
    : `<div class="script-card-pick"><span class="script-card-pick-gap" aria-hidden="true"></span></div>`;

  const scoreClass = !hasScore && s.viralScorePending
    ? "is-pending"
    : fail
      ? "is-fail"
      : "";

  return `
    <article class="script-card ${fail ? "is-fail" : hasScore ? "is-pass" : ""} ${optimizing ? "is-optimizing" : ""} ${mark?.tone === "up" ? "is-improved" : ""}" data-index="${s.index}" role="button" tabindex="0">
      <div class="script-card-inner">
        ${pickCell}
        <div class="script-card-body">
          <div class="script-card-head">
            <span class="script-card-rank" title="推荐排序">#${displayRank}</span>
            <span class="script-card-label">文案 ${s.index}</span>
            ${
              length
                ? `<span class="script-card-length is-${length.fit}" title="${escapeHtml(length.detail)}">约${escapeHtml(length.clock)}</span>`
                : ""
            }
            ${scoreText ? `<span class="script-card-score ${scoreClass}">${escapeHtml(scoreText)}</span>` : ""}
          </div>
          <p class="script-card-hook ${summary.empty ? "is-empty" : ""}">${escapeHtml(summary.text)}</p>
          ${coverLine ? `<p class="script-card-cover">${escapeHtml(coverLine)}</p>` : ""}
          ${reason ? `<p class="script-card-reason">${escapeHtml(reason)}</p>` : ""}
          ${
            optimizing
              ? `<p class="script-card-opt is-busy">正在重写并重新打分…</p>`
              : mark
                ? `<p class="script-card-opt is-${mark.tone === "up" ? "up" : "same"}">${escapeHtml(mark.text)}</p>`
                : ""
          }
        </div>
        <aside class="script-card-aside">
          ${
            hasScore
              ? `<button type="button" class="script-card-regen script-row-regen ${optimizing ? "is-busy" : ""}" data-index="${s.index}" title="${escapeHtml(
                  fail
                    ? `未达 ${minScore} 分。先重写一次，不过线就换角度再试，最多 3 轮，留下分数最高的`
                    : `已达 ${minScore} 分。再写一版，分数更高才换上`
                )}" aria-label="重新生成文案 ${s.index}" ${runLocked ? "disabled" : ""}>↻</button>`
              : ""
          }
          ${
            String(s.coverPrompt || "").trim()
              ? `<button type="button" class="script-card-copy" data-index="${s.index}" data-cover="portrait">竖版</button>`
              : ""
          }
          ${
            String(s.coverPromptWide || "").trim()
              ? `<button type="button" class="script-card-copy" data-index="${s.index}" data-cover="landscape">横版</button>`
              : ""
          }
          <span class="script-card-link">详情</span>
        </aside>
      </div>
      <div class="script-card-actions">
        <button type="button" class="script-card-fav ${favored ? "is-on" : ""}" data-index="${s.index}" aria-pressed="${favored ? "true" : "false"}">
          ${favored ? "已收藏" : "收藏"}
        </button>
        <button type="button" class="script-card-publish ${marked ? "is-marked" : ""}" data-index="${s.index}">
          ${marked ? "已标记发布" : "这条已发布"}
        </button>
      </div>
    </article>
  `;
}

function currentScriptDurationSec() {
  const fromResult = lastGenerateResult?.durationSec;
  if (fromResult != null && String(fromResult) !== "") return fromResult;
  return $("field-duration")?.value;
}

function openScriptDetail(s) {
  const length = formatSpokenLengthHint(s?.subtitleScript, currentScriptDurationSec());
  const value = length
    ? `**口播时长**\n${length.detail}\n\n${scriptDetailMarkdown(s)}`
    : scriptDetailMarkdown(s);
  openEditor({
    title: `文案 ${s.index}`,
    value,
    readonly: true,
    markdown: true,
  });
  // 弹窗展示用 Markdown，复制按钮给纯文本字段格式
  if (editorContext) editorContext.rawText = scriptPlainText(s);
  bindCoverCopyButton($("btn-editor-copy-cover"), s.coverPrompt, "竖版");
  bindCoverCopyButton($("btn-editor-copy-cover-wide"), s.coverPromptWide, "横版");
}

function bindCoverCopyButton(button, prompt, label) {
  if (!button) return;
  const text = String(prompt || "").trim();
  button.hidden = !text;
  button.onclick = async () => {
    if (!text) return;
    await copyText(text);
    setStatus(`已复制${label}提示词，可直接贴到即梦、可灵或豆包`, "ok");
  };
}

function renderResult(result, { skipPersist = false } = {}) {
  const keepPicks = optimizeRun?.phase === "running" ? snapshotScriptPicks() : null;
  currentOptimizeNote();
  lastGenerateResult = result || null;
  lastAnalysisText = result.analysis || "";
  lastRawOutput = result.rawModelOutput || "";
  // 有结构化文案时，拆解区优先展示 analysis；若空则用 raw 前半
  if (!lastAnalysisText && lastRawOutput) {
    lastAnalysisText = lastRawOutput;
  }
  updatePlaybookDraftCallout();
  reconcilePlaybookDraft();
  const tile = $("analysis-tile");
  const preview = $("preview-analysis");
  if (tile && preview) {
    tile.disabled = !lastAnalysisText;
    const { text, empty } = summarizeText(lastAnalysisText, "尚未生成");
    preview.textContent = text;
    preview.classList.toggle("is-empty", empty);
    const action = tile.querySelector(".preview-action");
    if (action) action.textContent = lastAnalysisText ? "查看" : "未生成";
  }

  const scripts = result.scripts || [];
  if (!scripts.length) {
    if (!String(lastRawOutput || "").trim()) {
      $("scripts").innerHTML = '<p class="empty-hint">暂无结构化文案</p>';
    } else {
      $("scripts").innerHTML = `<p class="empty-hint">模型没有按「文案 1–5」输出，评分和竖版、横版提示词没有生成。</p>
      <button type="button" class="preview-tile" id="raw-output-tile">
      <span class="preview-label">原文输出</span>
      <span class="preview-text">${escapeHtml(
        summarizeText(lastRawOutput, "无结构化文案").text
      )}</span>
      <span class="preview-action">查看</span>
    </button>`;
      $("raw-output-tile")?.addEventListener("click", () => {
        openEditor({
          title: "原文输出",
          value: lastRawOutput,
          readonly: true,
          markdown: true,
        });
      });
    }
  } else {
    const minScore = getMinViralScore();
    const displayScripts = sortScriptsByViralScore(scripts);
    const failCount = scripts.filter((s) => isScriptBelowMin(s, minScore)).length;
    const scoredCount = scripts.filter((s) => Number.isInteger(s.viralScore)).length;
    const running = optimizeRun?.phase === "running";
    const batchBar =
      scoredCount > 0
        ? `<div class="script-batch-bar">
        <label class="script-opt-note">
          <span>这次怎么改（可选）</span>
          <textarea id="field-optimize-note" rows="2" placeholder="写这次要改的方向，会和评分原因一起改。例如：开头改成第11天，别提价格" ${running ? "disabled" : ""}>${escapeHtml(optimizeNote)}</textarea>
        </label>
        <div class="script-batch-row">
          ${
            failCount > 0
              ? `<label class="check script-batch-check"><input type="checkbox" id="chk-pick-all-fail" checked /> 全选未达标（${failCount}）</label>`
              : ""
          }
          <button type="button" class="primary" id="btn-optimize-picked" ${running ? "disabled" : ""}>${running ? "正在重试…" : "重新生成所选"}</button>
        </div>
      </div>`
        : "";
    const optStatus = optimizeRun?.message
      ? `<p class="script-opt-status ${running ? "is-busy" : optimizeRun.ok ? "is-ok" : "is-warn"}" id="script-opt-status">${escapeHtml(optimizeRun.message)}</p>`
      : "";
    $("scripts").innerHTML = `${optStatus}${batchBar}<div class="script-list">${displayScripts
      .map((s, i) => scriptCardHtml(s, minScore, i + 1))
      .join("")}</div>
      <div class="actions-row" style="margin-top:8px">
        <button type="button" class="ghost" id="btn-copy-all-scripts">复制全部文案</button>
        ${String(lastRawOutput || "").trim() ? '<button type="button" class="ghost" id="btn-view-raw-scripts">查看模型原文</button>' : ""}
      </div>`;

    $("scripts").querySelectorAll(".script-card").forEach((row) => {
      const openRow = (ev) => {
        if (
          ev.target.closest(".script-row-regen") ||
          ev.target.closest(".script-card-regen") ||
          ev.target.closest(".script-card-copy") ||
          ev.target.closest(".script-card-publish") ||
          ev.target.closest(".script-card-fav") ||
          ev.target.closest(".script-card-actions") ||
          ev.target.closest(".script-row-pick") ||
          ev.target.closest(".script-card-pick")
        ) {
          return;
        }
        const idx = Number(row.dataset.index);
        const s = scripts.find((x) => x.index === idx);
        if (s) openScriptDetail(s);
      };
      row.addEventListener("click", openRow);
      row.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          openRow(ev);
        }
      });
    });

    $("scripts").querySelectorAll(".script-card-publish").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const idx = Number(btn.dataset.index);
        const s = scripts.find((x) => x.index === idx);
        if (s) markScriptPublished(s);
      });
    });

    $("scripts").querySelectorAll(".script-card-fav").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const idx = Number(btn.dataset.index);
        const s = scripts.find((x) => x.index === idx);
        if (s) toggleScriptFavorite(s);
      });
    });

    $("scripts").querySelectorAll(".script-card-copy").forEach((btn) => {
      btn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const idx = Number(btn.dataset.index);
        const s = scripts.find((x) => x.index === idx);
        const wide = btn.dataset.cover === "landscape";
        const text = String((wide ? s?.coverPromptWide : s?.coverPrompt) || "").trim();
        if (!text) {
          setStatus(wide ? "这条还没有横版提示词" : "这条还没有竖版提示词", "error");
          return;
        }
        await copyText(text);
        setStatus(
          wide
            ? "已复制横版提示词，可直接贴到即梦、可灵或豆包"
            : "已复制竖版提示词，可直接贴到即梦、可灵或豆包",
          "ok"
        );
      });
    });

    $("scripts").querySelectorAll(".script-row-regen").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const idx = Number(btn.dataset.index);
        if (idx) optimizeScripts([idx]);
      });
    });

    $("chk-pick-all-fail")?.addEventListener("change", (ev) => {
      const on = ev.target.checked;
      $("scripts")
        .querySelectorAll('.script-row-pick[data-fail="1"]')
        .forEach((el) => {
          el.checked = on;
        });
      rememberPickedScriptIndices();
    });
    $("scripts").querySelectorAll(".script-row-pick").forEach((el) => {
      el.addEventListener("click", (ev) => ev.stopPropagation());
      el.addEventListener("change", () => {
        rememberPickedScriptIndices();
        syncPickAllFailCheckbox();
      });
    });
    syncPickAllFailCheckbox();
    if (keepPicks?.size) restoreScriptPicks(keepPicks);

    const noteEl = $("field-optimize-note");
    noteEl?.addEventListener("click", (ev) => ev.stopPropagation());
    noteEl?.addEventListener("input", (ev) => {
      optimizeNote = ev.target.value;
      schedulePersist();
    });
    $("btn-optimize-picked")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      rememberPickedScriptIndices();
      optimizeScripts(collectPickedScriptIndices());
    });

    $("btn-copy-all-scripts")?.addEventListener("click", async () => {
      const text = displayScripts
        .map((s) => `## 文案${s.index}\n${scriptPlainText(s)}`)
        .join("\n\n");
      await copyText(text);
      setStatus("已复制全部文案", "ok");
    });
    $("btn-view-raw-scripts")?.addEventListener("click", () => {
      openEditor({
        title: "模型原文",
        value: lastRawOutput || "",
        readonly: true,
        markdown: true,
      });
    });
  }
  if (!skipPersist) schedulePersist();
}

function applySettledOptimizeItems(items, text) {
  if (optimizeRun?.phase !== "running" || !lastGenerateResult) return;
  const running = new Set(optimizeRun.indices || []);
  let scripts = lastGenerateResult.scripts || [];
  let changed = false;
  for (const item of items || []) {
    const script = item?.script;
    const index = script?.index || item?.result?.index;
    if (!index || !running.has(index)) continue;
    running.delete(index);
    if (script) scripts = scripts.map((row) => (row.index === index ? script : row));
    if (item?.result) optimizeMarks.set(index, describeOptimizeResult(item.result));
    changed = true;
  }
  if (!changed) return;
  optimizeRun = {
    ...optimizeRun,
    indices: [...running],
    message: text || optimizeRun.message,
  };
  lastGenerateResult = { ...lastGenerateResult, scripts };
  const scrollY = window.scrollY;
  renderResult(lastGenerateResult);
  window.scrollTo(0, scrollY);
  if (optimizeRun.message) setStatus(optimizeRun.message);
}

function rememberOptimizeResults(results, { ok = true, error = "" } = {}) {
  const list = Array.isArray(results) ? results : [];
  for (const row of list) {
    if (!row?.index) continue;
    optimizeMarks.set(row.index, describeOptimizeResult(row));
  }
  const message = error || summarizeOptimizeRun(list);
  optimizeRun = { phase: "done", indices: list.map((r) => r.index), message, ok: ok && !error };
}

async function optimizeScripts(indices) {
  if (optimizeBusy) return;
  const unique = [...new Set(indices)]
    .filter((i) => Number.isInteger(i) && i >= 1 && i <= 5)
    .sort((a, b) => a - b);
  if (!unique.length) {
    setStatus("请先勾选要重新生成的文案", "error");
    return;
  }

  const scripts = lastGenerateResult?.scripts || [];
  const niche = $("field-niche").value.trim();
  const dur = normalizeDurationSec($("field-duration").value);
  if (!niche) {
    setStatus("请填写赛道", "error");
    return;
  }
  if (!dur.ok) {
    setStatus(dur.error, "error");
    return;
  }

  optimizeBusy = true;
  optimizeRun = {
    phase: "running",
    indices: unique,
    message:
      unique.length > 1
        ? `正在分别改写 ${unique.length} 条，完成一条就先显示`
        : "第 1/3 轮：按扣分原因重写…",
    ok: true,
  };
  renderResult(lastGenerateResult);

  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.REGENERATE_SCRIPTS,
      payload: {
        page: readPageFromForm(),
        niche,
        durationSec: dur.value,
        indices: unique,
        scripts,
        minViralScore: getMinViralScore(),
        promptOverride: currentPromptOverride(),
        optimizeNote: currentOptimizeNote(),
      },
    });
    if (!res?.ok) throw new Error(res?.error || "优化失败");
    const updated = res.result?.scripts || [];
    if (!updated.length) throw new Error("未返回优化结果");

    const byIndex = new Map(updated.map((s) => [s.index, s]));
    lastGenerateResult = {
      ...lastGenerateResult,
      scripts: scripts.map((x) => byIndex.get(x.index) || x),
      minViralScore: res.result?.minViralScore ?? getMinViralScore(),
    };

    const optResults = Array.isArray(res.result?.optimization?.results)
      ? res.result.optimization.results
      : updated.map((s) => ({
          index: s.index,
          before: null,
          after: Number.isInteger(s.viralScore) ? s.viralScore : null,
          candidate: Number.isInteger(s.viralScore) ? s.viralScore : null,
          kept: false,
        }));
    const scoringFailed = res.result?.viralScoringOk === false;
    rememberOptimizeResults(optResults, {
      ok: !scoringFailed,
      error: scoringFailed
        ? `优化请求已返回，但重新评分失败：${res.result.viralScoringError || "未知"}`
        : "",
    });
    const attempts = Number(res.result?.optimization?.attempts || 0);
    if (attempts > 1 && optimizeRun?.message && !/没按你的要求/.test(optimizeRun.message)) {
      optimizeRun.message += `（试了 ${attempts} 轮，留下分数最高的）`;
    }
    renderResult(lastGenerateResult);
    $("script-opt-status")?.scrollIntoView({ block: "nearest" });
    setStatus(optimizeRun.message, scoringFailed ? "error" : "ok");
    await persistNow();
  } catch (e) {
    optimizeRun = {
      phase: "done",
      indices: unique,
      message: String(e?.message || e),
      ok: false,
    };
    renderResult(lastGenerateResult);
    setStatus(optimizeRun.message, "error");
  } finally {
    optimizeBusy = false;
    restorePromptOverride();
    syncPreview("prompt-override", keptPromptOverride, "未使用");
  }
}

async function refreshPublishedWorks() {
  try {
    publishedWorks = await listPublished();
  } catch {
    publishedWorks = [];
  }
}

async function refreshFavorites() {
  try {
    favoriteScripts = await listFavorites();
  } catch {
    favoriteScripts = [];
  }
}

async function toggleScriptFavorite(script) {
  const niche = $("field-niche").value.trim();
  const sourceTitle = $("field-title").value.trim();
  try {
    const { favorited } = await toggleFavorite(script, {
      niche,
      platform: lastPlatform,
      sourceTitle,
    });
    await refreshFavorites();
    if (lastGenerateResult) renderResult(lastGenerateResult, { skipPersist: true });
    maybePushCloudSync();
    setStatus(favorited ? "已收藏，可在「收藏」里查看" : "已取消收藏", "ok");
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  }
}

async function markScriptPublished(script) {
  const niche = $("field-niche").value.trim();
  try {
    const snapshot = snapshotFromScript(script, { niche, platform: lastPlatform });
    const { updated } = await markPublished(snapshot);
    await refreshPublishedWorks();
    if (lastGenerateResult) renderResult(lastGenerateResult, { skipPersist: true });
    maybePushCloudSync();
    setStatus(
      updated
        ? `已更新这条${snapshot.platform === "xhs" ? "小红书" : "抖音"}文案。发出去时请沿用这个标题`
        : `已记下这条${snapshot.platform === "xhs" ? "小红书" : "抖音"}文案。发出去时请沿用这个标题，之后到「数据」页读取`,
      "ok"
    );
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  }
}

async function loadDefaults() {
  let s = await getSettings();
  try {
    const syncResult = await autoSyncIfLoggedIn();
    if (syncResult?.ok && !syncResult.skipped) {
      s = await getSettings();
    }
  } catch {
    /* 离线时沿用本地 */
  }
  await refreshPublishedWorks();
  await refreshFavorites();

  const storedPrompt = chrome?.storage?.local?.get
    ? await chrome.storage.local.get(PROMPT_OVERRIDE_KEY)
    : {};
  setPromptOverride(storedPrompt?.[PROMPT_OVERRIDE_KEY]);
  const session = await loadPanelSession();
  const active = await getActiveTabInfo();
  releaseToolbarLocks();
  const liveContentId =
    active?.platform === "douyin" && active?.id
      ? await probeDouyinContentId(active.id)
      : "";
  if (liveContentId) lastContentId = liveContentId;
  const activeKey = pageKeyFor(active?.url, liveContentId);
  const sessionKey = pageKeyFor(session?.url, session?.contentId || "");

  if (session) applyGlobalSession(session);
  syncMinViralScoreField(s.minViralScore ?? 60);

  let restored = false;
  let restoredFromCache = false;

  if (session) {
    if (!activeKey) {
      applyPageWorkspace(session);
      currentPageKey = sessionKey;
      restored = true;
    } else if (sessionKey && sessionKey === activeKey) {
      applyPageWorkspace(session);
      currentPageKey = activeKey;
      lastUrl = active.url || session.url;
      lastPlatform = active.platform || session.platform || "unknown";
      restored = true;
    } else {
      if (
        session.url &&
        (session.pageRead || workspaceHasContent(session))
      ) {
        await saveCachedPage(session.url, workspaceFromSession(session));
      }
      const cached = await loadBestCachedPage(active.url, undefined, liveContentId);
      if (cached?.workspace) {
        applyPageWorkspace(cached.workspace);
        currentPageKey = activeKey;
        lastUrl = active.url;
        lastPlatform = active.platform;
        pageRead = Boolean(cached.workspace.pageRead);
        restored = true;
        restoredFromCache = true;
      } else {
        resetPageWorkspace();
        currentPageKey = activeKey;
        lastUrl = active.url;
        lastPlatform = active.platform;
        lastContentId = liveContentId || "";
        pageRead = false;
      }
    }
  } else if (activeKey) {
    const cached = await loadBestCachedPage(active.url, undefined, liveContentId);
    currentPageKey = activeKey;
    if (cached?.workspace) {
      applyPageWorkspace(cached.workspace);
      lastUrl = active.url;
      lastPlatform = active.platform;
      pageRead = Boolean(cached.workspace.pageRead);
      restored = true;
      restoredFromCache = true;
    } else {
      resetPageWorkspace();
      lastUrl = active.url;
      lastPlatform = active.platform;
      pageRead = false;
    }
  }

  if (!restored || !$("field-niche").value) {
    $("field-niche").value = session?.niche || s.defaultNiche || "";
  }
  if (durationUserSet && session?.durationSec != null && String(session.durationSec) !== "") {
    $("field-duration").value = session.durationSec;
  } else {
    $("field-duration").value = String(s.defaultDurationSec ?? 30);
    durationUserSet = false;
  }
  if ($("field-min-viral-score") && !minViralScoreUserSet) {
    $("field-min-viral-score").value = String(s.minViralScore ?? 60);
  }
  if (lastGenerateResult?.scripts?.length) {
    renderResult(lastGenerateResult, { skipPersist: true });
  }
  refreshAllPreviews();

  if (!restored) {
    if (!s.defaultNiche) {
      setStatus("请先填写赛道（或去设置页设默认）");
    } else if (activeKey) {
      setStatus("已切换链接，尚未读取。点「读取本页」开始。");
    }
  } else if (restoredFromCache) {
    setStatus("已从本地缓存恢复该链接上次读取的数据", "ok");
  } else if (activeKey && !pageRead && !hasPageContent()) {
    setStatus("已切换链接，尚未读取。点「读取本页」开始。");
  } else if (!statusEl.textContent || statusEl.textContent === "就绪") {
    setStatus("已恢复上次工作区内容", "ok");
  }

  if (!lastGenerateResult?.scripts?.length && (lastUrl || lastDraftId)) {
    await restoreGenerationFromPlaybook();
  }

  if (activeKey && lastUrl) {
    currentPageKey = activeKey;
    await persistNow();
  }
}

$("source-previews")?.addEventListener("click", (ev) => {
  const tile = ev.target.closest(".preview-tile[data-field]");
  if (!tile) return;
  openFieldEditor(tile.dataset.field);
});

$("analysis-tile")?.addEventListener("click", () => {
  if (!lastAnalysisText) return;
  openEditor({
    title: "爆款拆解",
    value: lastAnalysisText,
    readonly: true,
    markdown: true,
  });
});

$("duration-presets").addEventListener("click", (ev) => {
  const btn = ev.target.closest("button[data-sec]");
  if (!btn) return;
  durationUserSet = true;
  $("field-duration").value = btn.dataset.sec;
  schedulePersist();
});

["field-niche", "chk-save-niche", "chk-save-duration"].forEach((id) => {
  $(id)?.addEventListener("change", () => schedulePersist());
  $(id)?.addEventListener("input", () => schedulePersist());
});

["field-duration"].forEach((id) => {
  const markDurationUserSet = () => {
    durationUserSet = true;
    schedulePersist();
  };
  $(id)?.addEventListener("change", markDurationUserSet);
  $(id)?.addEventListener("input", markDurationUserSet);
});

function onMinViralScoreChanged() {
  minViralScoreUserSet = true;
  schedulePersist();
  if (lastGenerateResult?.scripts?.length) {
    renderResult(lastGenerateResult, { skipPersist: true });
  }
}

["field-min-viral-score"].forEach((id) => {
  $(id)?.addEventListener("change", onMinViralScoreChanged);
  $(id)?.addEventListener("input", onMinViralScoreChanged);
});

chrome.storage?.onChanged?.addListener((changes, areaName) => {
  if (areaName !== "local" || !changes?.minViralScore) return;
  if (minViralScoreUserSet) return;
  const next = changes.minViralScore.newValue;
  if (next == null || !$("field-min-viral-score")) return;
  $("field-min-viral-score").value = String(next);
  if (lastGenerateResult?.scripts?.length) {
    renderResult(lastGenerateResult, { skipPersist: true });
  }
  schedulePersist();
});

window.addEventListener("pagehide", () => {
  persistNow();
});

function memoryGenerationScore() {
  return generationScore({
    generateResult: lastGenerateResult,
    analysisText: lastAnalysisText,
    rawOutput: lastRawOutput,
    draftId: lastDraftId,
  });
}

function applyCachedGeneration(workspace) {
  const result = workspaceToGenerateResult(workspace);
  if (workspace?.draftId) {
    lastDraftId = workspace.draftId;
    lastDraftConfirmed = Boolean(workspace.draftConfirmed);
    updatePlaybookDraftCallout();
  }
  if (!result) return false;
  pickedScriptIndices = null;
  renderResult(result, { skipPersist: true });
  return true;
}

async function restoreGenerationFromPlaybook() {
  if (lastGenerateResult?.scripts?.length) return false;
  if (!lastUrl && !lastDraftId) return false;
  let entries = [];
  try {
    entries = await listEntries();
  } catch {
    return false;
  }
  const before = memoryGenerationScore();
  const entry = pickGenerationEntry(entries, {
    url: lastUrl,
    contentId: lastContentId,
    draftId: lastDraftId,
  });
  const fields = generationFromEntry(entry);
  if (!fields || generationScore(fields) <= before) return false;
  if (fields.draftId) {
    lastDraftId = fields.draftId;
    lastDraftConfirmed = Boolean(fields.draftConfirmed);
    updatePlaybookDraftCallout();
  }
  renderResult(fields.generateResult, { skipPersist: true });
  return memoryGenerationScore() > before;
}

/** 读取本页后把同一作品已经生成过的拆解和文案填回去。 */
async function restoreCachedGeneration(url, contentId) {
  const before = memoryGenerationScore();
  try {
    const cached = await loadBestCachedPage(url, undefined, contentId);
    if (cached?.workspace && generationScore(cached.workspace) > memoryGenerationScore()) {
      applyCachedGeneration(cached.workspace);
    }
  } catch {
    /* 页面缓存读不到时再看经验草稿 */
  }
  if (!lastGenerateResult?.scripts?.length) {
    await restoreGenerationFromPlaybook();
  }
  return memoryGenerationScore() > before && memoryGenerationScore() >= 2;
}

function noteRestoredGeneration() {
  const hasScripts = Boolean(lastGenerateResult?.scripts?.length);
  const hasAnalysis = Boolean(String(lastAnalysisText || "").trim());
  if (!hasScripts && !hasAnalysis) return;
  const suffix = hasScripts ? "已恢复上次拆解和改写文案" : "已恢复上次爆款拆解";
  const current = String(statusEl?.textContent || "").trim();
  if (current.includes(suffix)) return;
  setStatus(current ? `${current}；${suffix}` : suffix, "ok");
}

async function extractCurrentPage({ autoAsr = true, forceRefresh = false } = {}) {
  releaseToolbarLocks();
  let active = null;
  let liveContentId = lastContentId;
  try {
    active = await getActiveTabInfo();
    if (active?.id) lastContentTabId = active.id;
    if (active?.platform === "douyin" && active?.id) {
      liveContentId = (await probeDouyinContentId(active.id)) || liveContentId;
    }
    if (forceRefresh && active?.url) {
      await removeCachedPagesForContent(active.url, undefined, liveContentId);
      const keepUrl = active.url;
      const keepPlatform = active.platform || "unknown";
      const keepKey = pageKeyFor(active.url, liveContentId);
      resetPageWorkspace();
      lastUrl = keepUrl;
      lastPlatform = keepPlatform;
      lastContentId = liveContentId || "";
      if (keepKey) currentPageKey = keepKey;
      pageRead = false;
      setStatus("正在从当前页重新抓取（已忽略本地缓存）…");
    } else if (
      active?.url &&
      pageKeyFor(active.url, liveContentId) !== currentPageKey
    ) {
      await switchToActiveUrl(active);
    }
  } catch {
    /* 继续尝试读取，失败时再提示 */
  }

  const res = await chrome.runtime.sendMessage({
    type: MSG.GET_TAB_EXTRACT,
    payload: {
      tabId: active?.id,
      url: active?.url,
      skipAsrCache: Boolean(forceRefresh),
    },
  });
  if (!res?.ok) throw new Error(res?.error || "读取失败");

  const payload = res.payload || {};
  const payloadKey = pageKeyFor(
    payload.url || lastUrl,
    payload.contentId || liveContentId
  );
  if (payloadKey && payloadKey !== currentPageKey && lastUrl) {
    // 后台读到的是另一个页面：先保存当前工作区，再清空页面数据
    await persistNow();
    resetPageWorkspace();
    currentPageKey = payloadKey;
  }
  fillPage(payload);
  pageRead = true;
  const nextKey = pageKeyFor(payload.url || lastUrl, lastContentId);
  if (nextKey) currentPageKey = nextKey;
  let restoredGeneration = false;
  if (forceRefresh) {
    await removeCachedPagesForContent(
      payload.url || lastUrl,
      undefined,
      lastContentId || liveContentId
    );
  } else {
    restoredGeneration = await restoreCachedGeneration(payload.url || lastUrl, lastContentId);
  }
  await persistNow();
  if (restoredGeneration) noteRestoredGeneration();

  if (
    !autoAsr ||
    (!forceRefresh && payload.asrCached) ||
    String(payload.scriptText || "").trim()
  ) {
    return payload;
  }

  const settings = await getSettings();
  const needAsr =
    settings.asrAutoOnExtract !== false &&
    Boolean(payload.mediaUrl) &&
    Boolean(String(settings.asrApiKey || "").trim());
  if (needAsr) {
    await runAsr({ mediaUrl: payload.mediaUrl, force: Boolean(forceRefresh) });
  }
  return payload;
}

$("btn-extract").addEventListener("click", async () => {
  setStatus("正在读取本页…");
  try {
    await extractCurrentPage({ autoAsr: true, forceRefresh: false });
  } catch (e) {
    setStatus(`${e.message || e}\n可粘贴原文到「字幕/文案」后继续生成`, "error");
  }
});

$("btn-extract-refresh").addEventListener("click", async () => {
  try {
    await extractCurrentPage({ autoAsr: true, forceRefresh: true });
  } catch (e) {
    setStatus(`${e.message || e}\n可粘贴原文到「字幕/文案」后继续生成`, "error");
  }
});

$("btn-asr").addEventListener("click", async (ev) => {
  await runAsr({ force: Boolean(ev.altKey) });
});

function describeGenerateOutcome(result) {
  let doneMsg = `生成完成（时长 ${result.durationSec}s）`;
  if (result.nicheResearch?.note) doneMsg += `；${result.nicheResearch.note}`;
  if (result.generationCached || result.scoreCached) {
    const parts = [];
    if (result.generationCached) {
      parts.push(
        result.generationCacheSource === "cloud"
          ? "拆解/文案已复用云端缓存"
          : "拆解/文案已复用本地缓存"
      );
    }
    if (result.scoreCached) {
      parts.push(
        result.scoreCacheSource === "cloud"
          ? "评分已复用云端缓存"
          : "评分已复用本地缓存"
      );
    }
    if (parts.length) doneMsg += `；${parts.join("，")}（未重复调用模型）`;
  }
  if (result.formatRepaired) {
    doneMsg += "；已把跑偏的原文整理回带封面提示词的文案";
  } else if (result.formatRepairFailed && result.scripts?.length) {
    doneMsg += "；封面提示词仍没有解析出来";
  }
  let kind = "ok";
  if (result.scripts?.length) {
    if (result.viralScoringOk === false) {
      doneMsg += `；爆款评分失败：${result.viralScoringError || "请稍后重试"}`;
      kind = "error";
    } else if (result.viralScoringOk) {
      doneMsg += "；已为文案预测爆款概率";
    }
  } else {
    doneMsg += "；模型没有按文案结构输出，评分和封面提示词没有生成";
    kind = "error";
  }
  return { text: doneMsg, kind };
}

function applyGenerateSuccess(result) {
  lastDraftId = result.draftId;
  lastDraftConfirmed = false;
  optimizeRun = null;
  optimizeMarks = new Map();
  pickedScriptIndices = null;
  updatePlaybookDraftCallout();
  if (result?.minViralScore != null && $("field-min-viral-score")) {
    $("field-min-viral-score").value = String(result.minViralScore);
  }
  renderResult(result);
  const outcome = describeGenerateOutcome(result);
  setStatus(outcome.text, outcome.kind);
  return outcome;
}

/** 用户已经切走时，把生成结果写回发起那一页的缓存，不覆盖当前页面。 */
async function rememberGenerateOnPage(flight, patch) {
  if (!flight?.url) return;
  let workspace = {
    url: flight.url,
    contentId: flight.contentId || "",
    pageRead: true,
  };
  try {
    const cached = await loadBestCachedPage(flight.url, undefined, flight.contentId || "");
    if (cached?.workspace) workspace = { ...cached.workspace };
  } catch {
    /* 没有旧缓存时只留下这次生成结果 */
  }
  if (flight.contentId) workspace.contentId = flight.contentId;
  workspace.url = flight.url;
  Object.assign(workspace, patch);
  await saveCachedPage(flight.url, workspace);
}

$("btn-generate").addEventListener("click", async () => {
  const niche = $("field-niche").value.trim();
  const dur = normalizeDurationSec($("field-duration").value);
  if (!niche) {
    setStatus("请填写赛道", "error");
    return;
  }
  if (!dur.ok) {
    setStatus(dur.error, "error");
    return;
  }
  let page = readPageFromForm();
  if (!page.scriptText && !page.title && !page.description) {
    setStatus("未读取到内容，正在自动读取本页…");
    try {
      await extractCurrentPage({ autoAsr: true });
      page = readPageFromForm();
    } catch (e) {
      setStatus(
        `${e.message || e}\n可粘贴原文到「字幕/文案」后继续生成`,
        "error"
      );
      return;
    }
  }
  if (!page.scriptText && !page.title && !page.description) {
    setStatus(
      "读取完成，但当前弹窗没有取到可用文案。可展开笔记详情后重试，或手动粘贴文案。",
      "error"
    );
    return;
  }

  const flightKey =
    currentPageKey || pageKeyFor(page.url || lastUrl, page.contentId || lastContentId);
  if (!currentPageKey && flightKey) currentPageKey = flightKey;
  if (flightKey) parkedGenerations.delete(flightKey);
  const flight = generateFlights.start(flightKey, {
    url: page.url || lastUrl,
    contentId: page.contentId || lastContentId,
  });
  syncGenerateButton();
  setStatus("正在对照抖音、小红书学习这个赛道，学完再写文案…");
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.GENERATE,
      payload: {
        page,
        niche,
        durationSec: dur.value,
        promptOverride: currentPromptOverride(),
        saveNiche: $("chk-save-niche").checked,
        saveDuration: $("chk-save-duration").checked,
        minViralScore: getMinViralScore(),
      },
    });
    if (!res?.ok) throw new Error(res?.error || "生成失败");
    if (generateFlights.isCurrent(flight, currentPageKey)) {
      applyGenerateSuccess(res.result);
      await persistNow();
    } else {
      const outcome = describeGenerateOutcome(res.result);
      const patch = {
        draftId: res.result.draftId || null,
        draftConfirmed: false,
        analysisText: res.result.analysis || res.result.rawModelOutput || "",
        rawOutput: res.result.rawModelOutput || "",
        generateResult: res.result,
        statusText: outcome.text,
        statusKind: outcome.kind,
      };
      parkGeneration(flight, patch);
      await rememberGenerateOnPage(flight, patch);
    }
    maybePushCloudSync();
  } catch (e) {
    const message = String(e?.message || e);
    if (generateFlights.isCurrent(flight, currentPageKey)) {
      setStatus(message, "error");
    } else {
      const patch = { statusText: message, statusKind: "error" };
      parkGeneration(flight, patch);
      await rememberGenerateOnPage(flight, patch).catch(() => {});
    }
  } finally {
    const stillOnPage = currentPageKey === flight.pageKey;
    generateFlights.finish(flight);
    syncGenerateButton();
    if (stillOnPage) {
      restorePromptOverride();
      syncPreview("prompt-override", keptPromptOverride, "未使用");
    }
  }
});

async function confirmPlaybookDraft() {
  if (confirmBusy) return;
  if (!String(lastAnalysisText || "").trim()) return;
  confirmBusy = true;
  reconcileSeq += 1;
  updatePlaybookDraftCallout();
  try {
    const entry = await confirmAnalysisEntry({
      draftId: lastDraftId,
      niche: $("field-niche")?.value?.trim() || "",
      source: {
        platform: lastPlatform,
        url: lastUrl,
        title: $("field-title")?.value?.trim() || "",
        contentId: lastContentId || "",
      },
      analysis: lastAnalysisText,
      rawAnalysis: lastRawOutput || lastAnalysisText,
      scripts: lastGenerateResult?.scripts || [],
    });
    lastDraftId = entry.id;
    lastDraftConfirmed = true;
    setStatus("已采纳：本条拆解经验会参与同赛道后续生成", "ok");
    await persistNow();
    maybePushCloudSync();
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  } finally {
    confirmBusy = false;
    updatePlaybookDraftCallout();
  }
}

$("btn-confirm-playbook")?.addEventListener("click", () => {
  confirmPlaybookDraft();
});

bindEditor();
bindActiveTabWatcher();
loadDefaults();
