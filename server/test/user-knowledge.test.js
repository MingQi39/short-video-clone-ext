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
});

after(async () => {
  await closeTestDb();
});
