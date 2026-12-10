const SUBMIT_URL = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit";
const QUERY_URL = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/query";

export const DEFAULT_ASR_RESOURCE_ID = "volc.seedasr.auc"; // 录音文件识别 2.0

function newTaskId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `asr_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function guessFormat(url) {
  const u = String(url || "").toLowerCase();
  if (u.includes(".wav")) return "wav";
  if (u.includes(".m4a")) return "m4a";
  if (u.includes(".aac")) return "aac";
  if (u.includes(".ogg")) return "ogg";
  return "mp3";
}

/**
 * 提交豆包录音文件识别任务（标准版：submit + query）
 */
export async function submitAsrTask({ apiKey, audioUrl, resourceId = DEFAULT_ASR_RESOURCE_ID }) {
  if (!apiKey) throw new Error("请先配置 ASR API Key（豆包语音）");
  if (!audioUrl) throw new Error("未找到可转写的音轨地址");

  const requestId = newTaskId();
  const res = await fetch(SUBMIT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": apiKey,
      "X-Api-Resource-Id": resourceId,
      "X-Api-Request-Id": requestId,
      "X-Api-Sequence": "-1",
    },
    body: JSON.stringify({
      audio: {
        url: audioUrl,
        format: guessFormat(audioUrl),
      },
      request: {
        model_name: "bigmodel",
        enable_itn: true,
        enable_punc: true,
        enable_ddc: true,
        show_utterances: false,
      },
    }),
  });

  const status = res.headers.get("X-Api-Status-Code") || "";
  const message = res.headers.get("X-Api-Message") || "";
  if (status && status !== "20000000") {
    throw new Error(`ASR 提交失败：${status} ${message}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`ASR 提交 HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  return requestId;
}

export async function queryAsrTask({ apiKey, requestId, resourceId = DEFAULT_ASR_RESOURCE_ID }) {
  const res = await fetch(QUERY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": apiKey,
      "X-Api-Resource-Id": resourceId,
      "X-Api-Request-Id": requestId,
    },
    body: "{}",
  });

  const status = res.headers.get("X-Api-Status-Code") || "";
  const message = res.headers.get("X-Api-Message") || "";
  let body = {};
  try {
    body = await res.json();
  } catch {
    body = {};
  }

  return { status, message, body };
}

/**
 * 提交并轮询，直到成功/失败/超时。
 * 短视频通常很快；标准版文档写高峰可能较慢，这里最多等约 90s。
 */
export async function transcribeAudioUrl({
  apiKey,
  audioUrl,
  resourceId = DEFAULT_ASR_RESOURCE_ID,
  maxAttempts = 30,
  intervalMs = 3000,
}) {
  const requestId = await submitAsrTask({ apiKey, audioUrl, resourceId });

  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((r) => setTimeout(r, intervalMs));
    const { status, message, body } = await queryAsrTask({ apiKey, requestId, resourceId });

    // 成功
    if (status === "20000000") {
      const text =
        body?.result?.text ||
        (Array.isArray(body?.result) ? body.result.map((x) => x.text).filter(Boolean).join("\n") : "") ||
        body?.text ||
        "";
      if (!String(text).trim()) throw new Error("ASR 成功但未返回文本");
      return { text: String(text).trim(), requestId };
    }
    // 处理中 / 排队
    if (status === "20000001" || status === "20000002") continue;
    // 其他失败
    if (status) throw new Error(`ASR 失败：${status} ${message}`);
  }
  throw new Error("ASR 超时：请稍后重试，或手动粘贴口播");
}

export { extractMediaUrlFromAweme } from "./douyin-aweme.js";
