import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runRankScanFromBody } from "../src/rank-http.js";

const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

describe("榜单识图接口", () => {
  it("没有截图时直接停下", async () => {
    const out = await runRankScanFromBody({
      body: { images: [], kind: "rank" },
      settings: {},
      complete: async () => "{}",
    });
    assert.equal(out.status, 400);
    assert.match(out.json.error, /至少一张/);
  });

  it("没配模型时不调用上游", async () => {
    const out = await runRankScanFromBody({
      body: { images: [JPEG], kind: "peer" },
      settings: {},
    });
    assert.equal(out.status, 400);
    assert.match(out.json.error, /API Key/);
  });

  it("认出商品后返回列表", async () => {
    const out = await runRankScanFromBody({
      body: { images: [JPEG], kind: "rank", niche: "零食" },
      settings: { defaultNiche: "零食" },
      complete: async () => JSON.stringify({ products: [{ name: "魔芋爽", salesText: "1.2万" }] }),
    });
    assert.equal(out.status, 200);
    assert.equal(out.json.result.products[0].name, "魔芋爽");
  });
});
