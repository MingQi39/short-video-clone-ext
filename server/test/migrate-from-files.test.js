import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { deriveKey, encryptJson } from "../src/crypto-box.js";
import { hashPassword } from "../src/password.js";
import { migrateFromFiles } from "../src/migrate-from-files.js";
import { createStore } from "../src/store.js";
import { createLlmStore } from "../src/llm-store.js";
import { loadUserKnowledgeFiles } from "../src/knowledge-files.js";
import { closeTestDb, openTestDb } from "./pg-test-helper.js";

describe("migrate from files", () => {
  it("imports users/snapshots/caches/knowledge and stays idempotent", async () => {
    const { pool } = await openTestDb();
    const dir = await mkdtemp(path.join(os.tmpdir(), "sv-mig-"));
    const key = deriveKey("test-encryption-key-32");
    try {
      await writeFile(
        path.join(dir, "users.json"),
        JSON.stringify({
          nextId: 4,
          users: [
            { id: 1, username: "hmq", passwordHash: hashPassword("qwer.123"), createdAt: "2026-01-01T00:00:00.000Z" },
            { id: 3, username: "other", passwordHash: hashPassword("other.pass"), createdAt: "2026-01-02T00:00:00.000Z" },
          ],
        }),
        "utf8"
      );

      await mkdir(path.join(dir, "users", "1"), { recursive: true });
      await mkdir(path.join(dir, "users", "3", "knowledge", "structures"), { recursive: true });
      await writeFile(
        path.join(dir, "users", "1", "snapshot.json"),
        JSON.stringify({
          revision: 7,
          updatedAt: "2026-12-18T01:00:00.000Z",
          box: encryptJson(key, { settings: { apiKey: "from-file" }, deskPlans: [{ id: "plan-1" }] }),
        }),
        "utf8"
      );
      await writeFile(
        path.join(dir, "users", "1", "llm-cache.json"),
        JSON.stringify({
          updatedAt: "2026-12-18T01:00:00.000Z",
          box: encryptJson(key, { entries: { "k:1": { text: "cached", at: 1 } } }),
        }),
        "utf8"
      );
      await writeFile(path.join(dir, "users", "3", "knowledge", ".seeded"), "2026-12-19T00:00:00.000Z", "utf8");
      await writeFile(
        path.join(dir, "users", "3", "knowledge", "structures", "snack-desk.md"),
        "---\ntitle: 用户三专属\n---\n\n正文\n",
        "utf8"
      );

      const first = await migrateFromFiles(pool, { dataDir: dir });
      assert.equal(first.users, 2);
      assert.equal(first.snapshots, 1);
      assert.equal(first.llmCaches, 1);
      assert.equal(first.knowledgeUsers, 1);
      assert.ok(first.knowledgeFiles >= 1);

      const store = createStore({ pool, key, userId: 1 });
      const snap = await store.getSnapshot();
      assert.equal(snap.revision, 7);
      assert.equal(snap.payload.settings.apiKey, "from-file");
      assert.equal(snap.payload.deskPlans[0].id, "plan-1");

      const llm = createLlmStore({ pool, key, userId: 1 });
      assert.equal((await llm.get("k:1")).text, "cached");

      const files3 = await loadUserKnowledgeFiles(pool, 3, []);
      assert.ok(files3.some((f) => f.file === "structures/snack-desk.md" && f.raw.includes("用户三专属")));

      // overwrite file with different payload; re-run must not clobber DB
      await writeFile(
        path.join(dir, "users", "1", "snapshot.json"),
        JSON.stringify({
          revision: 1,
          updatedAt: "2026-12-18T01:00:00.000Z",
          box: encryptJson(key, { settings: { apiKey: "should-not-win" } }),
        }),
        "utf8"
      );
      const second = await migrateFromFiles(pool, { dataDir: dir });
      assert.equal(second.users, 0);
      assert.equal(second.snapshots, 0);
      const snap2 = await store.getSnapshot();
      assert.equal(snap2.payload.settings.apiKey, "from-file");
      assert.equal(snap2.revision, 7);

      // users stay distinct
      const users = await pool.query("SELECT id, username FROM users ORDER BY id");
      assert.deepEqual(
        users.rows.map((r) => ({ id: Number(r.id), username: r.username })),
        [
          { id: 1, username: "hmq" },
          { id: 3, username: "other" },
        ]
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

after(async () => {
  await closeTestDb();
});
