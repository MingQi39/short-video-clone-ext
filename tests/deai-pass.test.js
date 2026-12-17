import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDeaiPassPrompt,
  choosePolishedRaw,
  polishCompleteRaw,
} from "../shared/deai-pass.js";

const before = `## 爆款拆解
一句话结论：橙片会自己贴住

## 文案 1
字幕文案：橙片自己贴在杯壁上了，没按也没扶
反差钩子：橙片自己贴在杯壁上了
抖音标题：谁懂啊，橙片自己贴住了
封面主文案：怕苦的人也能喝完这一杯
生图提示词：
一张9:16竖版封面，使用我的照片，保持我的脸。
横版生图提示词：
一张16:9横版封面，使用我的照片，保持我的脸。`;

describe("buildDeaiPassPrompt", () => {
  it("asks for a cleanup pass and skips style cloning", () => {
    const prompt = buildDeaiPassPrompt({ raw: before, durationSec: 30, niche: "饮品" });
    assert.match(prompt, /破工整/);
    assert.match(prompt, /赋能/);
    assert.match(prompt, /不改原意/);
    assert.match(prompt, /风格复刻跳过/);
    assert.match(prompt, /生图提示词是给画图模型的/);
    assert.match(prompt, /120到150个汉字/);
    assert.match(prompt, /橙片自己贴在杯壁上了/);
    assert.match(prompt, /反向标题/);
    assert.match(prompt, /点名转给谁/);
  });
});

describe("choosePolishedRaw", () => {
  it("keeps the polished copy when the scripts and cover prompts stay", () => {
    const after = before.replace("没按也没扶", "没按，也没扶");
    assert.match(choosePolishedRaw(before, after), /没按，也没扶/);
  });

  it("accepts locally fillable cover prompts but falls back when scripts disappear", () => {
    const droppedCover = before.replace(/生图提示词：[\s\S]*横版生图提示词：[\s\S]*$/, "生图提示词：\n");
    assert.equal(choosePolishedRaw(before, droppedCover), droppedCover);
    assert.equal(choosePolishedRaw(before, "改坏了，没有字段"), before);
  });
});

describe("polishCompleteRaw", () => {
  it("returns the original when the cleanup call fails", async () => {
    const out = await polishCompleteRaw({
      raw: before,
      durationSec: 30,
      niche: "饮品",
      complete: async () => {
        throw new Error("timeout");
      },
    });
    assert.equal(out, before);
  });
});
