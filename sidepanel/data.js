import { MSG } from "../shared/messages.js";
import { maybePushCloudSync } from "../shared/sync-push.js";
import {
  annotatePublished,
  confirmMeasured,
  formatCompletion,
  formatCount,
  formatFollower,
  listPublished,
  normalizePublishPlatform,
  removeMeasured,
} from "../shared/published.js";
import { tipsForWork } from "../shared/performance-advice.js";

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setStatus(text, kind) {
  const el = $("status");
  if (!el) return;
  el.textContent = text;
  el.className = kind || "";
}

function render(works) {
  const view = annotatePublished(works);
  const hint = $("avg-hint");
  hint.textContent = benchmarkHint(view);

  const list = $("data-list");
  if (!view.rows.length) {
    const empty = works.length
      ? "还没有读到数据。打开抖音作品数据页，或小红书笔记数据页后再读取。"
      : "还没有已发布的文案。在创作页生成后，点「这条已发布」。";
    list.innerHTML = `<p class="empty-hint">${empty}</p>`;
  } else {
    list.innerHTML = `<div class="data-list">${view.rows.map((row) => rowHtml(row, view)).join("")}</div>`;
    list.querySelectorAll("[data-confirm]").forEach((btn) => {
      btn.addEventListener("click", () => confirmRow(btn.dataset.confirm));
    });
    list.querySelectorAll("[data-remove]").forEach((btn) => {
      btn.addEventListener("click", () => removeRow(btn.dataset.remove));
    });
  }

  const note = $("pending-note");
  if (view.pendingCount > 0) {
    note.hidden = false;
    note.textContent = `另有 ${view.pendingCount} 条已发布，打开创作者中心后点读取就能补上。`;
  } else {
    note.hidden = true;
    note.textContent = "";
  }
}

function benchmarkHint(view) {
  const parts = [];
  const douyin = view.byPlatform?.douyin;
  const xhs = view.byPlatform?.xhs;
  if (douyin?.ready) {
    parts.push(
      `抖音完播 ${formatCompletion(douyin.avgCompletion)}，涨粉 ${formatFollower(douyin.avgFollower)}`
    );
  } else if (douyin?.sampleSize > 0) {
    parts.push(`抖音 ${douyin.sampleSize}/3 条`);
  }
  if (xhs?.ready) {
    const heat = xhs.avgHeat == null ? "" : `，热度 ${Math.round(xhs.avgHeat)}`;
    parts.push(`小红书涨粉 ${formatFollower(xhs.avgFollower)}${heat}`);
  } else if (xhs?.sampleSize > 0) {
    parts.push(`小红书 ${xhs.sampleSize}/3 条`);
  }
  return parts.join(" · ");
}

function metricChips(row) {
  const metrics = row.metrics || {};
  const source = String(metrics.trafficSource || "").trim();
  if (normalizePublishPlatform(row.platform) === "xhs") {
    const chips = [
      typeof metrics.exposure === "number" ? `曝光 ${formatCount(metrics.exposure)}` : "",
      typeof metrics.views === "number" ? `观看 ${formatCount(metrics.views)}` : "",
      typeof metrics.clickRate === "number" ? `点击 ${formatCompletion(metrics.clickRate)}` : "",
      typeof metrics.completionRate === "number" ? `完播 ${formatCompletion(metrics.completionRate)}` : "",
      typeof metrics.twoSecondBounce === "number"
        ? `2秒退出 ${formatCompletion(metrics.twoSecondBounce)}`
        : "",
      typeof metrics.collects === "number" ? `收藏 ${formatCount(metrics.collects)}` : "",
      typeof metrics.comments === "number" ? `评论 ${formatCount(metrics.comments)}` : "",
      typeof metrics.followerGain === "number" ? `涨粉 ${formatFollower(metrics.followerGain)}` : "",
    ].filter(Boolean);
    return { chips, source: source ? `来源 ${source}` : "" };
  }
  const chips = [
    typeof metrics.views === "number" ? `播放 ${formatCount(metrics.views)}` : "",
    typeof metrics.completionRate === "number" ? `完播 ${formatCompletion(metrics.completionRate)}` : "",
    typeof metrics.fiveSecondRate === "number"
      ? `5秒 ${formatCompletion(metrics.fiveSecondRate)}`
      : "",
    typeof metrics.twoSecondBounce === "number"
      ? `2秒跳出 ${formatCompletion(metrics.twoSecondBounce)}`
      : "",
    typeof metrics.followerGain === "number" ? `涨粉 ${formatFollower(metrics.followerGain)}` : "",
  ].filter(Boolean);
  return { chips, source: source ? `来源 ${source}` : "" };
}

function rowHtml(row, view) {
  const shown = metricChips(row);
  const platformLabel = normalizePublishPlatform(row.platform) === "xhs" ? "小红书" : "抖音";
  const unmatched = row.observed
    ? `<p class="data-source">未对上已发布文案，数据先记在这里</p>`
    : "";
  const action = row.observed
    ? ""
    : row.aboveAverage
    ? `<button type="button" class="primary" data-confirm="${escapeHtml(row.id)}">收进实测</button>`
    : row.collected
      ? `<span class="data-collected">已收入</span><button type="button" class="ghost" data-remove="${escapeHtml(row.id)}">移出</button>`
      : "";
  const tips = tipsForWork(row, view);
  const advice = tips.length
    ? `<div class="data-advice"><p class="data-advice-label">可以试试</p><ul>${tips
        .map((tip) => `<li>${escapeHtml(tip)}</li>`)
        .join("")}</ul></div>`
    : "";
  return `
    <article class="data-row ${row.aboveAverage ? "is-candidate" : ""} ${row.hasWeakMetric && !row.aboveAverage ? "is-weak" : ""}">
      <h3 class="data-title"><span class="data-platform">${platformLabel}</span>${escapeHtml(row.title)}</h3>
      <p class="data-metrics">
        ${shown.chips.map((chip) => `<span>${escapeHtml(chip)}</span>`).join("")}
      </p>
      ${shown.source ? `<p class="data-source">${escapeHtml(shown.source)}</p>` : ""}
      ${unmatched}
      ${advice}
      ${action ? `<div class="data-actions">${action}</div>` : ""}
    </article>
  `;
}

async function reload() {
  render(await listPublished());
}

async function confirmRow(id) {
  try {
    await confirmMeasured(id);
    maybePushCloudSync();
    await reload();
    setStatus("已收进实测，下次生成会优先参考", "ok");
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  }
}

async function removeRow(id) {
  try {
    await removeMeasured(id);
    maybePushCloudSync();
    await reload();
    setStatus("已移出实测", "ok");
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  }
}

$("btn-read")?.addEventListener("click", async () => {
  const btn = $("btn-read");
  btn.disabled = true;
  setStatus("正在读取创作者中心…");
  try {
    const res = await chrome.runtime.sendMessage({ type: MSG.READ_CREATOR_STATS });
    if (!res?.ok) throw new Error(res?.error || "读取失败");
    const { matched = 0, readCount = 0 } = res.result || {};
    await reload();
    const unmatched = Math.max(0, readCount - matched);
    const text = matched && unmatched
      ? `对上 ${matched} 条，另有 ${unmatched} 条已列在下面`
      : matched
        ? `对上 ${matched} 条`
        : `读到 ${readCount} 条，已列在下面`;
    setStatus(text, "ok");
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  } finally {
    btn.disabled = false;
  }
});

reload().catch((e) => setStatus(String(e?.message || e), "error"));
