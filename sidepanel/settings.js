import {
  DEFAULT_SETTINGS,
  getSettings,
  saveSettings,
  normalizeDurationSec,
} from "../shared/settings.js";
import { BUILTIN_PROMPT } from "../shared/builtin-prompt.js";
import {
  listProviders,
  getProvider,
  DEFAULT_PROVIDER_ID,
} from "../shared/providers.js";
import { DEFAULT_ASR_RESOURCE_ID } from "../shared/asr.js";

const $ = (id) => document.getElementById(id);
const msg = $("msg");
const CUSTOM_MODEL_VALUE = "__custom__";

function setMsg(text, kind = "") {
  msg.textContent = text;
  msg.className = `msg${kind ? ` ${kind}` : ""}`;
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
  $("customPrompt").value = settings.customPrompt || "";
  $("useBuiltinPrompt").checked = settings.useBuiltinPrompt !== false;
  syncProviderUi(providerId, settings.model || "");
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
    customPrompt: $("customPrompt").value,
    useBuiltinPrompt: $("useBuiltinPrompt").checked,
  };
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
  try {
    await saveSettings(partial);
    setMsg("已保存（对话 Key 与 ASR Key 已分开存储）", "ok");
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  }
});

load();
