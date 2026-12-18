import { readdir, readFile } from "node:fs/promises";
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
