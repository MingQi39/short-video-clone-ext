import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isDouyinPlayableMediaUrl } from "../shared/douyin-aweme.js";
import { bustMediaCacheQuery, contentRangeStart } from "../background/media-fetch.js";

describe("isDouyinPlayableMediaUrl", () => {
  it("rejects douyinstatic scripts that have no ftyp", () => {
    assert.equal(
      isDouyinPlayableMediaUrl(
        "https://lf-douyin-pc-web.douyinstatic.com/obj/douyin-pc-web/ies/douyin_web/libs/pre-build-xgplayer.3614409a.js"
      ),
      false
    );
    assert.equal(
      isDouyinPlayableMediaUrl("https://lf-douyin-pc-web.douyinstatic.com/obj/douyin-pc-web/static-style.css"),
      false
    );
  });

  it("keeps the player mp4 and play api", () => {
    assert.equal(
      isDouyinPlayableMediaUrl(
        "https://v26-web.douyinvod.com/abc/video/tos/cn/tos-cn-ve-15/file/?mime_type=video_mp4"
      ),
      true
    );
    assert.equal(
      isDouyinPlayableMediaUrl("https://www.douyin.com/aweme/v1/play/?video_id=v0300&line=0"),
      true
    );
  });
});

describe("content range", () => {
  it("reads a mid-file Content-Range instead of treating it as byte 0", () => {
    assert.equal(contentRangeStart("bytes 1685160-2000000/6574922"), 1685160);
    assert.equal(contentRangeStart("bytes 0-31/100"), 0);
    assert.equal(contentRangeStart("bytes=0-31"), 0);
  });

  it("cache-busts a media url without dropping the original query", () => {
    const busted = bustMediaCacheQuery("https://v26-web.douyinvod.com/a/file/?mime_type=video_mp4&qs=0");
    const url = new URL(busted);
    assert.equal(url.searchParams.get("mime_type"), "video_mp4");
    assert.ok(url.searchParams.get("__svc"));
  });
});
