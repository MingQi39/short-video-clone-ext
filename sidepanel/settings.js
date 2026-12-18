import { DEFAULT_SETTINGS, getSettings, saveSettings } from "../shared/settings.js";
import { listProviders, getProvider, DEFAULT_PROVIDER_ID } from "../shared/providers.js";
import { DEFAULT_SYNC_BASE_URL, isSyncActive } from "../shared/sync.js";
import {
  loginWithPassword,
  logoutAccount,
  autoSyncIfLoggedIn,
  isLoggedIn,
  rememberedUsername,
} from "../shared/auth.js";

const $ = (id) => document.getElementById(id);
const CUSTOM_MODEL_VALUE = "__custom__";

function setMsg(text, kind = "") {
  $("msg").textContent = text;
  $("msg").className = `msg${kind ? ` ${kind}` : ""}`;
}

function renderAccountUi(settings) {
  const loggedIn = isLoggedIn(settings);
  $("account-logged-out").classList.toggle("hidden", loggedIn);
  $("account-logged-in").classList.toggle("hidden", !loggedIn);
  $("account-label").textContent = loggedIn
    ? `已登录：${settings.authUserName || settings.authUsernameRemember || "用户"}`
    : "";
  const note = isSyncActive(settings) ? "已与云端同步" : "未登录 · 登录后自动与云端同步";
  $("sync-meta").textContent = note;
}

function fillProviderSelect() {
  $("providerId").innerHTML = listProviders()
    .map((provider) => `<option value="${provider.id}">${provider.label}</option>`)
    .join("");
}

function fillModelSelect(providerId, selectedModel) {
  const models = getProvider(providerId).models || [];
  $("model").innerHTML =
    models.map((model) => `<option value="${model.id}">${model.label}</option>`).join("") +
    `<option value="${CUSTOM_MODEL_VALUE}">其他 / 手动输入…</option>`;
  const known = models.some((model) => model.id === selectedModel);
  if (selectedModel && known) {
    $("model").value = selectedModel;
    $("custom-model-wrap").classList.add("hidden");
    $("customModel").value = "";
  } else {
    $("model").value = CUSTOM_MODEL_VALUE;
    $("custom-model-wrap").classList.remove("hidden");
    $("customModel").value = selectedModel || "";
  }
}

function syncProviderUi(providerId, selectedModel) {
  const provider = getProvider(providerId);
  $("provider-hint").textContent = "";
  $("base-url-wrap").classList.toggle("hidden", provider.id !== "custom");
  if (provider.id !== "custom") $("apiBaseUrl").value = provider.apiBaseUrl;
  fillModelSelect(providerId, selectedModel);
}

function fillForm(settings) {
  const providerId = settings.providerId || DEFAULT_PROVIDER_ID;
  $("providerId").value = providerId;
  $("apiBaseUrl").value = settings.apiBaseUrl || "";
  $("apiKey").value = settings.apiKey || "";
  $("asrApiKey").value = settings.asrApiKey || "";
  $("defaultNiche").value = settings.defaultNiche === "饮品" ? "饮品" : "零食";
  $("defaultDurationSec").value = Number(settings.defaultDurationSec) === 15 ? "15" : "28";
  $("syncBaseUrl").value = settings.syncBaseUrl || DEFAULT_SYNC_BASE_URL;
  const remembered = rememberedUsername(settings);
  if (remembered) $("authUsername").value = remembered;
  $("authPassword").value = "";
  renderAccountUi(settings);
  syncProviderUi(providerId, settings.model || "");
}

function readForm() {
  const providerId = $("providerId").value || DEFAULT_PROVIDER_ID;
  const provider = getProvider(providerId);
  const modelSel = $("model").value;
  const model = modelSel === CUSTOM_MODEL_VALUE ? $("customModel").value.trim() : modelSel.trim();
  return {
    providerId,
    apiBaseUrl: provider.id === "custom" ? $("apiBaseUrl").value.trim() : provider.apiBaseUrl,
    apiKey: $("apiKey").value.trim(),
    asrApiKey: $("asrApiKey").value.trim(),
    model,
    defaultNiche: $("defaultNiche").value,
    defaultDurationSec: Number($("defaultDurationSec").value),
    syncBaseUrl: $("syncBaseUrl").value.trim() || DEFAULT_SYNC_BASE_URL,
  };
}

async function load() {
  fillProviderSelect();
  const settings = await getSettings();
  fillForm(settings);
  autoSyncIfLoggedIn()
    .then(() => getSettings())
    .then((next) => fillForm(next))
    .catch(() => {});
}

$("providerId").addEventListener("change", () => {
  syncProviderUi($("providerId").value, "");
});

$("model").addEventListener("change", () => {
  const custom = $("model").value === CUSTOM_MODEL_VALUE;
  $("custom-model-wrap").classList.toggle("hidden", !custom);
});

$("settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const settings = await saveSettings(readForm());
    fillForm(settings);
    setMsg("已保存", "ok");
    const synced = await autoSyncIfLoggedIn();
    if (synced && synced.ok === false && synced.error) setMsg(synced.error, "error");
  } catch (error) {
    setMsg(error?.message || "保存失败", "error");
  }
});

$("btn-login").addEventListener("click", async () => {
  setMsg("正在登录…");
  const result = await loginWithPassword({
    username: $("authUsername").value.trim(),
    password: $("authPassword").value,
    syncBaseUrl: $("syncBaseUrl").value.trim() || DEFAULT_SYNC_BASE_URL,
  });
  const settings = await getSettings();
  fillForm(settings);
  setMsg(result.ok ? "已登录" : result.error || "登录失败", result.ok ? "ok" : "error");
});

$("btn-sync-now").addEventListener("click", async () => {
  const result = await autoSyncIfLoggedIn();
  const settings = await getSettings();
  fillForm(settings);
  setMsg(result?.ok === false ? result.error || "同步失败" : "已同步", result?.ok === false ? "error" : "ok");
});

$("btn-logout").addEventListener("click", async () => {
  await logoutAccount();
  const settings = await getSettings();
  fillForm(settings);
  setMsg("已退出");
});

load().catch((error) => setMsg(error?.message || "设置读取失败", "error"));

void DEFAULT_SETTINGS;
