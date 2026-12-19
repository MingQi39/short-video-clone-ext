import {
  bytesFromBase64,
  bytesToBase64,
  isAsrAuthError,
  isAsrFormatError,
  isAsrSilenceError,
  pcmBytesFromWav,
  planAsrUpload,
  sniffAudioContainer,
  transcribeAudioData,
} from "../shared/asr.js";
import { downloadMediaBytesWithTabFallback } from "./media-fetch.js";
import { explainAacExtract, extractSpeechAudio } from "../shared/mp4-aac.js";
import { isDouyinPlayableMediaUrl } from "../shared/douyin-aweme.js";

const OFFSCREEN_URL = "background/offscreen.html";

async function ensureOffscreen() {
  if (!chrome.offscreen?.createDocument) throw new Error("当前浏览器不支持音频解码");
  const url = chrome.runtime.getURL(OFFSCREEN_URL);
  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [url],
    });
    if (existing?.length) return;
  }
  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ["AUDIO_PLAYBACK"],
      justification: "把短视频解码成 16kHz 单声道 WAV，再上传给语音识别",
    });
  } catch (e) {
    const msg = String(e?.message || e);
    if (!/already exists|single offscreen/i.test(msg)) throw e;
  }
}

async function decodeToWavBase64(bytes) {
  await ensureOffscreen();
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  let last = null;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await chrome.runtime.sendMessage({ type: "DECODE_MEDIA_TO_WAV", bytes: copy });
      if (!res?.ok) throw new Error(res?.error || "音频解码失败");
      if (!res.base64) throw new Error("音频解码结果为空");
      return res;
    } catch (e) {
      last = e;
      const msg = String(e?.message || e);
      if (i < 2 && /Receiving end|Could not establish|offscreen|无响应/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 120 * (i + 1)));
        continue;
      }
      throw e;
    }
  }
  throw last || new Error("音频解码失败");
}

function isFatalLocalError(message) {
  return isAsrAuthError(message) || /手动粘贴|超过 20 分钟|超过 20MB|超过 30MB/.test(String(message || ""));
}

/** WAV 容器只声明 format=wav。若仍 45000151，再改传去掉头的裸 PCM。 */
async function transcribeWav(apiKey, wavBase64, resourceId, onProgress) {
  try {
    return await transcribeAudioData({
      apiKey,
      audioBase64: wavBase64,
      formats: ["wav"],
      resourceId,
      onProgress,
    });
  } catch (e) {
    const msg = String(e?.message || e);
    if (isFatalLocalError(msg) || isAsrSilenceError(msg) || !isAsrFormatError(msg)) throw e;
    const pcm = pcmBytesFromWav(bytesFromBase64(wavBase64));
    if (!pcm?.length) throw e;
    try {
      return await transcribeAudioData({
        apiKey,
        audioBase64: bytesToBase64(pcm),
        formats: ["raw", "pcm"],
        codec: "raw",
        sampleRate: 16000,
        bits: 16,
        channels: 1,
        resourceId,
        onProgress,
      });
    } catch (rawError) {
      if (isFatalLocalError(rawError?.message || rawError)) throw rawError;
      throw e;
    }
  }
}

function humanDecodeError(error) {
  const msg = String(error?.message || error || "");
  if (/unable to decode audio data/i.test(msg)) {
    return "这条视频的音轨浏览器解不开，也没抽出 AAC。请手动粘贴口播，或换一条视频。";
  }
  return msg;
}

/** 抖音 MP4 带画面时，decodeAudioData 解不开。先抽 AAC，没有的话再抽 Opus / MP3。 */
async function transcribeExtractedSpeech(apiKey, bytes, resourceId, onProgress) {
  let track = null;
  try {
    onProgress?.({ phase: "extract" });
    track = extractSpeechAudio(bytes);
  } catch {
    track = null;
  }
  if (!track) return null;
  if (track.format === "aac") {
    if (!track.adts?.length) return null;
    try {
      return await transcribeAudioData({
        apiKey,
        audioBase64: bytesToBase64(track.adts),
        formats: ["aac"],
        resourceId,
        onProgress,
      });
    } catch (e) {
      const msg = String(e?.message || e);
      if (isFatalLocalError(msg) || isAsrSilenceError(msg) || !isAsrFormatError(msg)) throw e;
      if (!track.m4a?.length) throw e;
      return transcribeAudioData({
        apiKey,
        audioBase64: bytesToBase64(track.m4a),
        formats: ["m4a"],
        resourceId,
        onProgress,
      });
    }
  }
  if (!track.bytes?.length) return null;
  return transcribeAudioData({
    apiKey,
    audioBase64: bytesToBase64(track.bytes),
    formats: [track.format],
    resourceId,
    onProgress,
  });
}

async function uploadDecoded(apiKey, bytes, resourceId, onProgress) {
  try {
    const fromTrack = await transcribeExtractedSpeech(apiKey, bytes, resourceId, onProgress);
    if (fromTrack) return fromTrack;
  } catch (e) {
    const msg = String(e?.message || e);
    if (isFatalLocalError(msg) || isAsrSilenceError(msg) || !isAsrFormatError(msg)) throw e;
  }
  try {
    onProgress?.({ phase: "decode" });
    const decoded = await decodeToWavBase64(bytes);
    return await transcribeWav(apiKey, decoded.base64, resourceId, onProgress);
  } catch (e) {
    throw new Error(humanDecodeError(e));
  }
}

async function uploadBytes(apiKey, bytes, plan, resourceId, onProgress) {
  if (plan.decodeToWav) return uploadDecoded(apiKey, bytes, resourceId, onProgress);
  try {
    return await transcribeAudioData({
      apiKey,
      audioBase64: bytesToBase64(bytes),
      formats: plan.formats,
      resourceId,
      onProgress,
    });
  } catch (e) {
    const msg = String(e?.message || e);
    if (isFatalLocalError(msg) || isAsrSilenceError(msg) || !isAsrFormatError(msg)) throw e;
    return uploadDecoded(apiKey, bytes, resourceId, onProgress);
  }
}

/**
 * 只在本机下载后上传音频。不再把抖音直链交给豆包，否则标准版会返回 45000006。
 */
function prepareDownloadCandidates(candidates) {
  return (candidates || [])
    .filter((c) => {
      if (!c?.url || /^(blob:|data:)/i.test(c.url) || /\.m3u8(?:[?#]|$)/i.test(c.url)) return false;
      if (/douyin|iesdouyin|douyinvod|snssdk|ixigua|bytecdn|zjcdn|douyinstatic/i.test(c.url)) {
        return isDouyinPlayableMediaUrl(c.url);
      }
      return true;
    })
    .slice(0, 16);
}

export async function transcribeCandidatesLocalFirst({ apiKey, candidates, resourceId, tabId, onProgress }) {
  const list = prepareDownloadCandidates(candidates);
  if (!list.length) throw new Error("未找到可转写的音视频地址");

  const downloadErrors = [];
  let lastAsrError = null;

  for (let index = 0; index < list.length; index++) {
    const c = list[index];
    const note = index > 0 ? "这条没识别出来，正在换一条音轨" : "";
    const reportDownload = (progress = {}) => onProgress?.({ ...progress, phase: "download", note });
    let bytes;
    try {
      reportDownload();
      bytes = await downloadMediaBytesWithTabFallback(c.url, {
        tabId,
        onProgress: reportDownload,
      });
    } catch (e) {
      downloadErrors.push(e);
      continue;
    }

    const plan = planAsrUpload(sniffAudioContainer(bytes));
    try {
      const result = await uploadBytes(apiKey, bytes, plan, resourceId, onProgress);
      return { ...result, mediaUrl: c.url, format: result.format || (plan.decodeToWav ? "wav" : plan.formats[0]) };
    } catch (e) {
      if (isFatalLocalError(e?.message || e)) throw e;
      lastAsrError = e;
    }
  }

  if (lastAsrError) throw lastAsrError;

  const downloadError = downloadErrors[0];
  throw new Error(
    downloadError
      ? `本机没把音轨下载下来，不能再把抖音链接交给豆包（标准版自己去拉会返回 45000006）。${downloadError.message || downloadError}`
      : "未找到可转写的音视频地址"
  );
}

/**
 * 标准版把抖音视频标成音频仍 45000151 时：抽出 AAC / Opus / MP3，再用模型 2.0 的 audio.data 提交。
 * 不走浏览器解码，也不再申请已下线的极速版。
 */
export async function transcribeExtractedAacFromUrls({ apiKey, candidates, resourceId, tabId, onProgress }) {
  const list = prepareDownloadCandidates(candidates);
  if (!list.length) throw new Error("未找到可转写的音视频地址");

  let lastError = null;
  for (let index = 0; index < list.length; index++) {
    const c = list[index];
    const note = index > 0 ? "这条没识别出来，正在换一条音轨" : "";
    const reportDownload = (progress = {}) => onProgress?.({ ...progress, phase: "download", note });
    let bytes;
    try {
      reportDownload();
      bytes = await downloadMediaBytesWithTabFallback(c.url, {
        tabId,
        onProgress: reportDownload,
      });
    } catch (e) {
      lastError = e;
      continue;
    }
    let result = null;
    try {
      onProgress?.({ phase: "extract", note: "" });
      result = await transcribeExtractedSpeech(apiKey, bytes, resourceId, onProgress);
    } catch (e) {
      const msg = String(e?.message || e);
      if (isAsrAuthError(msg) || isAsrSilenceError(msg)) throw e;
      lastError = e;
      continue;
    }
    if (!result) {
      lastError = new Error(explainAacExtract(bytes));
      continue;
    }
    return { ...result, mediaUrl: c.url, format: result.format || "aac" };
  }
  throw lastError || new Error("ASR 失败：45000151 豆包解不开这条音视频的格式");
}
