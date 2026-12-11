function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

function floatToPcm16(sample) {
  const s = Math.max(-1, Math.min(1, sample || 0));
  return s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
}

export function encodeWavPcm16(pcm, sampleRate) {
  const dataSize = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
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
  view.setUint32(40, dataSize, true);
  new Uint8Array(buffer).set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), 44);
  return new Uint8Array(buffer);
}

/**
 * 混成单声道并重采样为 16-bit PCM WAV。audioBuffer 只需有
 * numberOfChannels / sampleRate / length / getChannelData。
 */
export function audioBufferToWavBytes(audioBuffer, targetRate = 16000) {
  const channels = audioBuffer.numberOfChannels || 1;
  const srcRate = audioBuffer.sampleRate;
  const length = audioBuffer.length;
  if (!length || !srcRate) throw new Error("空音频");

  const mono = new Float32Array(length);
  for (let c = 0; c < channels; c++) {
    const data = audioBuffer.getChannelData(c);
    for (let i = 0; i < length; i++) mono[i] += data[i] / channels;
  }

  const outLen = Math.max(1, Math.round((length * targetRate) / srcRate));
  const pcm = new Int16Array(outLen);
  if (srcRate === targetRate) {
    for (let i = 0; i < outLen; i++) pcm[i] = floatToPcm16(mono[i]);
  } else {
    for (let i = 0; i < outLen; i++) {
      const srcPos = (i * srcRate) / targetRate;
      const i0 = Math.floor(srcPos);
      const i1 = Math.min(i0 + 1, length - 1);
      const frac = srcPos - i0;
      pcm[i] = floatToPcm16(mono[i0] * (1 - frac) + mono[i1] * frac);
    }
  }
  return encodeWavPcm16(pcm, targetRate);
}
