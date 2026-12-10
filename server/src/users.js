import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { hashPassword, verifyPassword } from "./password.js";

export function createUserStore({ dataDir }) {
  const filePath = path.join(dataDir, "users.json");

  async function ensureDir() {
    await mkdir(dataDir, { recursive: true });
  }

  async function readDoc() {
    await ensureDir();
    try {
      const text = await readFile(filePath, "utf8");
      const doc = JSON.parse(text);
      return {
        nextId: Number(doc.nextId) || 1,
        users: Array.isArray(doc.users) ? doc.users : [],
      };
    } catch (e) {
      if (e && e.code === "ENOENT") return { nextId: 1, users: [] };
      throw e;
    }
  }

  async function writeDoc(doc) {
    await ensureDir();
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(doc, null, 2), "utf8");
    await rename(tmp, filePath);
  }

  function findByUsername(doc, username) {
    const name = String(username || "").trim().toLowerCase();
    return doc.users.find((u) => String(u.username || "").toLowerCase() === name) || null;
  }

  return {
    async ensureSeedUser({ username, password }) {
      const doc = await readDoc();
      if (findByUsername(doc, username)) return;
      const id = doc.nextId++;
      doc.users.push({
        id,
        username: String(username).trim(),
        passwordHash: hashPassword(password),
        createdAt: new Date().toISOString(),
      });
      await writeDoc(doc);
    },

    async authenticate(username, password) {
      const doc = await readDoc();
      const user = findByUsername(doc, username);
      if (!user || !verifyPassword(password, user.passwordHash)) return null;
      return { id: user.id, username: user.username };
    },

    async getById(userId) {
      const doc = await readDoc();
      return doc.users.find((u) => u.id === Number(userId)) || null;
    },
  };
}