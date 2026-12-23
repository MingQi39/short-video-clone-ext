import { readdir, readFile } from "node:fs/promises";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const knowledgeDir = path.resolve(root, "../knowledge");
const knowledgeFs = path.resolve(root, "../shared/knowledge-fs.js");
const knowledgeFsBrowser = path.resolve(root, "../shared/knowledge-fs-browser.js");

async function readKnowledgeFiles(dir, base = "") {
  const out = [];
  let entries = [];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await readKnowledgeFiles(full, rel)));
    else if (entry.name.endsWith(".md")) out.push({ file: rel, raw: await readFile(full, "utf8") });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file, "zh"));
}

function knowledgeFsBrowserPlugin() {
  return {
    name: "knowledge-fs-browser",
    enforce: "pre",
    resolveId(source) {
      if (source === "./knowledge-fs.js" || source === knowledgeFs || source.endsWith("/knowledge-fs.js")) {
        return knowledgeFsBrowser;
      }
      return null;
    },
  };
}

function knowledgeFilesPlugin() {
  const id = "virtual:knowledge-files";
  return {
    name: "knowledge-files",
    resolveId(source) {
      if (source === id) return `\0${id}`;
      return null;
    },
    async load(source) {
      if (source !== `\0${id}`) return null;
      const files = await readKnowledgeFiles(knowledgeDir);
      return `export const knowledgeFiles = ${JSON.stringify(files)};`;
    },
  };
}

export default defineConfig({
  plugins: [react(), knowledgeFsBrowserPlugin(), knowledgeFilesPlugin()],
  base: "./",
  build: {
    outDir: path.resolve(root, "../server/web/dist"),
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    port: 5174,
    proxy: {
      "/v1": "http://127.0.0.1:8787",
      "/health": "http://127.0.0.1:8787",
    },
  },
});
