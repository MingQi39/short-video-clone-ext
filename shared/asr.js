const SUBMIT_URL = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit";
const QUERY_URL = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/query";
const FLASH_URL = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash";

export const DEFAULT_ASR_RESOURCE_ID = "volc.seedasr.auc"; // 录音文件识别模型 2.0 标准版
/** 旧的极速版资源。新账号控制台已没有这一项，本机上传走标准版 submit 的 audio.data。 */
export const FLASH_ASR_RESOURCE_ID = "volc.bigasr.auc_turbo";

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
      "ASR 未识别到人声（返回静音）。常见原因：拿到的是 BGM、或音轨里没有清晰口播。" +
      "请手动粘贴口播，或换一条带清晰口播的视频再试。"
    );
  }
  if (status === "45000151") {
    return (
      "ASR 失败：45000151 豆包解不开这条音视频的格式。"
    );
  }
  if (status === "45000006") {
    return (
      "ASR 失败：45000006 豆包服务器下不到这条音视频。抖音直链有防盗链，需要先在本机下载再上传。" +
      "请刷新作品页后重试。"
    );
  }
  return `ASR 失败：${status} ${message || ""}`.trim();
}

export function textFromAsrBody(body) {
  const text =
    body?.result?.text ||
    (Array.isArray(body?.result) ? body.result.map((x) => x.text).filter(Boolean).join("\n") : "") ||
    body?.text ||
    "";
  return String(text || "").trim();
}

export function isAsrAuthError(message) {
  return /请先配置|ASR API Key|401|403|鉴权|unauthorized|not granted|无权限|未开通|极速版|load grant|InvalidApiKey/i.test(
    String(message || "")
  );
}

export function isAsrFormatError(message) {
  return /45000151|45000001|could not be decoded|declared format|音频格式|格式不正确|\bformat\b/i.test(
    String(message || "")
  );
}

export function isAsrSilenceError(message) {
  return /20000003|静音/.test(String(message || ""));
}

export function explainAsrFailure({ urlError, downloadError } = {}) {
  const urlMsg = String(urlError?.message || urlError || "").trim();
  const dlMsg = String(downloadError?.message || downloadError || "").trim();
  if (/45000006/.test(urlMsg)) {
    if (dlMsg) {
      return `ASR 失败：豆包服务器下不到这条直链（45000006，抖音防盗链）。扩展改在本机下载也失败：${dlMsg}`;
    }
    return (
      "ASR 失败：45000006 豆包服务器下不到音频。抖音直链有防盗链，需要先在本机下载再上传。请刷新作品页后重试。"
    );
  }
  return urlMsg || dlMsg || "ASR 失败";
}

/** 本机下载 CDN 时要带的 Referer，否则抖音/小红书常直接 403。 */
export function refererForMediaUrl(url) {
  const u = String(url || "").toLowerCase();
  if (u.includes("xiaohongshu") || u.includes("xhscdn")) return "https://www.xiaohongshu.com/";
  return "https://www.douyin.com/";
}

export function sniffAudioContainer(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length < 12) return "unknown";
  if (
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x41 &&
    b[10] === 0x56 &&
    b[11] === 0x45
  ) {
    return "wav";
  }
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return "ogg";
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return "mp3";
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) {
    const layer = (b[1] >> 1) & 0x3;
    return layer === 0 ? "aac" : "mp3";
  }
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]).toLowerCase();
    if (brand.startsWith("m4a") || brand === "mp4a") return "m4a";
    return "mp4";
  }
  return "unknown";
}

/** mp4 是视频容器，极速版只吃 wav/mp3/ogg。视频先解码成 wav，不要把 mp4 标成 m4a。 */
export function planAsrUpload(container) {
  if (container === "mp3" || container === "wav" || container === "ogg" || container === "aac" || container === "m4a") {
    return { decodeToWav: false, formats: [container] };
  }
  return { decodeToWav: true, formats: ["wav"] };
}

export function bytesFromBase64(b64) {
  const binary = atob(String(b64 || ""));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** 标准 44 字节 PCM WAV 头之后才是裸 PCM。 */
export function pcmBytesFromWav(wavBytes) {
  const wav = wavBytes instanceof Uint8Array ? wavBytes : new Uint8Array(wavBytes || []);
  if (sniffAudioContainer(wav) !== "wav" || wav.length <= 44) return null;
  return wav.subarray(44);
}

export function bytesToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    binary += String.fromCharCode(...u8.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * 自描述容器（wav/mp3/m4a…）只声明 format。
 * 再写 codec=raw / rate / bits 时，极速版会把整段字节当裸 PCM，
 * WAV 头对不上就会返回 45000151。裸 PCM 才带上这些字段。
 */
export function buildFlashRecognizeBody({ audioBase64, format, sampleRate, channels, bits, codec }) {
  const audio = { data: audioBase64 };
  if (format) audio.format = format;
  if (codec) {
    audio.codec = codec;
    if (sampleRate) audio.rate = sampleRate;
    if (bits) audio.bits = bits;
    if (channels) audio.channel = channels;
  }
  return {
    user: { uid: "short-video-clone" },
    audio,
    request: {
      model_name: "bigmodel",
      enable_itn: true,
      enable_punc: true,
      enable_ddc: true,
      show_utterances: false,
    },
  };
}

function turboGrantMessage(detail) {
  const extra = String(detail || "").trim();
  return (
    "已在本机拿到音轨，但当前 ASR Key 没有「录音文件识别极速版」权限（volc.bigasr.auc_turbo）。" +
    "请在豆包语音控制台开通极速版后再试。标准版只能拉取公网地址，抖音直链会被防盗链拒绝。" +
    (extra ? `（${extra}）` : "")
  );
}

function isTurboGrantFailure(status, message, httpStatus) {
  const blob = `${status || ""} ${message || ""}`;
  if (/not granted|无权限|未开通|load grant|unauthorized|invalid api key/i.test(blob)) return true;
  return (httpStatus === 401 || httpStatus === 403) && !status;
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

async function waitWithTicks(ms, onTick) {
  const total = Math.max(0, Number(ms) || 0);
  if (!total) return;
  if (!onTick) {
    await new Promise((r) => setTimeout(r, total));
    return;
  }
  const step = 400;
  let waited = 0;
  while (waited < total) {
    const slice = Math.min(step, total - waited);
    await new Promise((r) => setTimeout(r, slice));
    waited += slice;
    onTick(waited);
  }
}

function emitRecognizeProgress(onProgress, { attempt, maxAttempts, waitedMs, intervalMs }) {
  onProgress?.({
    phase: "recognize",
    attempt,
    maxAttempts,
    waitedMs,
    intervalMs,
  });
}

/** 提交后轮询。处理中每隔一小段回报已等待时间，方便界面把进度条往前推。 */
async function pollAsrTask({
  apiKey,
  requestId,
  resourceId,
  maxAttempts = 30,
  intervalMs = 3000,
  onProgress,
}) {
  for (let i = 0; i < maxAttempts; i++) {
    emitRecognizeProgress(onProgress, { attempt: i, maxAttempts, waitedMs: 0, intervalMs });
    await waitWithTicks(intervalMs, (waitedMs) => {
      emitRecognizeProgress(onProgress, { attempt: i, maxAttempts, waitedMs, intervalMs });
    });
    const { status, message, body } = await queryAsrTask({ apiKey, requestId, resourceId });
    if (status === "20000000") {
      const text = textFromAsrBody(body);
      if (!text) throw new Error("ASR 成功但未返回文本");
      return { text, requestId };
    }
    if (status === "20000001" || status === "20000002") continue;
    if (status) throw new Error(formatAsrError(status, message));
  }
  throw new Error("ASR 超时：请稍后重试，或手动粘贴口播");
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
  onProgress,
}) {
  onProgress?.({ phase: "submit" });
  const requestId = await submitAsrTask({ apiKey, audioUrl, resourceId, format, kind });
  return pollAsrTask({
    apiKey,
    requestId,
    resourceId,
    maxAttempts,
    intervalMs,
    onProgress,
  });
}

async function recognizeFlashOnce({
  apiKey,
  audioBase64,
  format,
  sampleRate,
  channels,
  bits,
  codec,
  resourceId = FLASH_ASR_RESOURCE_ID,
}) {
  if (!apiKey) throw new Error("请先配置 ASR API Key（豆包语音）");
  if (!audioBase64) throw new Error("没有可上传的音频数据");
  const requestId = newTaskId();
  const init = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": apiKey,
      "X-Api-Resource-Id": resourceId,
      "X-Api-Request-Id": requestId,
      "X-Api-Sequence": "-1",
    },
    body: JSON.stringify(
      buildFlashRecognizeBody({ audioBase64, format, sampleRate, channels, bits, codec })
    ),
  };
  if (typeof AbortSignal.timeout === "function") init.signal = AbortSignal.timeout(120000);
  const res = await fetch(FLASH_URL, init);

  const status = res.headers.get("X-Api-Status-Code") || "";
  const message = res.headers.get("X-Api-Message") || "";
  if (isTurboGrantFailure(status, message, res.status)) {
    throw new Error(turboGrantMessage([status || `HTTP ${res.status}`, message].filter(Boolean).join(" ")));
  }
  if (status && status !== "20000000") {
    throw new Error(formatAsrError(status, message));
  }
  let body = {};
  if (!res.ok && !status) {
    const text = await res.text().catch(() => "");
    throw new Error(`ASR 提交 HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  try {
    body = await res.json();
  } catch {
    body = {};
  }
  if (status === "20000000" || (!status && res.ok)) {
    const text = textFromAsrBody(body);
    if (!text) throw new Error("ASR 成功但未返回文本");
    return { text, requestId, format };
  }
  throw new Error(formatAsrError(status, message) || "ASR 失败");
}

/**
 * 模型 2.0 标准版的 submit 同时收 audio.url 和 audio.data。
 * 抖音直链防盗链时，把本机音轨的 base64 交到同一套 submit + query。
 */
async function submitAsrData({
  apiKey,
  audioBase64,
  format,
  sampleRate,
  channels,
  bits,
  codec,
  resourceId = DEFAULT_ASR_RESOURCE_ID,
}) {
  if (!apiKey) throw new Error("请先配置 ASR API Key（豆包语音）");
  if (!audioBase64) throw new Error("没有可上传的音频数据");
  const requestId = newTaskId();
  const res = await fetch(SUBMIT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": apiKey,
      "X-Api-Resource-Id": resourceId || DEFAULT_ASR_RESOURCE_ID,
      "X-Api-Request-Id": requestId,
      "X-Api-Sequence": "-1",
    },
    body: JSON.stringify(
      buildFlashRecognizeBody({ audioBase64, format, sampleRate, channels, bits, codec })
    ),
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
  return { requestId, format };
}

/**
 * 把本机音轨交给当前开通的录音文件识别（默认模型 2.0 标准版）。
 * formats 按顺序试，只有格式错误才换下一个。
 */
export async function transcribeAudioData({
  apiKey,
  audioBase64,
  formats,
  sampleRate,
  channels,
  bits,
  codec,
  resourceId = DEFAULT_ASR_RESOURCE_ID,
  maxAttempts = 30,
  intervalMs = 3000,
  onProgress,
}) {
  const list = (Array.isArray(formats) ? formats : [formats]).map((f) => String(f || "").trim()).filter(Boolean);
  if (!list.length) throw new Error("未指定音频格式");
  let last = null;
  for (let formatIndex = 0; formatIndex < list.length; formatIndex++) {
    const format = list[formatIndex];
    const rawPcm = Boolean(codec) || format === "raw" || format === "pcm";
    try {
      onProgress?.({
        phase: "submit",
        note: formatIndex > 0 ? "这种格式不行，正在换一种重试" : "",
      });
      const submitted = await submitAsrData({
        apiKey,
        audioBase64,
        format,
        sampleRate: rawPcm ? sampleRate : undefined,
        channels: rawPcm ? channels : undefined,
        bits: rawPcm ? bits : undefined,
        codec: rawPcm ? codec || "raw" : undefined,
        resourceId,
      });
      const polled = await pollAsrTask({
        apiKey,
        requestId: submitted.requestId,
        resourceId: resourceId || DEFAULT_ASR_RESOURCE_ID,
        maxAttempts,
        intervalMs,
        onProgress,
      });
      return { text: polled.text, requestId: submitted.requestId, format };
    } catch (e) {
      last = e;
      const msg = String(e?.message || e);
      if (isAsrAuthError(msg)) throw e;
      if (isAsrFormatError(msg) && format !== list[list.length - 1]) continue;
      throw e;
    }
  }
  throw last || new Error("ASR 失败");
}

/**
 * 按候选列表依次尝试（静音/失败则换下一条直链）。
 * @param {{ url: string, format?: string, kind?: string }[]} candidates
 */
function isAsrSupportedMediaUrl(url) {
  const u = String(url || "").trim();
  if (!u) return false;
  if (/^(blob:|data:)/i.test(u)) return false;
  if (/\.m3u8(?:[?#]|$)/i.test(u)) return false;
  return true;
}

const ASR_SUBMIT_FORMATS = new Set(["wav", "mp3", "ogg", "spx", "amr", "aac", "m4a"]);

/** 标准版不接受 mp4。抖音视频无后缀时按 m4a（里面的音轨是 AAC）。 */
export function asrSubmitFormat(format, kind = "video") {
  const f = String(format || "").trim().toLowerCase();
  if (ASR_SUBMIT_FORMATS.has(f)) return f;
  return kind === "music" ? "mp3" : "m4a";
}

export function formatsToSubmit(candidate) {
  const kind = candidate?.kind || "video";
  const declared = asrSubmitFormat(candidate?.format || guessAudioFormat(candidate?.url, kind), kind);
  const tries = [];
  const push = (format) => {
    const f = asrSubmitFormat(format, kind);
    if (!f || tries.includes(f)) return;
    tries.push(f);
  };
  push(declared);
  if (kind === "music") {
    push("mp3");
    push("m4a");
  } else {
    push("m4a");
    push("aac");
  }
  return tries;
}

export async function transcribeWithCandidates({
  apiKey,
  candidates,
  resourceId = DEFAULT_ASR_RESOURCE_ID,
  onProgress,
}) {
  const list = (candidates || []).filter((c) => c?.url && isAsrSupportedMediaUrl(c.url));
  if (!list.length) throw new Error("未找到可转写的音视频地址");

  let lastError = null;
  for (const c of list.slice(0, 4)) {
    const formats = formatsToSubmit(c);
    for (const format of formats) {
      try {
        const result = await transcribeAudioUrl({
          apiKey,
          audioUrl: c.url,
          resourceId,
          format,
          kind: c.kind || "video",
          onProgress,
        });
        return {
          ...result,
          mediaUrl: c.url,
          format: format || guessAudioFormat(c.url, c.kind),
        };
      } catch (e) {
        lastError = e;
        const msg = String(e?.message || e);
        if (/请先配置|ASR API Key|401|403|鉴权|unauthorized/i.test(msg)) throw e;
        const decodeFail = /45000151|could not be decoded|格式|format/i.test(msg);
        if (decodeFail) continue;
        break;
      }
    }
  }
  throw lastError || new Error("ASR 失败");
}

export { extractMediaUrlFromAweme, collectMediaCandidatesFromAweme } from "./douyin-aweme.js";
