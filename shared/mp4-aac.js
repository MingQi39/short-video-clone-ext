const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "edts", "dinf", "mvex"]);
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const MAX_AAC_BYTES = 20 * 1024 * 1024;

function ascii(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

function concat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function u32(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0);
  return b;
}

function box(type, payload) {
  return concat([u32(8 + payload.length), ascii(type), payload]);
}

function fourcc(u8, offset) {
  return String.fromCharCode(u8[offset], u8[offset + 1], u8[offset + 2], u8[offset + 3]);
}

function readBoxes(u8, start, end) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const boxes = [];
  let offset = start;
  while (offset + 8 <= end) {
    const size32 = view.getUint32(offset);
    let size = size32;
    let header = 8;
    if (size32 === 1) {
      if (offset + 16 > end) return boxes;
      const high = view.getUint32(offset + 8);
      const low = view.getUint32(offset + 12);
      if (high !== 0) return boxes;
      size = low;
      header = 16;
    } else if (size32 === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) break;
    boxes.push({
      type: fourcc(u8, offset + 4),
      start: offset,
      end: offset + size,
      dataStart: offset + header,
    });
    offset += size;
  }
  return boxes;
}

function findBox(u8, parent, type) {
  const children = readBoxes(u8, parent.dataStart, parent.end);
  for (const child of children) {
    if (child.type === type) return child;
    if (!CONTAINERS.has(child.type)) continue;
    const nested = findBox(u8, child, type);
    if (nested) return nested;
  }
  return null;
}

function isSoundHandler(u8, hdlr) {
  for (const skip of [8, 4]) {
    const o = hdlr.dataStart + skip;
    if (o + 4 <= hdlr.end && fourcc(u8, o) === "soun") return true;
  }
  return false;
}

function viewOf(u8) {
  return new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
}

/** 顶层盒子尺寸异常时，仍按 'moov' 标记把 moov 找回来。 */
function findMoov(u8) {
  const root = readBoxes(u8, 0, u8.length);
  const direct = root.find((b) => b.type === "moov");
  if (direct) return direct;
  const view = viewOf(u8);
  for (let i = 4; i + 4 <= u8.length; i++) {
    if (fourcc(u8, i) !== "moov") continue;
    const size = view.getUint32(i - 4);
    if (size >= 16 && i - 4 + size <= u8.length) {
      return { type: "moov", start: i - 4, end: i - 4 + size, dataStart: i + 4 };
    }
  }
  return null;
}

function findFourccBox(u8, start, end, type) {
  const view = viewOf(u8);
  for (let i = start + 4; i + 4 <= end; i++) {
    if (fourcc(u8, i) !== type) continue;
    const size = view.getUint32(i - 4);
    if (size >= 8 && i - 4 + size <= end) {
      return { type, start: i - 4, end: i - 4 + size, dataStart: i + 4 };
    }
  }
  return null;
}

function readDescSize(u8, offset, end) {
  let size = 0;
  let bytes = 0;
  while (bytes < 4 && offset + bytes < end) {
    const b = u8[offset + bytes];
    size = (size << 7) | (b & 0x7f);
    bytes += 1;
    if ((b & 0x80) === 0) return { size, bytes };
  }
  return null;
}

function findAudioSpecificConfig(u8, start, end) {
  let p = start;
  while (p + 2 <= end) {
    const tag = u8[p];
    const sized = readDescSize(u8, p + 1, end);
    if (!sized) return null;
    const body = p + 1 + sized.bytes;
    const bodyEnd = body + sized.size;
    if (bodyEnd > end) return null;
    if (tag === 0x05 && sized.size >= 2) return u8.subarray(body, bodyEnd);
    if (tag === 0x03 || tag === 0x04) {
      let child = body;
      if (tag === 0x03) {
        if (sized.size < 3) return null;
        child = body + 3;
        const flags = u8[body + 2];
        if (flags & 0x80) child += 2;
        if (flags & 0x40) {
          if (child >= bodyEnd) return null;
          child += 1 + u8[child];
        }
        if (flags & 0x20) child += 2;
      } else {
        child = body + 13;
      }
      if (child < bodyEnd) {
        const found = findAudioSpecificConfig(u8, child, bodyEnd);
        if (found) return found;
      }
    }
    p = bodyEnd;
  }
  return null;
}

function ascFromEsdsBox(u8, esds) {
  const structured = findAudioSpecificConfig(u8, esds.dataStart + 4, esds.end);
  if (structured) return structured;
  for (let i = esds.dataStart; i + 4 < esds.end; i++) {
    if (u8[i] !== 0x05) continue;
    const n = u8[i + 1];
    if (n < 2 || n > 8 || i + 2 + n > esds.end) continue;
    const candidate = u8.subarray(i + 2, i + 2 + n);
    if (parseAsc(candidate)) return candidate;
  }
  return null;
}

function ascFromStsd(u8, stsd) {
  const esds = findFourccBox(u8, stsd.dataStart, stsd.end, "esds");
  if (esds) {
    const asc = ascFromEsdsBox(u8, esds);
    if (asc) return asc;
  }
  const view = viewOf(u8);
  if (stsd.dataStart + 8 > stsd.end) return null;
  const entryCount = view.getUint32(stsd.dataStart + 4);
  let p = stsd.dataStart + 8;
  for (let i = 0; i < entryCount && p + 8 <= stsd.end; i++) {
    const size = view.getUint32(p);
    const type = fourcc(u8, p + 4);
    if (size < 8 || p + size > stsd.end) return null;
    if (type === "mp4a") {
      const nested = findFourccBox(u8, p + 8, p + size, "esds");
      if (nested) {
        const asc = ascFromEsdsBox(u8, nested);
        if (asc) return asc;
      }
    }
    p += size;
  }
  return null;
}

function parseAsc(asc) {
  let i = 0;
  let acc = 0;
  let left = 0;
  const read = (k) => {
    while (left < k) {
      if (i >= asc.length) return null;
      acc = (acc << 8) | asc[i];
      i += 1;
      left += 8;
    }
    left -= k;
    return (acc >> left) & ((1 << k) - 1);
  };
  let objectType = read(5);
  if (objectType == null) return null;
  if (objectType === 31) {
    const ext = read(6);
    if (ext == null) return null;
    objectType = 32 + ext;
  }
  const freqIndex = read(4);
  if (freqIndex == null) return null;
  let sampleRate = AAC_RATES[freqIndex] || 0;
  if (freqIndex === 0xf) {
    sampleRate = read(24);
    if (sampleRate == null) return null;
  }
  const channels = read(4);
  if (channels == null) return null;
  // HE-AAC / PS 的帧本身仍是 AAC-LC，ADTS 只能标 LC
  if (objectType === 5 || objectType === 29) objectType = 2;
  if (channels === 0) channels = 2;
  if (objectType < 1 || objectType > 4 || channels > 7) return null;
  let outIndex = freqIndex;
  if (freqIndex === 0xf || freqIndex > 12) {
    if (!sampleRate) return null;
    let best = 4;
    let diff = Infinity;
    for (let n = 0; n < AAC_RATES.length; n++) {
      const d = Math.abs(AAC_RATES[n] - sampleRate);
      if (d < diff) {
        diff = d;
        best = n;
      }
    }
    outIndex = best;
    sampleRate = AAC_RATES[best];
  }
  return { objectType, freqIndex: outIndex, sampleRate: sampleRate || 44100, channels, asc };
}

function sampleRanges(u8, stsz, stsc, stco) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (stsz.dataStart + 12 > stsz.end || stsc.dataStart + 8 > stsc.end || stco.dataStart + 8 > stco.end) {
    return null;
  }
  const fixedSize = view.getUint32(stsz.dataStart + 4);
  const sampleCount = view.getUint32(stsz.dataStart + 8);
  if (!sampleCount || sampleCount > 200000) return null;
  const sizes = [];
  if (fixedSize) {
    for (let i = 0; i < sampleCount; i++) sizes.push(fixedSize);
  } else {
    if (stsz.dataStart + 12 + sampleCount * 4 > stsz.end) return null;
    for (let i = 0; i < sampleCount; i++) sizes.push(view.getUint32(stsz.dataStart + 12 + i * 4));
  }

  const stscCount = view.getUint32(stsc.dataStart + 4);
  if (!stscCount || stsc.dataStart + 8 + stscCount * 12 > stsc.end) return null;
  const stscEntries = [];
  for (let i = 0; i < stscCount; i++) {
    const o = stsc.dataStart + 8 + i * 12;
    stscEntries.push({
      firstChunk: view.getUint32(o),
      samplesPerChunk: view.getUint32(o + 4),
    });
  }

  const isCo64 = stco.type === "co64";
  const chunkCount = view.getUint32(stco.dataStart + 4);
  const chunkBytes = isCo64 ? 8 : 4;
  if (!chunkCount || stco.dataStart + 8 + chunkCount * chunkBytes > stco.end) return null;
  const chunkOffsets = [];
  for (let i = 0; i < chunkCount; i++) {
    const o = stco.dataStart + 8 + i * chunkBytes;
    if (isCo64) {
      const high = view.getUint32(o);
      const low = view.getUint32(o + 4);
      if (high !== 0) return null;
      chunkOffsets.push(low);
    } else {
      chunkOffsets.push(view.getUint32(o));
    }
  }

  const perChunk = new Array(chunkCount).fill(0);
  for (let i = 0; i < stscEntries.length; i++) {
    const start = stscEntries[i].firstChunk - 1;
    const end = i + 1 < stscEntries.length ? stscEntries[i + 1].firstChunk - 1 : chunkCount;
    if (start < 0 || end > chunkCount || start > end) return null;
    for (let c = start; c < end; c++) perChunk[c] = stscEntries[i].samplesPerChunk;
  }

  const ranges = [];
  let sampleIndex = 0;
  for (let c = 0; c < chunkCount; c++) {
    let offset = chunkOffsets[c];
    const n = perChunk[c];
    for (let s = 0; s < n; s++) {
      if (sampleIndex >= sizes.length) break;
      const size = sizes[sampleIndex];
      sampleIndex += 1;
      if (!size || offset < 0 || offset + size > u8.length) continue;
      ranges.push({ offset, size });
      offset += size;
    }
    if (sampleIndex >= sizes.length) break;
  }
  if (!ranges.length) return null;
  return ranges;
}

function adtsHeader(info, frameLength) {
  const profile = info.objectType - 1;
  const full = frameLength + 7;
  if (profile < 0 || profile > 3 || full > 0x1fff) return null;
  const channels = info.channels;
  const header = new Uint8Array(7);
  header[0] = 0xff;
  header[1] = 0xf1;
  header[2] = ((profile & 3) << 6) | ((info.freqIndex & 0xf) << 2) | ((channels >> 2) & 1);
  header[3] = ((channels & 3) << 6) | ((full >> 11) & 0x3);
  header[4] = (full >> 3) & 0xff;
  header[5] = ((full & 7) << 5) | 0x1f;
  header[6] = 0xfc;
  return header;
}

function esDescriptor(asc) {
  const dsi = concat([Uint8Array.of(0x05, asc.length), asc]);
  const dcdBody = concat([Uint8Array.of(0x40, 0x15, 0, 0, 0), u32(0), u32(0), dsi]);
  const dcd = concat([Uint8Array.of(0x04, dcdBody.length), dcdBody]);
  const esBody = concat([Uint8Array.of(0x00, 0x01, 0x00), dcd]);
  return concat([Uint8Array.of(0x03, esBody.length), esBody]);
}

function buildM4a(frames, info) {
  const sampleRate = info.sampleRate || 44100;
  const channels = info.channels || 2;
  const frameCount = frames.length;
  const duration = frameCount * 1024;
  const ftyp = box("ftyp", concat([ascii("M4A "), u32(0), ascii("M4A "), ascii("mp42"), ascii("isom")]));

  const mp4aFixed = new Uint8Array(28);
  const fixedView = new DataView(mp4aFixed.buffer);
  fixedView.setUint16(6, 1);
  fixedView.setUint16(16, channels);
  fixedView.setUint16(18, 16);
  fixedView.setUint32(24, sampleRate << 16);
  const esds = box("esds", concat([new Uint8Array(4), esDescriptor(info.asc)]));
  const mp4a = box("mp4a", concat([mp4aFixed, esds]));
  const stsd = box("stsd", concat([new Uint8Array(4), u32(1), mp4a]));
  const stts = box("stts", concat([new Uint8Array(4), u32(1), u32(frameCount), u32(1024)]));
  const stsc = box("stsc", concat([new Uint8Array(4), u32(1), u32(1), u32(frameCount), u32(1)]));
  const sizeParts = [new Uint8Array(4), u32(0), u32(frameCount)];
  for (const frame of frames) sizeParts.push(u32(frame.length));
  const stsz = box("stsz", concat(sizeParts));
  const stco = box("stco", concat([new Uint8Array(4), u32(1), u32(0)]));
  const stbl = box("stbl", concat([stsd, stts, stsc, stsz, stco]));
  const dinf = box(
    "dinf",
    box("dref", concat([new Uint8Array(4), u32(1), box("url ", Uint8Array.of(0, 0, 0, 1))]))
  );
  const smhd = box("smhd", new Uint8Array(8));
  const minf = box("minf", concat([smhd, dinf, stbl]));
  const mdhdPayload = new Uint8Array(24);
  const mdhdView = new DataView(mdhdPayload.buffer);
  mdhdView.setUint32(12, sampleRate);
  mdhdView.setUint32(16, duration);
  mdhdView.setUint16(20, 0x55c4);
  const mdhd = box("mdhd", mdhdPayload);
  const hdlr = box(
    "hdlr",
    concat([new Uint8Array(8), ascii("soun"), new Uint8Array(12), ascii("Sound\0")])
  );
  const mdia = box("mdia", concat([mdhd, hdlr, minf]));
  const tkhd = new Uint8Array(84);
  const tkhdView = new DataView(tkhd.buffer);
  tkhdView.setUint32(0, 7);
  tkhdView.setUint32(12, 1);
  tkhdView.setUint32(20, duration);
  tkhdView.setUint16(36, 0x0100);
  tkhdView.setUint32(40, 0x00010000);
  tkhdView.setUint32(56, 0x00010000);
  tkhdView.setUint32(72, 0x40000000);
  const mvhd = new Uint8Array(100);
  const mvhdView = new DataView(mvhd.buffer);
  mvhdView.setUint32(12, sampleRate);
  mvhdView.setUint32(16, duration);
  mvhdView.setUint32(20, 0x00010000);
  mvhdView.setUint16(24, 0x0100);
  mvhdView.setUint32(36, 0x00010000);
  mvhdView.setUint32(52, 0x00010000);
  mvhdView.setUint32(68, 0x40000000);
  mvhdView.setUint32(96, 2);
  const moov = box("moov", concat([box("mvhd", mvhd), box("trak", concat([box("tkhd", tkhd), mdia]))]));
  const chunkOffset = ftyp.length + moov.length + 8;
  for (let i = moov.length - 16; i >= 0; i--) {
    if (fourcc(moov, i) === "stco") {
      new DataView(moov.buffer, moov.byteOffset, moov.byteLength).setUint32(i + 12, chunkOffset);
      break;
    }
  }
  return concat([ftyp, moov, box("mdat", concat(frames))]);
}

/**
 * 从 MP4 里抽出 AAC。浏览器的 decodeAudioData 解不开带画面的抖音 MP4。
 * @returns {{ adts: Uint8Array, m4a: Uint8Array } | null}
 */
const DEFAULT_ASC = Uint8Array.of(0x12, 0x10);

/** 部分 CDN 响应前会带几十字节噪声，再往后排才是 ftyp。 */
export function trimToMp4Start(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (u8.length >= 12 && fourcc(u8, 4) === "ftyp") return u8;
  const view = viewOf(u8);
  const limit = Math.min(u8.length, 256 * 1024);
  for (let i = 4; i + 8 <= limit; i++) {
    if (fourcc(u8, i) !== "ftyp") continue;
    const size = view.getUint32(i - 4);
    if (size >= 8 && size <= limit - (i - 4)) return u8.subarray(i - 4);
  }
  return u8;
}

export function mp4HasFtyp(bytes) {
  const u8 = trimToMp4Start(bytes);
  return u8.length >= 12 && fourcc(u8, 4) === "ftyp";
}

export function mp4HasMoov(bytes) {
  const u8 = trimToMp4Start(bytes);
  return Boolean(findMoov(u8));
}

function trakList(u8, moov) {
  const traks = readBoxes(u8, moov.dataStart, moov.end).filter((b) => b.type === "trak");
  if (!traks.length) {
    const scanned = findFourccBox(u8, moov.dataStart, moov.end, "trak");
    if (scanned) traks.push(scanned);
  }
  return traks;
}

function stsdEntryType(u8, stsd) {
  if (!stsd || stsd.dataStart + 16 > stsd.end) return "";
  const view = viewOf(u8);
  const entry = stsd.dataStart + 8;
  if (entry + 8 > stsd.end) return "";
  const size = view.getUint32(entry);
  if (size < 8 || entry + size > stsd.end) return "";
  return fourcc(u8, entry + 4);
}

function trackTables(u8, trak) {
  const hdlr = findBox(u8, trak, "hdlr");
  const stsd = findBox(u8, trak, "stsd") || findFourccBox(u8, trak.dataStart, trak.end, "stsd");
  const codec = stsdEntryType(u8, stsd);
  const sound =
    (hdlr && isSoundHandler(u8, hdlr)) || codec === "mp4a" || codec === "Opus" || codec === ".mp3";
  if (!sound) return null;
  const stsz = findBox(u8, trak, "stsz") || findFourccBox(u8, trak.dataStart, trak.end, "stsz");
  const stsc = findBox(u8, trak, "stsc") || findFourccBox(u8, trak.dataStart, trak.end, "stsc");
  const stco =
    findBox(u8, trak, "stco") ||
    findBox(u8, trak, "co64") ||
    findFourccBox(u8, trak.dataStart, trak.end, "stco") ||
    findFourccBox(u8, trak.dataStart, trak.end, "co64");
  if (!stsd || !stsz || !stsc || !stco) return null;
  const ranges = sampleRanges(u8, stsz, stsc, stco);
  if (!ranges?.length) return null;
  return { trak, stsd, codec, ranges };
}

function readOpusId(u8, stsd) {
  const defaults = { channels: 1, preSkip: 312, inputRate: 48000, gain: 0, family: 0, map: null };
  const dops = findFourccBox(u8, stsd.dataStart, stsd.end, "dOps");
  if (!dops || dops.dataStart + 11 > dops.end) return defaults;
  const view = viewOf(u8);
  const channels = u8[dops.dataStart + 1] || 1;
  const preSkip = view.getUint16(dops.dataStart + 2);
  const inputRate = view.getUint32(dops.dataStart + 4) || 48000;
  const gain = view.getInt16(dops.dataStart + 8);
  const family = u8[dops.dataStart + 10];
  let map = null;
  if (family !== 0 && dops.dataStart + 11 + 2 + channels <= dops.end) {
    map = u8.subarray(dops.dataStart + 11, dops.dataStart + 11 + 2 + channels);
  }
  return { channels, preSkip, inputRate, gain, family, map };
}

function sampleDurations48k(u8, trak, count) {
  const mdhd = findBox(u8, trak, "mdhd") || findFourccBox(u8, trak.dataStart, trak.end, "mdhd");
  const stts = findBox(u8, trak, "stts") || findFourccBox(u8, trak.dataStart, trak.end, "stts");
  let timescale = 48000;
  if (mdhd && mdhd.dataStart < mdhd.end) {
    const version = u8[mdhd.dataStart];
    const offset = version === 1 ? mdhd.dataStart + 20 : mdhd.dataStart + 12;
    if (offset + 4 <= mdhd.end) timescale = viewOf(u8).getUint32(offset) || 48000;
  }
  const deltas = [];
  if (stts && stts.dataStart + 8 <= stts.end) {
    const view = viewOf(u8);
    const entries = view.getUint32(stts.dataStart + 4);
    let p = stts.dataStart + 8;
    for (let i = 0; i < entries && p + 8 <= stts.end && deltas.length < count; i++) {
      const sampleCount = view.getUint32(p);
      const delta = view.getUint32(p + 4);
      p += 8;
      const samples = Math.max(1, Math.round((delta * 48000) / timescale));
      const take = Math.min(sampleCount, count - deltas.length);
      for (let k = 0; k < take; k++) deltas.push(samples);
    }
  }
  while (deltas.length < count) deltas.push(960);
  return deltas;
}

let oggCrcTable = null;
function oggCrc32(u8) {
  if (!oggCrcTable) {
    oggCrcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let r = i << 24;
      for (let j = 0; j < 8; j++) {
        r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
      }
      oggCrcTable[i] = r >>> 0;
    }
  }
  let crc = 0;
  for (let i = 0; i < u8.length; i++) {
    crc = ((crc << 8) ^ oggCrcTable[((crc >>> 24) ^ u8[i]) & 0xff]) >>> 0;
  }
  return crc >>> 0;
}

function writeU64le(u8, offset, value) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = Math.max(0, Number(value) || 0);
  view.setUint32(offset, n >>> 0, true);
  view.setUint32(offset + 4, Math.floor(n / 4294967296) >>> 0, true);
}

function oggPage({ headerType, granule, serial, seq, packets }) {
  const segs = [];
  for (const pkt of packets) {
    let left = pkt.length;
    if (!left) segs.push(0);
    while (left >= 255) {
      segs.push(255);
      left -= 255;
    }
    if (pkt.length) segs.push(left);
  }
  const head = new Uint8Array(27 + segs.length);
  head.set(ascii("OggS"), 0);
  head[5] = headerType;
  writeU64le(head, 6, granule);
  const view = new DataView(head.buffer);
  view.setUint32(14, serial >>> 0, true);
  view.setUint32(18, seq >>> 0, true);
  head[26] = segs.length;
  head.set(segs, 27);
  const page = concat([head, ...packets]);
  const crc = oggCrc32(page);
  new DataView(page.buffer, page.byteOffset, page.byteLength).setUint32(22, crc, true);
  return page;
}

function opusHeadPacket(id) {
  const extra = id.map ? id.map.length : 0;
  const pkt = new Uint8Array(19 + extra);
  pkt.set(ascii("OpusHead"), 0);
  pkt[8] = 1;
  pkt[9] = id.channels || 1;
  const view = new DataView(pkt.buffer);
  view.setUint16(10, id.preSkip, true);
  view.setUint32(12, id.inputRate || 48000, true);
  view.setInt16(16, id.gain || 0, true);
  pkt[18] = id.family || 0;
  if (extra) pkt.set(id.map, 19);
  return pkt;
}

function opusTagsPacket() {
  const vendor = ascii("svc");
  const pkt = new Uint8Array(8 + 4 + vendor.length + 4);
  pkt.set(ascii("OpusTags"), 0);
  const view = new DataView(pkt.buffer);
  view.setUint32(8, vendor.length, true);
  pkt.set(vendor, 12);
  return pkt;
}

function lacingCount(length) {
  return Math.max(1, Math.ceil(length / 255));
}

function extractOpusOgg(u8, moov) {
  for (const trak of trakList(u8, moov)) {
    const info = trackTables(u8, trak);
    if (!info || info.codec !== "Opus") continue;
    const id = readOpusId(u8, info.stsd);
    const durations = sampleDurations48k(u8, info.trak, info.ranges.length);
    let total = 0;
    for (const range of info.ranges) total += range.size;
    if (!total || total > MAX_AAC_BYTES) return null;

    const pages = [
      oggPage({ headerType: 0x02, granule: 0, serial: 1, seq: 0, packets: [opusHeadPacket(id)] }),
      oggPage({ headerType: 0, granule: 0, serial: 1, seq: 1, packets: [opusTagsPacket()] }),
    ];
    let decoded = 0;
    let seq = 2;
    let batch = [];
    let segs = 0;
    let bytes = 0;
    const flush = (eos) => {
      if (!batch.length) return;
      for (const item of batch) decoded += item.samples;
      pages.push(
        oggPage({
          headerType: eos ? 0x04 : 0,
          granule: id.preSkip + decoded,
          serial: 1,
          seq,
          packets: batch.map((item) => item.packet),
        })
      );
      seq += 1;
      batch = [];
      segs = 0;
      bytes = 0;
    };
    info.ranges.forEach((range, index) => {
      const packet = u8.subarray(range.offset, range.offset + range.size);
      const need = lacingCount(packet.length);
      if (batch.length && (segs + need > 255 || bytes + packet.length > 48 * 1024)) flush(false);
      batch.push({ packet, samples: durations[index] || 960 });
      segs += need;
      bytes += packet.length;
    });
    flush(true);
    const out = concat(pages);
    if (out.length > MAX_AAC_BYTES) return null;
    return out;
  }
  return null;
}

function extractMp3Frames(u8, moov) {
  for (const trak of trakList(u8, moov)) {
    const info = trackTables(u8, trak);
    if (!info || info.codec !== ".mp3") continue;
    let total = 0;
    for (const range of info.ranges) total += range.size;
    if (!total || total > MAX_AAC_BYTES) return null;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const range of info.ranges) {
      out.set(u8.subarray(range.offset, range.offset + range.size), offset);
      offset += range.size;
    }
    return out;
  }
  return null;
}

function audioCodecsInMoov(u8, moov) {
  const names = ["Opus", ".mp3", "ac-3", "ec-3", "alac", "fLaC", "ipcm", "sowt", "twos"];
  return names.filter((name) => findFourccBox(u8, moov.start, moov.end, name));
}

/** 有效 MP4 至少应有 ftyp；抽音轨还需要 moov。 */
export function mp4MediaLooksUsable(bytes) {
  const u8 = trimToMp4Start(bytes);
  if (u8.length < 256) return "下载到的音视频为空或过短";
  if (fourcc(u8, 4) !== "ftyp") return "下载结果不是 MP4（缺少 ftyp）";
  if (!findMoov(u8)) {
    const kb = Math.max(1, Math.round(u8.length / 1024));
    return `下到 ${kb}KB 的 MP4 里没有 moov，像是未下完或拿错了地址`;
  }
  return "";
}

export function explainAacExtract(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const kb = Math.max(1, Math.round(u8.length / 1024));
  if (u8.length < 32) return `下到的文件只有 ${u8.length} 字节，不是完整视频`;
  const head = fourcc(u8, 4);
  const moov = findMoov(u8);
  if (head !== "ftyp") {
    return `下到了 ${kb}KB（魔数 ${head}），不是 MP4，像是播放器分片或无效地址`;
  }
  if (!moov) return `下到了 ${kb}KB 的 MP4 里没有 moov，可能未下完（抖音常见 moov 在文件尾）`;
  const mp4a = findFourccBox(u8, moov.start, moov.end, "mp4a");
  if (!mp4a) {
    const codecs = audioCodecsInMoov(u8, moov);
    if (!codecs.length) {
      return `下到了 ${kb}KB 的 MP4，里面只有画面、没有音轨。抖音把口播拆成了单独音频，请刷新作品页后再识别`;
    }
    return `下到了 ${kb}KB 的 MP4，音轨是 ${codecs.join("/")}，但没有抽出可识别的音频`;
  }
  return `下到了 ${kb}KB，找到了 mp4a，但采样表读不出来`;
}

export function extractAacTrack(bytes) {
  const u8 = trimToMp4Start(bytes);
  if (u8.length < 32) return null;
  const moov = findMoov(u8);
  if (!moov) return null;
  for (const trak of trakList(u8, moov)) {
    const info = trackTables(u8, trak);
    if (!info?.stsd || !findFourccBox(u8, info.stsd.dataStart, info.stsd.end, "mp4a")) continue;
    const { stsd, ranges } = info;
    const asc = ascFromStsd(u8, stsd) || DEFAULT_ASC;
    const ascInfo = parseAsc(asc);
    if (!ascInfo) continue;

    const first = u8.subarray(ranges[0].offset, ranges[0].offset + 2);
    const alreadyAdts = first.length === 2 && first[0] === 0xff && (first[1] & 0xf0) === 0xf0;
    let total = 0;
    for (const range of ranges) total += range.size + (alreadyAdts ? 0 : 7);
    if (total > MAX_AAC_BYTES) return null;

    const adts = new Uint8Array(total);
    const frames = [];
    let o = 0;
    for (const range of ranges) {
      const frame = u8.subarray(range.offset, range.offset + range.size);
      frames.push(frame);
      if (alreadyAdts) {
        adts.set(frame, o);
        o += frame.length;
        continue;
      }
      const header = adtsHeader(ascInfo, frame.length);
      if (!header) return null;
      adts.set(header, o);
      adts.set(frame, o + 7);
      o += 7 + frame.length;
    }
    return { adts, m4a: buildM4a(frames, ascInfo) };
  }
  return null;
}

/**
 * 抽出可交给豆包的口播。抖音现在常把 AAC 拆走，或在 MP4 里放 Opus / MP3。
 * @returns {{ format: 'aac'|'ogg'|'mp3', bytes: Uint8Array, adts?: Uint8Array, m4a?: Uint8Array } | null}
 */
export function extractSpeechAudio(bytes) {
  const aac = extractAacTrack(bytes);
  if (aac?.adts?.length) return { format: "aac", bytes: aac.adts, adts: aac.adts, m4a: aac.m4a };
  const u8 = trimToMp4Start(bytes);
  const moov = findMoov(u8);
  if (!moov) return null;
  const ogg = extractOpusOgg(u8, moov);
  if (ogg?.length) return { format: "ogg", bytes: ogg };
  const mp3 = extractMp3Frames(u8, moov);
  if (mp3?.length) return { format: "mp3", bytes: mp3 };
  return null;
}
