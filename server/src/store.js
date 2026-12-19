import { encryptJson, decryptJson } from "./crypto-box.js";

export function createStore({ pool, key, userId }) {
  const uid = Number(userId);
  if (!pool) throw new Error("pool required");
  if (!uid) throw new Error("userId required");

  return {
    async getSnapshot() {
      const res = await pool.query(
        "SELECT revision, updated_at, box FROM user_snapshots WHERE user_id = $1 LIMIT 1",
        [uid]
      );
      const row = res.rows[0];
      if (!row || !row.box) {
        return { revision: 0, updatedAt: null, payload: null };
      }
      const payload = decryptJson(key, row.box);
      return {
        revision: Number(row.revision) || 0,
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
        payload,
      };
    },

    async putSnapshot({ expectedRevision, payload }) {
      const expected = Number(expectedRevision);
      if (!Number.isInteger(expected)) {
        const err = new Error("revision conflict");
        err.code = "CONFLICT";
        err.currentRevision = 0;
        throw err;
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const cur = await client.query(
          "SELECT revision FROM user_snapshots WHERE user_id = $1 FOR UPDATE",
          [uid]
        );
        const current = cur.rowCount ? Number(cur.rows[0].revision) || 0 : 0;
        if (expected !== current) {
          const err = new Error("revision conflict");
          err.code = "CONFLICT";
          err.currentRevision = current;
          throw err;
        }
        const nextRevision = current + 1;
        const updatedAt = new Date().toISOString();
        const box = encryptJson(key, payload);
        await client.query(
          `INSERT INTO user_snapshots (user_id, revision, updated_at, box)
           VALUES ($1, $2, $3::timestamptz, $4::jsonb)
           ON CONFLICT (user_id) DO UPDATE
           SET revision = EXCLUDED.revision,
               updated_at = EXCLUDED.updated_at,
               box = EXCLUDED.box`,
          [uid, nextRevision, updatedAt, JSON.stringify(box)]
        );
        await client.query("COMMIT");
        return { revision: nextRevision, updatedAt, payload };
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    },
  };
}
