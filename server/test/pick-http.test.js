import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runPickFromBody } from "../src/pick-http.js";

const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

describe("手机选品接口", () => {
  it("没有截图时直接停下", async () => {
    const out = await runPickFromBody({
      body: { images: [], niche: "居家" },
      settings: {},
      today: "2026-12-14",
      complete: async () => "{}",
    });
    assert.equal(out.status, 400);
    assert.match(out.json.error, /至少一张/);
  });

  it("没配模型时不调用上游", async () => {
    const out = await runPickFromBody({
      body: { images: [JPEG], niche: "居家" },
      settings: {},
      today: "2026-12-14",
    });
    assert.equal(out.status, 400);
    assert.match(out.json.error, /API Key/);
  });

  it("缺数据时不打分", async () => {
    let calls = 0;
    const out = await runPickFromBody({
      body: { images: [JPEG] },
      settings: { defaultNiche: "居家好物" },
      today: "2026-12-14",
      complete: async () => {
        calls += 1;
        return JSON.stringify({ productName: "杯子", productCount: 1 });
      },
    });
    assert.equal(calls, 1);
    assert.equal(out.status, 200);
    assert.equal(out.json.result.status, "incomplete");
    assert.ok(out.json.result.missing.length > 1);
  });

  it("只把勾选的标准传进去打分", async () => {
    let calls = 0;
    const out = await runPickFromBody({
      body: {
        images: [JPEG],
        niche: "居家",
        criteria: ["conversion"],
      },
      settings: {},
      today: "2026-12-14",
      complete: async () => {
        calls += 1;
        return JSON.stringify({
          productCount: 1,
          productName: "杯子",
          conversionRate: 3,
          positiveRate: null,
        });
      },
    });
    assert.equal(calls, 1);
    assert.equal(out.status, 200);
    assert.equal(out.json.result.status, "scored");
    assert.equal(out.json.result.verdict, "不建议带");
    assert.equal(out.json.result.rules.length, 1);
    assert.equal(out.json.result.rules[0].id, "conversion");
  });
});
