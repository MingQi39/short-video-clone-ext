import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  deleteUserKnowledgeFile,
  loadKnowledgeFiles,
  loadUserKnowledgeFiles,
} from "../src/knowledge-files.js";

describe("user knowledge", () => {
  it("gives each account its own copy and keeps earlier deletions", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sv-uk-"));
    try {
      const shared = await loadKnowledgeFiles();
      assert.ok(shared.some((item) => item.file === "structures/snack-desk.md"));
      const a = await loadUserKnowledgeFiles(dir, "1", ["notes/samples.md"]);
      const b = await loadUserKnowledgeFiles(dir, "2", []);
      assert.equal(a.some((item) => item.file === "notes/samples.md"), false);
      assert.equal(b.some((item) => item.file === "notes/samples.md"), true);
      assert.ok(a.some((item) => item.file === "structures/snack-desk.md"));

      await deleteUserKnowledgeFile(dir, "2", "structures/snack-desk.md");
      const b2 = await loadUserKnowledgeFiles(dir, "2", []);
      assert.equal(b2.some((item) => item.file === "structures/snack-desk.md"), false);
      const a2 = await loadUserKnowledgeFiles(dir, "1", ["notes/samples.md"]);
      assert.ok(a2.some((item) => item.file === "structures/snack-desk.md"));
      // 路径穿越不删
      assert.equal(await deleteUserKnowledgeFile(dir, "2", "../../knowledge/README.md"), false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
