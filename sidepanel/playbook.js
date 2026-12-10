import {
  listEntries,
  confirmEntry,
  updateEntry,
  deleteEntry,
} from "../shared/playbook.js";
import { maybePushCloudSync } from "../shared/sync-push.js";

const draftsEl = document.getElementById("drafts");
const confirmedEl = document.getElementById("confirmed");
const filterEl = document.getElementById("filter-niche");

function matchNiche(entry, filter) {
  if (!filter) return true;
  return String(entry.niche || "").includes(filter);
}

function renderList(container, entries, mode) {
  container.innerHTML = "";
  if (!entries.length) {
    container.innerHTML = `<p class="playbook-empty">暂无${mode === "draft" ? "草稿" : "正式"}条目</p>`;
    return;
  }
  for (const e of entries) {
    const card = document.createElement("article");
    card.className = "playbook-card";
    card.dataset.id = e.id;
    card.innerHTML = `
      <div class="meta">${e.niche || "未分赛道"} · ${e.source?.platform || ""} · ${e.createdAt || ""}</div>
      <div class="meta">${e.source?.title || e.source?.url || ""}</div>
      <textarea data-field="analysisSummary">${e.analysisSummary || ""}</textarea>
      <div class="actions">
        ${mode === "draft" ? `<button type="button" data-act="confirm">采纳经验</button>` : ""}
        <button type="button" data-act="save">保存修改</button>
        <button type="button" data-act="delete">删除</button>
      </div>
    `;
    container.appendChild(card);
  }
}

async function refresh() {
  const filter = filterEl.value.trim();
  const all = await listEntries();
  const drafts = all.filter((e) => e.status === "draft" && matchNiche(e, filter));
  const confirmed = all.filter((e) => e.status === "confirmed" && matchNiche(e, filter));
  renderList(draftsEl, drafts, "draft");
  renderList(confirmedEl, confirmed, "confirmed");
}

async function onAction(ev) {
  const btn = ev.target.closest("button[data-act]");
  if (!btn) return;
  const card = btn.closest(".playbook-card");
  const id = card?.dataset.id;
  if (!id) return;
  const act = btn.dataset.act;
  try {
    if (act === "confirm") await confirmEntry(id);
    if (act === "save") {
      const summary = card.querySelector('textarea[data-field="analysisSummary"]').value;
      await updateEntry(id, { analysisSummary: summary });
    }
    if (act === "delete") await deleteEntry(id);
    await refresh();
    maybePushCloudSync();
  } catch (err) {
    alert(String(err?.message || err));
  }
}

draftsEl.addEventListener("click", onAction);
confirmedEl.addEventListener("click", onAction);
document.getElementById("btn-refresh").addEventListener("click", refresh);
filterEl.addEventListener("change", refresh);
refresh();
