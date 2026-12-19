import { createPool, ensureSchema, truncateAll } from "../src/db.js";
import { createUserStore } from "../src/users.js";

let started = null;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function docker(args) {
  const { spawn } = await import("node:child_process");
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out: out.trim(), err: err.trim() }));
  });
}

export async function openTestDb() {
  if (process.env.TEST_DATABASE_URL) {
    const pool = createPool(process.env.TEST_DATABASE_URL);
    await ensureSchema(pool);
    await truncateAll(pool);
    return { pool, stop: async () => pool.end() };
  }

  if (!started) {
    const name = "sv-sync-test-pg-" + process.pid;
    const port = 55432 + (process.pid % 1000);
    await docker(["rm", "-f", name]);
    const run = await docker([
      "run",
      "-d",
      "--rm",
      "--name",
      name,
      "-e",
      "POSTGRES_USER=sv",
      "-e",
      "POSTGRES_PASSWORD=sv",
      "-e",
      "POSTGRES_DB=sv",
      "-p",
      port + ":5432",
      "postgres:15-alpine",
    ]);
    if (run.code !== 0) {
      throw new Error("failed to start test postgres: " + (run.err || run.out));
    }
    const url = "postgresql://sv:sv@127.0.0.1:" + port + "/sv";
    let pool = null;
    let lastErr = null;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      try {
        pool = createPool(url);
        await pool.query("SELECT 1");
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        if (pool) {
          try { await pool.end(); } catch { /* ignore */ }
          pool = null;
        }
      }
    }
    if (!pool) {
      await docker(["rm", "-f", name]);
      throw new Error("test postgres not ready: " + (lastErr?.message || lastErr));
    }
    await ensureSchema(pool);
    started = { name, pool, url };
  }

  await truncateAll(started.pool);
  return {
    pool: started.pool,
    stop: async () => {
      // keep container for other tests in same process; closed in after suite via closeTestDb
    },
  };
}

export async function closeTestDb() {
  if (process.env.TEST_DATABASE_URL) return;
  if (!started) return;
  try { await started.pool.end(); } catch { /* ignore */ }
  await docker(["rm", "-f", started.name]);
  started = null;
}

export async function seedUser(pool, { id = 1, username = "u" + id, password = "pass-123456" } = {}) {
  const store = createUserStore({ pool });
  if (id) {
    const { hashPassword } = await import("../src/password.js");
    await pool.query(
      "INSERT INTO users (id, username, password_hash, created_at) VALUES ($1,$2,$3,NOW()) ON CONFLICT (id) DO NOTHING",
      [id, username, hashPassword(password)]
    );
    await pool.query(
      "SELECT setval(pg_get_serial_sequence('users','id'), GREATEST((SELECT COALESCE(MAX(id),1) FROM users),1), true)"
    );
    return { id, username };
  }
  await store.ensureSeedUser({ username, password });
  return store.authenticate(username, password);
}
