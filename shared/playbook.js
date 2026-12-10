const STORAGE_KEY = "playbookEntries";

function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `pb_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export function createDraftEntry({ niche, source, analysisSummary, patterns, rawAnalysis }) {
  return {
    id: newId(),
    status: "draft",
    niche: niche || "",
    source: source || { platform: "unknown", url: "", title: "" },
    analysisSummary: analysisSummary || "",
    patterns: Array.isArray(patterns) ? patterns : [],
    rawAnalysis: rawAnalysis || "",
    createdAt: new Date().toISOString(),
  };
}

async function readAll(storage) {
  const data = await storage.get([STORAGE_KEY]);
  return Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
}

async function writeAll(entries, storage) {
  await storage.set({ [STORAGE_KEY]: entries });
}

export async function listEntries(storage = globalThis.chrome?.storage?.local) {
  return readAll(storage);
}

export async function saveDraft(entry, storage = globalThis.chrome?.storage?.local) {
  const entries = await readAll(storage);
  const idx = entries.findIndex((e) => e.id === entry.id);
  if (idx >= 0) entries[idx] = entry;
  else entries.unshift(entry);
  await writeAll(entries, storage);
  return entry;
}

export async function confirmEntry(id, storage = globalThis.chrome?.storage?.local) {
  const entries = await readAll(storage);
  const idx = entries.findIndex((e) => e.id === id);
  if (idx < 0) throw new Error("经验条目不存在");
  entries[idx] = {
    ...entries[idx],
    status: "confirmed",
    confirmedAt: new Date().toISOString(),
  };
  await writeAll(entries, storage);
  return entries[idx];
}

export async function updateEntry(id, patch, storage = globalThis.chrome?.storage?.local) {
  const entries = await readAll(storage);
  const idx = entries.findIndex((e) => e.id === id);
  if (idx < 0) throw new Error("经验条目不存在");
  entries[idx] = { ...entries[idx], ...patch, id: entries[idx].id };
  await writeAll(entries, storage);
  return entries[idx];
}

export async function deleteEntry(id, storage = globalThis.chrome?.storage?.local) {
  const entries = await readAll(storage);
  await writeAll(entries.filter((e) => e.id !== id), storage);
}

export function buildPlaybookSummary(entries, { niche, maxChars = 3000 } = {}) {
  const confirmed = (entries || []).filter((e) => e.status === "confirmed");
  if (!confirmed.length) return "暂无沉淀经验";

  const same = confirmed.filter((e) => e.niche === niche);
  const others = confirmed.filter((e) => e.niche !== niche);
  const ordered = [...same, ...others].slice(0, 20);

  const parts = ordered.map((e, i) => {
    const patterns = (e.patterns || []).join("；");
    return `${i + 1}. [${e.niche || "未分赛道"}] ${e.analysisSummary}${patterns ? `｜套路：${patterns}` : ""}`;
  });

  let out = parts.join("\n");
  if (out.length > maxChars) out = `${out.slice(0, maxChars)}…`;
  return out || "暂无沉淀经验";
}
