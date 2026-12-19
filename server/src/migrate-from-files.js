import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";

async function fileExists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function readJson(file) {
  const text = await readFile(file, "utf8");
  return JSON.parse(text);
}

async function walkMd(dir, root, out) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkMd(full, root, out);
      continue;
    }
    if (!entry.name.endsWith(".md")) continue;
    const raw = await readFile(full, "utf8");
    const file = path.relative(root, full).split(path.sep).join("/");
    out.push({ file, raw });
  }
}

async function syncUsersSequence(client) {
  await client.query(`
    SELECT setval(
      pg_get_serial_sequence('users', 'id'),
      GREATEST((SELECT COALESCE(MAX(id), 1) FROM users), 1),
      true
    )
  `);
}

/**
 * 把 /data 里旧的 JSON/Markdown 迁进 PostgreSQL。
 * 可重复执行：已有行不覆盖（避免把线上新数据冲掉）。
 */
export async function migrateFromFiles(pool, { dataDir }) {
  const root = String(dataDir || "").trim();
  if (!root) throw new Error("dataDir required");

  const summary = {
    users: 0,
    sessions: 0,
    snapshots: 0,
    llmCaches: 0,
    asrCaches: 0,
    knowledgeUsers: 0,
    knowledgeFiles: 0,
    blobs: 0,
    skipped: [],
  };

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const usersFile = path.join(root, "users.json");
    if (await fileExists(usersFile)) {
      const doc = await readJson(usersFile);
      for (const user of Array.isArray(doc.users) ? doc.users : []) {
        const id = Number(user.id);
        const username = String(user.username || "").trim();
        const passwordHash = String(user.passwordHash || "");
        if (!id || !username || !passwordHash) continue;
        const r = await client.query(
          `INSERT INTO users (id, username, password_hash, created_at)
           VALUES ($1, $2, $3, COALESCE($4::timestamptz, NOW()))
           ON CONFLICT (id) DO NOTHING`,
          [id, username, passwordHash, user.createdAt || null]
        );
        summary.users += r.rowCount;
      }
      await syncUsersSequence(client);
    } else {
      summary.skipped.push("users.json missing");
    }

    const sessionsFile = path.join(root, "refresh-sessions.json");
    if (await fileExists(sessionsFile)) {
      const doc = await readJson(sessionsFile);
      const sessions = doc?.sessions && typeof doc.sessions === "object" ? doc.sessions : {};
      for (const [tokenHash, row] of Object.entries(sessions)) {
        if (!row || !tokenHash) continue;
        const userId = Number(row.userId);
        if (!userId) continue;
        const userOk = await client.query("SELECT 1 FROM users WHERE id = $1", [userId]);
        if (!userOk.rowCount) continue;
        const r = await client.query(
          `INSERT INTO refresh_sessions (token_hash, user_id, issued_at, expires_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (token_hash) DO NOTHING`,
          [tokenHash, userId, Number(row.issuedAt) || Date.now(), Number(row.expiresAt) || Date.now()]
        );
        summary.sessions += r.rowCount;
      }
    }

    const usersDir = path.join(root, "users");
    let userIds = [];
    try {
      const entries = await readdir(usersDir, { withFileTypes: true });
      userIds = entries.filter((e) => e.isDirectory()).map((e) => e.name).filter((n) => /^\d+$/.test(n));
    } catch {
      userIds = [];
    }

    // 兼容根目录遗留 snapshot / asr-cache：若默认账号已有 users/<id> 则不再并入
    for (const uid of userIds) {
      const userId = Number(uid);
      const userOk = await client.query("SELECT 1 FROM users WHERE id = $1", [userId]);
      if (!userOk.rowCount) {
        summary.skipped.push(`user dir ${uid} has no users row`);
        continue;
      }

      const snapFile = path.join(usersDir, uid, "snapshot.json");
      if (await fileExists(snapFile)) {
        const raw = await readJson(snapFile);
        const r = await client.query(
          `INSERT INTO user_snapshots (user_id, revision, updated_at, box)
           VALUES ($1, $2, $3::timestamptz, $4::jsonb)
           ON CONFLICT (user_id) DO NOTHING`,
          [userId, Number(raw.revision) || 0, raw.updatedAt || null, raw.box ? JSON.stringify(raw.box) : null]
        );
        summary.snapshots += r.rowCount;
      }

      const llmFile = path.join(usersDir, uid, "llm-cache.json");
      if (await fileExists(llmFile)) {
        const raw = await readJson(llmFile);
        if (raw?.box) {
          const r = await client.query(
            `INSERT INTO llm_cache_docs (user_id, updated_at, box)
             VALUES ($1, $2::timestamptz, $3::jsonb)
             ON CONFLICT (user_id) DO NOTHING`,
            [userId, raw.updatedAt || null, JSON.stringify(raw.box)]
          );
          summary.llmCaches += r.rowCount;
        }
      }

      const asrFile = path.join(usersDir, uid, "asr-cache.json");
      if (await fileExists(asrFile)) {
        const raw = await readJson(asrFile);
        if (raw?.box) {
          const r = await client.query(
            `INSERT INTO asr_cache_docs (user_id, updated_at, box)
             VALUES ($1, $2::timestamptz, $3::jsonb)
             ON CONFLICT (user_id) DO NOTHING`,
            [userId, raw.updatedAt || null, JSON.stringify(raw.box)]
          );
          summary.asrCaches += r.rowCount;
        }
      }

      const nicheFile = path.join(usersDir, uid, "niche-research.json");
      if (await fileExists(nicheFile)) {
        const raw = await readJson(nicheFile);
        const r = await client.query(
          `INSERT INTO user_blobs (user_id, name, content, updated_at)
           VALUES ($1, 'niche-research', $2::jsonb, NOW())
           ON CONFLICT (user_id, name) DO NOTHING`,
          [userId, JSON.stringify(raw)]
        );
        summary.blobs += r.rowCount;
      }

      const knowledgeDir = path.join(usersDir, uid, "knowledge");
      const seeded = await client.query("SELECT 1 FROM knowledge_seed_state WHERE user_id = $1", [userId]);
      if (!seeded.rowCount && (await fileExists(path.join(knowledgeDir, ".seeded")))) {
        const files = [];
        await walkMd(knowledgeDir, knowledgeDir, files);
        for (const item of files) {
          const r = await client.query(
            `INSERT INTO knowledge_files (user_id, file_path, content, updated_at)
             VALUES ($1, $2, $3, NOW())
             ON CONFLICT (user_id, file_path) DO NOTHING`,
            [userId, item.file, item.raw]
          );
          summary.knowledgeFiles += r.rowCount;
        }
        await client.query(
          `INSERT INTO knowledge_seed_state (user_id, seeded_at)
           VALUES ($1, NOW())
           ON CONFLICT (user_id) DO NOTHING`,
          [userId]
        );
        summary.knowledgeUsers += 1;
      }
    }

    await client.query(
      `INSERT INTO schema_meta (key, value, updated_at)
       VALUES ('file_migration_at', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [new Date().toISOString()]
    );

    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }

  return summary;
}
