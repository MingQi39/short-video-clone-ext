import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildRankScanMessages, parseRankScan, scanRankShots } from "../shared/rank-scan.js";

const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

describe("rank scan", () => {
  it("asks the model to copy products and not invent sales", () => {
    const text = buildRankScanMessages({ images: [JPEG], kind: "rank", niche: "零食" })
      .map((item) => (typeof item.content === "string" ? item.content : item.content[0].text))
      .join("\n");
    assert.match(text, /禁止估算/);
    assert.match(text, /零食/);
  });

  it("asks video-rank screenshots to copy the linked product, not the video title", () => {
    const text = buildRankScanMessages({ images: [JPEG], kind: "rank", niche: "零食" })
      .map((item) => (typeof item.content === "string" ? item.content : item.content[0].text))
      .join("\n");
    assert.match(text, /关联商品/);
    assert.match(text, /短视频标题/);
    assert.match(text, /不能单独当成商品名/);
    assert.match(text, /对得上/);
    assert.match(text, /认不出是什么货/);
    assert.match(text, /标题里没有品名/);
  });

  it("reads unique product names from json", () => {
    const products = parseRankScan(`前言
{"products":[{"name":"魔芋爽","salesText":"2万"},{"name":"魔芋爽"},{"name":"乳酸菌","hook":"开盖冒泡"}]}`);
    assert.equal(products.length, 2);
    assert.equal(products[1].hook, "开盖冒泡");
  });

  it("stops when the screenshot has no product", async () => {
    await assert.rejects(
      () => scanRankShots({ images: [JPEG], complete: async () => "{\"products\":[]}" }),
      /没认出关联商品/
    );
  });
});
