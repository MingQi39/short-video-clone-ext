import {
  addOwnEntry,
  listEntries,
  updateEntry,
  deleteEntry,
  isOwnEntry,
  sortPlaybookEntriesByTime,
} from "../shared/playbook.js";
import { maybePushCloudSync } from "../shared/sync-push.js";
import { MSG } from "../shared/messages.js";

const ownEl = document.getElementById("own");
const confirmedEl = document.getElementById("confirmed");
const filterEl = document.getElementById("filter-niche");
const addDialog = document.getElementById("add-dialog");
const addForm = document.getElementById("add-form");
const addNiche = document.getElementById("add-niche");
const addTitle = document.getElementById("add-title");
const addNote = document.getElementById("add-note");
const addPreview = document.getElementById("add-preview");
const addPreviewSummary = document.getElementById("add-preview-summary");
const addPreviewPatterns = document.getElementById("add-preview-patterns");
const addError = document.getElementById("add-error");
const addSummarizeBtn = document.getElementById("btn-add-summarize");
const addSaveBtn = document.getElementById("btn-add-save");
const dialog = document.getElementById("editor-dialog");
const editorForm = document.getElementById("editor-form");
const editorBody = document.getElementById("editor-body");
const editorHeading = document.getElementById("editor-heading");

/** @type {Map<string, object>} */
const entryById = new Map();
let editorContext = null;
let pendingSummary = null;
let pendingNote = "";

function formatPlaybookTime(raw) {
  if (!raw) return "";
  const n = typeof raw === "number" ? raw : Date.parse(raw);
  if (!Number.isFinite(n)) return String(raw);
  return new Date(n).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatPlatform(platform) {
  const key = String(platform || "").toLowerCase();
  if (key === "douyin") return "抖音";
  if (key === "xhs") return "小红书";
  if (key === "mine") return "我的";
  return platform || "";
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function summarizePreview(text, emptyLabel = "未填写") {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return { text: emptyLabel, empty: true };
  return { text: t.length > 88 ? `${t.slice(0, 88)}…` : t, empty: false };
}

function matchNiche(entry, filter) {
  if (!filter) return true;
  return String(entry.niche || "").includes(filter);
}

function patternsToText(patterns) {
  return (Array.isArray(patterns) ? patterns : []).join("\n");
}

function renderList(container, entries, emptyText) {
  container.innerHTML = "";
  if (!entries.length) {
    container.innerHTML = `<p class="playbook-empty">${escapeHtml(emptyText)}</p>`;
    return;
  }
  for (const e of entries) {
    entryById.set(e.id, e);
    const card = document.createElement("article");
    card.className = "playbook-card";
    card.dataset.id = e.id;
    const timeLabel = formatPlaybookTime(e.createdAt || e.updatedAt);
    const platformLabel = formatPlatform(e.source?.platform);
    const sourceTitle = String(e.source?.title || e.source?.url || "").trim();
    const summaryPreview = summarizePreview(e.analysisSummary, "点击填写结论");
    const patternsPreview = summarizePreview(patternsToText(e.patterns), "点击填写套路");
    card.innerHTML = `
      <div class="playbook-card-head">
        <div class="playbook-card-meta">${escapeHtml(e.niche || "未分赛道")} · ${escapeHtml(platformLabel)}${timeLabel ? ` · ${escapeHtml(timeLabel)}` : ""}</div>
        ${sourceTitle ? `<div class="playbook-card-source">${escapeHtml(sourceTitle)}</div>` : ""}
      </div>
      <div class="preview-list playbook-preview-list">
        <button type="button" class="preview-tile" data-field="analysisSummary">
          <span class="preview-label">可复用结论</span>
          <span class="preview-text ${summaryPreview.empty ? "is-empty" : ""}">${escapeHtml(summaryPreview.text)}</span>
          <span class="preview-action">${summaryPreview.empty ? "填写" : "编辑"}</span>
        </button>
        <button type="button" class="preview-tile" data-field="patterns">
          <span class="preview-label">可复用套路</span>
          <span class="preview-text ${patternsPreview.empty ? "is-empty" : ""}">${escapeHtml(patternsPreview.text)}</span>
          <span class="preview-action">${patternsPreview.empty ? "填写" : "编辑"}</span>
        </button>
      </div>
      <div class="actions">
        <button type="button" class="ghost danger" data-act="delete">删除</button>
      </div>
    `;
    container.appendChild(card);
  }
}

function showAddError(message) {
  if (!addError) return;
  addError.hidden = !message;
  addError.textContent = message || "";
}

function clearPendingSummary() {
  pendingSummary = null;
  pendingNote = "";
  if (addPreview) addPreview.hidden = true;
  if (addPreviewPatterns) addPreviewPatterns.replaceChildren();
  if (addSaveBtn) {
    addSaveBtn.disabled = true;
    addSaveBtn.classList.remove("primary");
  }
  if (addSummarizeBtn) addSummarizeBtn.classList.add("primary");
}

function showPendingSummary(out, note) {
  pendingSummary = out;
  pendingNote = note;
  if (addPreview) addPreview.hidden = false;
  if (addPreviewSummary) addPreviewSummary.textContent = out.summary;
  if (addPreviewPatterns) {
    addPreviewPatterns.replaceChildren();
    for (const line of out.patterns || []) {
      const item = document.createElement("li");
      item.textContent = line;
      addPreviewPatterns.appendChild(item);
    }
  }
  if (addSaveBtn) {
    addSaveBtn.disabled = false;
    addSaveBtn.classList.add("primary");
  }
  if (addSummarizeBtn) addSummarizeBtn.classList.remove("primary");
}

function openAddDialog() {
  if (addNiche) addNiche.value = filterEl.value.trim();
  if (addTitle) addTitle.value = "";
  if (addNote) addNote.value = "";
  showAddError("");
  clearPendingSummary();
  if (typeof addDialog.showModal === "function") addDialog.showModal();
  else addDialog.setAttribute("open", "true");
  addNote?.focus();
}

async function summarizeCurrentNote() {
  const note = String(addNote?.value || "").trim();
  if (!note) {
    showAddError("先写一点你自己的做法");
    return;
  }
  if (addSummarizeBtn) {
    addSummarizeBtn.disabled = true;
    addSummarizeBtn.textContent = "正在总结…";
  }
  if (addSaveBtn) addSaveBtn.disabled = true;
  showAddError("");
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.SUMMARIZE_OWN_NOTE,
      payload: {
        niche: addNiche?.value || "",
        title: addTitle?.value || "",
        note,
      },
    });
    if (!res?.ok) throw new Error(res?.error || "总结失败");
    showPendingSummary(res.result, note);
  } catch (err) {
    showAddError(String(err?.message || err));
    if (pendingSummary && pendingNote === note && addSaveBtn) addSaveBtn.disabled = false;
  } finally {
    if (addSummarizeBtn) {
      addSummarizeBtn.disabled = false;
      addSummarizeBtn.textContent = "总结";
    }
  }
}

async function saveOwnEntry() {
  const note = String(addNote?.value || "").trim();
  if (!pendingSummary || note !== pendingNote) {
    showAddError("先总结成结论和套路，再加入");
    return false;
  }
  try {
    await addOwnEntry({
      niche: addNiche?.value || "",
      title: addTitle?.value || "",
      note,
      analysisSummary: pendingSummary.summary,
      patterns: pendingSummary.patterns,
    });
    showAddError("");
    await refresh();
    maybePushCloudSync();
    return true;
  } catch (err) {
    showAddError(String(err?.message || err));
    return false;
  }
}

async function refresh() {
  const filter = filterEl.value.trim();
  const all = await listEntries();
  entryById.clear();
  const visible = sortPlaybookEntriesByTime(
    all.filter((e) => e.status === "confirmed" && matchNiche(e, filter))
  );
  renderList(
    ownEl,
    visible.filter((e) => isOwnEntry(e)),
    "还没有自己的经验。点「添加我的」，写下来后会总结到这里。"
  );
  renderList(
    confirmedEl,
    visible.filter((e) => !isOwnEntry(e)),
    "暂无正式条目"
  );
}

function openEntryFieldEditor(entryId, field) {
  const entry = entryById.get(entryId);
  if (!entry) return;
  const isPatterns = field === "patterns";
  const title = isPatterns ? "可复用套路" : "可复用结论";
  const value = isPatterns ? patternsToText(entry.patterns) : String(entry.analysisSummary || "");
  const placeholder = isPatterns
    ? "适用条件：...\n钩子模板：...\n（每行一条）"
    : "一句话可复用结论，供同赛道后续生成参考";

  editorContext = { entryId, field };
  editorHeading.textContent = title;
  editorBody.value = value;
  editorBody.placeholder = placeholder;

  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "true");
  editorBody.focus();
  editorBody.setSelectionRange(editorBody.value.length, editorBody.value.length);
}

async function saveEditor() {
  if (!editorContext) return;
  const { entryId, field } = editorContext;
  const raw = editorBody.value;
  try {
    if (field === "analysisSummary") {
      await updateEntry(entryId, { analysisSummary: raw.trim() });
    } else if (field === "patterns") {
      const patterns = raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      await updateEntry(entryId, { patterns });
    }
    await refresh();
    maybePushCloudSync();
  } catch (err) {
    alert(String(err?.message || err));
  } finally {
    editorContext = null;
  }
}

async function copyEditorText() {
  const text = editorBody?.value || "";
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    /* ignore */
  }
}

async function onCardClick(ev) {
  const del = ev.target.closest('button[data-act="delete"]');
  if (del) {
    const card = del.closest(".playbook-card");
    const id = card?.dataset.id;
    if (!id) return;
    if (!confirm("确定删除这条经验？")) return;
    try {
      await deleteEntry(id);
      await refresh();
      maybePushCloudSync();
    } catch (err) {
      alert(String(err?.message || err));
    }
    return;
  }

  const tile = ev.target.closest(".preview-tile[data-field]");
  if (!tile) return;
  const card = tile.closest(".playbook-card");
  const id = card?.dataset.id;
  const field = tile.dataset.field;
  if (id && field) openEntryFieldEditor(id, field);
}

editorForm?.addEventListener("submit", (ev) => {
  const submitter = ev.submitter;
  if (submitter?.value === "save") {
    ev.preventDefault();
    saveEditor().then(() => {
      if (dialog.open) dialog.close();
    });
  } else {
    editorContext = null;
  }
});

document.getElementById("btn-editor-copy")?.addEventListener("click", () => {
  copyEditorText();
});

ownEl.addEventListener("click", onCardClick);
confirmedEl.addEventListener("click", onCardClick);
document.getElementById("btn-add").addEventListener("click", openAddDialog);
addNote?.addEventListener("input", () => {
  if (pendingSummary) clearPendingSummary();
});
addSummarizeBtn?.addEventListener("click", () => {
  summarizeCurrentNote();
});
addForm?.addEventListener("submit", (ev) => {
  const submitter = ev.submitter;
  if (submitter?.value !== "save") return;
  ev.preventDefault();
  saveOwnEntry().then((ok) => {
    if (ok && addDialog.open) addDialog.close();
  });
});
document.getElementById("btn-refresh").addEventListener("click", refresh);
filterEl.addEventListener("change", refresh);
filterEl.addEventListener("input", refresh);
refresh();