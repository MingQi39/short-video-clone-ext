import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import {
  deleteUserKnowledgeFile,
  loadKnowledgeFiles,
  loadUserKnowledgeFiles,
} from "../src/knowledge-files.js";
import { closeTestDb, openTestDb, seedUser } from "./pg-test-helper.js";

describe("user knowledge", () => {
  it("gives each account its own copy and keeps earlier deletions", async () => {
    const { pool } = await openTestDb();
    await seedUser(pool, { id: 1, username: "a" });
    await seedUser(pool, { id: 2, username: "b" });

    const shared = await loadKnowledgeFiles();
    assert.ok(shared.some((item) => item.file === "structures/snack-desk.md"));

    const a = await loadUserKnowledgeFiles(pool, 1, ["notes/samples.md"]);
    const b = await loadUserKnowledgeFiles(pool, 2, []);
    assert.equal(a.some((item) => item.file === "notes/samples.md"), false);
    assert.equal(b.some((item) => item.file === "notes/samples.md"), true);
    assert.ok(a.some((item) => item.file === "structures/snack-desk.md"));

    await deleteUserKnowledgeFile(pool, 2, "structures/snack-desk.md");
    const b2 = await loadUserKnowledgeFiles(pool, 2, []);
    assert.equal(b2.some((item) => item.file === "structures/snack-desk.md"), false);
    const a2 = await loadUserKnowledgeFiles(pool, 1, ["notes/samples.md"]);
    assert.ok(a2.some((item) => item.file === "structures/snack-desk.md"));

    assert.equal(await deleteUserKnowledgeFile(pool, 2, "../../knowledge/README.md"), false);
    assert.equal(await deleteUserKnowledgeFile(pool, 2, "/etc/passwd"), false);
  });

  it("does not overwrite a customized card or revive a deleted one", async () => {
    const { pool } = await openTestDb();
    await seedUser(pool, { id: 3, username: "c" });
    await loadUserKnowledgeFiles(pool, 3, []);
    await pool.query(
      `UPDATE knowledge_files SET content = $3, shared_content = NULL WHERE user_id = $1 AND file_path = $2`,
      [3, "notes/sound-fx.md", "---\nid: sound-fx\n---\n\n# 我改过的音效\n"]
    );
    await deleteUserKnowledgeFile(pool, 3, "notes/samples.md");
    const again = await loadUserKnowledgeFiles(pool, 3, []);
    assert.equal(again.find((item) => item.file === "notes/sound-fx.md")?.raw, "---\nid: sound-fx\n---\n\n# 我改过的音效\n");
    assert.equal(again.some((item) => item.file === "notes/samples.md"), false);
  });
});

after(async () => {
  await closeTestDb();
});
