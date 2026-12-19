import { MSG } from "../shared/messages.js";
import { getSettings } from "../shared/settings.js";
import { renderDeskPlanHtml, renderDeskPlanText, trimDeskPlans } from "../shared/desk-plan.js";
import { maybePushCloudSync } from "../shared/sync-push.js";

const $ = (id) => document.getElementById(id);

function setStatus(text) {
  $("desk-status").textContent = text;
}

async function loadDefaults() {
  const settings = await getSettings();
  const category = settings.defaultNiche === "饮品" ? "饮品" : "零食";
  $("desk-category").value = category;
  $("desk-duration").value = Number(settings.defaultDurationSec) === 15 ? "15" : "28";
}

$("desk-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = {
    category: $("desk-category").value,
    name: $("desk-name").value.trim(),
    sellingPoint: $("desk-point").value.trim(),
    durationSec: Number($("desk-duration").value),
    form: $("desk-form").value === "voice" ? "voice" : "show",
    visibleFacts: $("desk-facts").value.trim(),
  };
  $("desk-submit").disabled = true;
  $("desk-result").innerHTML = "";
  setStatus("正在生成脚本和封面…");
  try {
    const response = await chrome.runtime.sendMessage({ type: MSG.DESK_PLAN, payload });
    if (!response?.ok) throw new Error(response?.error || "生成失败");
    await rememberPlan(payload, response.result);
    $("desk-result").innerHTML = renderDeskPlanHtml(response.result);
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "复制这版";
    copy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(renderDeskPlanText(response.result));
      setStatus("已复制。");
    });
    $("desk-result").append(copy);
    setStatus("生成完成。");
  } catch (error) {
    setStatus(error?.message || "生成失败");
  } finally {
    $("desk-submit").disabled = false;
  }
});

async function rememberPlan(input, plan) {
  const data = await chrome.storage.local.get(["deskPlans"]);
  const list = Array.isArray(data.deskPlans) ? data.deskPlans : [];
  list.unshift({
    id: crypto.randomUUID(),
    savedAt: new Date().toISOString(),
    category: input.category,
    name: input.name,
    sellingPoint: input.sellingPoint,
    durationSec: input.durationSec,
    form: input.form,
    beats: plan.beats,
    voice: plan.voice,
    cover: plan.cover,
    compliance: plan.compliance,
  });
  await chrome.storage.local.set({ deskPlans: trimDeskPlans(list) });
  await maybePushCloudSync();
}

let pageTitle = "";
let draft = null;

function renderLearn(entry) {
  const box = $("page-learn");
  box.replaceChildren();
  if (!entry?.summary) {
    box.hidden = true;
    $("save-knowledge").hidden = true;
    return;
  }
  const summary = document.createElement("p");
  summary.textContent = entry.summary;
  box.append(summary);
  const list = document.createElement("ul");
  for (const row of entry.patterns || []) {
    const item = document.createElement("li");
    item.textContent = row;
    list.append(item);
  }
  if (list.childElementCount) box.append(list);
  box.hidden = false;
  $("save-knowledge").hidden = false;
}

function clearDraft() {
  draft = null;
  renderLearn(null);
}

function syncAccumulateButton() {
  $("accumulate").disabled = false;
}

$("read-page").addEventListener("click", async () => {
  const button = $("read-page");
  button.disabled = true;
  $("accumulate").disabled = true;
  $("read-status").textContent = "正在识别当前页…";
  try {
    const response = await chrome.runtime.sendMessage({ type: MSG.READ_PAGE_SCRIPT });
    if (!response?.ok) throw new Error(response?.error || "识别失败");
    $("page-script").value = response.result?.text || "";
    pageTitle = response.result?.title || "";
    clearDraft();
    const fromPage = response.result?.source === "page";
    $("read-status").textContent = fromPage
      ? "已取到口播稿"
      : response.result?.cached
        ? "这条口播稿识别过，已用上次的结果"
        : "已记下口播稿。可以点积累";
  } catch (error) {
    $("read-status").textContent = error?.message || "识别失败";
  } finally {
    button.disabled = false;
    syncAccumulateButton();
  }
});

$("accumulate").addEventListener("click", async () => {
  const script = $("page-script").value.trim();
  if (!script) {
    $("read-status").textContent = "先识别当前页";
    return;
  }
  const button = $("accumulate");
  button.disabled = true;
  clearDraft();
  $("read-status").textContent = "正在生成收获…";
  try {
    const response = await chrome.runtime.sendMessage({
      type: MSG.PREVIEW_SCRIPT_KNOWLEDGE,
      payload: {
        category: $("desk-category").value === "饮品" ? "饮品" : "零食",
        title: pageTitle,
        script,
      },
    });
    if (!response?.ok) throw new Error(response?.error || "没生成");
    draft = response.result;
    renderLearn(draft);
    $("read-status").textContent = response.already ? "这条已经积累过，看一下再决定存不存" : "看一下。合适再存进知识库";
  } catch (error) {
    $("read-status").textContent = error?.message || "没生成";
  } finally {
    syncAccumulateButton();
  }
});

$("save-knowledge").addEventListener("click", async () => {
  if (!draft?.summary) return;
  const button = $("save-knowledge");
  button.disabled = true;
  $("read-status").textContent = "正在存进知识库…";
  try {
    const response = await chrome.runtime.sendMessage({
      type: MSG.SAVE_SCRIPT_KNOWLEDGE,
      payload: {
        id: draft.id,
        category: draft.category,
        script: draft.script,
        summary: draft.summary,
        patterns: draft.patterns,
      },
    });
    if (!response?.ok) throw new Error(response?.error || "没存上");
    $("read-status").textContent = response.already ? "这条已经在网页的视频积累里" : "已存进知识库，在网页的视频积累里";
    clearDraft();
  } catch (error) {
    $("read-status").textContent = error?.message || "没存上";
    button.disabled = false;
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== MSG.ASR_PROGRESS) return;
  const line = [msg.label, msg.detail].filter(Boolean).join("，");
  if (line) $("read-status").textContent = line;
});

loadDefaults().catch(() => {});
