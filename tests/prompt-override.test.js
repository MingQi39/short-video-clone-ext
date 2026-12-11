import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mergePromptOverride } from "../shared/prompt-override.js";

describe("mergePromptOverride", () => {
  it("keeps a filled tweak when a page restore is empty", () => {
    assert.equal(
      mergePromptOverride("现在拍的是第11天橙子气泡", ""),
      "现在拍的是第11天橙子气泡"
    );
    assert.equal(
      mergePromptOverride("现在拍的是第11天橙子气泡", null),
      "现在拍的是第11天橙子气泡"
    );
  });

  it("fills from storage only when nothing is typed yet", () => {
    assert.equal(mergePromptOverride("", "第11天"), "第11天");
  });

  it("does not let an older page cache replace the current tweak", () => {
    assert.equal(mergePromptOverride("新的拍摄说明", "旧的页面缓存"), "新的拍摄说明");
  });

  it("allows the editor save to clear it", () => {
    assert.equal(
      mergePromptOverride("第11天", "", { explicit: true }),
      ""
    );
    assert.equal(
      mergePromptOverride("第11天", "改成拍柠檬", { explicit: true }),
      "改成拍柠檬"
    );
  });
});
