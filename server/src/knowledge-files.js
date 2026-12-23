import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseKnowledgeCard } from "../../shared/knowledge.js";
import { experienceToKnowledgeFile, normalizeExperiences } from "../../shared/experience.js";

const SKIP = new Set(["README.md", "INDEX.md"]);

async function findRoot() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../knowledge"),
    path.resolve(process.cwd(), "knowledge"),
  ];
  for (const dir of candidates) {
    try {
      await readdir(dir);
      return dir;
    } catch {
      /* 下一个候选 */
    }
  }
  return "";
}

async function walk(dir, root, out) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, root, out);
      continue;
    }
    if (!entry.name.endsWith(".md")) continue;
    const raw = await readFile(full, "utf8");
    const file = path.relative(root, full).split(path.sep).join("/");
    out.push({ raw, file });
  }
}

export async function loadKnowledgeFiles() {
  const root = await findRoot();
  if (!root) return [];
  const files = [];
  await walk(root, root, files);
  return files.sort((a, b) => a.file.localeCompare(b.file, "zh"));
}

/** 用户点过「存知识库」的分析，附在知识库笔记后面。 */
export async function withLearnedNotes(files, entries) {
  const seen = new Set((Array.isArray(files) ? files : []).map((item) => item.file));
  const learned = normalizeExperiences(entries)
    .map((entry) => experienceToKnowledgeFile(entry))
    .filter((item) => item.file && !seen.has(item.file));
  return (Array.isArray(files) ? files : []).concat(learned);
}

export async function cardsFromKnowledgeFiles(files) {
  return (Array.isArray(files) ? files : [])
    .filter((item) => !SKIP.has(path.basename(item.file)))
    .map((item) => parseKnowledgeCard(item.raw, item.file))
    .filter((card) => card.title && card.body);
}

export async function loadKnowledgeCards() {
  const files = await loadKnowledgeFiles();
  return files
    .filter((item) => !SKIP.has(path.basename(item.file)))
    .map((item) => parseKnowledgeCard(item.raw, item.file))
    .filter((card) => card.title && card.body);
}

function normalizeUserId(userId) {
  const uid = Number(userId);
  if (!uid) throw new Error("userId required");
  return uid;
}

const seeding = new Map();

/**
 * 知识库按账号存在数据库里。
 * 第一次访问时从仓库共用 knowledge/ 复制一份，并去掉这个账号以前删过的（hiddenKnowledge）。
 */
async function seedUserKnowledge(pool, userId, hidden) {
  const uid = normalizeUserId(userId);
  const seeded = await pool.query(
    "SELECT 1 FROM knowledge_seed_state WHERE user_id = $1 LIMIT 1",
    [uid]
  );
  if (seeded.rowCount) return;

  if (seeding.has(uid)) {
    await seeding.get(uid);
    return;
  }

  const job = (async () => {
    const again = await pool.query(
      "SELECT 1 FROM knowledge_seed_state WHERE user_id = $1 LIMIT 1",
      [uid]
    );
    if (again.rowCount) return;

    const shared = await loadKnowledgeFiles();
    const skip = new Set(
      (Array.isArray(hidden) ? hidden : [])
        .map((item) => String(item || "").trim())
        .filter(Boolean)
    );
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const item of shared) {
        if (skip.has(item.file) || item.file.startsWith("notes/learned-")) continue;
        await client.query(
          `INSERT INTO knowledge_files (user_id, file_path, content, shared_content, updated_at)
           VALUES ($1, $2, $3, $3, NOW())
           ON CONFLICT (user_id, file_path) DO NOTHING`,
          [uid, item.file, item.raw]
        );
      }
      await client.query(
        `INSERT INTO knowledge_seed_state (user_id, seeded_at)
         VALUES ($1, NOW())
         ON CONFLICT (user_id) DO NOTHING`,
        [uid]
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  })();

  seeding.set(uid, job);
  try {
    await job;
  } finally {
    seeding.delete(uid);
  }
}

export async function listUserKnowledgeTombstones(pool, userId) {
  return [...(await tombstonesOf(pool, normalizeUserId(userId)))];
}

async function tombstonesOf(pool, userId) {
  const res = await pool.query(
    "SELECT file_path FROM knowledge_tombstones WHERE user_id = $1",
    [userId]
  );
  return new Set(res.rows.map((row) => String(row.file_path || "")));
}

async function refreshSharedKnowledge(pool, userId, hidden = []) {
  const uid = normalizeUserId(userId);
  const shared = await loadKnowledgeFiles();
  const skip = new Set(
    (Array.isArray(hidden) ? hidden : []).map((item) => String(item || "").trim()).filter(Boolean)
  );
  const tombstones = await tombstonesOf(pool, uid);
  const existing = await pool.query(
    "SELECT file_path, content, shared_content FROM knowledge_files WHERE user_id = $1",
    [uid]
  );
  const byFile = new Map(existing.rows.map((row) => [row.file_path, row]));
  for (const item of shared) {
    if (!item?.file || item.file.startsWith("notes/learned-") || SKIP.has(path.basename(item.file))) continue;
    if (skip.has(item.file) || tombstones.has(item.file)) continue;
    const row = byFile.get(item.file);
    if (!row) {
      await pool.query(
        `INSERT INTO knowledge_files (user_id, file_path, content, shared_content, updated_at)
         VALUES ($1, $2, $3, $3, NOW())
         ON CONFLICT (user_id, file_path) DO NOTHING`,
        [uid, item.file, item.raw]
      );
      continue;
    }
    if (row.shared_content == null) {
      const current = String(row.content || "");
      const sharedId = item.raw.match(/^id:\s*(.+)$/m)?.[1]?.trim();
      const unmodified = current === item.raw;
      const baseline = unmodified ? current : item.raw;
      await pool.query(
        `UPDATE knowledge_files SET shared_content = $3 WHERE user_id = $1 AND file_path = $2`,
        [uid, item.file, baseline]
      );
      row.shared_content = baseline;
    }
    const customized = String(row.content || "") !== String(row.shared_content || "");
    if (customized) {
      if (String(row.shared_content || "") !== item.raw) {
        await pool.query(
          `UPDATE knowledge_files SET shared_content = $3, updated_at = NOW() WHERE user_id = $1 AND file_path = $2`,
          [uid, item.file, item.raw]
        );
      }
      continue;
    }
    if (String(row.content || "") !== item.raw) {
      await pool.query(
        `UPDATE knowledge_files SET content = $3, shared_content = $3, updated_at = NOW() WHERE user_id = $1 AND file_path = $2`,
        [uid, item.file, item.raw]
      );
    }
  }
}

export async function loadUserKnowledgeFiles(pool, userId, hidden = [], { seed = true } = {}) {
  if (!pool) throw new Error("pool required");
  const uid = normalizeUserId(userId);
  if (seed) await seedUserKnowledge(pool, uid, hidden);
  await refreshSharedKnowledge(pool, uid, hidden);
  const res = await pool.query(
    "SELECT file_path, content FROM knowledge_files WHERE user_id = $1 ORDER BY file_path ASC",
    [uid]
  );
  const skip = new Set(
    (Array.isArray(hidden) ? hidden : []).map((item) => String(item || "").trim())
  );
  const tombstones = await tombstonesOf(pool, uid);
  return res.rows
    .map((row) => ({ file: row.file_path, raw: row.content }))
    .filter((item) => !skip.has(item.file) && !tombstones.has(item.file))
    .sort((a, b) => a.file.localeCompare(b.file, "zh"));
}

export async function loadUserKnowledgeCards(pool, userId, hidden = [], options = {}) {
  const files = await loadUserKnowledgeFiles(pool, userId, hidden, options);
  return files
    .filter((item) => !SKIP.has(path.basename(item.file)))
    .map((item) => parseKnowledgeCard(item.raw, item.file))
    .filter((card) => card.title && card.body);
}

/** 这个账号删掉一条知识：只从它自己的数据库记录里删。 */
export async function deleteUserKnowledgeFile(pool, userId, file) {
  const uid = normalizeUserId(userId);
  const rel = String(file || "").trim();
  if (!rel || rel.startsWith("notes/learned-")) return false;
  if (rel.includes("..") || path.isAbsolute(rel)) return false;
  await pool.query(
    `INSERT INTO knowledge_tombstones (user_id, file_path, deleted_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (user_id, file_path) DO NOTHING`,
    [uid, rel]
  );
  const res = await pool.query(
    "DELETE FROM knowledge_files WHERE user_id = $1 AND file_path = $2",
    [uid, rel]
  );
  return res.rowCount > 0;
}
