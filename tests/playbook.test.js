import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  createDraftEntry,
  saveDraft,
  confirmEntry,
  buildPlaybookSummary,
  listEntries,
} from "../shared/playbook.js";

function memStorage() {
  const bag = {};
  return {
    async get(keys) {
      if (Array.isArray(keys)) {
        const o = {};
        for (const k of keys) o[k] = bag[k];
        return o;
      }
      if (typeof keys === "object" && keys !== null) {
        const o = {};
        for (const k of Object.keys(keys)) o[k] = bag[k] ?? keys[k];
        return o;
      }
      return { [keys]: bag[keys] };
    },
    async set(obj) {
      Object.assign(bag, obj);
    },
  };
}

describe("playbook", () => {
  let storage;
  beforeEach(() => {
    storage = memStorage();
  });

  it("draft does not appear in summary until confirmed", async () => {
    const draft = createDraftEntry({
      niche: "饮品",
      source: { platform: "douyin", url: "u", title: "t" },
      analysisSummary: "反差钩子强",
      patterns: ["开头反差"],
      rawAnalysis: "raw",
    });
    await saveDraft(draft, storage);
    let summary = buildPlaybookSummary(await listEntries(storage), { niche: "饮品" });
    assert.equal(summary, "暂无沉淀经验");
    await confirmEntry(draft.id, storage);
    summary = buildPlaybookSummary(await listEntries(storage), { niche: "饮品" });
    assert.match(summary, /反差钩子强/);
  });
});
