import { readdir, readFile, mkdir, writeFile, rename, rm, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SKIP = new Set(["README.md", "INDEX.md"]);

async function loadParser() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../shared/knowledge.js"),
    path.resolve(here, "../shared/knowledge.js"),
  ];
  for (const file of candidates) {
    try {
      await readFile(file);
      return import(pathToFileURL(file).href);
    } catch {
      /* 本地仓库在上两级，Docker 镜像在上一级 */
    }
  }
  throw new Error("找不到 shared/knowledge.js");
}

async function findRoot() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../knowledge"),
    path.resolve(here, "../knowledge"),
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

async function loadExperience() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../shared/experience.js"),
    path.resolve(here, "../shared/experience.js"),
  ];
  for (const file of candidates) {
    try {
      await readFile(file);
      return import(pathToFileURL(file).href);
    } catch {
      /* 本地仓库在上两级，Docker 镜像在上一级 */
    }
  }
  throw new Error("找不到 shared/experience.js");
}

/** 用户点过「存知识库」的分析，附在知识库笔记后面。 */
export async function withLearnedNotes(files, entries) {
  const { experienceToKnowledgeFile, normalizeExperiences } = await loadExperience();
  const seen = new Set((Array.isArray(files) ? files : []).map((item) => item.file));
  const learned = normalizeExperiences(entries)
    .map((entry) => experienceToKnowledgeFile(entry))
    .filter((item) => item.file && !seen.has(item.file));
  return (Array.isArray(files) ? files : []).concat(learned);
}

export async function loadKnowledgeCards() {
  const { parseKnowledgeCard } = await loadParser();
  const files = await loadKnowledgeFiles();
  return files
    .filter((item) => !SKIP.has(path.basename(item.file)))
    .map((item) => parseKnowledgeCard(item.raw, item.file))
    .filter((card) => card.title && card.body);
}


/**
 * 知识库按账号分开：每个账号在 users/<id>/knowledge 下有自己的一份。
 * 第一次访问时从仓库共用的 knowledge/ 复制一份，并去掉这个账号以前删过的（hiddenKnowledge）。
 * 之后只读这个账号自己的那份，别的账号后来的改动或删除不会影响它。
 */
function userKnowledgeDir(dataDir, userId) {
  const uid = String(userId || "").trim();
  if (!uid || !/^[A-Za-z0-9_-]+$/.test(uid)) throw new Error("userId required");
  return path.join(dataDir, "users", uid, "knowledge");
}

const seeding = new Map();

async function seedUserKnowledge(dataDir, userId, hidden) {
  const dir = userKnowledgeDir(dataDir, userId);
  const marker = path.join(dir, ".seeded");
  try {
    await access(marker);
    return dir;
  } catch {
    /* 还没复制 */
  }
  if (seeding.has(dir)) {
    await seeding.get(dir);
    return dir;
  }
  const job = (async () => {
    const shared = await loadKnowledgeFiles();
    const skip = new Set((Array.isArray(hidden) ? hidden : []).map((item) => String(item || "").trim()).filter(Boolean));
    const tmp = `${dir}.seed-${process.pid}-${Date.now()}`;
    await rm(tmp, { recursive: true, force: true });
    await mkdir(tmp, { recursive: true });
    for (const item of shared) {
      if (skip.has(item.file) || item.file.startsWith("notes/learned-")) continue;
      const target = path.join(tmp, item.file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, item.raw, "utf8");
    }
    await writeFile(path.join(tmp, ".seeded"), new Date().toISOString(), "utf8");
    await mkdir(path.dirname(dir), { recursive: true });
    try {
      await access(marker);
      await rm(tmp, { recursive: true, force: true });
    } catch {
      await rm(dir, { recursive: true, force: true });
      await rename(tmp, dir);
    }
  })();
  seeding.set(dir, job);
  try {
    await job;
  } finally {
    seeding.delete(dir);
  }
  return dir;
}

export async function loadUserKnowledgeFiles(dataDir, userId, hidden = []) {
  const dir = await seedUserKnowledge(dataDir, userId, hidden);
  const files = [];
  await walk(dir, dir, files);
  const skip = new Set((Array.isArray(hidden) ? hidden : []).map((item) => String(item || "").trim()));
  return files.filter((item) => !skip.has(item.file)).sort((a, b) => a.file.localeCompare(b.file, "zh"));
}

export async function loadUserKnowledgeCards(dataDir, userId, hidden = []) {
  const { parseKnowledgeCard } = await loadParser();
  const files = await loadUserKnowledgeFiles(dataDir, userId, hidden);
  return files
    .filter((item) => !SKIP.has(path.basename(item.file)))
    .map((item) => parseKnowledgeCard(item.raw, item.file))
    .filter((card) => card.title && card.body);
}

/** 这个账号删掉一条知识：只从它自己的那份里删。 */
export async function deleteUserKnowledgeFile(dataDir, userId, file) {
  const rel = String(file || "").trim();
  if (!rel || rel.startsWith("notes/learned-")) return false;
  const dir = userKnowledgeDir(dataDir, userId);
  const target = path.resolve(dir, rel);
  if (!target.startsWith(path.resolve(dir) + path.sep)) return false;
  try {
    await rm(target);
    return true;
  } catch {
    return false;
  }
}
