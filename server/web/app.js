import { getProvider, inferProviderId, listProviders } from "./vendor/providers.js";
import { applySettingsToPayload, normalizeWebSettings } from "./settings-edit.js";
import { isAuthFailure } from "./session-policy.js";
import { compressPickImage } from "./vendor/pick-image.js";
import { PICK_CRITERIA, criteriaSelectionLabel, renderCriteriaFields, renderPickHtml } from "./vendor/pick-product.js";
import { renderDeskPlanHtml, renderDeskPlanText } from "./vendor/desk-plan.js";

const SESSION_KEY = "sv-web-auth";
const USER_KEY = "sv-web-username";
const PICK_CRITERIA_KEY = "sv-web-pick-criteria";
const TABS = ["pick", "desk", "settings"];
const DEFAULT_TAB = "desk";
const CUSTOM_MODEL = "__custom__";

const $ = (id) => document.getElementById(id);

let session = loadSession();
let snapshot = null;
let tab = initialTab();
let toastTimer = 0;
let pickShots = [];
let pickNiche = null;
let pickCriteria = null;
let pickResultHtml = "";
let pickBusy = false;
let pickNote = "";
let deskBusy = false;
let deskNote = "";
let deskResultHtml = "";
let showSecrets = false;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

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
    if (refreshed) return api(path, { method, body, token: session.accessToken, retry: false });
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

async function login(username, password) {
  const data = await api("/v1/auth/login", {
    method: "POST",
    body: { username, password },
    retry: false,
  });
  const accessToken = String(data.access_token || "").trim();
  const refreshToken = String(data.refresh_token || "").trim();
  if (!accessToken || !refreshToken) throw new Error(data.error || "登录失败");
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
    api("/v1/auth/logout", { method: "POST", body: { refresh_token: refresh }, retry: false }).catch(() => {});
  }
  showApp(false);
}

async function loadSnapshot() {
  const data = await api("/v1/snapshot", { token: session.accessToken });
  snapshot = { revision: data.revision, updatedAt: data.updatedAt, payload: data.payload };
}

async function savePayload(nextPayload) {
  const data = await api("/v1/snapshot", {
    method: "PUT",
    token: session.accessToken,
    body: { revision: snapshot?.revision, payload: nextPayload },
  });
  snapshot = {
    revision: data.revision,
    updatedAt: data.updatedAt,
    payload: nextPayload,
  };
}

function showApp(on) {
  show("login", !on);
  show("app", on);
  if (on) {
    $("sync-meta").textContent = session?.userName ? `${session.userName} · 已同步` : "已登录";
    setTab(tab);
  }
}

function setTab(next) {
  tab = TABS.includes(next) ? next : DEFAULT_TAB;
  if (location.hash !== `#${tab}`) history.replaceState(null, "", `#${tab}`);
  renderTab();
}

function renderTab() {
  for (const button of document.querySelectorAll(".tabbar button")) {
    button.setAttribute("aria-current", button.dataset.tab === tab ? "page" : "false");
  }
  if (tab === "pick") renderPick();
  else if (tab === "desk") renderDesk();
  else renderSettings();
}

function plans() {
  const list = Array.isArray(payload().deskPlans) ? payload().deskPlans : [];
  return [...list].sort((a, b) => String(b.savedAt || "").localeCompare(String(a.savedAt || "")));
}

function renderDesk() {
  const settings = payload().settings || {};
  const category = settings.defaultNiche === "饮品" ? "饮品" : "零食";
  const duration = Number(settings.defaultDurationSec) === 15 ? 15 : 28;
  const saved = plans()
    .slice(0, 8)
    .map(
      (plan) => `<article class="card">
        <h3>${escapeHtml(plan.name || "未命名")} · ${escapeHtml(plan.category || "")} · ${Number(plan.durationSec) || ""}秒</h3>
        <p>${escapeHtml(plan.cover?.hook || plan.cover?.line || "")}</p>
        <button type="button" data-open="${escapeHtml(plan.id)}">查看</button>
      </article>`
    )
    .join("");
  $("panel").innerHTML = `
    <div class="page-head"><h2>脚本与封面</h2></div>
    <label>品类
      <select id="desk-category">
        <option value="零食" ${category === "零食" ? "selected" : ""}>零食</option>
        <option value="饮品" ${category === "饮品" ? "selected" : ""}>饮品</option>
      </select>
    </label>
    <label>时长
      <select id="desk-duration">
        <option value="15" ${duration === 15 ? "selected" : ""}>15 秒</option>
        <option value="28" ${duration === 28 ? "selected" : ""}>28 秒</option>
      </select>
    </label>
    <label>产品名 <input id="desk-name" type="text" maxlength="40" /></label>
    <label>这一个卖点 <textarea id="desk-point" maxlength="300" placeholder="包装上看得见的"></textarea></label>
    <label>其他看得见的事实 <textarea id="desk-facts" rows="3"></textarea></label>
    <button type="button" class="primary" id="desk-submit" ${deskBusy ? "disabled" : ""}>${deskBusy ? "正在生成…" : "生成脚本和封面"}</button>
    <p class="hint">${escapeHtml(deskNote)}</p>
    <div id="desk-result">${deskResultHtml}</div>
    <h2>最近的方案</h2>
    <div class="list">${saved || `<p class="empty">还没有保存的方案。</p>`}</div>
  `;
  $("panel").querySelector("#desk-submit").addEventListener("click", submitDesk);
  $("panel").querySelector(".list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-open]");
    if (!button) return;
    const plan = plans().find((item) => item.id === button.dataset.open);
    if (!plan) return;
    deskResultHtml = renderDeskPlanHtml(plan);
    deskNote = plan.name || "";
    renderDesk();
  });
}

async function submitDesk() {
  if (deskBusy) return;
  const body = {
    category: $("panel").querySelector("#desk-category").value,
    durationSec: Number($("panel").querySelector("#desk-duration").value),
    name: $("panel").querySelector("#desk-name").value.trim(),
    sellingPoint: $("panel").querySelector("#desk-point").value.trim(),
    visibleFacts: $("panel").querySelector("#desk-facts").value.trim(),
  };
  deskBusy = true;
  deskNote = "正在生成…";
  deskResultHtml = "";
  renderDesk();
  try {
    const data = await api("/v1/desk-plan", { method: "POST", token: session.accessToken, body });
    const plan = {
      id: crypto.randomUUID(),
      savedAt: new Date().toISOString(),
      ...body,
      beats: data.result.beats,
      cover: data.result.cover,
      compliance: data.result.compliance,
    };
    const next = {
      version: 2,
      settings: payload().settings || {},
      deskPlans: [plan, ...plans()].slice(0, 30),
      clientUpdatedAt: new Date().toISOString(),
    };
    await savePayload(next);
    deskResultHtml = renderDeskPlanHtml(plan) + `<button type="button" id="desk-copy">复制这版</button>`;
    deskNote = "已生成，并写进云端。";
    renderDesk();
    $("panel").querySelector("#desk-copy")?.addEventListener("click", async () => {
      await navigator.clipboard.writeText(renderDeskPlanText(plan));
      toast("已复制");
    });
  } catch (error) {
    deskNote = error.message || "生成失败";
    renderDesk();
  } finally {
    deskBusy = false;
    const button = $("panel")?.querySelector("#desk-submit");
    if (button) button.disabled = false;
  }
}

function renderPick() {
  const settings = payload().settings || {};
  if (pickNiche == null) pickNiche = String(settings.defaultNiche || "零食");
  const thumbs = pickShots
    .map(
      (shot, index) => `<figure class="pick-thumb">
        <img src="${shot.url}" alt="截图 ${index + 1}" />
        <button type="button" data-remove="${index}">去掉</button>
      </figure>`
    )
    .join("");
  $("panel").innerHTML = `
    <div class="page-head"><h2>选品</h2><span>${pickShots.length ? `${pickShots.length} 张` : ""}</span></div>
    <label>品类 <input id="pick-niche" type="text" value="${escapeHtml(pickNiche)}" /></label>
    <details class="pick-criteria-fold">
      <summary><span>打分标准</span><span>${criteriaSelectionLabel(currentPickCriteria())}</span></summary>
      <div class="pick-criteria">${renderCriteriaFields(currentPickCriteria())}</div>
    </details>
    <label class="pick-file">添加截图 <input id="pick-files" type="file" accept="image/*" multiple /></label>
    <div id="pick-thumbs" class="pick-thumbs">${thumbs}</div>
    <button type="button" class="primary" id="pick-submit" ${pickBusy ? "disabled" : ""}>${pickBusy ? "正在识图…" : "识别并打分"}</button>
    <button type="button" id="pick-clear">清空截图</button>
    <p class="hint">${escapeHtml(pickNote)}</p>
    <div id="pick-result">${pickResultHtml}</div>
  `;
  $("panel").querySelector("#pick-niche").addEventListener("input", (event) => {
    pickNiche = event.target.value;
  });
  $("panel").querySelector("#pick-files").addEventListener("change", async (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = "";
    for (const file of files.slice(0, 6 - pickShots.length)) {
      try {
        pickShots.push({ url: await compressPickImage(file) });
      } catch (error) {
        pickNote = error.message || "这张图读不了";
      }
    }
    renderPick();
  });
  $("panel").querySelector("#pick-thumbs").addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove]");
    if (!button) return;
    pickShots.splice(Number(button.dataset.remove), 1);
    renderPick();
  });
  $("panel").querySelector("#pick-submit").addEventListener("click", submitPick);
  $("panel").querySelector("#pick-clear").addEventListener("click", () => {
    pickShots.length = 0;
    pickResultHtml = "";
    pickNote = "";
    renderPick();
  });
}

function currentPickCriteria() {
  if (Array.isArray(pickCriteria)) return pickCriteria;
  try {
    const raw = JSON.parse(localStorage.getItem(PICK_CRITERIA_KEY) || "null");
    if (Array.isArray(raw)) return raw;
  } catch {
    /* 没有存过 */
  }
  return PICK_CRITERIA.map((item) => item.id);
}

async function submitPick() {
  if (pickBusy || !pickShots.length) {
    pickNote = pickShots.length ? pickNote : "先添加这个品的截图。";
    renderPick();
    return;
  }
  pickBusy = true;
  pickNote = "正在识图…";
  pickResultHtml = "";
  renderPick();
  try {
    const data = await api("/v1/pick", {
      method: "POST",
      token: session.accessToken,
      body: {
        images: pickShots.map((shot) => shot.url),
        niche: String(pickNiche || "").trim(),
        criteria: currentPickCriteria(),
      },
    });
    pickResultHtml = renderPickHtml(data.result);
    pickNote = data.result?.status === "incomplete" ? "信息不够，先别打分。" : "打分完成。";
  } catch (error) {
    pickNote = error.message || "选品失败";
  } finally {
    pickBusy = false;
    renderPick();
  }
}

function optionTags(items, selected) {
  return items
    .map(
      (item) =>
        `<option value="${escapeHtml(item.id)}"${item.id === selected ? " selected" : ""}>${escapeHtml(item.label)}</option>`
    )
    .join("");
}

function syncProviderFields(root, providerId, model) {
  const provider = getProvider(providerId);
  const state = modelState(providerId, model);
  const hint = root.querySelector("#provider-hint");
  hint.textContent = "";
  const baseWrap = root.querySelector("#base-url-wrap");
  baseWrap.hidden = provider.id !== "custom";
  if (provider.id !== "custom") root.querySelector("#apiBaseUrl").value = provider.apiBaseUrl || "";
  const select = root.querySelector("#model");
  select.innerHTML = optionTags(state.options, state.selected);
  select.value = state.selected;
  root.querySelector("#custom-model-wrap").hidden = state.selected !== CUSTOM_MODEL;
  if (state.selected === CUSTOM_MODEL) root.querySelector("#customModel").value = state.custom;
}

function syncFoldMeta(root) {
  const niche = root.querySelector("#defaultNiche").value === "饮品" ? "饮品" : "零食";
  const sec = root.querySelector("#defaultDurationSec").value || "28";
  root.querySelector("#fold-meta-create").textContent = `${niche} · ${sec} 秒`;
  const provider = getProvider(root.querySelector("#providerId").value);
  const modelSel = root.querySelector("#model").value;
  const model =
    modelSel === CUSTOM_MODEL
      ? root.querySelector("#customModel").value.trim() || "未填模型"
      : modelSel || "未填模型";
  root.querySelector("#fold-meta-api").textContent = `${provider.label || "模型"} · ${model}`;
}

function readSettingsForm(root) {
  return {
    providerId: root.querySelector("#providerId").value,
    apiBaseUrl: root.querySelector("#apiBaseUrl").value,
    apiKey: root.querySelector("#apiKey").value,
    model: root.querySelector("#model").value,
    customModel: root.querySelector("#customModel").value,
    defaultNiche: root.querySelector("#defaultNiche").value,
    defaultDurationSec: root.querySelector("#defaultDurationSec").value,
  };
}

function setSettingsError(text) {
  const el = $("settings-error");
  if (!el) return;
  el.hidden = !text;
  el.textContent = text || "";
}

function renderSettings() {
  const settings = payload().settings || {};
  const storedProvider = String(settings.providerId || "").trim();
  const providerId =
    storedProvider && getProvider(storedProvider).id === storedProvider
      ? storedProvider
      : inferProviderId(settings.apiBaseUrl) || "deepseek";
  const state = modelState(providerId, settings.model);
  const niche = settings.defaultNiche === "饮品" ? "饮品" : "零食";
  const duration = Number(settings.defaultDurationSec) === 15 ? "15" : "28";
  const secretType = showSecrets ? "text" : "password";
  const apiModel = state.selected === CUSTOM_MODEL ? state.custom || "未填模型" : state.selected || "未填模型";
  $("panel").innerHTML = `
    <form id="settings-form" class="settings-form" novalidate>
      <div class="page-head"><h2>设置</h2></div>
      <details class="settings-fold" id="fold-create">
        <summary>
          <span class="settings-fold-title">桌拍默认</span>
          <span class="settings-fold-meta" id="fold-meta-create">${escapeHtml(niche)} · ${duration} 秒</span>
        </summary>
        <div class="settings-fold-body">
          <label>默认品类
            <select id="defaultNiche">
              <option value="零食"${niche === "零食" ? " selected" : ""}>零食</option>
              <option value="饮品"${niche === "饮品" ? " selected" : ""}>饮品</option>
            </select>
          </label>
          <label>默认时长（秒）
            <input id="defaultDurationSec" type="number" min="15" max="28" step="13" inputmode="numeric" value="${duration}" />
          </label>
          <div class="presets" id="duration-presets">
            <span class="hint">快捷</span>
            <button type="button" data-sec="15">15 秒</button>
            <button type="button" data-sec="28">28 秒</button>
          </div>
        </div>
      </details>
      <details class="settings-fold" id="fold-api" open>
        <summary>
          <span class="settings-fold-title">模型与 API</span>
          <span class="settings-fold-meta" id="fold-meta-api">${escapeHtml(getProvider(providerId).label || providerId)} · ${escapeHtml(apiModel)}</span>
        </summary>
        <div class="settings-fold-body">
          <label>服务商
            <select id="providerId">
              ${optionTags(listProviders().map((item) => ({ id: item.id, label: item.label })), providerId)}
            </select>
          </label>
          <p class="hint" id="provider-hint"></p>
          <label id="base-url-wrap"${providerId === "custom" ? "" : " hidden"}>API Base URL
            <input id="apiBaseUrl" type="text" value="${escapeHtml(settings.apiBaseUrl || "")}" placeholder="https://api.example.com/v1" autocomplete="off" spellcheck="false" />
          </label>
          <label>对话模型
            <select id="model">${optionTags(state.options, state.selected)}</select>
          </label>
          <label id="custom-model-wrap"${state.selected === CUSTOM_MODEL ? "" : " hidden"}>自定义模型 / 接入点 ID
            <input id="customModel" type="text" value="${escapeHtml(state.custom)}" placeholder="例如 ep-xxxxxxxx" autocomplete="off" spellcheck="false" />
          </label>
          <label>对话 Key
            <input id="apiKey" type="${secretType}" value="${escapeHtml(settings.apiKey || "")}" autocomplete="off" spellcheck="false" />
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
        <div class="settings-fold-body">
          <div class="row-actions">
            <button type="button" id="btn-logout">退出登录</button>
          </div>
        </div>
      </details>
    </form>
  `;
  const form = $("settings-form");
  syncProviderFields(form, providerId, settings.model);
  form.querySelector("#providerId").addEventListener("change", () => {
    const id = form.querySelector("#providerId").value;
    syncProviderFields(form, id, getProvider(id).models?.[0]?.id || "");
    syncFoldMeta(form);
  });
  form.querySelector("#model").addEventListener("change", () => {
    const custom = form.querySelector("#model").value === CUSTOM_MODEL;
    form.querySelector("#custom-model-wrap").hidden = !custom;
    if (custom && !form.querySelector("#customModel").value) form.querySelector("#customModel").focus();
    syncFoldMeta(form);
  });
  form.querySelector("#duration-presets").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-sec]");
    if (!button) return;
    form.querySelector("#defaultDurationSec").value = button.dataset.sec;
    syncFoldMeta(form);
  });
  form.addEventListener("input", () => syncFoldMeta(form));
  form.addEventListener("change", () => syncFoldMeta(form));
  form.querySelector("#btn-secrets").addEventListener("click", () => {
    showSecrets = !showSecrets;
    form.querySelector("#apiKey").type = showSecrets ? "text" : "password";
    form.querySelector("#btn-secrets").textContent = showSecrets ? "隐藏密钥" : "显示密钥";
  });
  form.querySelector("#btn-logout").addEventListener("click", () => logout());
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("#settings-save");
    const parsed = normalizeWebSettings(readSettingsForm(form), getProvider);
    if (!parsed.ok) {
      setSettingsError(parsed.error);
      const fold = form.querySelector(/品类|时长/.test(parsed.error) ? "#fold-create" : "#fold-api");
      if (fold) fold.open = true;
      return;
    }
    setSettingsError("");
    button.disabled = true;
    button.textContent = "正在保存…";
    try {
      await savePayload(applySettingsToPayload(payload(), parsed.settings));
      $("sync-meta").textContent = session?.userName ? `${session.userName} · 已同步` : "已登录";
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

function modelState(providerId, model) {
  const models = getProvider(providerId).models || [];
  const current = String(model || "").trim();
  const known = models.some((item) => item.id === current);
  const selected = known ? current : current ? CUSTOM_MODEL : models[0]?.id || CUSTOM_MODEL;
  return {
    options: [...models.map((item) => ({ id: item.id, label: item.label })), { id: CUSTOM_MODEL, label: "其他 / 手动输入…" }],
    selected,
    custom: selected === CUSTOM_MODEL ? current : "",
  };
}

document.querySelector(".tabbar").addEventListener("click", (event) => {
  const button = event.target.closest("[data-tab]");
  if (button) setTab(button.dataset.tab);
});

$("btn-refresh").addEventListener("click", async () => {
  try {
    await loadSnapshot();
    renderTab();
    toast("已刷新");
  } catch (error) {
    toast(error.message || "刷新失败");
  }
});

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("login-error").hidden = true;
  try {
    await login($("login-user").value.trim(), $("login-pass").value);
    await loadSnapshot();
    showApp(true);
  } catch (error) {
    $("login-error").hidden = false;
    $("login-error").textContent = error.message || "登录失败";
  }
});

const remembered = localStorage.getItem(USER_KEY);
if (remembered) $("login-user").value = remembered;

if (session) {
  ensure().catch(() => showApp(false));
}

async function ensure() {
  const exp = Number(session?.expiresAt) || 0;
  if (exp && Date.now() > exp - 60_000) {
    const ok = await refreshSession();
    if (!ok) {
      showApp(false);
      return;
    }
  }
  await loadSnapshot();
  showApp(true);
}
