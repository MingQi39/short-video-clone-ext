import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { encryptJson, decryptJson } from "./crypto-box.js";

const MAX_ENTRIES = 80;

function emptyDoc() {
  return { entries: {} };
}

export function createNicheStore({ dataDir, key, userId }) {
  const uid = String(userId || "").trim();
  if (!uid) throw new Error("userId required");
  const filePath = path.join(dataDir, "users", uid, "niche-research.json");

  async function readDoc() {
    await mkdir(dataDir, { recursive: true });
    try {
      const text = await readFile(filePath, "utf8");
      const raw = JSON.parse(text);
      if (!raw?.box) return emptyDoc();
      const doc = decryptJson(key, raw.box);
      if (!doc || typeof doc !== "object") return emptyDoc();
      return {
        entries: doc.entries && typeof doc.entries === "object" ? doc.entries : {},
      };
    } catch (e) {
      if (e && e.code === "ENOENT") return emptyDoc();
      throw e;
    }
  }

  async function writeDoc(doc) {
    await mkdir(path.dirname(filePath), { recursive: true });
    const payload = {
      updatedAt: new Date().toISOString(),
      box: encryptJson(key, { entries: doc.entries || {} }),
    };
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(payload, null, 2), "utf8");
    await rename(tmp, filePath);
  }

  function trim(entries) {
    const keys = Object.keys(entries);
    if (keys.length <= MAX_ENTRIES) return entries;
    keys
      .sort((a, b) => Date.parse(entries[a]?.updatedAt || "") - Date.parse(entries[b]?.updatedAt || ""))
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((k) => delete entries[k]);
    return entries;
  }

  return {
    async get(nicheKey) {
      const k = String(nicheKey || "").trim();
      if (!k) return null;
      const doc = await readDoc();
      const hit = doc.entries[k];
      if (!hit || !String(hit.summary || "").trim()) return null;
      return hit;
    },

    async put(nicheKey, brief) {
      const k = String(nicheKey || "").trim();
      const summary = String(brief?.summary || "").trim();
      if (!k || !summary) {
        const err = new Error("niche and summary required");
        err.code = "BAD_REQUEST";
        throw err;
      }
      const doc = await readDoc();
      doc.entries[k] = {
        ...brief,
        niche: String(brief.niche || k).trim(),
        key: k,
        summary,
        updatedAt: brief.updatedAt || new Date().toISOString(),
      };
      doc.entries = trim(doc.entries);
      await writeDoc(doc);
      return doc.entries[k];
    },
  };
}
