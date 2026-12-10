import { getSettings, normalizeDurationSec, normalizeMinViralScore } from "../shared/settings.js";
import { MSG } from "../shared/messages.js";
import { detectPlatform, emptyPageContent } from "../shared/platform.js";
import { loadPanelSession, savePanelSession } from "../shared/panel-session.js";
import {
  loadCachedPage,
  saveCachedPage,
  removeCachedPage,
  normalizePageCacheKey,
} from "../shared/page-cache.js";
import { renderMarkdownLite } from "../shared/markdown-lite.js";
import { autoSyncIfLoggedIn } from "../shared/auth.js";
import { maybePushCloudSync } from "../shared/sync-push.js";
import {
  cleanCommentBody,
  normalizeCommentTree,
  countCommentTree,
  commentTreeToText,
  formatCommentTreeForPrompt,
} from "../shared/comments.js";

const $ = (id) => document.getElementById(id);
const statusEl = $("status");
let lastDraftId = null;
/** 当前 draftId 是否已采纳进正式经验库 */
let lastDraftConfirmed = false;
let lastPlatform = "unknown";
let lastUrl = "";
let lastMediaUrl = "";
let lastMediaFormat = "";
let lastMediaCandidates = [];
let lastAnalysisText = "";
let lastRawOutput = "";
let lastGenerateResult = null;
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

const SCRIPT_FIELDS = [
  ["subtitleScript", "字幕文案"],
  ["hook", "反差钩子"],
  ["suspenseAt", "悬念落点"],
  ["emotionalConflictAt", "情绪冲突"],
  ["commentCta", "结尾引导评论"],
  ["douyinTitle", "抖音标题"],
  ["douyinDescription", "抖音描述"],
  ["douyinTopics", "抖音话题"],
];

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

function updatePlaybookDraftCallout() {
  const el = $("playbook-draft-callout");
  const btn = $("btn-confirm-playbook");
  if (!el) return;
  const pending = Boolean(lastDraftId && !lastDraftConfirmed);
  el.hidden = !pending;
  if (btn) btn.disabled = !pending;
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
    promptOverride: $("field-prompt-override")?.value || "",
    platform: lastPlatform,
    url: lastUrl,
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
      $("field-prompt-override")?.value.trim() ||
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

function persistNow() {
  clearTimeout(persistTimer);
  const session = collectSessionSnapshot();
  const jobs = [savePanelSession(session)];
  if (lastUrl && (pageRead || hasPageContent())) {
    jobs.push(saveCachedPage(lastUrl, workspaceFromSession(session)));
  }
  return Promise.all(jobs).catch(() => {});
}

function resetPageWorkspace() {
  lastPlatform = "unknown";
  lastUrl = "";
  lastMediaUrl = "";
  lastMediaFormat = "";
  lastMediaCandidates = [];
  lastDraftId = null;
  lastDraftConfirmed = false;
  lastGenerateResult = null;
  lastAnalysisText = "";
  lastRawOutput = "";
  pageRead = false;
  lastCommentsTree = [];
  updatePlaybookDraftCallout();

  $("field-author").value = "";
  $("field-title").value = "";
  $("field-description").value = "";
  $("field-script").value = "";
  $("field-comments").value = "";
  $("field-prompt-override").value = "";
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
    scriptsEl.innerHTML = '<p class="empty-hint">生成后将展示 5 条结构化文案</p>';
  }
}

function applyGlobalSession(session) {
  if (!session) return;
  durationUserSet = Boolean(session.durationUserSet);
  minViralScoreUserSet = Boolean(session.minViralScoreUserSet);
  if (session.niche != null) $("field-niche").value = session.niche;
  if (
    minViralScoreUserSet &&
    session.minViralScore != null &&
    $("field-min-viral-score")
  ) {
    $("field-min-viral-score").value = session.minViralScore;
  }
  if ($("chk-save-niche")) $("chk-save-niche").checked = Boolean(session.saveNiche);
  if ($("chk-save-duration")) $("chk-save-duration").checked = Boolean(session.saveDuration);
}

function applyPageWorkspace(workspace) {
  resetPageWorkspace();
  if (!workspace) return false;

  pageRead = Boolean(workspace.pageRead);
  lastPlatform = workspace.platform || "unknown";
  lastUrl = workspace.url || "";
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
  $("field-prompt-override").value = workspace.promptOverride || "";
  refreshAllPreviews();

  if (workspace.generateResult) {
    lastGenerateResult = workspace.generateResult;
    renderResult(workspace.generateResult, { skipPersist: true });
  } else if (workspace.analysisText || workspace.rawOutput) {
    lastAnalysisText = workspace.analysisText || "";
    lastRawOutput = workspace.rawOutput || "";
    renderResult(
      {
        analysis: lastAnalysisText,
        rawModelOutput: lastRawOutput,
        scripts: [],
      },
      { skipPersist: true }
    );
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

async function switchToActiveUrl(active) {
  const nextKey = normalizePageCacheKey(active?.url);
  if (!nextKey) return false;
  if (nextKey === currentPageKey) {
    // 同一个作品换了跟踪参数：只更新当前 URL，不重载工作区
    lastUrl = active.url || lastUrl;
    lastPlatform = active.platform || lastPlatform;
    return false;
  }

  if (lastUrl && (pageRead || hasPageContent())) {
    await persistNow();
  } else {
    clearTimeout(persistTimer);
  }

  const cached = await loadCachedPage(active.url);
  currentPageKey = nextKey;
  if (cached?.workspace) {
    applyPageWorkspace(cached.workspace);
    lastUrl = active.url;
    lastPlatform = active.platform;
    pageRead = Boolean(cached.workspace.pageRead);
    setStatus("已从本地缓存恢复该链接上次读取的数据", "ok");
  } else {
    resetPageWorkspace();
    lastUrl = active.url;
    lastPlatform = active.platform;
    pageRead = false;
    setStatus("已切换链接，尚未读取。点「读取本页」开始。");
  }
  await persistNow();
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
  chrome.tabs?.onUpdated?.addListener((_tabId, changeInfo) => {
    if (changeInfo.url) scheduleActiveTabSync();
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
  const replyCount = replies.length ? countCommentTree(replies) : 0;
  const hasReplies = replyCount > 0;
  const className = `${depth === 0 ? "hot-comment-item" : "hot-comment-reply"}${
    hasReplies ? " has-replies" : ""
  }`;
  const toggleHtml = hasReplies
    ? `<span class="hot-comment-toggle">展开 ${replyCount} 条回复</span>`
    : "";
  const replyHtml = hasReplies
    ? `<ul class="hot-comment-replies" hidden>${replies
        .map((reply) => renderCommentNode(reply, depth + 1))
        .join("")}</ul>`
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
  syncPreview("prompt-override", $("field-prompt-override").value, "未使用");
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

  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "true");

  if (useCommentsView) {
    view.focus();
  } else if (!useMarkdownView) {
    body.focus();
    body.setSelectionRange(body.value.length, body.value.length);
  } else {
    view.focus();
  }
}

function closeEditor() {
  const dialog = $("editor-dialog");
  if (dialog.open) dialog.close();
  $("btn-editor-edit-text")?.setAttribute("hidden", "");
  $("btn-editor-edit-text").textContent = "编辑文本";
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
    value: input.value,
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
        input.value =
          fieldKey === "script"
            ? formatScriptForDisplay(next)
            : String(next || "");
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
    title: $("field-title").value.trim(),
    description: $("field-description").value.trim(),
    scriptText: $("field-script").value.trim(),
    mediaUrl: lastMediaUrl,
    mediaFormat: lastMediaFormat,
    mediaCandidates: lastMediaCandidates,
    hotComments: commentsTree,
  });
}

function fillPage(page, { skipStatus = false } = {}) {
  lastPlatform = page.platform || "unknown";
  lastUrl = page.url || "";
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
  setStatus(force ? "正在重新语音转口播（ASR）…" : "正在语音转口播（ASR）…");
  $("btn-asr").disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.RUN_ASR,
      payload: {
        pageUrl: lastUrl || "",
        mediaUrl: mediaUrl || lastMediaUrl || "",
        mediaFormat: lastMediaFormat || "",
        mediaCandidates: lastMediaCandidates,
        force: Boolean(force),
      },
    });
    if (!res?.ok) throw new Error(res?.error || "ASR 失败");
    $("field-script").value = formatScriptForDisplay(res.result.text || "");
    if (res.result.mediaUrl) lastMediaUrl = res.result.mediaUrl;
    refreshAllPreviews();
    setStatus(
      res.result.cached ? "本作品已转写过，已复用结果（未重复调用 ASR）" : "ASR 完成，已写入口播文案",
      "ok"
    );
    await persistNow();
    return true;
  } catch (e) {
    setStatus(String(e?.message || e), "error");
    return false;
  } finally {
    $("btn-asr").disabled = false;
  }
}

async function copyText(text) {
  await navigator.clipboard.writeText(text);
}

function scriptPlainText(s) {
  return SCRIPT_FIELDS.map(([key, label]) => `${label}：${s[key] || ""}`).join("\n");
}

function scriptSummaryLine(s) {
  return s.hook || s.subtitleScript || s.douyinTitle || "";
}

function scriptDetailMarkdown(s) {
  const blocks = SCRIPT_FIELDS.map(([key, label]) => {
    const val = String(s[key] || "").trim() || "（空）";
    return `**${label}**\n${val}`;
  });
  if (Number.isInteger(s.viralScore)) {
    blocks.push(`**爆款概率**\n${s.viralScore}%`);
  }
  if (s.viralReason) {
    blocks.push(`**评分说明**\n${String(s.viralReason).trim()}`);
  }
  return blocks.join("\n\n");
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

function syncPickAllFailCheckbox(minScore) {
  const master = $("chk-pick-all-fail");
  if (!master) return;
  const picks = [...($("scripts")?.querySelectorAll(".script-row-pick") || [])];
  if (!picks.length) {
    master.checked = false;
    master.indeterminate = false;
    return;
  }
  const checked = picks.filter((el) => el.checked).length;
  master.checked = checked === picks.length;
  master.indeterminate = checked > 0 && checked < picks.length;
}

function scriptCardHtml(s, minScore, displayRank) {
  const summary = summarizeText(scriptSummaryLine(s), "暂无摘要，点开查看详情");
  const hasScore = Number.isInteger(s.viralScore);
  const fail = hasScore && s.viralScore < minScore;
  const scoreText = hasScore ? `${s.viralScore}%` : s.viralScorePending ? "评分中…" : "";
  const reasonRaw = String(s.viralReason || "").trim();
  const reason = reasonRaw ? summarizeText(reasonRaw, "").text : "";

  const pickCell = fail
    ? `<div class="script-card-pick"><input type="checkbox" class="script-row-pick" data-index="${s.index}" checked aria-label="选中优化文案 ${s.index}" /></div>`
    : `<div class="script-card-pick"><span class="script-card-pick-gap" aria-hidden="true"></span></div>`;

  const scoreClass = !hasScore && s.viralScorePending
    ? "is-pending"
    : fail
      ? "is-fail"
      : "";

  return `
    <article class="script-card ${fail ? "is-fail" : hasScore ? "is-pass" : ""}" data-index="${s.index}" role="button" tabindex="0">
      <div class="script-card-inner">
        ${pickCell}
        <div class="script-card-body">
          <div class="script-card-head">
            <span class="script-card-rank" title="推荐排序">#${displayRank}</span>
            <span class="script-card-label">文案 ${s.index}</span>
            ${scoreText ? `<span class="script-card-score ${scoreClass}">${escapeHtml(scoreText)}</span>` : ""}
          </div>
          <p class="script-card-hook ${summary.empty ? "is-empty" : ""}">${escapeHtml(summary.text)}</p>
          ${reason ? `<p class="script-card-reason">${escapeHtml(reason)}</p>` : ""}
        </div>
        <aside class="script-card-aside">
          ${
            fail
              ? `<button type="button" class="script-card-regen script-row-regen" data-index="${s.index}" title="未达 ${minScore} 分，针对性优化" aria-label="优化文案 ${s.index}">↻</button>`
              : ""
          }
          <span class="script-card-link">详情</span>
        </aside>
      </div>
    </article>
  `;
}

function openScriptDetail(s) {
  openEditor({
    title: `文案 ${s.index}`,
    value: scriptDetailMarkdown(s),
    readonly: true,
    markdown: true,
  });
  // 弹窗展示用 Markdown，复制按钮给纯文本字段格式
  if (editorContext) editorContext.rawText = scriptPlainText(s);
}

function renderResult(result, { skipPersist = false } = {}) {
  lastGenerateResult = result || null;
  lastAnalysisText = result.analysis || "";
  lastRawOutput = result.rawModelOutput || "";
  // 有结构化文案时，拆解区优先展示 analysis；若空则用 raw 前半
  if (!lastAnalysisText && lastRawOutput) {
    lastAnalysisText = lastRawOutput;
  }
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
      $("scripts").innerHTML = `<button type="button" class="preview-tile" id="raw-output-tile">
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
    const batchBar =
      failCount > 0
        ? `<div class="script-batch-bar">
        <label class="check script-batch-check"><input type="checkbox" id="chk-pick-all-fail" checked /> 全选未达标（${failCount}）</label>
        <button type="button" class="primary" id="btn-optimize-picked">优化所选未达标</button>
      </div>`
        : "";
    $("scripts").innerHTML = `${batchBar}<div class="script-list">${displayScripts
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
        .querySelectorAll(".script-row-pick")
        .forEach((el) => {
          el.checked = on;
        });
    });
    $("scripts").querySelectorAll(".script-row-pick").forEach((el) => {
      el.addEventListener("click", (ev) => ev.stopPropagation());
      el.addEventListener("change", () => syncPickAllFailCheckbox(minScore));
    });
    syncPickAllFailCheckbox(minScore);

    $("btn-optimize-picked")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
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

async function optimizeScripts(indices) {
  const unique = [...new Set(indices)]
    .filter((i) => Number.isInteger(i) && i >= 1 && i <= 5)
    .sort((a, b) => a - b);
  if (!unique.length) {
    setStatus("请先勾选未达标的文案", "error");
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

  const label = unique.length === 1 ? `文案 ${unique[0]}` : `文案 ${unique.join("、")}`;
  setStatus(`正在针对性优化 ${label}（共 ${unique.length} 条）并重新评分…`);

  const regenBtns = $("scripts")?.querySelectorAll(".script-row-regen, #btn-optimize-picked");
  regenBtns?.forEach((b) => {
    b.disabled = true;
  });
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
    renderResult(lastGenerateResult);

    const optResults = Array.isArray(res.result?.optimization?.results)
      ? res.result.optimization.results
      : [];
    const scoreBits = optResults.length
      ? optResults
          .map(
            (r) =>
              `${r.index}: ${r.before ?? "—"}→${r.after ?? "—"}%`
          )
          .join("，")
      : updated
          .filter((s) => Number.isInteger(s.viralScore))
          .map((s) => `${s.index}→${s.viralScore}%`)
          .join("，");
    const attempts = Number(res.result?.optimization?.attempts || 0);
    const keptPrevious = Number(res.result?.optimization?.keptPrevious || 0);
    let msg = `已优化 ${updated.length} 条`;
    if (scoreBits) msg += `：${scoreBits}`;
    if (attempts > 1) msg += `（自动尝试 ${attempts} 轮）`;
    if (keptPrevious > 0) msg += `；${keptPrevious} 条新稿未提分，已保留原版本`;
    if (res.result?.viralScoringOk === false) {
      msg += `（评分失败：${res.result.viralScoringError || "未知"}）`;
    }
    setStatus(msg, res.result?.viralScoringOk === false ? "error" : "ok");
    await persistNow();
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  } finally {
    regenBtns?.forEach((b) => {
      b.disabled = false;
    });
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

  const session = await loadPanelSession();
  const active = await getActiveTabInfo();
  const activeKey = normalizePageCacheKey(active?.url);
  const sessionKey = normalizePageCacheKey(session?.url);

  if (session) applyGlobalSession(session);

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
      const cached = await loadCachedPage(active.url);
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
        pageRead = false;
      }
    }
  } else if (activeKey) {
    const cached = await loadCachedPage(active.url);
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

async function extractCurrentPage({ autoAsr = true, forceRefresh = false } = {}) {
  let active = null;
  try {
    active = await getActiveTabInfo();
    if (forceRefresh && active?.url) {
      await removeCachedPage(active.url);
      const keepUrl = active.url;
      const keepPlatform = active.platform || "unknown";
      const keepKey = normalizePageCacheKey(active.url);
      resetPageWorkspace();
      lastUrl = keepUrl;
      lastPlatform = keepPlatform;
      if (keepKey) currentPageKey = keepKey;
      pageRead = false;
      setStatus("正在从当前页重新抓取（已忽略本地缓存）…");
    } else if (active?.url && normalizePageCacheKey(active.url) !== currentPageKey) {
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
  const payloadKey = normalizePageCacheKey(payload.url || lastUrl);
  if (payloadKey && payloadKey !== currentPageKey && lastUrl) {
    // 后台读到的是另一个页面：先保存当前工作区，再清空页面数据
    await persistNow();
    resetPageWorkspace();
    currentPageKey = payloadKey;
  }
  fillPage(payload);
  pageRead = true;
  const nextKey = normalizePageCacheKey(payload.url || lastUrl);
  if (nextKey) currentPageKey = nextKey;
  await persistNow();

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

  setStatus("正在分析并生成…");
  $("btn-generate").disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.GENERATE,
      payload: {
        page,
        niche,
        durationSec: dur.value,
        promptOverride: $("field-prompt-override").value,
        saveNiche: $("chk-save-niche").checked,
        saveDuration: $("chk-save-duration").checked,
        minViralScore: getMinViralScore(),
      },
    });
    if (!res?.ok) throw new Error(res?.error || "生成失败");
    lastDraftId = res.result.draftId;
    lastDraftConfirmed = false;
    updatePlaybookDraftCallout();
    if (res.result?.minViralScore != null && $("field-min-viral-score")) {
      $("field-min-viral-score").value = String(res.result.minViralScore);
    }
    renderResult(res.result);
    let doneMsg = `生成完成（时长 ${res.result.durationSec}s）`;
    if (res.result.scripts?.length) {
      if (res.result.viralScoringOk === false) {
        doneMsg += `；爆款评分失败：${res.result.viralScoringError || "请稍后重试"}`;
        setStatus(doneMsg, "error");
      } else if (res.result.viralScoringOk) {
        doneMsg += "；已为 5 条文案预测爆款概率";
        setStatus(doneMsg, "ok");
      } else {
        setStatus(doneMsg, "ok");
      }
    } else {
      setStatus(doneMsg, "ok");
    }
    await persistNow();
    maybePushCloudSync();
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  } finally {
    $("btn-generate").disabled = false;
  }
});

async function confirmPlaybookDraft() {
  if (!lastDraftId || lastDraftConfirmed) return;
  const btn = $("btn-confirm-playbook");
  if (btn) btn.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.CONFIRM_PLAYBOOK,
      payload: { draftId: lastDraftId },
    });
    if (!res?.ok) throw new Error(res?.error || "采纳失败");
    lastDraftConfirmed = true;
    updatePlaybookDraftCallout();
    setStatus("已采纳：本条拆解经验会参与同赛道后续生成", "ok");
    await persistNow();
    maybePushCloudSync();
  } catch (e) {
    if (btn) btn.disabled = false;
    setStatus(String(e?.message || e), "error");
  }
}

$("btn-confirm-playbook")?.addEventListener("click", () => {
  confirmPlaybookDraft();
});

bindEditor();
bindActiveTabWatcher();
loadDefaults();
