import pg from "pg";

const { Pool } = pg;

/** @type {import('pg').Pool | null} */
let sharedPool = null;

export function createPool(databaseUrl) {
  const url = String(databaseUrl || "").trim();
  if (!url) throw new Error("DATABASE_URL required");
  return new Pool({
    connectionString: url,
    max: 10,
    idleTimeoutMillis: 30_000,
  });
}

export function setSharedPool(pool) {
  sharedPool = pool;
}

export function getSharedPool() {
  if (!sharedPool) throw new Error("database pool not initialized");
  return sharedPool;
}

export async function ensureSchema(pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS refresh_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        issued_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS refresh_sessions_user_id_idx ON refresh_sessions(user_id);
      CREATE INDEX IF NOT EXISTS refresh_sessions_expires_at_idx ON refresh_sessions(expires_at);

      CREATE TABLE IF NOT EXISTS user_snapshots (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ,
        box JSONB
      );

      CREATE TABLE IF NOT EXISTS llm_cache_docs (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        updated_at TIMESTAMPTZ,
        box JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS asr_cache_docs (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        updated_at TIMESTAMPTZ,
        box JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS knowledge_files (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        file_path TEXT NOT NULL,
        content TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, file_path)
      );

      CREATE TABLE IF NOT EXISTS knowledge_seed_state (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        seeded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS shared_content TEXT;

      CREATE TABLE IF NOT EXISTS knowledge_tombstones (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        file_path TEXT NOT NULL,
        deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, file_path)
      );

      CREATE TABLE IF NOT EXISTS user_blobs (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        content JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, name)
      );

      CREATE TABLE IF NOT EXISTS schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function truncateAll(pool) {
  await pool.query(`
    TRUNCATE TABLE
      refresh_sessions,
      user_snapshots,
      llm_cache_docs,
      asr_cache_docs,
      knowledge_files,
      knowledge_tombstones,
      knowledge_seed_state,
      user_blobs,
      schema_meta,
      users
    RESTART IDENTITY CASCADE
  `);
}
