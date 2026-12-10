import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  findAwemeDetail,
  captionFromAweme,
  parseRenderDataText,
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
  it("uses desc as title, not nickname", () => {
    const { title, desc, nickname } = captionFromAweme({
      desc: "都去做这杯清爽解腻的葡萄冰柠！！！\n超简单",
      author: { nickname: "椰椰今天喝点啥" },
    });
    assert.match(title, /葡萄冰柠/);
    assert.equal(nickname, "椰椰今天喝点啥");
    assert.match(desc, /超简单/);
    assert.notEqual(title, nickname);
  });
});

describe("parseRenderDataText", () => {
  it("decodes URI-encoded JSON", () => {
    const obj = { a: 1 };
    const raw = encodeURIComponent(JSON.stringify(obj));
    assert.deepEqual(parseRenderDataText(raw), obj);
  });
});
