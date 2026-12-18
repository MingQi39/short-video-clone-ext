/** 把视频或音频解码成 16kHz 单声道 wav，交给豆包语音识别。 */
export async function fileToWavBase64(file, { sampleRate = 16000, maxSec = 180 } = {}) {
  const ctx = new AudioContext();
  let audio;
  try {
    audio = await ctx.decodeAudioData(await file.arrayBuffer());
  } finally {
    await ctx.close().catch(() => {});
  }
  const seconds = Math.min(audio.duration || 0, maxSec);
  if (!seconds) throw new Error("这个文件里没有能识别的声音");
  const frames = Math.ceil(sampleRate * seconds);
  const offline = new OfflineAudioContext(1, frames, sampleRate);
  const source = offline.createBufferSource();
  source.buffer = audio;
  source.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  const pcm = rendered.getChannelData(0);
  const wav = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(wav);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, pcm.length * 2, true);
  let offset = 44;
  for (let i = 0; i < pcm.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  const bytes = new Uint8Array(wav);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
}
