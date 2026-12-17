import {
  DEFAULT_SETTINGS,
  getSettings,
  saveSettings,
  normalizeDurationSec,
  normalizeMinViralScore,
} from "../shared/settings.js";
import { BUILTIN_PROMPT } from "../shared/builtin-prompt.js";
import { resolvePromptMode } from "../shared/prompt.js";
import { MSG } from "../shared/messages.js";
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
  rememberedUsername,
} from "../shared/auth.js";

const $ = (id) => document.getElementById(id);
const msg = $("msg");
const CUSTOM_MODEL_VALUE = "__custom__";

function setMsg(text, kind = "") {
  msg.textContent = text;
  msg.className = `msg${kind ? ` ${kind}` : ""}`;
}

function friendlySyncLine(settings, note = "") {
  const bad =
    note &&
    /失败|无效|冲突|请先登录|登录失败|登录已失效/.test(note);
  if (bad) return note.replace(/\s*·\s*完成\s*\([^)]*\)\s*$/i, "").trim();

  if (!isSyncActive(settings)) {
    return note || "未登录 · 登录后自动与云端同步";
  }
  return "已与云端同步";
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
  const text = friendlySyncLine(settings, note);
  el.textContent = text;
  const isError = /失败|无效|冲突|请先登录|登录失败|登录已失效/.test(text);
  el.className = isError ? "hint msg error" : isSyncActive(settings) ? "hint msg ok" : "hint";
}

async function saveSyncBaseUrlOnly() {
  return saveSettings({
    syncBaseUrl: $("syncBaseUrl").value.trim() || DEFAULT_SYNC_BASE_URL,
  });
}

/** 登录或拉取云端前先落盘，避免云端旧快照把框里还没保存的 Prompt 盖掉。 */
async function persistCreatorFields() {
  const partial = {
    customPrompt: $("customPrompt").value,
    promptMode: currentPromptMode(),
    useBuiltinPrompt: currentPromptMode() !== "replace",
    defaultNiche: $("defaultNiche").value.trim(),
  };
  const dur = normalizeDurationSec($("defaultDurationSec").value);
  if (dur.ok) partial.defaultDurationSec = dur.value;
  const minV = normalizeMinViralScore($("minViralScore").value);
  if (minV.ok) partial.minViralScore = minV.value;
  return saveSettings(partial);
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
  const promptMode = resolvePromptMode(settings);
  $("promptModeAppend").checked = promptMode !== "replace";
  $("promptModeReplace").checked = promptMode === "replace";
  const storedPrompt = settings.customPrompt || "";
  $("customPrompt").value =
    promptMode !== "replace" && storedPrompt.trim() === BUILTIN_PROMPT.trim() ? "" : storedPrompt;
  syncPromptModeUi();
  $("syncBaseUrl").value = settings.syncBaseUrl || DEFAULT_SYNC_BASE_URL;
  const remembered = rememberedUsername(settings);
  if (remembered) $("authUsername").value = remembered;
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
    promptMode: currentPromptMode(),
    useBuiltinPrompt: currentPromptMode() !== "replace",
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
    let settings = await getSettings();
    fillForm(settings);
    if (isLoggedIn(settings)) {
      autoSyncIfLoggedIn()
        .then(() => refreshFormFromStorage())
        .catch(() => {});
    }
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

function currentPromptMode() {
  return $("promptModeReplace").checked ? "replace" : "append";
}

function syncPromptModeUi() {
  const replace = currentPromptMode() === "replace";
  $("customPromptLabel").textContent = replace ? "自己的 Prompt" : "补充要求";
  $("customPrompt").placeholder = replace
    ? "按下方变量写完整条 Prompt，例如：为{{赛道}}写{{时长}}秒口播，原文标题是{{原文标题}}"
    : "例如：我希望能吸引女性粉丝，做女性成长博主。留空则只用内置 Prompt";
  $("customPromptHint").textContent = replace
    ? "自己的 Prompt 要按下面的变量写完整。生成时会把占位符换成这条视频的真实内容；漏写的变量也会按同样格式拼到文末。"
    : "这段会加在内置 Prompt 上一起生效，不用写变量。";
  $("prompt-vars").classList.toggle("is-needed", replace);
}

document.querySelector(".prompt-mode").addEventListener("change", syncPromptModeUi);

$("btn-restore-builtin").addEventListener("click", async () => {
  $("promptModeAppend").checked = true;
  $("promptModeReplace").checked = false;
  $("customPrompt").value = "";
  syncPromptModeUi();
  try {
    await saveSettings({ customPrompt: "", promptMode: "append", useBuiltinPrompt: true });
    setMsg("已恢复为内置 Prompt", "ok");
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
      if (pushed.ok) extra = " · 已同步到云端";
      else {
        kind = "error";
        extra = pushed.conflict
          ? ` · 推送冲突：${pushed.error}`
          : ` · 推送失败：${pushed.error}`;
      }
    }
    await refreshFormFromStorage();
    let learnedNote = "";
    if (saved.defaultNiche) {
      setMsg(`已保存${extra}。正在对照抖音、小红书学习「${saved.defaultNiche}」…`, kind);
      try {
        const learned = await chrome.runtime.sendMessage({
          type: MSG.LEARN_NICHE,
          payload: { niche: saved.defaultNiche },
        });
        learnedNote = learned?.ok
          ? learned.result?.meta?.note || ""
          : learned?.error || "赛道经验还没学成";
      } catch (err) {
        learnedNote = String(err?.message || err);
      }
    }
    const learnFailed = /失败|没搜到|请先/.test(learnedNote);
    const pieces = [`已保存${extra}`];
    if (learnedNote) pieces.push(learnedNote);
    setMsg(pieces.join("。"), learnFailed ? "error" : kind);
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  }
});

$("authUsername").addEventListener("change", () => {
  const name = $("authUsername").value.trim();
  if (!name) return;
  saveSettings({ authUsernameRemember: name }).catch(() => {});
});

$("btn-login").addEventListener("click", async () => {
  setAccountBusy(true);
  try {
    await saveSyncBaseUrlOnly();
    await persistCreatorFields();
    const username = $("authUsername").value.trim();
    if (username) await saveSettings({ authUsernameRemember: username });
    const r = await loginWithPassword({
      username,
      password: $("authPassword").value,
      syncBaseUrl: $("syncBaseUrl").value.trim(),
    });
    const s = await refreshFormFromStorage();
    if (!r.ok) {
      renderSyncMeta(s, `登录失败：${r.error}`);
      setMsg(r.error || "登录失败", "error");
      return;
    }
    renderSyncMeta(s);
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
    await persistCreatorFields();
    const r = await autoSyncIfLoggedIn();
    const s = await refreshFormFromStorage();
    if (!r.ok) {
      renderSyncMeta(s, `同步失败：${r.error}`);
      setMsg(r.error || "同步失败", "error");
      return;
    }
    renderSyncMeta(s, r.skipped ? "请先登录" : "");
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