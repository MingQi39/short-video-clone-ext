import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cleanDouyinDescription,
  douyinTitleFromDescription,
  buildDouyinTitleAndDescription,
} from "../shared/douyin-caption.js";

describe("cleanDouyinDescription", () => {
  it("merges sticker hook glued before real desc", () => {
    const raw = "普通人就做三件事 男人，普通人就做三件事，就三件事就够了";
    assert.equal(
      cleanDouyinDescription(raw),
      "男人，普通人就做三件事，就三件事就够了"
    );
  });

  it("handles typo duplicate hook in second clause", () => {
    const raw = "普通人就做三件事 男人，普通人就做三件事，就三三件事就够了";
    assert.equal(
      cleanDouyinDescription(raw),
      "男人，普通人就做三件事，就三三件事就够了"
    );
  });

  it("removes duplicate adjacent clause", () => {
    const raw = "普通人就做三件事，普通人就做三件事，就三件事就够了";
    assert.equal(
      cleanDouyinDescription(raw),
      "普通人就做三件事，就三件事就够了"
    );
  });
});

describe("douyinTitleFromDescription", () => {
  it("skips tiny lead-in clause and uses substantive hook", () => {
    const desc = "男人，普通人就做三件事，就三件事就够了";
    assert.equal(douyinTitleFromDescription(desc), "普通人就做三件事");
  });
});

describe("buildDouyinTitleAndDescription", () => {
  it("returns non-duplicated title and desc from messy DOM blob", () => {
    const raw = "普通人就做三件事 男人，普通人就做三件事，就三件事就够了";
    const { title, description } = buildDouyinTitleAndDescription(raw);
    assert.equal(title, "普通人就做三件事");
    assert.equal(description, "男人，普通人就做三件事，就三件事就够了");
    assert.ok(!title.includes(title + " " + title));
  });
});