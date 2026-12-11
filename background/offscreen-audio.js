import { bytesToBase64 } from "../shared/asr.js";
import { audioBufferToWavBytes } from "../shared/wav.js";

const MAX_WAV_BYTES = 20 * 1024 * 1024;
const MAX_DURATION_SEC = 20 * 60;

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "DECODE_MEDIA_TO_WAV") return;
  (async () => {
    const raw = msg.bytes;
    const copy = raw instanceof ArrayBuffer ? raw.slice(0) : new Uint8Array(raw || []).slice().buffer;
    const ctx = new AudioContext({ sampleRate: 16000 });
    try {
      if (ctx.state === "suspended") await ctx.resume();
      const audio = await ctx.decodeAudioData(copy);
      if (!audio || audio.length < 160) throw new Error("解码后的音频过短");
      if (audio.duration > MAX_DURATION_SEC) {
        throw new Error("音频超过 20 分钟，请手动粘贴口播");
      }
      const wav = audioBufferToWavBytes(audio, 16000);
      if (wav.byteLength > MAX_WAV_BYTES) throw new Error("解码后的音频超过 20MB，请手动粘贴口播");
      sendResponse({ ok: true, base64: bytesToBase64(wav), sampleRate: 16000 });
    } finally {
      await ctx.close().catch(() => {});
    }
  })().catch((e) => {
    const msg = String(e?.message || e);
    sendResponse({
      ok: false,
      error: /unable to decode audio data/i.test(msg) ? "浏览器解不开这条视频里的音轨" : msg,
    });
  });
  return true;
});
