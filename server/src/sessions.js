import { createHash, randomBytes } from "node:crypto";

const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function hashToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

export function createSessionStore({ pool }) {
  if (!pool) throw new Error("pool required");

  async function purgeExpired(client) {
    await client.query("DELETE FROM refresh_sessions WHERE expires_at < $1", [Date.now()]);
  }

  return {
    async issueRefresh(userId) {
      const token = randomBytes(32).toString("base64url");
      const client = await pool.connect();
      try {
        await purgeExpired(client);
        await client.query(
          `INSERT INTO refresh_sessions (token_hash, user_id, issued_at, expires_at)
           VALUES ($1, $2, $3, $4)`,
          [hashToken(token), Number(userId), Date.now(), Date.now() + REFRESH_TTL_MS]
        );
      } finally {
        client.release();
      }
      return token;
    },

    async consumeRefresh(token) {
      const key = hashToken(token);
      const client = await pool.connect();
      try {
        await purgeExpired(client);
        const res = await client.query(
          "SELECT user_id, expires_at FROM refresh_sessions WHERE token_hash = $1 LIMIT 1",
          [key]
        );
        const hit = res.rows[0];
        if (!hit || Number(hit.expires_at) < Date.now()) {
          if (hit) await client.query("DELETE FROM refresh_sessions WHERE token_hash = $1", [key]);
          return null;
        }
        await client.query("DELETE FROM refresh_sessions WHERE token_hash = $1", [key]);
        return { userId: Number(hit.user_id) };
      } finally {
        client.release();
      }
    },

    async revokeRefresh(token) {
      await pool.query("DELETE FROM refresh_sessions WHERE token_hash = $1", [hashToken(token)]);
    },
  };
}
