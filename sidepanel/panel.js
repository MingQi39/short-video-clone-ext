import { getSettings, normalizeDurationSec, normalizeMinViralScore } from "../shared/settings.js";
import { MSG } from "../shared/messages.js";
import { detectPlatform, emptyPageContent } from "../shared/platform.js";
import { loadPanelSession, savePanelSession } from "../shared/panel-session.js";
import { renderMarkdownLite } from "../shared/markdown-lite.js";
import { autoSyncIfLoggedIn } from "../shared/auth.js";
import { maybePushCloudSync } from "../shared/sync-push.js";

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
/** 用户在本页手动改过目标时长后才恢复会话里的时长，避免覆盖设置页默认 */
let durationUserSet = false;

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
    promptOverride: $("field-prompt-override")?.value || "",
    platform: lastPlatform,
    url: lastUrl,
    mediaUrl: lastMediaUrl,
    mediaFormat: lastMediaFormat,
    mediaCandidates: lastMediaCandidates,
    draftId: lastDraftId,
    draftConfirmed: lastDraftConfirmed,
    analysisText: lastAnalysisText,
    rawOutput: lastRawOutput,
    generateResult: lastGenerateResult,
    minViralScore: $("field-min-viral-score")?.value ?? "",
    statusText: statusEl?.textContent || "",
    statusKind: statusEl?.classList.contains("error")
      ? "error"
      : statusEl?.classList.contains("ok")
        ? "ok"
        : "",
  };
}

function schedulePersist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    savePanelSession(collectSessionSnapshot()).catch(() => {});
  }, 120);
}

function persistNow() {
  clearTimeout(persistTimer);
  return savePanelSession(collectSessionSnapshot()).catch(() => {});
}

function applySession(session) {
  if (!session) return false;
  durationUserSet = Boolean(session.durationUserSet);
  if (session.niche != null) $("field-niche").value = session.niche;
  if (session.minViralScore != null && $("field-min-viral-score")) {
    $("field-min-viral-score").value = session.minViralScore;
  }
  if ($("chk-save-niche")) $("chk-save-niche").checked = Boolean(session.saveNiche);
  if ($("chk-save-duration")) $("chk-save-duration").checked = Boolean(session.saveDuration);

  lastPlatform = session.platform || lastPlatform;
  lastUrl = session.url || lastUrl;
  lastMediaUrl = session.mediaUrl || "";
  lastMediaFormat = session.mediaFormat || "";
  lastMediaCandidates = Array.isArray(session.mediaCandidates) ? session.mediaCandidates : [];
  lastDraftId = session.draftId || null;
  lastDraftConfirmed = Boolean(session.draftConfirmed);
  updatePlaybookDraftCallout();

  $("field-author").value = session.author || "";
  $("field-title").value = session.title || "";
  $("field-description").value = session.description || "";
  $("field-script").value = session.scriptText || "";
  $("field-comments").value = session.comments || "";
  $("field-prompt-override").value = session.promptOverride || "";
  refreshAllPreviews();

  if (session.generateResult) {
    lastGenerateResult = session.generateResult;
    renderResult(session.generateResult, { skipPersist: true });
  } else if (session.analysisText || session.rawOutput) {
    lastAnalysisText = session.analysisText || "";
    lastRawOutput = session.rawOutput || "";
    renderResult(
      {
        analysis: lastAnalysisText,
        rawModelOutput: lastRawOutput,
        scripts: [],
      },
      { skipPersist: true }
    );
  }

  if (session.statusText) {
    statusEl.textContent = session.statusText;
    statusEl.className = session.statusKind || "";
    statusEl.id = "status";
    if (session.statusKind) statusEl.classList.add(session.statusKind);
  }
  return true;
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

function formatCommentsForDisplay(list) {
  return (list || [])
    .map((s) => String(s || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function summarizeText(text, emptyLabel = "未填写") {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return { text: emptyLabel, empty: true };
  return { text: t, empty: false };
}

function syncPreview(fieldKey, value, emptyLabel) {
  const el = $(`preview-${fieldKey}`);
  if (!el) return;
  const { text, empty } = summarizeText(value, emptyLabel);
  el.textContent = text;
  el.classList.toggle("is-empty", empty);
}

function refreshAllPreviews() {
  const author = $("field-author")?.value || "";
  $("preview-author").textContent = author || "—";
  syncPreview("title", $("field-title").value, "未填写");
  syncPreview("description", $("field-description").value, "未填写");
  syncPreview("script", $("field-script").value, "未填写 · 可语音转口播");
  const comments = $("field-comments").value.trim();
  const commentCount = comments ? comments.split(/\n+/).filter(Boolean).length : 0;
  syncPreview(
    "comments",
    comments ? `${commentCount} 条热评 · ${comments}` : "",
    "未填写"
  );
  syncPreview("prompt-override", $("field-prompt-override").value, "未使用");
}

function openEditor({
  title,
  value,
  placeholder = "",
  readonly = false,
  markdown = false,
  onSave = null,
}) {
  const dialog = $("editor-dialog");
  const body = $("editor-body");
  const view = $("editor-view");
  const saveBtn = $("btn-editor-save");
  const raw = value || "";
  $("editor-heading").textContent = title;
  editorContext = { onSave, readonly, markdown, rawText: raw };

  const useMarkdownView = Boolean(readonly && markdown);
  if (useMarkdownView) {
    body.hidden = true;
    view.hidden = false;
    view.innerHTML = renderMarkdownLite(raw);
    saveBtn.hidden = true;
  } else {
    view.hidden = true;
    view.innerHTML = "";
    body.hidden = false;
    body.value = raw;
    body.placeholder = placeholder;
    body.readOnly = Boolean(readonly);
    saveBtn.hidden = Boolean(readonly);
    saveBtn.textContent = readonly ? "关闭" : "完成";
  }

  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "true");

  if (!useMarkdownView) {
    body.focus();
    body.setSelectionRange(body.value.length, body.value.length);
  } else {
    view.focus();
  }
}

function closeEditor() {
  const dialog = $("editor-dialog");
  if (dialog.open) dialog.close();
  editorContext = null;
}

function bindEditor() {
  const dialog = $("editor-dialog");
  const form = $("editor-form");
  $("btn-editor-copy").addEventListener("click", async () => {
    const text = editorContext?.rawText ?? $("editor-body").value ?? "";
    await copyText(text);
    setStatus("已复制全文", "ok");
  });
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const submitter = ev.submitter;
    const action = submitter?.value || "save";
    if (action === "save" && editorContext?.onSave && !editorContext.readonly) {
      editorContext.onSave($("editor-body").value);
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
  openEditor({
    title: tile.dataset.label || fieldKey,
    value: input.value,
    placeholder: tile.dataset.placeholder || "",
    readonly: false,
    onSave: (next) => {
      input.value =
        fieldKey === "script" ? formatScriptForDisplay(next) : String(next || "");
      refreshAllPreviews();
      schedulePersist();
    },
  });
}

function readPageFromForm() {
  const comments = $("field-comments").value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  return emptyPageContent({
    platform: lastPlatform,
    url: lastUrl,
    title: $("field-title").value.trim(),
    description: $("field-description").value.trim(),
    scriptText: $("field-script").value.trim(),
    mediaUrl: lastMediaUrl,
    mediaFormat: lastMediaFormat,
    mediaCandidates: lastMediaCandidates,
    hotComments: comments,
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
  $("field-comments").value = formatCommentsForDisplay(page.hotComments || []);
  refreshAllPreviews();
  schedulePersist();
  if (skipStatus) return;
  if (!page.scriptText) {
    setStatus(
      page.mediaUrl
        ? "已读作品文案，但无平台字幕。可点「语音转口播」，或手动粘贴口播。"
        : "已读作品文案。未找到字幕轨与音视频地址；请粘贴口播，或刷新页面后重试。",
      "error"
    );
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

function scriptRowHtml(s, minScore) {
  const summary = summarizeText(scriptSummaryLine(s), "暂无摘要，点开查看原文");
  const hasScore = Number.isInteger(s.viralScore);
  const fail = hasScore && s.viralScore < minScore;
  const scoreText = hasScore ? `${s.viralScore}%` : s.viralScorePending ? "评分中…" : "";
  const reasonRaw = String(s.viralReason || "").trim();
  const reason = reasonRaw ? summarizeText(reasonRaw, "").text : "";

  return `
    <div class="script-row" data-index="${s.index}" role="button" tabindex="0">
      <span class="script-row-idx">${s.index}</span>
      <span class="script-row-main">
        <span class="script-row-title-row">
          <span class="script-row-title">文案 ${s.index}</span>
          ${scoreText ? `<span class="script-row-score ${fail ? "is-fail" : ""}">${escapeHtml(scoreText)}</span>` : ""}
        </span>
        <span class="script-row-text ${summary.empty ? "is-empty" : ""}">${escapeHtml(summary.text)}</span>
        ${reason ? `<span class="script-row-reason">${escapeHtml(reason)}</span>` : ""}
      </span>
      <span class="script-row-actions">
        ${
          fail
            ? `<button type="button" class="script-row-regen" data-index="${s.index}" title="未达 ${minScore} 分，重新生成" aria-label="重新生成文案 ${s.index}">↻</button>`
            : ""
        }
        <span class="script-row-action">详情</span>
      </span>
    </div>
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
  }

  const scripts = result.scripts || [];
  if (!scripts.length) {
    $("scripts").innerHTML = `<button type="button" class="preview-tile" id="raw-output-tile">
      <span class="preview-label">原文输出</span>
      <span class="preview-text ${lastRawOutput ? "" : "is-empty"}">${escapeHtml(
        summarizeText(lastRawOutput || "无结构化文案", "无结构化文案").text
      )}</span>
      <span class="preview-action">查看</span>
    </button>`;
    $("raw-output-tile")?.addEventListener("click", () => {
      openEditor({
        title: "原文输出",
        value: lastRawOutput || "无结构化文案",
        readonly: true,
        markdown: true,
      });
    });
  } else {
    const minScore = getMinViralScore();
    $("scripts").innerHTML = `<div class="script-list">${scripts.map((s) => scriptRowHtml(s, minScore)).join("")}</div>
      <div class="actions-row" style="margin-top:8px">
        <button type="button" class="ghost" id="btn-copy-all-scripts">复制全部文案</button>
        <button type="button" class="ghost" id="btn-view-raw-scripts">查看模型原文</button>
      </div>`;

    $("scripts").querySelectorAll(".script-row").forEach((row) => {
      const openRow = (ev) => {
        if (ev.target.closest(".script-row-regen")) return;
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
        if (idx) regenerateScript(idx);
      });
    });

    $("btn-copy-all-scripts")?.addEventListener("click", async () => {
      const text = scripts.map((s) => `## 文案${s.index}\n${scriptPlainText(s)}`).join("\n\n");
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

async function regenerateScript(index) {
  const scripts = lastGenerateResult?.scripts || [];
  const s = scripts.find((x) => x.index === index);
  if (!s) return;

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

  setStatus(`正在重写文案 ${index} 并重新评分…`);
  const regenBtns = $("scripts")?.querySelectorAll(".script-row-regen");
  regenBtns?.forEach((b) => {
    b.disabled = true;
  });
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.REGENERATE_SCRIPT,
      payload: {
        page: readPageFromForm(),
        niche,
        durationSec: dur.value,
        index,
        script: s,
        previousScore: s.viralScore,
        previousReason: s.viralReason,
        minViralScore: getMinViralScore(),
      },
    });
    if (!res?.ok) throw new Error(res?.error || "重写失败");
    const next = res.result?.script;
    if (!next) throw new Error("未返回文案");

    lastGenerateResult = {
      ...lastGenerateResult,
      scripts: scripts.map((x) => (x.index === index ? next : x)),
      minViralScore: res.result?.minViralScore ?? getMinViralScore(),
    };
    renderResult(lastGenerateResult);
    let msg = `文案 ${index} 已重写`;
    if (Number.isInteger(next.viralScore)) msg += `，爆款概率 ${next.viralScore}%`;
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
  const restored = applySession(session);

  if (!restored || !$("field-niche").value) {
    $("field-niche").value = session?.niche || s.defaultNiche || "";
  }
  if (durationUserSet && session?.durationSec != null && String(session.durationSec) !== "") {
    $("field-duration").value = session.durationSec;
  } else {
    $("field-duration").value = String(s.defaultDurationSec ?? 30);
    durationUserSet = false;
  }
  if ($("field-min-viral-score") && !String($("field-min-viral-score").value || "").trim()) {
    $("field-min-viral-score").value = String(s.minViralScore ?? 60);
  }
  refreshAllPreviews();

  if (!restored) {
    if (!s.defaultNiche) setStatus("请先填写赛道（或去设置页设默认）");
    try {
      const queries = [
        { active: true, lastFocusedWindow: true },
        { active: true, currentWindow: true },
      ];
      for (const q of queries) {
        const [tab] = await chrome.tabs.query(q);
        if (tab?.url && !tab.url.startsWith("chrome-extension://")) {
          lastUrl = tab.url;
          lastPlatform = detectPlatform(new URL(tab.url).hostname);
          break;
        }
      }
    } catch {
      /* ignore */
    }
  } else if (!statusEl.textContent || statusEl.textContent === "就绪") {
    setStatus("已恢复上次工作区内容", "ok");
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
  schedulePersist();
  if (lastGenerateResult?.scripts?.length) {
    renderResult(lastGenerateResult, { skipPersist: true });
  }
}

["field-min-viral-score"].forEach((id) => {
  $(id)?.addEventListener("change", onMinViralScoreChanged);
  $(id)?.addEventListener("input", onMinViralScoreChanged);
});

window.addEventListener("pagehide", () => {
  persistNow();
});

$("btn-extract").addEventListener("click", async () => {
  setStatus("正在读取本页…");
  try {
    const res = await chrome.runtime.sendMessage({ type: MSG.GET_TAB_EXTRACT });
    if (!res?.ok) throw new Error(res?.error || "读取失败");
    fillPage(res.payload);
    await persistNow();
    if (res.payload.asrCached || String(res.payload.scriptText || "").trim()) {
      return;
    }
    const settings = await getSettings();
    const needAsr =
      settings.asrAutoOnExtract !== false &&
      Boolean(res.payload.mediaUrl) &&
      Boolean(String(settings.asrApiKey || "").trim());
    if (needAsr) {
      await runAsr({ mediaUrl: res.payload.mediaUrl, force: false });
    }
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
  const page = readPageFromForm();
  if (!page.scriptText && !page.title && !page.description) {
    setStatus("请先读取本页或粘贴文案", "error");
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
loadDefaults();
