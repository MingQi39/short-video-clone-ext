import {
  DEFAULT_SETTINGS,
  getSettings,
  saveSettings,
  normalizeDurationSec,
  normalizeMinViralScore,
} from "../shared/settings.js";
import { BUILTIN_PROMPT } from "../shared/builtin-prompt.js";
import {
  listProviders,
  getProvider,
  DEFAULT_PROVIDER_ID,
} from "../shared/providers.js";
import { DEFAULT_ASR_RESOURCE_ID } from "../shared/asr.js";
import { pushToCloud, isSyncActive, DEFAULT_SYNC_BASE_URL } from "../shared/sync.js";
import {
  loginWithPassword,
  logoutAccount,
  autoSyncIfLoggedIn,
  isLoggedIn,
} from "../shared/auth.js";

const $ = (id) => document.getElementById(id);
const msg = $("msg");
const CUSTOM_MODEL_VALUE = "__custom__";

function setMsg(text, kind = "") {
  msg.textContent = text;
  msg.className = `msg${kind ? ` ${kind}` : ""}`;
}

function formatTs(v) {
  if (!v) return "—";
  const n = typeof v === "number" ? v : Date.parse(v);
  if (!Number.isFinite(n)) return String(v);
  return new Date(n).toLocaleString();
}

function renderAccountUi(settings) {
  const loggedIn = isLoggedIn(settings);
  $("account-logged-out")?.classList.toggle("hidden", loggedIn);
  $("account-logged-in")?.classList.toggle("hidden", !loggedIn);
  if ($("account-label")) {
    $("account-label").textContent = loggedIn
      ? `已登录：${settings.authUserName || settings.authUsernameRemember || "用户"}`
      : "";
  }
}

function renderSyncMeta(settings, note = "") {
  const el = $("sync-meta");
  if (!el) return;
  if (!isSyncActive(settings)) {
    el.textContent = note || "未登录 · 登录后自动与云端同步";
    el.className = "hint";
    return;
  }
  const base = `已同步 · 修订 ${settings.syncRevision || 0} · 云端更新 ${formatTs(
    settings.syncUpdatedAt
  )} · 拉取 ${formatTs(settings.syncLastPulledAt)} · 推送 ${formatTs(
    settings.syncLastPushedAt
  )}`;
  el.textContent = note ? `${base} · ${note}` : base;
  el.className = note.includes("失败") || note.includes("无效") ? "hint msg error" : "hint msg ok";
}

async function saveSyncBaseUrlOnly() {
  return saveSettings({
    syncBaseUrl: $("syncBaseUrl").value.trim() || DEFAULT_SYNC_BASE_URL,
  });
}

function setAccountBusy(busy) {
  ["btn-login", "btn-sync-now", "btn-logout"].forEach((id) => {
    const btn = $(id);
    if (btn) btn.disabled = Boolean(busy);
  });
}

function fillProviderSelect() {
  $("providerId").innerHTML = listProviders()
    .map((p) => `<option value="${p.id}">${p.label}</option>`)
    .join("");
}

function fillModelSelect(providerId, selectedModel) {
  const provider = getProvider(providerId);
  const models = provider.models || [];
  $("model").innerHTML =
    models.map((m) => `<option value="${m.id}">${m.label}</option>`).join("") +
    `<option value="${CUSTOM_MODEL_VALUE}">其他 / 手动输入…</option>`;

  const known = models.some((m) => m.id === selectedModel);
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
  $("provider-hint").textContent =
    provider.id === "custom"
      ? "自定义需填写兼容 OpenAI 的 Base URL（通常以 /v1 结尾）。"
      : `对话 Base URL 自动使用：${provider.apiBaseUrl}${provider.note ? `。${provider.note}` : ""}`;

  if (provider.id === "custom") {
    $("base-url-wrap").classList.remove("hidden");
  } else {
    $("base-url-wrap").classList.add("hidden");
    $("apiBaseUrl").value = provider.apiBaseUrl;
  }
  fillModelSelect(providerId, selectedModel);
}

function fillForm(settings) {
  const providerId = settings.providerId || DEFAULT_PROVIDER_ID;
  $("providerId").value = providerId;
  $("apiBaseUrl").value = settings.apiBaseUrl || getProvider(providerId).apiBaseUrl || "";
  $("apiKey").value = settings.apiKey || "";
  $("asrApiKey").value = settings.asrApiKey || "";
  $("asrResourceId").value = settings.asrResourceId || DEFAULT_ASR_RESOURCE_ID;
  $("asrAutoOnExtract").checked = settings.asrAutoOnExtract !== false;
  $("defaultNiche").value = settings.defaultNiche || "";
  $("defaultDurationSec").value = settings.defaultDurationSec ?? DEFAULT_SETTINGS.defaultDurationSec;
  $("minViralScore").value = settings.minViralScore ?? DEFAULT_SETTINGS.minViralScore;
  $("customPrompt").value = settings.customPrompt || "";
  $("useBuiltinPrompt").checked = settings.useBuiltinPrompt !== false;
  $("syncBaseUrl").value = settings.syncBaseUrl || DEFAULT_SYNC_BASE_URL;
  $("authUsername").value = settings.authUsernameRemember || "hmq";
  $("authPassword").value = "";
  renderAccountUi(settings);
  renderSyncMeta(settings);
  syncProviderUi(providerId, settings.model || "");
  syncSettingsFolds(settings);
}

function syncSettingsFolds(settings) {
  const fold = $("fold-models-api");
  if (!fold || !settings) return;
  const needApi =
    !String(settings.apiKey || "").trim() || !String(settings.model || "").trim();
  fold.open = needApi;
}

function readForm() {
  const providerId = $("providerId").value || DEFAULT_PROVIDER_ID;
  const provider = getProvider(providerId);
  const modelSel = $("model").value;
  const model =
    modelSel === CUSTOM_MODEL_VALUE
      ? $("customModel").value.trim()
      : modelSel.trim();

  return {
    providerId,
    apiBaseUrl:
      provider.id === "custom"
        ? $("apiBaseUrl").value.trim()
        : provider.apiBaseUrl,
    apiKey: $("apiKey").value.trim(),
    model,
    asrApiKey: $("asrApiKey").value.trim(),
    asrResourceId: $("asrResourceId").value || DEFAULT_ASR_RESOURCE_ID,
    asrAutoOnExtract: $("asrAutoOnExtract").checked,
    defaultNiche: $("defaultNiche").value.trim(),
    defaultDurationSec: $("defaultDurationSec").value,
    minViralScore: $("minViralScore").value,
    customPrompt: $("customPrompt").value,
    useBuiltinPrompt: $("useBuiltinPrompt").checked,
    syncBaseUrl: $("syncBaseUrl").value.trim() || DEFAULT_SYNC_BASE_URL,
  };
}

async function refreshFormFromStorage() {
  const settings = await getSettings();
  fillForm(settings);
  return settings;
}

async function load() {
  fillProviderSelect();
  try {
    fillForm(await getSettings());
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  }
}

$("providerId").addEventListener("change", () => {
  const providerId = $("providerId").value;
  const defaultModel = getProvider(providerId).models[0]?.id || "";
  syncProviderUi(providerId, defaultModel);
});

$("model").addEventListener("change", () => {
  $("custom-model-wrap").classList.toggle("hidden", $("model").value !== CUSTOM_MODEL_VALUE);
});

$("duration-presets").addEventListener("click", (ev) => {
  const btn = ev.target.closest("button[data-sec]");
  if (!btn) return;
  $("defaultDurationSec").value = btn.dataset.sec;
});

$("btn-clear-chat-key").addEventListener("click", async () => {
  try {
    await saveSettings({ apiKey: "" });
    $("apiKey").value = "";
    setMsg("已清除对话 API Key", "ok");
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  }
});

$("btn-clear-asr-key").addEventListener("click", async () => {
  try {
    await saveSettings({ asrApiKey: "" });
    $("asrApiKey").value = "";
    setMsg("已清除 ASR API Key", "ok");
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  }
});

$("btn-restore-builtin").addEventListener("click", async () => {
  $("customPrompt").value = BUILTIN_PROMPT;
  $("useBuiltinPrompt").checked = true;
  try {
    await saveSettings({ customPrompt: BUILTIN_PROMPT, useBuiltinPrompt: true });
    setMsg("已恢复内置默认 Prompt", "ok");
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  }
});

$("settings-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const partial = readForm();
  const dur = normalizeDurationSec(partial.defaultDurationSec);
  if (!dur.ok) {
    setMsg(dur.error, "error");
    return;
  }
  if (!partial.model) {
    setMsg("请选择或填写对话模型", "error");
    return;
  }
  if (partial.providerId === "custom" && !partial.apiBaseUrl) {
    setMsg("自定义服务商请填写 Base URL", "error");
    return;
  }
  partial.defaultDurationSec = dur.value;
  const minV = normalizeMinViralScore(partial.minViralScore);
  if (!minV.ok) {
    setMsg(minV.error, "error");
    return;
  }
  partial.minViralScore = minV.value;
  try {
    const saved = await saveSettings(partial);
    let kind = "ok";
    let extra = "";
    if (isSyncActive(saved)) {
      const pushed = await pushToCloud(saved);
      if (pushed.ok) extra = ` · 已推送云端 (r${pushed.revision})`;
      else {
        kind = "error";
        extra = pushed.conflict
          ? ` · 推送冲突：${pushed.error}`
          : ` · 推送失败：${pushed.error}`;
      }
    }
    await refreshFormFromStorage();
    setMsg(`已保存${extra}`, kind);
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  }
});

$("btn-login").addEventListener("click", async () => {
  setAccountBusy(true);
  try {
    await saveSyncBaseUrlOnly();
    const r = await loginWithPassword({
      username: $("authUsername").value.trim(),
      password: $("authPassword").value,
      syncBaseUrl: $("syncBaseUrl").value.trim(),
    });
    const s = await refreshFormFromStorage();
    if (!r.ok) {
      renderSyncMeta(s, `登录失败：${r.error}`);
      setMsg(r.error || "登录失败", "error");
      return;
    }
    const syncNote = r.sync?.action ? `同步：${r.sync.action}` : "登录成功，已自动同步";
    renderSyncMeta(s, syncNote);
    setMsg("登录成功，已与云端同步", "ok");
    $("authPassword").value = "";
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  } finally {
    setAccountBusy(false);
  }
});

$("btn-sync-now").addEventListener("click", async () => {
  setAccountBusy(true);
  try {
    await saveSyncBaseUrlOnly();
    const r = await autoSyncIfLoggedIn();
    const s = await refreshFormFromStorage();
    if (!r.ok) {
      renderSyncMeta(s, `同步失败：${r.error}`);
      setMsg(r.error || "同步失败", "error");
      return;
    }
    const note = r.skipped ? "未登录" : `完成 (${r.action || "ok"})`;
    renderSyncMeta(s, note);
    setMsg(r.skipped ? "请先登录" : "已与云端同步", r.skipped ? "error" : "ok");
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  } finally {
    setAccountBusy(false);
  }
});

$("btn-logout").addEventListener("click", async () => {
  setAccountBusy(true);
  try {
    await logoutAccount();
    const s = await refreshFormFromStorage();
    renderSyncMeta(s, "已退出");
    setMsg("已退出登录", "ok");
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  } finally {
    setAccountBusy(false);
  }
});

load();