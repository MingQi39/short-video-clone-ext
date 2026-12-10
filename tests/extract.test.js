import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectPlatform } from "../shared/platform.js";

describe("detectPlatform", () => {
  it("detects douyin and xhs", () => {
    assert.equal(detectPlatform("www.douyin.com"), "douyin");
    assert.equal(detectPlatform("www.xiaohongshu.com"), "xhs");
    assert.equal(detectPlatform("example.com"), "unknown");
  });
});
