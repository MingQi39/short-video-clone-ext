import { escapeHtml, renderMarkdownLite } from "../shared/markdown-lite.js";
import { MSG } from "../shared/messages.js";
import { maybePushCloudSync } from "../shared/sync-push.js";
import { describeOptimizeResult } from "../shared/optimize-best.js";
import { normalizeOptimizeScript } from "../shared/optimize-run.js";
import {
  favoritePlatformLabel,
  favoriteSummary,
  favoriteTitle,
  formatFavoriteTime,
  listFavorites,
  removeFavorite,
  scriptFingerprint,
  updateFavoriteScript,
} from "../shared/favorites.js";
import {
  isTitleMarked,
  listPublished,
  markPublished,
  snapshotFromScript,
} from "../shared/published.js";
import { scriptDetailMarkdown, scriptPlainText } from "../shared/script-text.js";

const $ = (id) => document.getElementById(id);

let favorites = [];
let publishedWorks = [];
let currentId = "";
let reviseBusy = false;

function setStatus(text, kind) {
  const el = $("status");
  if (!el) return;
  el.textContent = text;
  el.className = kind || "";
}

function currentItem() {
  return favorites.find((item) => item.id === currentId) || null;
}

function rowHtml(item) {
  const title = favoriteTitle(item);
  const summary = favoriteSummary(item);
  const platform = favoritePlatformLabel(item.platform);
  const score = Number.isInteger(item.script?.viralScore) ? `${item.script.viralScore}%` : "";
  const meta = [item.niche, platform, score, formatFavoriteTime(item.savedAt)].filter(Boolean).join(" · ");
  const source = String(item.sourceTitle || "").trim();
  const marked = isTitleMarked(publishedWorks, item.script?.douyinTitle);
  const showSource = source && source !== title;
  const showSummary = summary && summary !== title;
  return `
    <article class="data-row fav-row">
      <button type="button" class="fav-open" data-open="${escapeHtml(item.id)}">
        <h3 class="data-title">${escapeHtml(title)}</h3>
        ${meta ? `<p class="fav-meta">${escapeHtml(meta)}</p>` : ""}
        ${showSource ? `<p class="fav-source">改自 ${escapeHtml(source)}</p>` : ""}
        ${showSummary ? `<p class="fav-summary">${escapeHtml(summary)}</p>` : ""}
      </button>
      <div class="fav-actions">
        <button type="button" class="ghost" data-remove="${escapeHtml(item.id)}">取消收藏</button>
        <button type="button" class="fav-publish ${marked ? "is-marked" : "primary"}" data-publish="${escapeHtml(item.id)}">
          ${marked ? "已标记发布" : "这条已发布"}
        </button>
      </div>
    </article>
  `;
}

function render() {
  const count = $("fav-count");
  if (count) count.textContent = favorites.length ? `共 ${favorites.length} 条` : "";
  const list = $("fav-list");
  if (!favorites.length) {
    list.innerHTML = `<p class="empty-hint">还没有收藏。生成后，在觉得好的文案上点「收藏」。</p>`;
    return;
  }
  list.innerHTML = `<div class="data-list">${favorites.map((item) => rowHtml(item)).join("")}</div>`;
  list.querySelectorAll("[data-open]").forEach((btn) => {
    btn.addEventListener("click", () => openFavorite(btn.dataset.open));
  });
  list.querySelectorAll("[data-remove]").forEach((btn) => {
    btn.addEventListener("click", () => dropFavorite(btn.dataset.remove));
  });
  list.querySelectorAll("[data-publish]").forEach((btn) => {
    btn.addEventListener("click", () => publishFavorite(btn.dataset.publish));
  });
}

function syncDialog() {
  const item = currentItem();
  const publish = $("btn-fav-publish");
  if (!item || !publish) return;
  const marked = isTitleMarked(publishedWorks, item.script?.douyinTitle);
  publish.textContent = marked ? "已标记发布" : "这条已发布";
  publish.classList.toggle("is-marked", marked);
  publish.classList.toggle("primary", !marked);
}

function bindCover(button, prompt, label) {
  const text = String(prompt || "").trim();
  button.hidden = !text;
  button.onclick = async () => {
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setStatus(`已复制${label}提示词，可直接贴到即梦、可灵或豆包`, "ok");
  };
}

function setReviseStatus(text, kind) {
  const el = $("fav-revise-status");
  if (!el) return;
  el.textContent = text || "";
  el.className = kind ? `hint is-${kind}` : "hint";
}

function openFavorite(id) {
  const item = favorites.find((row) => row.id === id);
  if (!item) return;
  if (reviseBusy && currentId && currentId !== id) {
    setStatus("正在改写这一条，先等它打完分", "error");
    return;
  }
  if (id !== currentId && !reviseBusy) {
    const note = $("fav-note");
    if (note) note.value = "";
    setReviseStatus("");
  }
  currentId = id;
  $("fav-heading").textContent = favoriteTitle(item);
  $("fav-view").innerHTML = renderMarkdownLite(
    scriptDetailMarkdown(item.script, { omitEmpty: true })
  );
  bindCover($("btn-fav-cover"), item.script?.coverPrompt, "竖版");
  bindCover($("btn-fav-cover-wide"), item.script?.coverPromptWide, "横版");
  syncDialog();
  const dialog = $("fav-dialog");
  const scroller = dialog?.querySelector(".sheet-body");
  if (scroller) scroller.scrollTop = 0;
  if (typeof dialog.showModal === "function" && !dialog.open) dialog.showModal();
  if (scroller) {
    scroller.scrollTop = 0;
    requestAnimationFrame(() => {
      scroller.scrollTop = 0;
    });
  }
}

async function reload() {
  favorites = await listFavorites();
  publishedWorks = await listPublished();
  render();
  if (currentId && !currentItem()) {
    currentId = "";
    $("fav-dialog")?.close();
  } else {
    syncDialog();
  }
}

async function dropFavorite(id) {
  try {
    await removeFavorite(id);
    if (currentId === id) {
      currentId = "";
      $("fav-dialog")?.close();
    }
    maybePushCloudSync();
    await reload();
    setStatus("已取消收藏", "ok");
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  }
}

async function publishFavorite(id) {
  const item = favorites.find((row) => row.id === id);
  if (!item) return;
  try {
    const snapshot = snapshotFromScript(item.script, {
      niche: item.niche,
      platform: item.platform,
    });
    const { updated } = await markPublished(snapshot);
    publishedWorks = await listPublished();
    render();
    syncDialog();
    maybePushCloudSync();
    const where = snapshot.platform === "xhs" ? "小红书" : "抖音";
    setStatus(
      updated
        ? `已更新这条${where}文案。发出去时请沿用这个标题`
        : `已记下这条${where}文案。发出去时请沿用这个标题，之后到「数据」页读取`,
      "ok"
    );
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  }
}

$("btn-fav-copy")?.addEventListener("click", async () => {
  const item = currentItem();
  if (!item) return;
  await navigator.clipboard.writeText(scriptPlainText(item.script));
  setStatus("已复制全文", "ok");
});

$("btn-fav-remove")?.addEventListener("click", () => {
  if (currentId) dropFavorite(currentId);
});

$("btn-fav-publish")?.addEventListener("click", () => {
  if (currentId) publishFavorite(currentId);
});

$("btn-fav-revise")?.addEventListener("click", () => {
  reviseCurrentFavorite();
});

chrome.runtime?.onMessage?.addListener((msg) => {
  if (msg?.type === MSG.OPTIMIZE_STATUS && msg.text && reviseBusy) {
    setReviseStatus(msg.text, "busy");
  }
});

async function reviseCurrentFavorite() {
  const item = currentItem();
  if (!item || reviseBusy) return;
  const note = $("fav-note")?.value || "";
  const script = normalizeOptimizeScript(item.script);
  const button = $("btn-fav-revise");
  const noteEl = $("fav-note");
  reviseBusy = true;
  if (button) button.disabled = true;
  if (noteEl) noteEl.disabled = true;
  if (button) button.textContent = "正在改写并打分…";
  setReviseStatus("第 1/2 轮：按扣分原因重写…", "busy");
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.REGENERATE_SCRIPTS,
      payload: {
        page: { platform: item.platform || "" },
        niche: item.niche,
        indices: [script.index],
        scripts: [script],
        optimizeNote: note,
      },
    });
    if (!res?.ok) throw new Error(res?.error || "改写失败");
    const updated = res.result?.scripts?.[0];
    if (!updated) throw new Error("未返回优化结果");
    const same = scriptFingerprint(updated) === scriptFingerprint(item.script);
    if (res.result?.viralScoringOk === false && same) {
      throw new Error(res.result.viralScoringError || "重新评分失败");
    }
    const row = res.result?.optimization?.results?.[0];
    let message = row ? describeOptimizeResult(row).text.replace("卡片仍是原文", "这条仍是原文") : "已改写";
    const attempts = Number(res.result?.optimization?.attempts || 0);
    if (attempts > 1) message += `（试了 ${attempts} 轮，留下分数最高的）`;
    if (!same) {
      await updateFavoriteScript(item.id, updated);
      maybePushCloudSync();
      const keepNote = noteEl?.value || "";
      await reload();
      openFavorite(item.id);
      if ($("fav-note")) $("fav-note").value = keepNote;
    }
    setReviseStatus(message, same ? "warn" : "ok");
    setStatus(message, "ok");
  } catch (e) {
    const text = String(e?.message || e);
    setReviseStatus(text, "error");
    setStatus(text, "error");
  } finally {
    reviseBusy = false;
    if (button) {
      button.disabled = false;
      button.textContent = "按要求改写并打分";
    }
    if (noteEl) noteEl.disabled = false;
  }
}

$("fav-dialog")?.addEventListener("close", () => {
  currentId = "";
});

reload().catch((e) => setStatus(String(e?.message || e), "error"));
