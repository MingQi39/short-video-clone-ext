import {
  dropFavoriteFromPayload,
  favoritePlatformLabel,
  favoriteSummary,
  favoriteTitle,
  formatFavoriteTime,
} from "./vendor/favorites.js";
import {
  annotatePublished,
  formatCompletion,
  formatCount,
  formatFollower,
  isTitleMarked,
  normalizePublishPlatform,
} from "./vendor/published.js";
import { tipsForWork } from "./vendor/performance-advice.js";
import { scriptDetailMarkdown, scriptPlainText } from "./vendor/script-text.js";
import { escapeHtml, renderMarkdownLite } from "./vendor/markdown-lite.js";
import { getProvider, inferProviderId, listProviders, resolveApiBaseUrl } from "./vendor/providers.js";
import { applySettingsToPayload, normalizeWebSettings } from "./settings-edit.js";
import { isAuthFailure } from "./session-policy.js";
import { compressPickImage } from "./vendor/pick-image.js";
import { PICK_CRITERIA, criteriaSelectionLabel, renderCriteriaFields, renderPickHtml } from "./vendor/pick-product.js";

const SESSION_KEY = "sv-web-auth";
const USER_KEY = "sv-web-username";
const TABS = ["favorites", "data", "playbook", "pick", "settings"];
const DEFAULT_TAB = "pick";

const $ = (id) => document.getElementById(id);

let session = loadSession();
let snapshot = null;
let tab = initialTab();
let showSecrets = false;
let toastTimer = 0;
let pickShots = [];
let pickNiche = null;
let pickCriteria = null;
let pickResultHtml = "";
let pickBusy = false;
let pickNote = "";
let pickIntroOpen = false;
let sheetFavoriteId = "";
let reviseNote = "";
let reviseBusy = false;
let reviseStatus = "";
let reviseTone = "";
const PICK_CRITERIA_KEY = "sv-web-pick-criteria";

function loadSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (!raw?.accessToken || !raw?.refreshToken) return null;
    return raw;
  } catch {
    return null;
  }
}

function saveSession(next) {
  session = next;
  if (!next) localStorage.removeItem(SESSION_KEY);
  else localStorage.setItem(SESSION_KEY, JSON.stringify(next));
}

function initialTab() {
  const name = location.hash.replace("#", "");
  return TABS.includes(name) ? name : DEFAULT_TAB;
}

function apiRoot() {
  const matched = location.pathname.match(/^(.*)\/app(?:\/|$)/);
  const prefix = matched ? matched[1] : "";
  return `${location.origin}${prefix}`;
}

function payload() {
  const body = snapshot?.payload;
  return body && typeof body === "object" ? body : {};
}

function show(id, on) {
  const el = $(id);
  if (el) el.hidden = !on;
}

function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 1800);
}

async function copyText(text) {
  const value = String(text || "");
  if (!value.trim()) {
    toast("没有可复制的内容");
    return;
  }
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = value;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    } catch {
      toast("复制失败");
      return;
    }
  }
  toast("已复制");
}

async function api(path, { method = "GET", body, token, retry = true } = {}) {
  const headers = { Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(`${apiRoot()}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error("连不上同步服务"), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token && retry) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return api(path, { method, body, token: session.accessToken, retry: false });
    }
    if (session) throw Object.assign(new Error("连不上同步服务"), { status: 0 });
  }
  if (!res.ok || data.ok === false) {
    throw Object.assign(new Error(data.error || `请求失败（${res.status}）`), { status: res.status });
  }
  return data;
}

async function refreshSession() {
  if (!session?.refreshToken) return false;
  try {
    const data = await api("/v1/auth/refresh", {
      method: "POST",
      body: { refresh_token: session.refreshToken },
      retry: false,
    });
    const accessToken = String(data.access_token || "").trim();
    const refreshToken = String(data.refresh_token || session.refreshToken || "").trim();
    if (!accessToken || !refreshToken) {
      throw Object.assign(new Error(data.error || "登录已失效，请重新登录"), { status: 401 });
    }
    saveSession({
      accessToken,
      refreshToken,
      expiresAt: data.expires_at,
      userName: data.user_name || session.userName || "",
    });
    return true;
  } catch (error) {
    if (isAuthFailure(error)) saveSession(null);
    return false;
  }
}

async function ensureSession() {
  if (!session) return false;
  const exp = Number(session.expiresAt) || 0;
  if (!(exp && Date.now() > exp - 60_000)) return true;
  const refreshed = await refreshSession();
  return refreshed || Boolean(session);
}

async function login(username, password) {
  const data = await api("/v1/auth/login", {
    method: "POST",
    body: { username, password },
    retry: false,
  });
  const accessToken = String(data.access_token || "").trim();
  const refreshToken = String(data.refresh_token || "").trim();
  if (!accessToken || !refreshToken) {
    throw Object.assign(new Error(data.error || "登录失败"), { status: data.access_token ? 401 : 0 });
  }
  saveSession({
    accessToken,
    refreshToken,
    expiresAt: data.expires_at,
    userName: data.user_name || username,
  });
  localStorage.setItem(USER_KEY, username);
}

async function logout() {
  const refresh = session?.refreshToken;
  saveSession(null);
  snapshot = null;
  if (refresh) {
    api("/v1/auth/logout", { method: "POST", body: { refresh_token: refresh }, retry: false }).catch(
      () => {}
    );
  }
  showApp(false);
}

async function loadSnapshot() {
  const data = await api("/v1/snapshot", { token: session.accessToken });
  snapshot = {
    revision: data.revision,
    updatedAt: data.updatedAt,
    payload: data.payload,
  };
}

function syncLabel() {
  const when = formatFavoriteTime(snapshot?.updatedAt);
  const who = session?.userName ? `${session.userName} · ` : "";
  if (!when) return `${who}云端还没有快照`;
  return `${who}云端 ${when}`;
}

function showApp(on) {
  show("login", !on);
  show("app", on);
  if (on) {
    $("sync-meta").textContent = syncLabel();
    setTab(tab);
  }
}

function setTab(next) {
  tab = TABS.includes(next) ? next : DEFAULT_TAB;
  if (location.hash !== `#${tab}`) history.replaceState(null, "", `#${tab}`);
  closeSheet();
  renderTab();
}

function renderTab() {
  for (const button of document.querySelectorAll(".tabbar button")) {
    button.setAttribute("aria-current", button.dataset.tab === tab ? "page" : "false");
  }
  if (tab === "favorites") renderFavorites();
  else if (tab === "data") renderData();
  else if (tab === "playbook") renderPlaybook();
  else if (tab === "pick") renderPick();
  else renderSettings();
}

function favorites() {
  const list = Array.isArray(payload().favoriteScripts) ? payload().favoriteScripts : [];
  return [...list].sort((a, b) => String(b.savedAt || "").localeCompare(String(a.savedAt || "")));
}

function publishedWorks() {
  return Array.isArray(payload().publishedWorks) ? payload().publishedWorks : [];
}

function playbookEntries() {
  const list = Array.isArray(payload().playbookEntries) ? payload().playbookEntries : [];
  return list.filter((entry) => entry && entry.status === "confirmed");
}

function isOwn(entry) {
  return entry?.origin === "own" || entry?.source?.platform === "mine";
}

function playbookListTime(entry) {
  return String(entry?.createdAt || entry?.updatedAt || entry?.confirmedAt || "");
}

function sortPlaybookEntriesByTime(entries) {
  return [...(entries || [])].sort((a, b) =>
    playbookListTime(b).localeCompare(playbookListTime(a))
  );
}

function renderFavorites() {
  const filterValue = $("panel")?.querySelector("#filter")?.value || "";
  const items = favorites();
  $("panel").innerHTML = `
    <div class="page-head">
      <h2>收藏的文案</h2>
      <span>${items.length ? `共 ${items.length} 条` : ""}</span>
    </div>
    <p class="hint">点开一条，写下要改的地方，会按这个要求重写并继续打分。也可以直接删除。</p>
    <div class="tools">
      <input id="filter" type="search" placeholder="搜索标题、赛道或口播" enterkeyhint="search" />
    </div>
    <div id="list" class="list"></div>
  `;
  const filter = $("panel").querySelector("#filter");
  const paint = () => paintFavorites(filter.value);
  filter.addEventListener("input", paint);
  if (filterValue) filter.value = filterValue;
  paint();
}

function paintFavorites(query) {
  const q = String(query || "").trim().toLowerCase();
  const works = publishedWorks();
  const items = favorites().filter((item) => {
    if (!q) return true;
    const blob = [favoriteTitle(item), favoriteSummary(item), item.niche, item.sourceTitle]
      .join("\n")
      .toLowerCase();
    return blob.includes(q);
  });
  const list = $("panel").querySelector("#list");
  if (!items.length) {
    list.innerHTML = `<p class="empty">${
      favorites().length ? "没有匹配的收藏" : "还没有收藏。在电脑扩展里生成后，点觉得好的文案上的「收藏」。"
    }</p>`;
    return;
  }
  list.innerHTML = items
    .map((item) => {
      const title = favoriteTitle(item);
      const summary = favoriteSummary(item);
      const platform = favoritePlatformLabel(item.platform);
      const score = Number.isInteger(item.script?.viralScore) ? `${item.script.viralScore}%` : "";
      const meta = [item.niche, platform, score, formatFavoriteTime(item.savedAt)].filter(Boolean).join(" · ");
      const marked = isTitleMarked(works, item.script?.douyinTitle);
      const showSummary = summary && summary !== title;
      return `
        <article class="card">
          <button type="button" class="card-hit" data-kind="fav" data-open="${escapeHtml(item.id)}">
            <h3>${escapeHtml(title)}</h3>
            ${meta ? `<p class="meta">${escapeHtml(meta)}</p>` : ""}
            ${showSummary ? `<p class="summary">${escapeHtml(summary)}</p>` : ""}
            ${marked ? `<p class="flags"><span class="flag is-up">已标记发布</span></p>` : ""}
          </button>
          <div class="card-actions">
            <button type="button" class="text-danger" data-remove-fav="${escapeHtml(item.id)}">删除</button>
          </div>
        </article>`;
    })
    .join("");
}

function benchmarkHint(view) {
  const parts = [];
  const douyin = view.byPlatform?.douyin;
  const xhs = view.byPlatform?.xhs;
  if (douyin?.ready) {
    parts.push(`抖音完播 ${formatCompletion(douyin.avgCompletion)}，涨粉 ${formatFollower(douyin.avgFollower)}`);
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
  if (normalizePublishPlatform(row.platform) === "xhs") {
    return [
      typeof metrics.exposure === "number" ? `曝光 ${formatCount(metrics.exposure)}` : "",
      typeof metrics.views === "number" ? `观看 ${formatCount(metrics.views)}` : "",
      typeof metrics.clickRate === "number" ? `点击 ${formatCompletion(metrics.clickRate)}` : "",
      typeof metrics.completionRate === "number" ? `完播 ${formatCompletion(metrics.completionRate)}` : "",
      typeof metrics.twoSecondBounce === "number" ? `2秒退出 ${formatCompletion(metrics.twoSecondBounce)}` : "",
      typeof metrics.collects === "number" ? `收藏 ${formatCount(metrics.collects)}` : "",
      typeof metrics.comments === "number" ? `评论 ${formatCount(metrics.comments)}` : "",
      typeof metrics.followerGain === "number" ? `涨粉 ${formatFollower(metrics.followerGain)}` : "",
    ].filter(Boolean);
  }
  return [
    typeof metrics.views === "number" ? `播放 ${formatCount(metrics.views)}` : "",
    typeof metrics.completionRate === "number" ? `完播 ${formatCompletion(metrics.completionRate)}` : "",
    typeof metrics.fiveSecondRate === "number" ? `5秒 ${formatCompletion(metrics.fiveSecondRate)}` : "",
    typeof metrics.twoSecondBounce === "number" ? `2秒跳出 ${formatCompletion(metrics.twoSecondBounce)}` : "",
    typeof metrics.followerGain === "number" ? `涨粉 ${formatFollower(metrics.followerGain)}` : "",
  ].filter(Boolean);
}

function renderData() {
  const works = publishedWorks();
  const view = annotatePublished(works);
  const hint = benchmarkHint(view);
  $("panel").innerHTML = `
    <div class="page-head">
      <h2>已读到的作品</h2>
      <span>${view.rows.length ? `共 ${view.rows.length} 条` : ""}</span>
    </div>
    <p class="hint">读取创作者中心仍在电脑扩展里操作。这里看已经同步过来的结果。${hint ? ` ${hint}` : ""}</p>
    <div id="list" class="list"></div>
  `;
  const list = $("panel").querySelector("#list");
  const shown = new Set(view.rows.map((row) => row.id));
  const pending = works.filter((work) => work && !shown.has(work.id));
  const rows = view.rows
    .map((row) => {
      const platform = normalizePublishPlatform(row.platform) === "xhs" ? "小红书" : "抖音";
      const chips = metricChips(row)
        .map((chip) => `<span>${escapeHtml(chip)}</span>`)
        .join("");
      const flags = [];
      if (row.aboveAverage) flags.push(`<span class="flag is-up">高于均值</span>`);
      if (row.collected) flags.push(`<span class="flag is-up">已收入实测</span>`);
      else if (row.hasWeakMetric) flags.push(`<span class="flag is-weak">有指标低于均值</span>`);
      const tips = tipsForWork(row, view);
      const advice = tips.length
        ? `<div class="advice"><strong>可以试试</strong><ul>${tips.map((tip) => `<li>${escapeHtml(tip)}</li>`).join("")}</ul></div>`
        : "";
      const lesson = row.lesson?.text
        ? `<p class="lesson">${escapeHtml(String(row.lesson.text))}</p>`
        : "";
      const source = String(row.metrics?.trafficSource || "").trim();
      const unmatched = row.observed ? `<p class="source">未对上已发布文案，数据先记在这里</p>` : "";
      return `
        <article class="card ${row.aboveAverage ? "is-candidate" : ""} ${row.hasWeakMetric && !row.aboveAverage ? "is-weak" : ""}">
          <h3><span class="pill">${platform}</span>${escapeHtml(row.title || "未命名")}</h3>
          ${chips ? `<p class="chips">${chips}</p>` : ""}
          ${flags.length ? `<p class="flags">${flags.join("")}</p>` : ""}
          ${source ? `<p class="source">来源 ${escapeHtml(source)}</p>` : ""}
          ${unmatched}
          ${lesson}
          ${advice}
        </article>`;
    })
    .join("");
  const pendingHtml = pending.length
    ? `<p class="section-label">还没读到数据 · ${pending.length}</p>` +
      pending
        .map((work) => {
          const platform = normalizePublishPlatform(work.platform) === "xhs" ? "小红书" : "抖音";
          return `<article class="card"><h3><span class="pill">${platform}</span>${escapeHtml(work.title || "未命名")}</h3><p class="meta">${escapeHtml([work.niche, formatFavoriteTime(work.markedAt)].filter(Boolean).join(" · "))}</p></article>`;
        })
        .join("")
    : "";
  list.innerHTML = rows + pendingHtml || `<p class="empty">还没有已发布的文案。在电脑扩展里生成后，点「这条已发布」。</p>`;
}

function platformName(platform) {
  const key = String(platform || "").toLowerCase();
  if (key === "douyin") return "抖音";
  if (key === "xhs") return "小红书";
  if (key === "mine") return "我的";
  return platform || "";
}

function renderPlaybook() {
  $("panel").innerHTML = `
    <div class="page-head"><h2>经验库</h2><span id="pb-count"></span></div>
    <p class="hint">这里是已同步的正式经验。添加和总结仍在电脑扩展里完成。</p>
    <div class="tools">
      <input id="filter" type="search" placeholder="按赛道筛选" enterkeyhint="search" />
    </div>
    <div id="list"></div>
  `;
  const filter = $("panel").querySelector("#filter");
  const paint = () => paintPlaybook(filter.value);
  filter.addEventListener("input", paint);
  paint();
}

function playbookCard(entry) {
  const platform = platformName(entry.source?.platform);
  const meta = [entry.niche || "未分赛道", platform, formatFavoriteTime(entry.createdAt || entry.confirmedAt)]
    .filter(Boolean)
    .join(" · ");
  const title = String(entry.source?.title || entry.analysisSummary || "未命名经验").trim();
  const summary = String(entry.analysisSummary || "").trim();
  return `
    <article class="card">
      <button type="button" class="card-hit" data-kind="playbook" data-open="${escapeHtml(entry.id)}">
        <h3>${escapeHtml(title)}</h3>
        <p class="meta">${escapeHtml(meta)}</p>
        ${summary && summary !== title ? `<p class="summary">${escapeHtml(summary)}</p>` : ""}
      </button>
    </article>`;
}

function paintPlaybook(query) {
  const q = String(query || "").trim();
  const all = sortPlaybookEntriesByTime(
    playbookEntries().filter((entry) => !q || String(entry.niche || "").includes(q))
  );
  const own = all.filter(isOwn);
  const confirmed = all.filter((entry) => !isOwn(entry));
  const count = $("panel").querySelector("#pb-count");
  if (count) count.textContent = all.length ? `共 ${all.length} 条` : "";
  const block = (title, entries, empty) =>
    `<p class="section-label">${title}</p><div class="list">${
      entries.length ? entries.map(playbookCard).join("") : `<p class="empty">${empty}</p>`
    }</div>`;
  $("panel").querySelector("#list").innerHTML =
    block("我的", own, "还没有自己的经验") + block("正式库", confirmed, "暂无正式条目");
}

function renderPick() {
  const settings = payload().settings || {};
  if (pickNiche == null) pickNiche = String(settings.defaultNiche || "");
  const thumbs = pickShots
    .map(
      (shot, index) => `
        <figure class="pick-thumb">
          <img src="${shot.url}" alt="截图 ${index + 1}" />
          <button type="button" data-remove="${index}">去掉</button>
        </figure>`
    )
    .join("");
  $("panel").innerHTML = `
    <div class="page-head"><h2>选品</h2><span>${pickShots.length ? `${pickShots.length} 张` : ""}</span></div>
    <details class="pick-intro-fold" id="pick-intro-fold"${pickIntroOpen ? " open" : ""}>
      <summary>
        <span class="pick-intro-fold-title">使用说明</span>
        <span class="pick-intro-fold-meta">怎么打分、先看哪三眼</span>
      </summary>
      <div class="pick-intro-fold-body">
        <p class="hint">一次评一个品。点开「打分标准」勾选要算的项；只按勾上的打分，没勾的不计分，也不会因此否决。默认全选。</p>
        <p class="hint">找的时候可以先看这三眼，不过就划走，过了再截图：</p>
        <ol class="pick-glance">
          <li>热度：曲线末尾还在往上；转化率下限不低于 5%；带货人数没过 5000</li>
          <li>商品：已售还没到 10 万；好评率不低于 90%</li>
          <li>达人：最上面不是旗舰店、专营店、直属号；第一名是视频不是直播；有 LV1 或 LV2 在出单</li>
        </ol>
      </div>
    </details>
    <label class="pick-label">
      <span class="pick-label-row">你的赛道 <span class="pick-label-hint">输入</span></span>
      <input id="pick-niche" type="text" value="${escapeHtml(pickNiche)}" placeholder="例如：不露脸居家好物" enterkeyhint="done" />
    </label>
    <details class="pick-criteria-fold" id="pick-criteria-fold">
      <summary>
        <span class="pick-criteria-fold-title">打分标准</span>
        <span id="pick-criteria-summary" class="pick-criteria-fold-meta">${criteriaSelectionLabel(currentPickCriteria())}</span>
      </summary>
      <div class="pick-criteria-fold-body">
        <p class="hint">勾选会自动记住；点「保存设置」也会收起面板。</p>
        <div class="pick-criteria-actions">
          <button type="button" id="pick-criteria-all">全选</button>
          <button type="button" id="pick-criteria-none">清空</button>
          <button type="button" id="pick-criteria-save" class="primary">保存设置</button>
        </div>
        <div id="pick-criteria" class="pick-criteria">${renderCriteriaFields(currentPickCriteria())}</div>
      </div>
    </details>
    <div class="pick-upload">
      <label class="pick-file">添加截图
        <input id="pick-files" type="file" accept="image/*" multiple />
      </label>
      <span class="hint">一次最多 6 张。用的是已同步的对话模型，模型要能看图。</span>
    </div>
    <div id="pick-thumbs" class="pick-thumbs">${thumbs}</div>
    <div class="pick-actions">
      <button type="button" class="primary" id="pick-submit" ${pickBusy ? "disabled" : ""}>${pickBusy ? "正在识图…" : "识别并打分"}</button>
      <button type="button" id="pick-clear" ${pickBusy || (!pickShots.length && !pickResultHtml) ? "disabled" : ""}>清空截图</button>
    </div>
    <p id="pick-note" class="hint">${escapeHtml(pickNote)}</p>
    <div id="pick-result">${pickResultHtml}</div>
  `;
  $("panel").querySelector("#pick-intro-fold").addEventListener("toggle", (ev) => {
    pickIntroOpen = ev.target.open;
  });
  $("panel").querySelector("#pick-niche").addEventListener("input", (ev) => {
    pickNiche = ev.target.value;
  });
  $("panel").querySelector("#pick-criteria").addEventListener("change", () => {
    pickCriteria = readPickCriteria($("panel"));
    localStorage.setItem(PICK_CRITERIA_KEY, JSON.stringify(pickCriteria));
    const meta = $("panel").querySelector("#pick-criteria-summary");
    if (meta) meta.textContent = criteriaSelectionLabel(pickCriteria);
  });
  $("panel").querySelector("#pick-criteria-all").addEventListener("click", () => {
    pickCriteria = PICK_CRITERIA.map((item) => item.id);
    localStorage.setItem(PICK_CRITERIA_KEY, JSON.stringify(pickCriteria));
    renderPick();
    const fold = $("panel").querySelector("#pick-criteria-fold");
    if (fold) fold.open = true;
  });
  $("panel").querySelector("#pick-criteria-none").addEventListener("click", () => {
    pickCriteria = [];
    localStorage.setItem(PICK_CRITERIA_KEY, JSON.stringify(pickCriteria));
    renderPick();
    const fold = $("panel").querySelector("#pick-criteria-fold");
    if (fold) fold.open = true;
  });
  $("panel").querySelector("#pick-criteria-save").addEventListener("click", () => {
    pickCriteria = readPickCriteria($("panel"));
    localStorage.setItem(PICK_CRITERIA_KEY, JSON.stringify(pickCriteria));
    if (!pickCriteria.length) {
      pickNote = "至少选一条打分标准。";
      renderPick();
      const fold = $("panel").querySelector("#pick-criteria-fold");
      if (fold) fold.open = true;
      return;
    }
    pickNote = "打分标准已保存。";
    renderPick();
  });
  $("panel").querySelector("#pick-files").addEventListener("change", async (ev) => {
    const files = [...(ev.target.files || [])];
    ev.target.value = "";
    const room = 6 - pickShots.length;
    if (room <= 0) {
      pickNote = "一次最多 6 张，先去掉几张再加。";
      renderPick();
      return;
    }
    pickNote = "正在压缩截图…";
    renderPick();
    let failed = "";
    for (const file of files.slice(0, room)) {
      try {
        const url = await compressPickImage(file);
        pickShots.push({ url });
      } catch (error) {
        failed = error.message || "这张图读不了";
      }
    }
    if (files.length > room) pickNote = "多出来的图没加上，一次最多 6 张。";
    else if (failed) pickNote = failed;
    else pickNote = pickShots.length ? `已选 ${pickShots.length} 张。` : "";
    renderPick();
  });
  $("panel").querySelector("#pick-thumbs").addEventListener("click", (ev) => {
    const button = ev.target.closest("[data-remove]");
    if (!button) return;
    pickShots.splice(Number(button.dataset.remove), 1);
    pickNote = pickShots.length ? `已选 ${pickShots.length} 张。` : "";
    renderPick();
  });
  $("panel").querySelector("#pick-submit").addEventListener("click", submitPick);
  $("panel").querySelector("#pick-clear").addEventListener("click", () => {
    if (pickBusy) return;
    pickShots.length = 0;
    pickResultHtml = "";
    pickNote = "截图和打分已清空。";
    renderPick();
  });
}

async function submitPick() {
  if (pickBusy) return;
  if (!pickShots.length) {
    pickNote = "先添加这个品的截图。";
    renderPick();
    return;
  }
  const criteria = currentPickCriteria();
  if (!criteria.length) {
    pickNote = "至少选一条打分标准。";
    renderPick();
    const fold = $("panel").querySelector("#pick-criteria-fold");
    if (fold) fold.open = true;
    return;
  }
  pickBusy = true;
  pickNote = "正在识图。数据缺了会停下来，不会硬打分。";
  pickResultHtml = "";
  renderPick();
  try {
    const data = await api("/v1/pick", {
      method: "POST",
      token: session.accessToken,
      body: {
        images: pickShots.map((shot) => shot.url),
        niche: String(pickNiche || "").trim(),
        criteria,
      },
    });
    pickResultHtml = renderPickHtml(data.result);
    pickNote = data.result?.status === "incomplete" ? "信息不够，先别打分。" : "打分完成。每一条都在下面。";
  } catch (error) {
    pickNote = error.message || "选品失败";
  } finally {
    pickBusy = false;
    renderPick();
  }
}

function currentPickCriteria() {
  if (Array.isArray(pickCriteria)) return pickCriteria;
  try {
    const raw = JSON.parse(localStorage.getItem(PICK_CRITERIA_KEY) || "null");
    if (Array.isArray(raw)) {
      pickCriteria = raw.filter((id) => PICK_CRITERIA.some((item) => item.id === id));
      return pickCriteria;
    }
  } catch {
    /* 本地没有存过标准 */
  }
  pickCriteria = PICK_CRITERIA.map((item) => item.id);
  return pickCriteria;
}

function readPickCriteria(root) {
  return [...root.querySelectorAll("#pick-criteria input:checked")].map((input) => input.value);
}

const CUSTOM_MODEL = "__custom__";

function optionTags(items, selected) {
  return items
    .map(
      (item) =>
        `<option value="${escapeHtml(item.id)}"${item.id === selected ? " selected" : ""}>${escapeHtml(item.label)}</option>`
    )
    .join("");
}

function modelSelectState(providerId, model) {
  const models = getProvider(providerId).models || [];
  const current = String(model || "").trim();
  const known = models.some((item) => item.id === current);
  const selected = known ? current : current ? CUSTOM_MODEL : models[0]?.id || CUSTOM_MODEL;
  return {
    options: [
      ...models.map((item) => ({ id: item.id, label: item.label })),
      { id: CUSTOM_MODEL, label: "其他 / 手动输入…" },
    ],
    selected,
    custom: selected === CUSTOM_MODEL ? current : "",
  };
}

function syncProviderFields(root, providerId, model) {
  const provider = getProvider(providerId);
  const state = modelSelectState(providerId, model);
  const hint = root.querySelector("#provider-hint");
  hint.textContent =
    provider.id === "custom"
      ? "自定义需填写兼容 OpenAI 的 Base URL，通常以 /v1 结尾。"
      : `Base URL：${provider.apiBaseUrl || resolveApiBaseUrl({ providerId })}`;
  const baseWrap = root.querySelector("#base-url-wrap");
  baseWrap.hidden = provider.id !== "custom";
  if (provider.id !== "custom") root.querySelector("#apiBaseUrl").value = provider.apiBaseUrl || "";
  const select = root.querySelector("#model");
  select.innerHTML = optionTags(state.options, state.selected);
  select.value = state.selected;
  root.querySelector("#custom-model-wrap").hidden = state.selected !== CUSTOM_MODEL;
  if (state.selected === CUSTOM_MODEL) root.querySelector("#customModel").value = state.custom;
}

function syncPromptCopy(root) {
  const replace = root.querySelector('input[name="promptMode"]:checked')?.value === "replace";
  root.querySelector("#customPromptLabel").textContent = replace ? "自己的 Prompt" : "补充要求";
  const area = root.querySelector("#customPrompt");
  area.placeholder = replace
    ? "按变量写完整条 Prompt，例如：为{{赛道}}写{{时长}}秒口播"
    : "例如：我希望能吸引女性粉丝。留空则只用内置 Prompt";
  root.querySelector("#customPromptHint").textContent = replace
    ? "生成时会把 {{赛道}} 这类占位符换成这条视频的内容。漏写的变量会按同样格式补到文末。"
    : "这段会加在内置 Prompt 上一起生效，不用写变量。";
}

function readSettingsForm(root) {
  return {
    providerId: root.querySelector("#providerId").value,
    apiBaseUrl: root.querySelector("#apiBaseUrl").value,
    apiKey: root.querySelector("#apiKey").value,
    model: root.querySelector("#model").value,
    customModel: root.querySelector("#customModel").value,
    asrApiKey: root.querySelector("#asrApiKey").value,
    asrResourceId: root.querySelector("#asrResourceId").value,
    asrAutoOnExtract: root.querySelector("#asrAutoOnExtract").checked,
    defaultNiche: root.querySelector("#defaultNiche").value,
    defaultDurationSec: root.querySelector("#defaultDurationSec").value,
    minViralScore: root.querySelector("#minViralScore").value,
    customPrompt: root.querySelector("#customPrompt").value,
    promptMode: root.querySelector('input[name="promptMode"]:checked')?.value || "append",
  };
}

function setSettingsError(text) {
  const el = $("settings-error");
  if (!el) return;
  el.hidden = !text;
  el.textContent = text || "";
}

function syncFoldMeta(root) {
  const niche = root.querySelector("#defaultNiche").value.trim() || "未填赛道";
  const sec = root.querySelector("#defaultDurationSec").value.trim() || "—";
  const score = root.querySelector("#minViralScore").value.trim() || "—";
  root.querySelector("#fold-meta-create").textContent = `${niche} · ${sec} 秒 · ${score} 分`;
  const provider = getProvider(root.querySelector("#providerId").value);
  const modelSel = root.querySelector("#model").value;
  const model =
    modelSel === CUSTOM_MODEL
      ? root.querySelector("#customModel").value.trim() || "未填模型"
      : modelSel || "未填模型";
  root.querySelector("#fold-meta-api").textContent = `${provider.label || "模型"} · ${model}`;
}

function openFoldForSettingsError(root, message) {
  const id = /时长|合格线/.test(message) ? "fold-create" : "fold-api";
  const fold = root.querySelector(`#${id}`);
  if (!fold) return;
  fold.open = true;
  fold.scrollIntoView({ block: "nearest" });
}

async function saveSettingsToCloud(settings) {
  const send = async () => {
    const nextPayload = applySettingsToPayload(payload(), settings);
    const data = await api("/v1/snapshot", {
      method: "PUT",
      token: session.accessToken,
      body: { revision: Number(snapshot?.revision) || 0, payload: nextPayload },
    });
    snapshot = {
      revision: data.revision,
      updatedAt: data.updatedAt,
      payload: nextPayload,
    };
  };
  try {
    await send();
  } catch (error) {
    if (!/revision conflict/i.test(String(error?.message || ""))) throw error;
    await loadSnapshot();
    await send();
  }
}

function renderSettings() {
  const settings = payload().settings || {};
  const storedProvider = String(settings.providerId || "").trim();
  const providerId =
    storedProvider && getProvider(storedProvider).id === storedProvider
      ? storedProvider
      : inferProviderId(settings.apiBaseUrl);
  const modelState = modelSelectState(providerId, settings.model);
  const replace = settings.promptMode === "replace" || settings.useBuiltinPrompt === false;
  const secretType = showSecrets ? "text" : "password";
  const createMeta = `${String(settings.defaultNiche || "").trim() || "未填赛道"} · ${settings.defaultDurationSec ?? 30} 秒 · ${settings.minViralScore ?? 60} 分`;
  const apiModel =
    modelState.selected === CUSTOM_MODEL ? modelState.custom || "未填模型" : modelState.selected || "未填模型";
  const apiMeta = `${getProvider(providerId).label || providerId} · ${apiModel}`;
  $("panel").innerHTML = `
    <form id="settings-form" class="settings-form" novalidate>
      <div class="page-head"><h2>设置</h2></div>
      <p class="hint">改完点保存，会写到云端。电脑扩展下次同步时会用这份设置。</p>
      <details class="settings-fold" id="fold-create">
        <summary>
          <span class="settings-fold-title">创作默认</span>
          <span class="settings-fold-meta" id="fold-meta-create">${escapeHtml(createMeta)}</span>
        </summary>
        <div class="settings-fold-body">
        <label>默认赛道
          <input id="defaultNiche" type="text" value="${escapeHtml(settings.defaultNiche || "")}" placeholder="如：不露脸饮品制作" autocomplete="off" />
        </label>
        <label>默认时长（秒）
          <input id="defaultDurationSec" type="number" min="1" max="300" step="1" inputmode="numeric" value="${escapeHtml(settings.defaultDurationSec ?? 30)}" />
        </label>
        <div class="presets" id="duration-presets">
          <span class="hint">快捷</span>
          <button type="button" data-sec="60">1 分钟</button>
          <button type="button" data-sec="120">2 分钟</button>
          <button type="button" data-sec="180">3 分钟</button>
          <button type="button" data-sec="300">5 分钟</button>
        </div>
        <label>爆款合格线（0–100）
          <input id="minViralScore" type="number" min="0" max="100" step="1" inputmode="numeric" value="${escapeHtml(settings.minViralScore ?? 60)}" />
        </label>
        <fieldset class="prompt-mode">
          <legend>默认 Prompt</legend>
          <label class="settings-check">
            <input type="radio" name="promptMode" value="append"${replace ? "" : " checked"} />
            内置 Prompt + 补充
          </label>
          <label class="settings-check">
            <input type="radio" name="promptMode" value="replace"${replace ? " checked" : ""} />
            完全使用自己的 Prompt
          </label>
        </fieldset>
        <label>
          <span id="customPromptLabel">补充要求</span>
          <textarea id="customPrompt" rows="5">${escapeHtml(settings.customPrompt || "")}</textarea>
        </label>
        <p class="hint" id="customPromptHint"></p>
        <p class="hint">变量：{{赛道}} {{时长}} {{原文标题}} {{原文简介}} {{字幕文案}} {{热评}} {{平台}} {{经验库摘要}} {{赛道热门做法}}</p>
        <button type="button" id="btn-restore-builtin" class="ghost">恢复内置 Prompt</button>
        </div>
      </details>
      <details class="settings-fold" id="fold-api">
        <summary>
          <span class="settings-fold-title">模型与 API</span>
          <span class="settings-fold-meta" id="fold-meta-api">${escapeHtml(apiMeta)}</span>
        </summary>
        <div class="settings-fold-body">
        <label>服务商
          <select id="providerId">
            ${optionTags(
              listProviders().map((item) => ({ id: item.id, label: item.label })),
              providerId
            )}
          </select>
        </label>
        <p class="hint" id="provider-hint"></p>
        <label id="base-url-wrap"${providerId === "custom" ? "" : " hidden"}>API Base URL
          <input id="apiBaseUrl" type="text" value="${escapeHtml(settings.apiBaseUrl || "")}" placeholder="https://api.example.com/v1" autocomplete="off" spellcheck="false" />
        </label>
        <label>对话模型
          <select id="model">${optionTags(modelState.options, modelState.selected)}</select>
        </label>
        <label id="custom-model-wrap"${modelState.selected === CUSTOM_MODEL ? "" : " hidden"}>自定义模型 / 接入点 ID
          <input id="customModel" type="text" value="${escapeHtml(modelState.custom)}" placeholder="例如 ep-xxxxxxxx" autocomplete="off" spellcheck="false" />
        </label>
        <label>对话 Key
          <input id="apiKey" type="${secretType}" value="${escapeHtml(settings.apiKey || "")}" autocomplete="off" spellcheck="false" />
        </label>
        <label>ASR Key
          <input id="asrApiKey" type="${secretType}" value="${escapeHtml(settings.asrApiKey || "")}" autocomplete="off" spellcheck="false" />
        </label>
        <label>ASR 资源
          <select id="asrResourceId">
            ${optionTags(
              [
                { id: "volc.seedasr.auc", label: "volc.seedasr.auc（录音文件识别 2.0）" },
                { id: "volc.bigasr.auc", label: "volc.bigasr.auc（1.0）" },
              ],
              settings.asrResourceId || "volc.seedasr.auc"
            )}
          </select>
        </label>
        <label class="settings-check">
          <input id="asrAutoOnExtract" type="checkbox"${settings.asrAutoOnExtract === false ? "" : " checked"} />
          无字幕时自动 ASR
        </label>
        <div class="row-actions">
          <button type="button" id="btn-secrets">${showSecrets ? "隐藏密钥" : "显示密钥"}</button>
        </div>
        </div>
      </details>
      <div class="settings-savebar">
        <button type="submit" class="primary" id="settings-save">保存</button>
        <p id="settings-error" class="error" hidden></p>
      </div>
      <details class="settings-fold" id="fold-account">
        <summary>
          <span class="settings-fold-title">账号</span>
          <span class="settings-fold-meta">${escapeHtml(session?.userName || "已登录")}</span>
        </summary>
        <div class="settings-fold-body kv">
          ${row("当前账号", session?.userName || "已登录")}
          <div><dt>云端更新</dt><dd id="settings-updated">${escapeHtml(formatFavoriteTime(snapshot?.updatedAt) || "还没有")}</dd></div>
          <div class="row-actions">
            <button type="button" id="btn-logout">退出登录</button>
          </div>
        </div>
      </details>
    </form>
  `;
  const form = $("settings-form");
  syncProviderFields(form, providerId, settings.model);
  syncPromptCopy(form);
  form.querySelector("#providerId").addEventListener("change", () => {
    const id = form.querySelector("#providerId").value;
    syncProviderFields(form, id, getProvider(id).models[0]?.id || "");
  });
  form.querySelector("#model").addEventListener("change", () => {
    const custom = form.querySelector("#model").value === CUSTOM_MODEL;
    form.querySelector("#custom-model-wrap").hidden = !custom;
    if (custom && !form.querySelector("#customModel").value) form.querySelector("#customModel").focus();
  });
  form.querySelector("#duration-presets").addEventListener("click", (ev) => {
    const button = ev.target.closest("button[data-sec]");
    if (!button) return;
    form.querySelector("#defaultDurationSec").value = button.dataset.sec;
    syncFoldMeta(form);
  });
  form.addEventListener("input", () => syncFoldMeta(form));
  form.addEventListener("change", () => syncFoldMeta(form));
  form.querySelector(".prompt-mode").addEventListener("change", () => syncPromptCopy(form));
  form.querySelector("#btn-restore-builtin").addEventListener("click", () => {
    form.querySelector('input[name="promptMode"][value="append"]').checked = true;
    form.querySelector("#customPrompt").value = "";
    syncPromptCopy(form);
  });
  form.querySelector("#btn-secrets").addEventListener("click", () => {
    showSecrets = !showSecrets;
    const type = showSecrets ? "text" : "password";
    form.querySelector("#apiKey").type = type;
    form.querySelector("#asrApiKey").type = type;
    form.querySelector("#btn-secrets").textContent = showSecrets ? "隐藏密钥" : "显示密钥";
  });
  form.querySelector("#btn-logout").addEventListener("click", () => logout());
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const button = form.querySelector("#settings-save");
    const parsed = normalizeWebSettings(readSettingsForm(form), getProvider);
    if (!parsed.ok) {
      setSettingsError(parsed.error);
      openFoldForSettingsError(form, parsed.error);
      return;
    }
    setSettingsError("");
    button.disabled = true;
    button.textContent = "正在保存…";
    try {
      await saveSettingsToCloud(parsed.settings);
      $("sync-meta").textContent = syncLabel();
      const updated = $("settings-updated");
      if (updated) updated.textContent = formatFavoriteTime(snapshot?.updatedAt) || "刚刚";
      toast("已保存到云端");
    } catch (error) {
      const message = /revision conflict/i.test(String(error?.message || ""))
        ? "云端刚被别的设备更新，请再保存一次"
        : error?.message || "保存失败";
      setSettingsError(message);
      toast(message);
    } finally {
      button.disabled = false;
      button.textContent = "保存";
    }
  });
}

function row(label, value, extra = "") {
  return `<div><dt>${escapeHtml(label)}</dt><dd class="${extra}">${escapeHtml(value)}</dd></div>`;
}

function openFavorite(id) {
  const item = favorites().find((row) => row.id === id);
  if (!item) return;
  if (reviseBusy && sheetFavoriteId && sheetFavoriteId !== id) {
    toast("正在改写这一条，先等它打完分");
    return;
  }
  if (id !== sheetFavoriteId && !reviseBusy) {
    reviseNote = "";
    reviseStatus = "";
    reviseTone = "";
  }
  sheetFavoriteId = id;
  $("sheet-title").textContent = favoriteTitle(item);
  $("sheet-body").innerHTML = `
    <div class="revise-box">
      <label for="revise-note">这次怎么改
        <textarea id="revise-note" rows="3" placeholder="写这次要改的方向，会和评分原因一起改。例如：开头改成第11天，别提价格。留空就只按上次扣分重写">${escapeHtml(reviseNote)}</textarea>
      </label>
      <button type="button" class="primary" id="revise-go">按要求改写并打分</button>
      <p id="revise-status" class="hint revise-status"></p>
    </div>
    <div class="md-view">${renderMarkdownLite(scriptDetailMarkdown(item.script, { omitEmpty: true }))}</div>
  `;
  const note = $("sheet-body").querySelector("#revise-note");
  note.addEventListener("input", () => {
    reviseNote = note.value;
  });
  $("sheet-body").querySelector("#revise-go").addEventListener("click", () => submitRevise());
  syncReviseControls();
  const foot = $("sheet-foot");
  foot.replaceChildren();
  addCopy(foot, "复制全文", () => scriptPlainText(item.script));
  if (String(item.script?.coverPrompt || "").trim()) {
    addCopy(foot, "复制竖版", () => item.script.coverPrompt);
  }
  if (String(item.script?.coverPromptWide || "").trim()) {
    addCopy(foot, "复制横版", () => item.script.coverPromptWide);
  }
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "text-danger";
  remove.textContent = "删除";
  remove.addEventListener("click", () => deleteFavorite(item.id));
  foot.appendChild(remove);
  showSheet();
}

function syncReviseControls() {
  const note = $("sheet-body")?.querySelector("#revise-note");
  const button = $("sheet-body")?.querySelector("#revise-go");
  const status = $("sheet-body")?.querySelector("#revise-status");
  if (note) note.disabled = reviseBusy;
  if (button) {
    button.disabled = reviseBusy;
    button.textContent = reviseBusy ? "正在改写并打分…" : "按要求改写并打分";
  }
  if (status) {
    status.textContent = reviseStatus;
    status.className = `hint revise-status${reviseTone ? ` is-${reviseTone}` : ""}`;
  }
}

async function putPayload(nextPayload) {
  const data = await api("/v1/snapshot", {
    method: "PUT",
    token: session.accessToken,
    body: { revision: Number(snapshot?.revision) || 0, payload: nextPayload },
  });
  snapshot = {
    revision: data.revision,
    updatedAt: data.updatedAt,
    payload: nextPayload,
  };
  $("sync-meta").textContent = syncLabel();
}

async function deleteFavorite(id) {
  if (reviseBusy) {
    toast("正在改写，先等它打完分");
    return;
  }
  const item = favorites().find((row) => row.id === id);
  if (!item) return;
  if (!window.confirm(`删除「${favoriteTitle(item)}」？`)) return;
  const send = async () => {
    await putPayload(dropFavoriteFromPayload(payload(), id));
  };
  try {
    try {
      await send();
    } catch (error) {
      if (!/revision conflict/i.test(String(error?.message || ""))) throw error;
      await loadSnapshot();
      if (!favorites().some((row) => row.id === id)) {
        if (sheetFavoriteId === id) {
          sheetFavoriteId = "";
          closeSheet();
        }
        if (tab === "favorites") renderFavorites();
        toast("这条已经不在了");
        return;
      }
      await send();
    }
    if (sheetFavoriteId === id) {
      sheetFavoriteId = "";
      closeSheet();
    }
    if (tab === "favorites") renderFavorites();
    toast("已删除");
  } catch (error) {
    toast(error.message || "删除失败");
  }
}

function applyRevisedFavorite(data) {
  if (!snapshot || !data?.item) return;
  const list = Array.isArray(payload().favoriteScripts) ? payload().favoriteScripts : [];
  snapshot = {
    revision: data.revision ?? snapshot.revision,
    updatedAt: data.updatedAt ?? snapshot.updatedAt,
    payload: {
      ...payload(),
      favoriteScripts: list.map((item) => (item.id === data.item.id ? data.item : item)),
    },
  };
  $("sync-meta").textContent = syncLabel();
}

async function submitRevise() {
  if (reviseBusy || !sheetFavoriteId) return;
  const id = sheetFavoriteId;
  reviseBusy = true;
  reviseStatus = "正在按你的要求改写，并继续打分…";
  reviseTone = "busy";
  syncReviseControls();
  try {
    const data = await api("/v1/favorites/revise", {
      method: "POST",
      token: session.accessToken,
      body: { id, note: reviseNote },
    });
    if (!data.unchanged) {
      try {
        await loadSnapshot();
      } catch {
        applyRevisedFavorite(data);
      }
    }
    reviseStatus = data.message || (data.unchanged ? "新稿没有超过原来的分数" : "已改写并打分");
    reviseTone = data.unchanged ? "warn" : "ok";
    if (tab === "favorites") renderFavorites();
    if (sheetFavoriteId === id && $("sheet")?.open) openFavorite(id);
    toast(reviseStatus);
  } catch (error) {
    reviseStatus = error.message || "改写失败";
    reviseTone = "warn";
    if (/conflict|刷新/.test(reviseStatus)) {
      try {
        await loadSnapshot();
        if (tab === "favorites") renderFavorites();
      } catch {
        /* 保留原来的错误说明 */
      }
    }
    syncReviseControls();
    toast(reviseStatus);
  } finally {
    reviseBusy = false;
    syncReviseControls();
  }
}

function openPlaybook(id) {
  const entry = playbookEntries().find((row) => row.id === id);
  if (!entry) return;
  const title = String(entry.source?.title || entry.analysisSummary || "经验").trim();
  $("sheet-title").textContent = title;
  const patterns = (Array.isArray(entry.patterns) ? entry.patterns : [])
    .map((line) => `<li>${escapeHtml(line)}</li>`)
    .join("");
  const url = String(entry.source?.url || "").trim();
  const link = /^https?:\/\//i.test(url)
    ? `<p><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">打开原作品</a></p>`
    : "";
  $("sheet-body").innerHTML = `
    <p class="meta">${escapeHtml(
      [entry.niche || "未分赛道", platformName(entry.source?.platform), formatFavoriteTime(entry.createdAt)]
        .filter(Boolean)
        .join(" · ")
    )}</p>
    ${link}
    <h3 class="section-label">可复用结论</h3>
    <p>${escapeHtml(entry.analysisSummary || "未填写")}</p>
    <h3 class="section-label">可复用套路</h3>
    ${patterns ? `<ul class="patterns">${patterns}</ul>` : `<p class="meta">未填写</p>`}
    ${
      String(entry.note || "").trim()
        ? `<h3 class="section-label">原文</h3><p>${escapeHtml(entry.note)}</p>`
        : ""
    }
  `;
  const foot = $("sheet-foot");
  foot.replaceChildren();
  const text = [
    entry.analysisSummary ? `结论：${entry.analysisSummary}` : "",
    patterns ? `套路：\n${(entry.patterns || []).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  addCopy(foot, "复制这条经验", () => text);
  showSheet();
}

function addCopy(foot, label, read) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "primary";
  button.textContent = label;
  button.addEventListener("click", () => copyText(read()));
  foot.appendChild(button);
}

function showSheet() {
  const sheet = $("sheet");
  if (typeof sheet.showModal === "function" && !sheet.open) sheet.showModal();
}

function closeSheet() {
  const sheet = $("sheet");
  if (sheet?.open) sheet.close();
}

$("panel").addEventListener("click", (ev) => {
  const remove = ev.target.closest("[data-remove-fav]");
  if (remove && $("panel").contains(remove)) {
    deleteFavorite(remove.dataset.removeFav);
    return;
  }
  const hit = ev.target.closest("[data-open]");
  if (!hit || !$("panel").contains(hit)) return;
  if (hit.dataset.kind === "fav") openFavorite(hit.dataset.open);
  if (hit.dataset.kind === "playbook") openPlaybook(hit.dataset.open);
});

document.querySelector(".tabbar").addEventListener("click", (ev) => {
  const button = ev.target.closest("[data-tab]");
  if (button) setTab(button.dataset.tab);
});

$("btn-refresh").addEventListener("click", () => {
  const button = $("btn-refresh");
  button.disabled = true;
  button.textContent = "刷新中";
  const url = new URL(location.href);
  url.searchParams.set("r", String(Date.now()));
  location.replace(url.href);
});

$("sheet-close").addEventListener("click", closeSheet);
$("sheet").addEventListener("click", (ev) => {
  if (ev.target === $("sheet")) closeSheet();
});
$("sheet").addEventListener("cancel", (ev) => {
  ev.preventDefault();
  closeSheet();
});

$("login-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const button = $("login-submit");
  const error = $("login-error");
  error.hidden = true;
  button.disabled = true;
  try {
    await login($("login-user").value.trim(), $("login-pass").value);
    $("login-pass").value = "";
    await loadSnapshot();
    showApp(true);
  } catch (err) {
    error.textContent = err.message || "登录失败";
    error.hidden = false;
  } finally {
    button.disabled = false;
  }
});

window.addEventListener("hashchange", () => {
  if (!session) return;
  const next = initialTab();
  if (next !== tab) setTab(next);
});

function showLoginError(message) {
  showApp(false);
  const box = $("login-error");
  box.textContent = message || "登录已失效，请重新登录";
  box.hidden = false;
}

async function boot() {
  $("login-user").value = localStorage.getItem(USER_KEY) || "";
  if (!session) {
    showApp(false);
    return;
  }
  try {
    if (!(await ensureSession()) || !session) {
      showLoginError("登录已失效，请重新登录");
      return;
    }
    await loadSnapshot();
    showApp(true);
  } catch (error) {
    if (!session || isAuthFailure(error)) {
      saveSession(null);
      showLoginError(error.message);
      return;
    }
    showApp(true);
    toast(error.message || "云端暂时没同步上");
  }
}

boot();
