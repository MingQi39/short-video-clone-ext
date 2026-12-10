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

const $ = (id) => document.getElementById(id);
const msg = $("msg");
const CUSTOM_MODEL_VALUE = "__custom__";

function setMsg(text, kind = "") {
  msg.textContent = text;
  msg.className = `msg${kind ? ` ${kind}` : ""}`;
}

function fillProviderSelect() {
  const sel = $("providerId");
  sel.innerHTML = listProviders()
    .map((p) => `<option value="${p.id}">${p.label}</option>`)
    .join("");
}

function fillModelSelect(providerId, selectedModel) {
  const provider = getProvider(providerId);
  const sel = $("model");
  const models = provider.models || [];
  const options = models.map(
    (m) => `<option value="${m.id}">${m.label}</option>`
  );
  options.push(`<option value="${CUSTOM_MODEL_VALUE}">其他 / 手动输入…</option>`);
  sel.innerHTML = options.join("");

  const known = models.some((m) => m.id === selectedModel);
  if (selectedModel && known) {
    sel.value = selectedModel;
    $("custom-model-wrap").classList.add("hidden");
    $("customModel").value = "";
  } else {
    sel.value = CUSTOM_MODEL_VALUE;
    $("custom-model-wrap").classList.remove("hidden");
    $("customModel").value = selectedModel || "";
  }
}

function syncProviderUi(providerId, selectedModel) {
  const provider = getProvider(providerId);
  $("provider-hint").textContent =
    provider.id === "custom"
      ? "自定义需填写兼容 OpenAI 的 Base URL（通常以 /v1 结尾）。"
      : `Base URL 已自动使用：${provider.apiBaseUrl}${provider.note ? `。${provider.note}` : ""}`;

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
    defaultNiche: $("defaultNiche").value.trim(),
    defaultDurationSec: $("defaultDurationSec").value,
    customPrompt: $("customPrompt").value,
    useBuiltinPrompt: $("useBuiltinPrompt").checked,
  };
}

async function load() {
  fillProviderSelect();
  try {
    const settings = await getSettings();
    fillForm(settings);
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  }
}

$("providerId").addEventListener("change", () => {
  const providerId = $("providerId").value;
  const provider = getProvider(providerId);
  const defaultModel = provider.models[0]?.id || "";
  syncProviderUi(providerId, defaultModel);
});

$("model").addEventListener("change", () => {
  const isCustom = $("model").value === CUSTOM_MODEL_VALUE;
  $("custom-model-wrap").classList.toggle("hidden", !isCustom);
});

$("duration-presets").addEventListener("click", (ev) => {
  const btn = ev.target.closest("button[data-sec]");
  if (!btn) return;
  $("defaultDurationSec").value = btn.dataset.sec;
});

$("btn-clear-key").addEventListener("click", async () => {
  try {
    await saveSettings({ apiKey: "" });
    $("apiKey").value = "";
    setMsg("已清除 API Key", "ok");
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  }
});

$("btn-restore-builtin").addEventListener("click", async () => {
  $("customPrompt").value = BUILTIN_PROMPT;
  $("useBuiltinPrompt").checked = true;
  try {
    await saveSettings({
      customPrompt: BUILTIN_PROMPT,
      useBuiltinPrompt: true,
    });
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
    setMsg("请选择或填写模型", "error");
    return;
  }
  if (partial.providerId === "custom" && !partial.apiBaseUrl) {
    setMsg("自定义服务商请填写 Base URL", "error");
    return;
  }
  partial.defaultDurationSec = dur.value;
  try {
    await saveSettings(partial);
    setMsg("已保存", "ok");
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  }
});

load();
