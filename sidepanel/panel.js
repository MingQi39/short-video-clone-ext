import { getSettings, normalizeDurationSec } from "../shared/settings.js";
import { MSG } from "../shared/messages.js";
import { detectPlatform, emptyPageContent } from "../shared/platform.js";

const $ = (id) => document.getElementById(id);
const statusEl = $("status");
let lastDraftId = null;
let lastPlatform = "unknown";
let lastUrl = "";
let lastMediaUrl = "";

function setStatus(text, kind = "") {
  statusEl.textContent = text;
  statusEl.className = kind ? kind : "";
  statusEl.id = "status";
  if (kind) statusEl.classList.add(kind);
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
    hotComments: comments,
  });
}

function fillPage(page, { skipStatus = false } = {}) {
  lastPlatform = page.platform || "unknown";
  lastUrl = page.url || "";
  lastMediaUrl = page.mediaUrl || "";
  if ($("field-author")) $("field-author").value = page.author || "";
  $("field-title").value = page.title || "";
  $("field-description").value = page.description || "";
  $("field-script").value = page.scriptText || "";
  $("field-comments").value = (page.hotComments || []).join("\n");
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
    setStatus("已用 ASR 写入口播文案", "ok");
  } else {
    setStatus("已读取本页（含平台字幕/口播）", "ok");
  }
}

async function runAsr({ mediaUrl, force = false } = {}) {
  if (!force && $("field-script").value.trim()) return false;
  setStatus("正在语音转口播（ASR）…");
  $("btn-asr").disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.RUN_ASR,
      payload: { mediaUrl: mediaUrl || lastMediaUrl || "" },
    });
    if (!res?.ok) throw new Error(res?.error || "ASR 失败");
    $("field-script").value = res.result.text || "";
    if (res.result.mediaUrl) lastMediaUrl = res.result.mediaUrl;
    setStatus("ASR 完成，已写入口播文案", "ok");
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

function scriptCardHtml(s) {
  const body = [
    `字幕文案：${s.subtitleScript || ""}`,
    `反差钩子：${s.hook || ""}`,
    `悬念落点：${s.suspenseAt || ""}`,
    `情绪冲突：${s.emotionalConflictAt || ""}`,
    `结尾引导评论：${s.commentCta || ""}`,
    `抖音标题：${s.douyinTitle || ""}`,
    `抖音描述：${s.douyinDescription || ""}`,
    `抖音话题：${s.douyinTopics || ""}`,
  ].join("\n");

  return `
    <article class="card" data-index="${s.index}">
      <h3>文案 ${s.index}</h3>
      <pre>${escapeHtml(body)}</pre>
      <div class="row">
        <button type="button" data-copy="all">复制整条</button>
        <button type="button" data-copy="subtitleScript">复制字幕</button>
        <button type="button" data-copy="douyinTitle">复制标题</button>
        <button type="button" data-copy="douyinDescription">复制描述</button>
        <button type="button" data-copy="douyinTopics">复制话题</button>
      </div>
    </article>
  `;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function renderResult(result) {
  $("analysis").innerHTML = `<pre>${escapeHtml(result.analysis || result.rawModelOutput || "")}</pre>
    <div class="row"><button type="button" id="btn-copy-analysis">复制拆解</button>
    <button type="button" id="btn-copy-raw">复制原文输出</button></div>`;

  const scripts = result.scripts || [];
  if (!scripts.length) {
    $("scripts").innerHTML = `<div class="card"><pre>${escapeHtml(result.rawModelOutput || "无结构化文案，请复制原文输出")}</pre></div>`;
  } else {
    $("scripts").innerHTML = scripts.map(scriptCardHtml).join("");
  }

  $("btn-copy-analysis")?.addEventListener("click", () => copyText(result.analysis || ""));
  $("btn-copy-raw")?.addEventListener("click", () => copyText(result.rawModelOutput || ""));

  $("scripts").querySelectorAll("button[data-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const card = btn.closest(".card");
      const idx = Number(card.dataset.index);
      const s = scripts.find((x) => x.index === idx);
      if (!s) return;
      const key = btn.dataset.copy;
      const text =
        key === "all"
          ? [
              `字幕文案：${s.subtitleScript || ""}`,
              `反差钩子：${s.hook || ""}`,
              `悬念落点：${s.suspenseAt || ""}`,
              `情绪冲突：${s.emotionalConflictAt || ""}`,
              `结尾引导评论：${s.commentCta || ""}`,
              `抖音标题：${s.douyinTitle || ""}`,
              `抖音描述：${s.douyinDescription || ""}`,
              `抖音话题：${s.douyinTopics || ""}`,
            ].join("\n")
          : s[key] || "";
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
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url) {
      lastUrl = tab.url;
      lastPlatform = detectPlatform(new URL(tab.url).hostname);
    }
  } catch {
    /* ignore */
  }
}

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
    const settings = await getSettings();
    const needAsr =
      settings.asrAutoOnExtract !== false &&
      !String(res.payload.scriptText || "").trim() &&
      Boolean(res.payload.mediaUrl) &&
      Boolean(String(settings.asrApiKey || "").trim());
    if (needAsr) {
      await runAsr({ mediaUrl: res.payload.mediaUrl, force: true });
    }
  } catch (e) {
    setStatus(`${e.message || e}\n可粘贴原文到「字幕/文案」后继续生成`, "error");
  }
});

$("btn-asr").addEventListener("click", async () => {
  await runAsr({ force: true });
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
