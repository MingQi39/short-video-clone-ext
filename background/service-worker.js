import {
  getSettings,
  validateSettingsForGenerate,
  validateAsrSettings,
  saveSettings,
  seedLocalDefaults,
} from "../shared/settings.js";
import { buildGenerationPrompt } from "../shared/prompt.js";
import {
  listEntries,
  buildPlaybookSummary,
  saveDraft,
  createDraftEntry,
  confirmEntry,
} from "../shared/playbook.js";
import { chatCompletions } from "../shared/llm.js";
import { parseGenerationOutput } from "../shared/parse.js";
import { MSG } from "../shared/messages.js";
import { detectPlatform, emptyPageContent } from "../shared/platform.js";
import { transcribeAudioUrl } from "../shared/asr.js";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  seedLocalDefaults().catch(() => {});
});

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
seedLocalDefaults().catch(() => {});

async function extractActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("未找到当前标签页");
  const platform = detectPlatform(new URL(tab.url || "https://example.com").hostname);
  if (platform === "unknown") {
    throw new Error("当前站点暂不支持自动读取，请粘贴原文后生成");
  }
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: MSG.EXTRACT_PAGE });
    if (!res?.ok) throw new Error(res?.error || "页面抽取失败");
    return res.payload;
  } catch (e) {
    const msg = String(e?.message || e);
    if (msg.includes("Could not establish connection") || msg.includes("Receiving end does not exist")) {
      throw new Error("无法注入内容脚本，请刷新页面后重试，或粘贴原文");
    }
    throw e;
  }
}

async function handleGenerate(payload) {
  const settings = await getSettings();
  const niche = (payload.niche || settings.defaultNiche || "").trim();
  const check = validateSettingsForGenerate(settings, {
    niche,
    durationSec: payload.durationSec,
  });
  if (!check.ok) throw new Error(check.errors.join("；"));

  if (payload.saveNiche) await saveSettings({ defaultNiche: niche });
  if (payload.saveDuration) await saveSettings({ defaultDurationSec: check.durationSec });

  const page = emptyPageContent(payload.page || {});
  const entries = await listEntries();
  const playbookSummary = buildPlaybookSummary(entries, { niche });
  const prompt = buildGenerationPrompt({
    settings,
    page,
    niche,
    durationSec: check.durationSec,
    playbookSummary,
    promptOverride: payload.promptOverride,
  });

  const raw = await chatCompletions({
    apiBaseUrl: check.apiBaseUrl || settings.apiBaseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    messages: [
      {
        role: "system",
        content: "你是短视频爆款分析与文案改写助手，严格按用户要求的中文结构输出。",
      },
      { role: "user", content: prompt },
    ],
  });

  const parsed = parseGenerationOutput(raw);
  const draft = createDraftEntry({
    niche,
    source: {
      platform: page.platform,
      url: page.url,
      title: page.title,
    },
    analysisSummary: (parsed.analysis || "").slice(0, 500),
    patterns: [],
    rawAnalysis: parsed.analysis || raw,
  });
  await saveDraft(draft);

  return { ...parsed, draftId: draft.id, durationSec: check.durationSec, niche };
}

async function handleRunAsr(payload = {}) {
  const settings = await getSettings();
  const check = validateAsrSettings(settings);
  if (!check.ok) throw new Error(check.error);

  let mediaUrl = String(payload.mediaUrl || "").trim();
  if (!mediaUrl) {
    const page = await extractActiveTab();
    mediaUrl = String(page?.mediaUrl || "").trim();
  }
  if (!mediaUrl) {
    throw new Error("未找到可转写的音视频地址。请刷新抖音页后重试，或手动粘贴口播");
  }

  const { text, requestId } = await transcribeAudioUrl({
    apiKey: check.apiKey,
    audioUrl: mediaUrl,
    resourceId: check.resourceId,
  });
  return { text, mediaUrl, requestId, scriptSource: "asr" };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg?.type === MSG.GET_TAB_EXTRACT) {
      const payload = await extractActiveTab();
      return { ok: true, payload };
    }
    if (msg?.type === MSG.GENERATE) {
      const result = await handleGenerate(msg.payload || {});
      return { ok: true, result };
    }
    if (msg?.type === MSG.CONFIRM_PLAYBOOK) {
      const entry = await confirmEntry(msg.payload?.draftId);
      return { ok: true, entry };
    }
    if (msg?.type === MSG.RUN_ASR) {
      const result = await handleRunAsr(msg.payload || {});
      return { ok: true, result };
    }
    return { ok: false, error: "未知消息类型" };
  })()
    .then((result) => sendResponse(result))
    .catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
  return true;
});
