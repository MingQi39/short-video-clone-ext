import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  explainAacExtract,
  extractAacTrack,
  extractSpeechAudio,
  mp4MediaLooksUsable,
  trimToMp4Start,
} from "../shared/mp4-aac.js";
import { sniffAudioContainer } from "../shared/asr.js";

function u32(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
}

function ascii(text) {
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function box(type, payload) {
  return concat([u32(8 + payload.length), ascii(type), payload]);
}

function desc(tag, body) {
  return concat([Uint8Array.of(tag, body.length), body]);
}

function findAscii(u8, text) {
  const needle = ascii(text);
  for (let i = 0; i + needle.length <= u8.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) {
      if (u8[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function oggPageStarts(u8) {
  const at = [];
  for (let i = 0; i + 4 <= u8.length; i++) {
    if (u8[i] === 0x4f && u8[i + 1] === 0x67 && u8[i + 2] === 0x67 && u8[i + 3] === 0x53) at.push(i);
  }
  return at;
}

function sampleCodecMp4(codec, frame, extra = new Uint8Array(0)) {
  const entry = box(codec, concat([new Uint8Array(28), extra]));
  const stsd = box("stsd", concat([new Uint8Array(4), u32(1), entry]));
  const stsc = box("stsc", concat([new Uint8Array(4), u32(1), u32(1), u32(1), u32(1)]));
  const stsz = box("stsz", concat([new Uint8Array(4), u32(0), u32(1), u32(frame.length)]));
  const stco = box("stco", concat([new Uint8Array(4), u32(1), u32(0)]));
  const hdlr = box("hdlr", concat([new Uint8Array(8), ascii("soun"), new Uint8Array(12), ascii("S\0")]));
  const audio = box("trak", box("mdia", concat([hdlr, box("minf", box("stbl", concat([stsd, stsc, stsz, stco])))])));
  const ftyp = box("ftyp", concat([ascii("isom"), u32(0), ascii("isom")]));
  let moov = box("moov", audio);
  const chunkOffset = ftyp.length + moov.length + 8;
  for (let i = moov.length - 16; i >= 0; i--) {
    if (String.fromCharCode(moov[i], moov[i + 1], moov[i + 2], moov[i + 3]) === "stco") {
      new DataView(moov.buffer, moov.byteOffset, moov.byteLength).setUint32(i + 12, chunkOffset);
      break;
    }
  }
  return concat([ftyp, moov, box("mdat", frame)]);
}

function sampleMp4(frame, { asc = Uint8Array.of(0x12, 0x10), wrapWave = false, samplesPerChunk = 1 } = {}) {
  const dsi = desc(0x05, asc);
  const dcd = desc(0x04, concat([Uint8Array.of(0x40, 0x15, 0, 0, 0), u32(0), u32(0), dsi]));
  const es = desc(0x03, concat([Uint8Array.of(0x00, 0x01, 0x00), dcd]));
  const esds = box("esds", concat([new Uint8Array(4), es]));
  const audioBoxes = wrapWave ? box("wave", esds) : esds;
  const mp4a = box("mp4a", concat([new Uint8Array(28), audioBoxes]));
  const stsd = box("stsd", concat([new Uint8Array(4), u32(1), mp4a]));
  const stsc = box(
    "stsc",
    concat([new Uint8Array(4), u32(1), u32(1), u32(samplesPerChunk), u32(1)])
  );
  const stsz = box("stsz", concat([new Uint8Array(4), u32(0), u32(1), u32(frame.length)]));
  const stco = box("stco", concat([new Uint8Array(4), u32(1), u32(0)]));
  const hdlr = box("hdlr", concat([new Uint8Array(8), ascii("soun"), new Uint8Array(12), ascii("S\0")]));
  const vide = box(
    "trak",
    box("mdia", box("hdlr", concat([new Uint8Array(8), ascii("vide"), new Uint8Array(12)])))
  );
  const audio = box("trak", box("mdia", concat([hdlr, box("minf", box("stbl", concat([stsd, stsc, stsz, stco])))])));
  const ftyp = box("ftyp", concat([ascii("isom"), u32(0), ascii("isom")]));
  let moov = box("moov", concat([vide, audio]));
  const chunkOffset = ftyp.length + moov.length + 8;
  for (let i = moov.length - 16; i >= 0; i--) {
    if (String.fromCharCode(moov[i], moov[i + 1], moov[i + 2], moov[i + 3]) === "stco") {
      new DataView(moov.buffer, moov.byteOffset, moov.byteLength).setUint32(i + 12, chunkOffset);
      break;
    }
  }
  // The loop patches the last stco, which is the audio track because it is built second.
  return concat([ftyp, moov, box("mdat", frame)]);
}

describe("extractAacTrack", () => {
  it("pulls AAC out of the audio track and skips the video track", () => {
    const frame = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9);
    const track = extractAacTrack(sampleMp4(frame));
    assert.ok(track);
    assert.equal(track.adts.length, 16);
    assert.deepEqual([...track.adts.subarray(0, 7)], [0xff, 0xf1, 0x50, 0x80, 0x02, 0x1f, 0xfc]);
    assert.deepEqual([...track.adts.subarray(7)], [...frame]);
    assert.equal(sniffAudioContainer(track.m4a), "m4a");
    const again = extractAacTrack(track.m4a);
    assert.ok(again);
    assert.deepEqual([...again.adts.subarray(7)], [...frame]);
  });

  it("returns null when the file has no moov", () => {
    const tiny = Uint8Array.of(0, 0, 0, 0, 1, 2, 3, 4);
    assert.equal(extractAacTrack(tiny), null);
    assert.match(explainAacExtract(tiny), /不是完整视频/);
    const noMoov = new Uint8Array(64);
    noMoov.set([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70], 0);
    assert.match(explainAacExtract(noMoov), /没有 moov/);
    const junk = new Uint8Array(512);
    junk.set([0, 0, 0, 8, 0x32, 0x34, 0x69, 0x77], 0);
    assert.match(explainAacExtract(junk), /不是 MP4/);
  });

  it("finds esds nested in wave and accepts HE-AAC", () => {
    const frame = Uint8Array.of(9, 8, 7, 6, 5, 4, 3, 2, 1);
    const track = extractAacTrack(
      sampleMp4(frame, { asc: Uint8Array.of(0x2a, 0x10), wrapWave: true, samplesPerChunk: 4 })
    );
    assert.ok(track);
    assert.equal(track.adts[0], 0xff);
    assert.equal(track.adts[2], 0x50);
    assert.deepEqual([...track.adts.subarray(7)], [...frame]);
  });

  it("reports missing moov for truncated mp4", () => {
    const noMoov = new Uint8Array(512);
    noMoov.set([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70], 0);
    assert.match(mp4MediaLooksUsable(noMoov), /没有 moov/);
  });

  it("skips junk before ftyp", () => {
    const frame = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9);
    const junk = new Uint8Array(120);
    junk.fill(0xab);
    const trimmed = trimToMp4Start(concat([junk, sampleMp4(frame)]));
    assert.ok(extractAacTrack(trimmed));
  });

  it("says a video-only mp4 has no audio track", () => {
    const vide = box(
      "trak",
      box("mdia", box("hdlr", concat([new Uint8Array(8), ascii("vide"), new Uint8Array(12)])))
    );
    const file = concat([
      box("ftyp", concat([ascii("isom"), u32(0), ascii("isom")])),
      box("moov", vide),
      box("mdat", new Uint8Array(64)),
    ]);
    assert.equal(extractSpeechAudio(file), null);
    assert.match(explainAacExtract(file), /只有画面、没有音轨/);
  });

  it("wraps an Opus track as Ogg and does not pretend it is AAC", () => {
    const frame = Uint8Array.of(0xf8, 1, 2, 3, 4);
    const dopsBody = new Uint8Array(11);
    const view = new DataView(dopsBody.buffer);
    dopsBody[1] = 1;
    view.setUint16(2, 312);
    view.setUint32(4, 48000);
    const file = sampleCodecMp4("Opus", frame, box("dOps", dopsBody));
    assert.equal(extractAacTrack(file), null);
    const speech = extractSpeechAudio(file);
    assert.equal(speech.format, "ogg");
    const head = speech.bytes.indexOf(0x4f);
    assert.equal(String.fromCharCode(...speech.bytes.subarray(head, head + 4)), "OggS");
    const opusAt = findAscii(speech.bytes, "OpusHead");
    assert.ok(opusAt > 0);
    assert.equal(speech.bytes[opusAt + 9], 1);
    assert.equal(new DataView(speech.bytes.buffer, speech.bytes.byteOffset).getUint16(opusAt + 10, true), 312);
    const pages = oggPageStarts(speech.bytes);
    assert.equal(pages.length, 3);
    assert.equal(speech.bytes[pages[2] + 5] & 0x04, 0x04);
    assert.equal(new DataView(speech.bytes.buffer, speech.bytes.byteOffset).getUint32(pages[2] + 6, true), 312 + 960);
    assert.ok(speech.bytes.subarray(pages[2]).includes(frame[0]));
    assert.deepEqual([...speech.bytes.subarray(pages[2] + 28, pages[2] + 33)], [...frame]);
  });

  it("pulls mp3 frames out of an mp4 audio track", () => {
    const frame = Uint8Array.of(0xff, 0xfb, 0x90, 0x00, 1, 2, 3, 4);
    const speech = extractSpeechAudio(sampleCodecMp4(".mp3", frame));
    assert.equal(speech.format, "mp3");
    assert.deepEqual([...speech.bytes], [...frame]);
  });

  it("finds moov after a junk prefix", () => {
    const frame = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9);
    const junk = new Uint8Array(16).fill(0x11);
    const track = extractAacTrack(concat([junk, sampleMp4(frame)]));
    assert.ok(track);
    assert.equal(track.adts[0], 0xff);
    assert.equal(track.adts.length, 16);
  });
});
