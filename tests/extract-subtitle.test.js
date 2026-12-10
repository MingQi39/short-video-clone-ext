import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const code = fs.readFileSync(
  new URL("../content/extract.js", import.meta.url),
  "utf8"
);
const context = vm.createContext({ console });
vm.runInContext(code, context);
const { parseSubtitleText } = context.SVCExtract;

describe("parseSubtitleText", () => {
  it("parses SRT into plain text without indexes/timestamps", () => {
    const srt = `1
00:00:06,730 --> 00:00:16,239
猜猜我今天要干什么

2
00:00:16,250 --> 00:00:23,400
然后这边儿是泡泡面的地方
`;
    const out = parseSubtitleText(srt);
    assert.equal(out, "猜猜我今天要干什么\n然后这边儿是泡泡面的地方");
  });

  it("parses WebVTT", () => {
    const vtt = `WEBVTT

00:00:01.000 --> 00:00:02.000
第一句字幕

00:00:03.000 --> 00:00:04.000
第二句字幕
`;
    assert.equal(parseSubtitleText(vtt), "第一句字幕\n第二句字幕");
  });

  it("parses JSON utterances", () => {
    const raw = JSON.stringify({
      utterances: [{ text: "你好" }, { text: "世界" }],
    });
    assert.equal(parseSubtitleText(raw), "你好\n世界");
  });

  it("strips inline caption tags", () => {
    const srt = `1
00:00:01,000 --> 00:00:02,000
<font color="#fff">测试字幕</font>
`;
    assert.equal(parseSubtitleText(srt), "测试字幕");
  });
});
