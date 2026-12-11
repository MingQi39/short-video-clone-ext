import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  explainAacExtract,
  extractAacTrack,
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

  it("finds moov after a junk prefix", () => {
    const frame = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9);
    const junk = new Uint8Array(16).fill(0x11);
    const track = extractAacTrack(concat([junk, sampleMp4(frame)]));
    assert.ok(track);
    assert.equal(track.adts[0], 0xff);
    assert.equal(track.adts.length, 16);
  });
});
