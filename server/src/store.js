import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { encryptJson, decryptJson } from "./crypto-box.js";

const EMPTY = {
  revision: 0,
  updatedAt: null,
  box: null,
};

export function createStore({ dataDir, key, userId }) {
  const uid = String(userId || "").trim();
  if (!uid) throw new Error("userId required");
  const filePath = path.join(dataDir, "users", uid, "snapshot.json");

  async function ensureDir() {
    await mkdir(dataDir, { recursive: true });
  }

  async function readRaw() {
    await ensureDir();
    try {
      const text = await readFile(filePath, "utf8");
      const parsed = JSON.parse(text);
      return {
        revision: Number(parsed.revision) || 0,
        updatedAt: parsed.updatedAt || null,
        box: parsed.box || null,
      };
    } catch (e) {
      if (e && e.code === "ENOENT") return { ...EMPTY };
      throw e;
    }
  }

  async function writeRaw(raw) {
    await mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(raw, null, 2), "utf8");
    await rename(tmp, filePath);
  }

  return {
    async getSnapshot() {
      const raw = await readRaw();
      if (!raw.box) {
        return { revision: 0, updatedAt: null, payload: null };
      }
      const payload = decryptJson(key, raw.box);
      return {
        revision: raw.revision,
        updatedAt: raw.updatedAt,
        payload,
      };
    },

    async putSnapshot({ expectedRevision, payload }) {
      const raw = await readRaw();
      const current = raw.revision || 0;
      const expected = Number(expectedRevision);
      if (!Number.isInteger(expected) || expected !== current) {
        const err = new Error("revision conflict");
        err.code = "CONFLICT";
        err.currentRevision = current;
        throw err;
      }
      const next = {
        revision: current + 1,
        updatedAt: new Date().toISOString(),
        box: encryptJson(key, payload),
      };
      await writeRaw(next);
      return {
        revision: next.revision,
        updatedAt: next.updatedAt,
        payload,
      };
    },
  };
}
