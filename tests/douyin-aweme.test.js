import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  findAwemeDetail,
  captionFromAweme,
  parseRenderDataText,
  collectCaptionTracks,
  extractStickerTexts,
  extractMediaUrlFromAweme,
  parseSubtitleText,
  stripHashtags,
} from "../shared/douyin-aweme.js";

describe("findAwemeDetail", () => {
  it("finds nested aweme.detail.desc", () => {
    const data = {
      "21": {
        aweme: {
          detail: {
            desc: "都去做这杯葡萄冰柠！！！",
            author: { nickname: "椰椰今天喝点啥" },
            video: {},
          },
        },
      },
    };
    const d = findAwemeDetail(data);
    assert.equal(d.desc, "都去做这杯葡萄冰柠！！！");
    assert.equal(d.author.nickname, "椰椰今天喝点啥");
  });
});

describe("captionFromAweme", () => {
  it("uses cleaned desc as title, not nickname or hashtags", () => {
    const { title, desc, nickname } = captionFromAweme({
      desc: "谁能拒绝这杯葡萄茉莉多多！！！好喝鼠了！#自制饮品 #饮品制作",
      author: { nickname: "椰椰今天喝点啥" },
    });
    assert.match(title, /葡萄茉莉多多/);
    assert.ok(!title.includes("#"));
    assert.equal(nickname, "椰椰今天喝点啥");
    assert.match(desc, /#自制饮品/);
    assert.notEqual(title, nickname);
  });
});

describe("collectCaptionTracks", () => {
  it("reads cla_info.caption_infos", () => {
    const tracks = collectCaptionTracks({
      video: {
        cla_info: {
          caption_infos: [
            { url: "https://example.com/a.vtt", Format: "webvtt", lang: "zh" },
          ],
        },
      },
    });
    assert.equal(tracks.length, 1);
    assert.equal(tracks[0].url, "https://example.com/a.vtt");
  });
});

describe("parseSubtitleText", () => {
  it("parses webvtt cues", () => {
    const vtt = `WEBVTT

00:00:00.000 --> 00:00:02.000
先放冰块

00:00:02.000 --> 00:00:04.000
再倒葡萄汁
`;
    const text = parseSubtitleText(vtt);
    assert.match(text, /先放冰块/);
    assert.match(text, /再倒葡萄汁/);
    assert.ok(!text.includes("-->"));
  });
});

describe("stripHashtags", () => {
  it("removes hash tags", () => {
    assert.equal(stripHashtags("好喝 #饮品 推荐"), "好喝 推荐");
  });
});

describe("extractStickerTexts", () => {
  it("collects text stickers", () => {
    const texts = extractStickerTexts({
      interaction_stickers: [{ text_info: { text: "养乐多一瓶" } }],
    });
    assert.deepEqual(texts, ["养乐多一瓶"]);
  });
});

describe("extractMediaUrlFromAweme", () => {
  it("picks first https play addr", () => {
    const url = extractMediaUrlFromAweme({
      video: { play_addr: { url_list: ["https://cdn.example/v.mp4"] } },
    });
    assert.equal(url, "https://cdn.example/v.mp4");
  });
});

describe("parseRenderDataText", () => {
  it("decodes URI-encoded JSON", () => {
    const obj = { a: 1 };
    const raw = encodeURIComponent(JSON.stringify(obj));
    assert.deepEqual(parseRenderDataText(raw), obj);
  });
});
