import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  findAwemeDetail,
  findAwemeDetailById,
  parseAwemeIdFromUrl,
  captionFromAweme,
  parseRenderDataText,
  collectCaptionTracks,
  extractStickerTexts,
  extractMediaUrlFromAweme,
  collectMediaCandidatesFromAweme,
  collectSeparatedAudioFromVideo,
  decodeDouyinPackedUrl,
  buildDouyinPlayUrlsFromUri,
  rankDouyinMediaUrl,
  sanitizeDouyinPlayUrl,
  guessMediaFormat,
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

  it("prefers aweme matching url id instead of first stale item", () => {
    const data = {
      old: {
        aweme: {
          detail: {
            aweme_id: "111",
            desc: "旧视频文案",
            author: { nickname: "A" },
            video: {},
          },
        },
      },
      cur: {
        aweme: {
          detail: {
            aweme_id: "222",
            desc: "新视频文案",
            author: { nickname: "B" },
            video: {},
          },
        },
      },
    };
    assert.equal(findAwemeDetail(data, 0, "222").desc, "新视频文案");
    assert.equal(findAwemeDetailById(data, "222").desc, "新视频文案");
    assert.equal(findAwemeDetail(data, 0, "999"), null);
  });
});

describe("parseAwemeIdFromUrl", () => {
  it("parses video path and modal_id", () => {
    assert.equal(parseAwemeIdFromUrl("https://www.douyin.com/video/712345"), "712345");
    assert.equal(parseAwemeIdFromUrl("https://www.douyin.com/?modal_id=998877"), "998877");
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

describe("collectMediaCandidatesFromAweme", () => {
  it("prefers video over music and defaults format to mp4", () => {
    const list = collectMediaCandidatesFromAweme({
      video: { play_addr: { url_list: ["https://v.douyinvod.com/abc"] } },
      music: { play_url: { url_list: ["https://cdn.example/bgm.mp3"] } },
    });
    assert.equal(list[0].kind, "video");
    assert.equal(list[0].format, "mp4");
    assert.equal(list.at(-1).kind, "music");
  });

  it("prefers separated speech audio over the video-only mp4", () => {
    const packed = btoa("https://v.douyinvod.com/speech");
    const list = collectMediaCandidatesFromAweme({
      video: {
        play_addr: { url_list: ["https://v.douyinvod.com/picture-only"] },
        bit_rate_audio: [
          {
            audio_meta: {
              bitrate: 32000,
              url_list: { main_url: "https://v.douyinvod.com/low" },
            },
          },
          {
            audio_meta: {
              bitrate: 128000,
              url_list: { main_url: packed, backup_url: "https://v.douyinvod.com/speech-backup" },
            },
          },
        ],
      },
      music: { play_url: { url_list: ["https://cdn.example/bgm.mp3"] } },
    });
    assert.equal(list[0].kind, "audio");
    assert.equal(list[0].format, "m4a");
    assert.equal(list[0].url, "https://v.douyinvod.com/speech");
    assert.equal(list[1].url, "https://v.douyinvod.com/speech-backup");
    assert.equal(list.find((item) => item.kind === "video").url, "https://v.douyinvod.com/picture-only");
    assert.equal(list.at(-1).kind, "music");
    assert.equal(decodeDouyinPackedUrl(packed), "https://v.douyinvod.com/speech");
    assert.equal(
      collectSeparatedAudioFromVideo({
        bitRateAudio: [{ audioMeta: { urlList: { mainUrl: "https://cdn.example/camel.m4a" } } }],
      })[0].url,
      "https://cdn.example/camel.m4a"
    );
  });

  it("prefers signed play url over unsigned uri link", () => {
    const list = collectMediaCandidatesFromAweme({
      video: {
        play_addr: {
          uri: "v0300fg10000test",
          url_list: [
            "https://aweme.snssdk.com/aweme/v1/play/?video_id=v0300test&ratio=720p&signature=abc",
            "https://v3-web.douyinvod.com/abc",
          ],
        },
      },
    });
    assert.match(list[0].url, /signature=abc/);
    assert.ok(rankDouyinMediaUrl(list[0].url) < rankDouyinMediaUrl(list.at(-1).url));
  });
});

describe("sanitizeDouyinPlayUrl", () => {
  it("strips watermark and logo params", () => {
    const cleaned = sanitizeDouyinPlayUrl(
      "https://aweme.snssdk.com/aweme/v1/playwm/?video_id=abc&logo_name=aweme_diversion_search"
    );
    assert.match(cleaned, /\/play\/?/);
    assert.ok(!cleaned.includes("logo_name"));
  });
});

describe("buildDouyinPlayUrlsFromUri", () => {
  it("builds douyin and snssdk play links", () => {
    const urls = buildDouyinPlayUrlsFromUri("vid123");
    assert.ok(urls.some((u) => u.includes("www.douyin.com")));
    assert.ok(urls.some((u) => u.includes("aweme.snssdk.com")));
  });
});

describe("guessMediaFormat", () => {
  it("defaults douyin-like video url to mp4 not mp3", () => {
    assert.equal(guessMediaFormat("https://v3-web.douyinvod.com/xx", "video"), "mp4");
    assert.equal(guessMediaFormat("https://v3-web.douyinvod.com/xx", "audio"), "m4a");
  });
});

describe("parseRenderDataText", () => {
  it("decodes URI-encoded JSON", () => {
    const obj = { a: 1 };
    const raw = encodeURIComponent(JSON.stringify(obj));
    assert.deepEqual(parseRenderDataText(raw), obj);
  });
});
