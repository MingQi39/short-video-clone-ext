import { hashPassword, verifyPassword } from "./password.js";

export function createUserStore({ pool }) {
  if (!pool) throw new Error("pool required");

  return {
    async ensureSeedUser({ username, password }) {
      const name = String(username || "").trim();
      if (!name || !password) return;
      const existing = await pool.query(
        "SELECT id FROM users WHERE lower(username) = lower($1) LIMIT 1",
        [name]
      );
      if (existing.rowCount) return;
      await pool.query(
        `INSERT INTO users (username, password_hash, created_at)
         VALUES ($1, $2, NOW())`,
        [name, hashPassword(password)]
      );
    },

    async authenticate(username, password) {
      const name = String(username || "").trim();
      if (!name || !password) return null;
      const res = await pool.query(
        "SELECT id, username, password_hash FROM users WHERE lower(username) = lower($1) LIMIT 1",
        [name]
      );
      const user = res.rows[0];
      if (!user || !verifyPassword(password, user.password_hash)) return null;
      return { id: Number(user.id), username: user.username };
    },

    async findByUsername(username) {
      const name = String(username || "").trim();
      if (!name) return null;
      const res = await pool.query(
        "SELECT id, username FROM users WHERE lower(username) = lower($1) LIMIT 1",
        [name]
      );
      const user = res.rows[0];
      if (!user) return null;
      return { id: Number(user.id), username: user.username };
    },

    async getById(userId) {
      const res = await pool.query(
        "SELECT id, username, password_hash, created_at FROM users WHERE id = $1 LIMIT 1",
        [Number(userId)]
      );
      const user = res.rows[0];
      if (!user) return null;
      return {
        id: Number(user.id),
        username: user.username,
        passwordHash: user.password_hash,
        createdAt: user.created_at,
      };
    },
  };
}
