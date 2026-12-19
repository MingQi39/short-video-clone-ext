import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { deriveKey } from "../src/crypto-box.js";
import { createStore } from "../src/store.js";
import { createLlmStore } from "../src/llm-store.js";
import { loadUserKnowledgeFiles, deleteUserKnowledgeFile } from "../src/knowledge-files.js";
import { closeTestDb, openTestDb, seedUser } from "./pg-test-helper.js";

describe("db user isolation", () => {
  it("keeps snapshots, llm cache and knowledge separated by user_id", async () => {
    const { pool } = await openTestDb();
    await seedUser(pool, { id: 1, username: "alice" });
    await seedUser(pool, { id: 2, username: "bob" });
    const key = deriveKey("test-encryption-key-32");

    const aStore = createStore({ pool, key, userId: 1 });
    const bStore = createStore({ pool, key, userId: 2 });
    await aStore.putSnapshot({
      expectedRevision: 0,
      payload: { settings: { apiKey: "alice-key" }, deskPlans: [{ id: "a1" }] },
    });
    await bStore.putSnapshot({
      expectedRevision: 0,
      payload: { settings: { apiKey: "bob-key" }, deskPlans: [{ id: "b1" }] },
    });

    const a = await aStore.getSnapshot();
    const b = await bStore.getSnapshot();
    assert.equal(a.payload.settings.apiKey, "alice-key");
    assert.equal(b.payload.settings.apiKey, "bob-key");
    assert.equal(a.payload.deskPlans[0].id, "a1");
    assert.equal(b.payload.deskPlans[0].id, "b1");

    const aLlm = createLlmStore({ pool, key, userId: 1 });
    const bLlm = createLlmStore({ pool, key, userId: 2 });
    await aLlm.put("same-key", { text: "alice-cache" });
    await bLlm.put("same-key", { text: "bob-cache" });
    assert.equal((await aLlm.get("same-key")).text, "alice-cache");
    assert.equal((await bLlm.get("same-key")).text, "bob-cache");

    await loadUserKnowledgeFiles(pool, 1, []);
    await loadUserKnowledgeFiles(pool, 2, []);
    await deleteUserKnowledgeFile(pool, 1, "structures/snack-desk.md");
    const aFiles = await loadUserKnowledgeFiles(pool, 1, []);
    const bFiles = await loadUserKnowledgeFiles(pool, 2, []);
    assert.equal(aFiles.some((f) => f.file === "structures/snack-desk.md"), false);
    assert.equal(bFiles.some((f) => f.file === "structures/snack-desk.md"), true);

    const counts = await pool.query(
      "SELECT user_id, COUNT(*)::int AS n FROM knowledge_files GROUP BY user_id ORDER BY user_id"
    );
    assert.equal(counts.rows.length, 2);
    assert.ok(counts.rows[0].n > 0);
    assert.ok(counts.rows[1].n > counts.rows[0].n);
  });
});

after(async () => {
  await closeTestDb();
});
