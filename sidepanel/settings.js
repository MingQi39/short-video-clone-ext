import {
  DEFAULT_SETTINGS,
  getSettings,
  saveSettings,
  normalizeDurationSec,
} from "../shared/settings.js";
import { BUILTIN_PROMPT } from "../shared/builtin-prompt.js";

const $ = (id) => document.getElementById(id);
const msg = $("msg");

function setMsg(text, kind = "") {
  msg.textContent = text;
  msg.className = `msg${kind ? ` ${kind}` : ""}`;
}

function fillForm(settings) {
  $("apiBaseUrl").value = settings.apiBaseUrl || "";
  $("apiKey").value = settings.apiKey || "";
  $("model").value = settings.model || "";
  $("defaultNiche").value = settings.defaultNiche || "";
  $("defaultDurationSec").value = settings.defaultDurationSec ?? DEFAULT_SETTINGS.defaultDurationSec;
  $("customPrompt").value = settings.customPrompt || "";
  $("useBuiltinPrompt").checked = settings.useBuiltinPrompt !== false;
}

function readForm() {
  return {
    apiBaseUrl: $("apiBaseUrl").value.trim(),
    apiKey: $("apiKey").value.trim(),
    model: $("model").value.trim(),
    defaultNiche: $("defaultNiche").value.trim(),
    defaultDurationSec: $("defaultDurationSec").value,
    customPrompt: $("customPrompt").value,
    useBuiltinPrompt: $("useBuiltinPrompt").checked,
  };
}

async function load() {
  try {
    const settings = await getSettings();
    fillForm(settings);
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  }
}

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
  partial.defaultDurationSec = dur.value;
  try {
    await saveSettings(partial);
    setMsg("已保存", "ok");
  } catch (e) {
    setMsg(String(e?.message || e), "error");
  }
});

load();
