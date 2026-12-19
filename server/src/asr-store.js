import { encryptJson, decryptJson } from "./crypto-box.js";

const MAX_ENTRIES = 500;

function emptyDoc() {
  return { entries: {} };
}

export function createAsrStore({ pool, key, userId }) {
  const uid = Number(userId);
  if (!pool) throw new Error("pool required");
  if (!uid) throw new Error("userId required");

  async function readDoc() {
    const res = await pool.query(
      "SELECT box FROM asr_cache_docs WHERE user_id = $1 LIMIT 1",
      [uid]
    );
    const row = res.rows[0];
    if (!row?.box) return emptyDoc();
    const doc = decryptJson(key, row.box);
    if (!doc || typeof doc !== "object") return emptyDoc();
    return {
      entries: doc.entries && typeof doc.entries === "object" ? doc.entries : {},
    };
  }

  async function writeDoc(doc) {
    const box = encryptJson(key, { entries: doc.entries || {} });
    await pool.query(
      `INSERT INTO asr_cache_docs (user_id, updated_at, box)
       VALUES ($1, NOW(), $2::jsonb)
       ON CONFLICT (user_id) DO UPDATE
       SET updated_at = NOW(), box = EXCLUDED.box`,
      [uid, JSON.stringify(box)]
    );
  }

  function trim(entries) {
    const keys = Object.keys(entries);
    if (keys.length <= MAX_ENTRIES) return entries;
    keys
      .sort((a, b) => (entries[a]?.at || 0) - (entries[b]?.at || 0))
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((k) => delete entries[k]);
    return entries;
  }

  return {
    async get(cacheKey) {
      const k = String(cacheKey || "").trim();
      if (!k) return null;
      const doc = await readDoc();
      const hit = doc.entries[k];
      if (!hit || !String(hit.text || "").trim()) return null;
      return {
        text: String(hit.text).trim(),
        mediaUrl: hit.mediaUrl || "",
        at: hit.at || 0,
      };
    },

    async put(cacheKey, { text, mediaUrl = "", at } = {}) {
      const k = String(cacheKey || "").trim();
      const t = String(text || "").trim();
      if (!k || !t) {
        const err = new Error("key and text required");
        err.code = "BAD_REQUEST";
        throw err;
      }
      const doc = await readDoc();
      doc.entries[k] = {
        text: t,
        mediaUrl: String(mediaUrl || ""),
        at: Number(at) || Date.now(),
      };
      doc.entries = trim(doc.entries);
      await writeDoc(doc);
      return doc.entries[k];
    },
  };
}
