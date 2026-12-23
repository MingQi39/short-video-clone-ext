/**
 * Node 侧读取默认知识库 markdown。网页打包不要引用这个文件。
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKIP = new Set(["README.md", "INDEX.md"]);

function knowledgeRoot() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../knowledge");
}

export function loadDefaultKnowledgeMarkdown() {
  const root = knowledgeRoot();
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith(".md") || SKIP.has(entry.name)) continue;
      files.push({
        file: path.relative(root, full).split(path.sep).join("/"),
        raw: readFileSync(full, "utf8"),
      });
    }
  };
  try {
    walk(root);
  } catch {
    return [];
  }
  return files.sort((a, b) => a.file.localeCompare(b.file, "zh"));
}
