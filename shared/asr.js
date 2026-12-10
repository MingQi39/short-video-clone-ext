const SUBMIT_URL = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit";
const QUERY_URL = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/query";

export const DEFAULT_ASR_RESOURCE_ID = "volc.seedasr.auc"; // 录音文件识别 2.0

function newTaskId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `asr_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export function guessAudioFormat(url, kind = "video") {
  const u = String(url || "").toLowerCase();
  if (u.includes(".wav")) return "wav";
  if (u.includes(".m4a")) return "m4a";
  if (u.includes(".aac")) return "aac";
  if (u.includes(".ogg")) return "ogg";
  if (u.includes(".mp3")) return "mp3";
  if (u.includes(".mp4") || u.includes(".m3u8")) return "mp4";
  if (kind === "music") return "mp3";
  // 抖音等短视频直链多无后缀，按 mp4；误用 mp3 易得到「静音」
  return "mp4";
}

function formatAsrError(status, message) {
  if (status === "20000003") {
    return (
      "ASR 未识别到人声（返回静音）。常见原因：拿到的是 BGM、或抖音直链对服务端不可播。" +
      "请手动粘贴口播，或换一条带清晰口播的视频再试。"
    );
  }
  return `ASR 失败：${status} ${message || ""}`.trim();
}

/**
 * 提交豆包录音文件识别任务（标准版：submit + query）
 */
export async function submitAsrTask({
  apiKey,
  audioUrl,
  resourceId = DEFAULT_ASR_RESOURCE_ID,
  format,
  kind = "video",
}) {
  if (!apiKey) throw new Error("请先配置 ASR API Key（豆包语音）");
  if (!audioUrl) throw new Error("未找到可转写的音轨地址");

  const requestId = newTaskId();
  const audioFormat = format || guessAudioFormat(audioUrl, kind);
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
        format: audioFormat,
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
    throw new Error(formatAsrError(status, message) || `ASR 提交失败：${status} ${message}`);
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
  format,
  kind = "video",
  maxAttempts = 30,
  intervalMs = 3000,
}) {
  const requestId = await submitAsrTask({ apiKey, audioUrl, resourceId, format, kind });

  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((r) => setTimeout(r, intervalMs));
    const { status, message, body } = await queryAsrTask({ apiKey, requestId, resourceId });

    if (status === "20000000") {
      const text =
        body?.result?.text ||
        (Array.isArray(body?.result) ? body.result.map((x) => x.text).filter(Boolean).join("\n") : "") ||
        body?.text ||
        "";
      if (!String(text).trim()) throw new Error("ASR 成功但未返回文本");
      return { text: String(text).trim(), requestId };
    }
    if (status === "20000001" || status === "20000002") continue;
    if (status) throw new Error(formatAsrError(status, message));
  }
  throw new Error("ASR 超时：请稍后重试，或手动粘贴口播");
}

/**
 * 按候选列表依次尝试（静音/失败则换下一条直链）。
 * @param {{ url: string, format?: string, kind?: string }[]} candidates
 */
export async function transcribeWithCandidates({
  apiKey,
  candidates,
  resourceId = DEFAULT_ASR_RESOURCE_ID,
}) {
  const list = (candidates || []).filter((c) => c?.url);
  if (!list.length) throw new Error("未找到可转写的音视频地址");

  let lastError = null;
  for (const c of list.slice(0, 4)) {
    try {
      const result = await transcribeAudioUrl({
        apiKey,
        audioUrl: c.url,
        resourceId,
        format: c.format,
        kind: c.kind || "video",
      });
      return { ...result, mediaUrl: c.url, format: c.format || guessAudioFormat(c.url, c.kind) };
    } catch (e) {
      lastError = e;
      const msg = String(e?.message || e);
      // 静音或明显媒体问题时换下一条；鉴权错误直接抛
      if (/请先配置|ASR API Key|401|403|鉴权|unauthorized/i.test(msg)) throw e;
      continue;
    }
  }
  throw lastError || new Error("ASR 失败");
}

export { extractMediaUrlFromAweme, collectMediaCandidatesFromAweme } from "./douyin-aweme.js";
