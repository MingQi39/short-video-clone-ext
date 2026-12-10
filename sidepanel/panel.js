import { getSettings, normalizeDurationSec } from "../shared/settings.js";
import { MSG } from "../shared/messages.js";
import { detectPlatform, emptyPageContent } from "../shared/platform.js";

const $ = (id) => document.getElementById(id);
const statusEl = $("status");
let lastDraftId = null;
let lastPlatform = "unknown";
let lastUrl = "";
let lastMediaUrl = "";
let lastMediaFormat = "";
let lastMediaCandidates = [];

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

function setStatus(text, kind = "") {
  statusEl.textContent = text;
  statusEl.className = kind ? kind : "";
  statusEl.id = "status";
  if (kind) statusEl.classList.add(kind);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** 口播长句按标点换行，方便扫读 */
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

function renderCommentsPreview(list) {
  const box = $("comments-preview");
  if (!box) return;
  const items = (list || []).map((s) => String(s || "").trim()).filter(Boolean);
  if (!items.length) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.hidden = false;
  box.innerHTML = `<ul class="comment-list">${items
    .map((t, i) => `<li data-i="${i + 1}">${escapeHtml(t)}</li>`)
    .join("")}</ul>`;
}

function proseHtml(text) {
  const raw = String(text || "").trim();
  if (!raw) return `<p class="empty-hint">（空）</p>`;
  return raw
    .split(/\n{2,}|\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p)}</p>`)
    .join("");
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
  if ($("field-author")) $("field-author").value = page.author || "";
  $("field-title").value = page.title || "";
  $("field-description").value = page.description || "";
  $("field-script").value = formatScriptForDisplay(page.scriptText || "");
  const comments = page.hotComments || [];
  $("field-comments").value = formatCommentsForDisplay(comments);
  renderCommentsPreview(comments);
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
    setStatus(
      page.asrCached ? "已读取本页（复用此前 ASR 口播，未重复调用）" : "已用 ASR 写入口播文案",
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
    setStatus(
      res.result.cached ? "本作品已转写过，已复用结果（未重复调用 ASR）" : "ASR 完成，已写入口播文案",
      "ok"
    );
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

function scriptCardHtml(s) {
  const fields = SCRIPT_FIELDS.map(
    ([key, label]) => `
      <div class="field-item">
        <div class="field-item-top">
          <dt>${escapeHtml(label)}</dt>
          <button type="button" class="ghost" data-copy="${key}">复制</button>
        </div>
        <dd>${escapeHtml(s[key] || "")}</dd>
      </div>`
  ).join("");

  return `
    <article class="script-card" data-index="${s.index}">
      <div class="script-card-head">
        <h3>文案 ${s.index}</h3>
        <button type="button" class="ghost" data-copy="all">复制整条</button>
      </div>
      <dl class="field-list">${fields}</dl>
    </article>
  `;
}

function renderResult(result) {
  const analysisText = result.analysis || result.rawModelOutput || "";
  $("analysis").innerHTML = `
    <div class="prose">${proseHtml(analysisText)}</div>
    <div class="actions-row" style="margin-top:10px">
      <button type="button" class="ghost" id="btn-copy-analysis">复制拆解</button>
      <button type="button" class="ghost" id="btn-copy-raw">复制原文输出</button>
    </div>`;

  const scripts = result.scripts || [];
  if (!scripts.length) {
    $("scripts").innerHTML = `<div class="script-card"><div class="prose">${proseHtml(
      result.rawModelOutput || "无结构化文案，请复制原文输出"
    )}</div></div>`;
  } else {
    $("scripts").innerHTML = scripts.map(scriptCardHtml).join("");
  }

  $("btn-copy-analysis")?.addEventListener("click", () => copyText(analysisText));
  $("btn-copy-raw")?.addEventListener("click", () => copyText(result.rawModelOutput || ""));

  $("scripts").querySelectorAll("button[data-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const card = btn.closest(".script-card");
      const idx = Number(card.dataset.index);
      const s = scripts.find((x) => x.index === idx);
      if (!s) return;
      const key = btn.dataset.copy;
      const text = key === "all" ? scriptPlainText(s) : s[key] || "";
      await copyText(text);
      setStatus("已复制", "ok");
    });
  });
}

async function loadDefaults() {
  const s = await getSettings();
  $("field-niche").value = s.defaultNiche || "";
  $("field-duration").value = s.defaultDurationSec || 30;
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
}

$("field-comments")?.addEventListener("input", () => {
  const list = $("field-comments").value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  renderCommentsPreview(list);
});

$("duration-presets").addEventListener("click", (ev) => {
  const btn = ev.target.closest("button[data-sec]");
  if (!btn) return;
  $("field-duration").value = btn.dataset.sec;
});

$("btn-extract").addEventListener("click", async () => {
  setStatus("正在读取本页…");
  try {
    const res = await chrome.runtime.sendMessage({ type: MSG.GET_TAB_EXTRACT });
    if (!res?.ok) throw new Error(res?.error || "读取失败");
    fillPage(res.payload);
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
      },
    });
    if (!res?.ok) throw new Error(res?.error || "生成失败");
    lastDraftId = res.result.draftId;
    $("btn-confirm-playbook").disabled = !lastDraftId;
    renderResult(res.result);
    setStatus(`生成完成（草稿已写入经验库，时长 ${res.result.durationSec}s）`, "ok");
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  } finally {
    $("btn-generate").disabled = false;
  }
});

$("btn-confirm-playbook").addEventListener("click", async () => {
  if (!lastDraftId) return;
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.CONFIRM_PLAYBOOK,
      payload: { draftId: lastDraftId },
    });
    if (!res?.ok) throw new Error(res?.error || "确认失败");
    setStatus("已确认沉淀到正式经验库", "ok");
    $("btn-confirm-playbook").disabled = true;
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  }
});

loadDefaults();
