import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCaptionMetaMessages,
  parseCaptionMeta,
  recognizeCaptionMeta,
} from "../shared/caption-meta.js";

const image = "data:image/jpeg;base64,/9j/4AAQ";

describe("caption meta from screenshot", () => {
  it("asks the model to copy title, brief and topics and leave unclear fields empty", () => {
    const messages = buildCaptionMetaMessages([image]);
    const text = messages[1].content[0].text;
    assert.match(text, /postTitle/);
    assert.match(text, /brief/);
    assert.match(text, /topics/);
    assert.match(text, /不要猜/);
    assert.equal(messages[1].content[1].type, "image_url");
  });

  it("reads the three publish fields and drops missing ones", () => {
    assert.deepEqual(
      parseCaptionMeta('{"postTitle":"","brief":"酸酸甜甜的巨清爽好喝！","topics":"#好喝不贵 #苹果汁 #饮品推荐"}'),
      { postTitle: "", brief: "酸酸甜甜的巨清爽好喝！", topics: "#好喝不贵 #苹果汁 #饮品推荐" }
    );
    assert.deepEqual(parseCaptionMeta("not json"), { postTitle: "", brief: "", topics: "" });
  });

  it("returns recognized fields from the model text", async () => {
    const result = await recognizeCaptionMeta({
      images: [image],
      complete: async () => '```json\n{"postTitle":null,"brief":"天冷了来上一杯","topics":"秋冬热饮"}\n```',
    });
    assert.deepEqual(result, { postTitle: "", brief: "天冷了来上一杯", topics: "秋冬热饮" });
  });
});
