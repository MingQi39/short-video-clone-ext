import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildFlashRecognizeBody,
  bytesToBase64,
  explainAsrFailure,
  pcmBytesFromWav,
  formatsToSubmit,
  planAsrUpload,
  refererForMediaUrl,
  sniffAudioContainer,
} from "../shared/asr.js";
import { audioBufferToWavBytes } from "../shared/wav.js";

describe("sniffAudioContainer", () => {
  it("detects wav, mp3, ogg and mp4 brands", () => {
    const wav = new Uint8Array(12);
    wav.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
    assert.equal(sniffAudioContainer(wav), "wav");

    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(sniffAudioContainer(mp3), "mp3");

    const ogg = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(sniffAudioContainer(ogg), "ogg");

    const mp4 = new Uint8Array(12);
    mp4.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    assert.equal(sniffAudioContainer(mp4), "mp4");

    const m4a = new Uint8Array(12);
    m4a.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]);
    assert.equal(sniffAudioContainer(m4a), "m4a");
  });
});

describe("formatsToSubmit", () => {
  it("never declares mp4 to the asr api", () => {
    assert.deepEqual(
      formatsToSubmit({ url: "https://v.douyinvod.com/a", format: "mp4", kind: "video" }),
      ["m4a", "aac"]
    );
    assert.equal(
      formatsToSubmit({ url: "https://cdn.example/bgm.mp3", format: "mp3", kind: "music" }).includes("mp4"),
      false
    );
  });
});

describe("planAsrUpload", () => {
  it("uploads audio containers as-is and decodes video mp4", () => {
    assert.deepEqual(planAsrUpload("mp3"), { decodeToWav: false, formats: ["mp3"] });
    assert.deepEqual(planAsrUpload("m4a"), { decodeToWav: false, formats: ["m4a"] });
    assert.equal(planAsrUpload("mp4").decodeToWav, true);
    assert.equal(planAsrUpload("unknown").decodeToWav, true);
  });
});

describe("flash body", () => {
  it("sends a wav container without declaring raw pcm", () => {
    const body = buildFlashRecognizeBody({
      audioBase64: bytesToBase64(new Uint8Array([104, 105])),
      format: "wav",
      sampleRate: 16000,
    });
    assert.equal(body.audio.data, "aGk=");
    assert.equal(body.audio.url, undefined);
    assert.equal(body.audio.format, "wav");
    assert.equal(body.audio.rate, undefined);
    assert.equal(body.audio.codec, undefined);
  });

  it("declares rate only for headerless pcm", () => {
    const body = buildFlashRecognizeBody({
      audioBase64: "qq==",
      format: "raw",
      codec: "raw",
      sampleRate: 16000,
      bits: 16,
      channels: 1,
    });
    assert.equal(body.audio.format, "raw");
    assert.equal(body.audio.codec, "raw");
    assert.equal(body.audio.rate, 16000);
    assert.equal(body.audio.channel, 1);
  });
});

describe("explainAsrFailure", () => {
  it("joins douyin download block with the local failure", () => {
    const msg = explainAsrFailure({
      urlError: new Error("ASR 失败：45000006 The audio could not be downloaded."),
      downloadError: new Error("本机下载音视频失败 HTTP 403"),
    });
    assert.match(msg, /45000006/);
    assert.match(msg, /HTTP 403/);
  });
});

describe("refererForMediaUrl", () => {
  it("uses the page origin that the cdn expects", () => {
    assert.equal(refererForMediaUrl("https://v9.douyinvod.com/a.mp4"), "https://www.douyin.com/");
    assert.equal(
      refererForMediaUrl("https://sns-video.xhscdn.com/a.mp4"),
      "https://www.xiaohongshu.com/"
    );
  });
});

describe("audioBufferToWavBytes", () => {
  it("writes a 16kHz mono wav", () => {
    const wav = audioBufferToWavBytes(
      {
        numberOfChannels: 1,
        sampleRate: 16000,
        length: 4,
        getChannelData() {
          return new Float32Array([0, 1, -1, 0.5]);
        },
      },
      16000
    );
    assert.equal(sniffAudioContainer(wav), "wav");
    assert.equal(String.fromCharCode(...wav.subarray(0, 4)), "RIFF");
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    assert.equal(view.getUint32(24, true), 16000);
    assert.equal(view.getInt16(44, true), 0);
    assert.equal(view.getInt16(46, true), 32767);
    assert.equal(view.getInt16(48, true), -32768);
    const pcm = pcmBytesFromWav(wav);
    assert.equal(pcm.length, 8);
    assert.equal(pcm[0], 0);
  });
});
