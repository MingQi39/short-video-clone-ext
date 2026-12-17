import { normalizePageCacheKey } from "./page-cache.js";
import { parseGenerationOutput } from "./parse.js";
import { extractReusableKnowledge } from "./analysis.js";

const STORAGE_KEY = "playbookEntries";

function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `pb_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function clipText(text, max) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

function stripOwnBullet(line) {
  return String(line || "")
    .replace(/^[-*•]\s+/, "")
    .replace(/^\d+[.)、]\s*/, "")
    .trim();
}

function linesOfOwnPatterns(body) {
  const lines = String(body || "")
    .split(/\n/)
    .map(stripOwnBullet)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length <= 1) {
    const one = lines[0] || "";
    const parts = one
      .split(/[；;]/)
      .map((part) => part.trim())
      .filter((part) => part.length >= 2);
    return parts.length > 1 ? parts : one ? [one] : [];
  }
  return lines.filter((line) => line.length >= 2);
}

function tightenSummary(text) {
  const value = String(text || "")
    .replace(/\s+/g, "")
    .replace(/^(?:标题|结论)\s*[:：]\s*/, "")
    .trim();
  if (value.length <= 48) return value;
  const cut = value.slice(0, 48);
  const stop = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("，"));
  return (stop >= 16 ? cut.slice(0, stop) : cut).replace(/[，。；]$/, "");
}

function cleanPatternLine(line) {
  const cleaned = stripOwnBullet(line).replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 4 || cleaned.length > 36) return "";
  if (/^(?:可复用结论|一句话结论|结论|可复用套路|套路)\s*[:：]?/.test(cleaned)) return "";
  return cleaned;
}

/**
 * 只认已经写好的「结论：」「套路：」。
 * 长口播不在这里切句，避免把原文整段塞进经验库。
 */
export function summarizeOwnNote(text) {
  const raw = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!raw) return { summary: "", patterns: [] };

  const conclusionMatch = raw.match(
    /(?:^|\n)\s*(?:可复用结论|一句话结论|结论)\s*[:：]\s*([^\n]+)/
  );
  const patternsMatch = raw.match(
    /(?:^|\n)\s*(?:可复用套路|套路|做法)\s*[:：]\s*([\s\S]*)$/
  );
  if (!conclusionMatch && !patternsMatch) return { summary: "", patterns: [] };

  const summary = tightenSummary(conclusionMatch?.[1] || "");
  const patterns = linesOfOwnPatterns(patternsMatch?.[1] || "")
    .map(cleanPatternLine)
    .filter(Boolean)
    .slice(0, 6);
  if (!summary && !patterns.length) return { summary: "", patterns: [] };
  return {
    summary: summary || tightenSummary(patterns.slice(0, 2).join("；")),
    patterns,
  };
}

export function buildOwnNoteSummaryPrompt({ niche, title, note } = {}) {
  const track = String(niche || "").trim() || "未分赛道";
  const heading = String(title || "").trim() || "无";
  const body = String(note || "").trim().slice(0, 8000);
  return `把下面这条自己的口播、笔记或拆解，收成以后写同赛道别的选题还能用的经验。
赛道：${track}
标题：${heading}

原文：
${body}

要求：
- 不要复述原文，不要保留课名、价格、人名、具体数字和口头禅。
- 结论只写一句，40 字以内，说换题后还能用的做法。
- 套路写 4 到 6 行。每行以这些字段之一开头：适用条件、钩子模板、结构、动作、失效边界。
- 每行 30 字以内，写成能直接套用的做法，不要摘抄原句。

只输出下面两段，小标题必须一字不差：
结论：
套路：`;
}

export function parseOwnNoteSummary(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n").trim();
  if (!text) return { summary: "", patterns: [] };
  const summaryMatch = text.match(
    /(?:^|\n)\s*(?:#{1,3}\s*)?(?:可复用结论|一句话结论|结论)\s*[:：]\s*([^\n]+)/
  );
  const patternsMatch = text.match(
    /(?:^|\n)\s*(?:#{1,3}\s*)?(?:可复用套路|套路)\s*[:：]?\s*([\s\S]*)$/
  );
  const patterns = String(patternsMatch?.[1] || "")
    .split(/\n/)
    .map(cleanPatternLine)
    .filter(Boolean)
    .slice(0, 6);
  return {
    summary: tightenSummary(summaryMatch?.[1] || ""),
    patterns,
  };
}

function looksLikeExcerpt(summary, note) {
  const compact = (value) => String(value || "").replace(/\s+/g, "");
  const left = compact(summary);
  const right = compact(note).slice(0, 160);
  if (left.length < 12) return false;
  return right.includes(left.slice(0, 12));
}

export async function summarizeOwnNoteWithModel({ niche, title, note, complete } = {}) {
  const text = String(note || "").trim();
  if (!text) throw new Error("先写一点你自己的做法");
  if (typeof complete !== "function") throw new Error("缺少总结接口");
  const raw = await complete(buildOwnNoteSummaryPrompt({ niche, title, note: text }));
  const parsed = parseOwnNoteSummary(raw);
  if (!parsed.summary || parsed.patterns.length < 2) {
    throw new Error("这次没总结成可复用经验，再试一次");
  }
  if (looksLikeExcerpt(parsed.summary, text)) {
    throw new Error("总结还是在复述原文，再试一次");
  }
  return parsed;
}

export function isOwnEntry(entry) {
  return entry?.origin === "own" || entry?.source?.platform === "mine";
}

/** 与经验库卡片展示用的时间字段一致，用于倒序排序 */
export function playbookListTime(entry) {
  return String(entry?.createdAt || entry?.updatedAt || entry?.confirmedAt || "");
}

export function sortPlaybookEntriesByTime(entries) {
  return [...(entries || [])].sort((a, b) =>
    playbookListTime(b).localeCompare(playbookListTime(a))
  );
}

function ownTitle(title, summary) {
  const given = String(title || "").trim();
  if (given) return given;
  if (!summary) return "我的经验";
  return summary.length > 28 ? `${summary.slice(0, 28)}…` : summary;
}

export function createOwnEntry({ niche, title, note, analysisSummary, patterns } = {}) {
  const written = String(note || "").trim();
  const givenSummary = String(analysisSummary || "").trim();
  const givenPatterns = Array.isArray(patterns)
    ? patterns.map((line) => String(line || "").trim()).filter(Boolean)
    : [];
  const summarized = givenSummary || givenPatterns.length
    ? { summary: givenSummary, patterns: givenPatterns }
    : summarizeOwnNote(written);
  const summary = summarized.summary;
  return {
    id: newId(),
    status: "confirmed",
    origin: "own",
    niche: String(niche || "").trim(),
    source: {
      platform: "mine",
      url: "",
      title: ownTitle(title, summary),
    },
    analysisSummary: summary,
    patterns: summarized.patterns,
    note: written,
    rawAnalysis: written,
    createdAt: new Date().toISOString(),
    confirmedAt: new Date().toISOString(),
  };
}

function entryPageKey(entry) {
  const source = entry?.source || {};
  return normalizePageCacheKey(source.url || "", source.contentId || "");
}

/** 同一作品可能有多条草稿。优先带五条文案的，其次要有拆解正文，再按时间取最新。 */
export function pickGenerationEntry(entries, { url = "", contentId = "", draftId = "" } = {}) {
  const want = normalizePageCacheKey(url || "", contentId || "");
  const matches = (entries || []).filter((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const key = entryPageKey(entry);
    if (draftId && entry.id === draftId) {
      if (!want || !key) return true;
      return key === want;
    }
    return Boolean(want && key && key === want);
  });
  if (!matches.length) return null;
  const richness = (entry) => {
    const scripts = Array.isArray(entry.scripts) ? entry.scripts.length : 0;
    const text = String(entry.rawAnalysis || entry.analysisSummary || "").trim();
    return (scripts ? 2 : 0) + (text ? 1 : 0);
  };
  matches.sort((a, b) => {
    const diff = richness(b) - richness(a);
    if (diff) return diff;
    return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
  });
  return matches[0];
}

export function generationFromEntry(entry) {
  if (!entry) return null;
  const raw = String(entry.rawAnalysis || "").trim();
  const parsed = raw ? parseGenerationOutput(raw) : { analysis: "", scripts: [] };
  const scripts =
    Array.isArray(entry.scripts) && entry.scripts.length ? entry.scripts : parsed.scripts || [];
  const analysis = String(parsed.analysis || entry.analysisSummary || "").trim();
  if (!analysis && !scripts.length) return null;
  return {
    analysisText: analysis,
    rawOutput: raw || analysis,
    draftId: entry.status === "draft" ? entry.id || "" : "",
    draftConfirmed: entry.status === "confirmed",
    generateResult: {
      analysis,
      rawModelOutput: raw || analysis,
      scripts,
    },
  };
}

export function createDraftEntry({
  niche,
  source,
  analysisSummary,
  patterns,
  rawAnalysis,
  scripts,
}) {
  return {
    id: newId(),
    status: "draft",
    niche: niche || "",
    source: source || { platform: "unknown", url: "", title: "" },
    analysisSummary: analysisSummary || "",
    patterns: Array.isArray(patterns) ? patterns : [],
    rawAnalysis: rawAnalysis || "",
    scripts: Array.isArray(scripts) ? scripts : [],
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

export async function addOwnEntry(input, storage = globalThis.chrome?.storage?.local) {
  const entry = createOwnEntry(input);
  if (!entry.analysisSummary && !(entry.patterns || []).length) {
    const written = String(input?.note || "").trim();
    throw new Error(written ? "先总结成结论和套路，再加入" : "先写一点你自己的做法");
  }
  return saveDraft(entry, storage);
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

/** 按当前拆解采纳。草稿 id 丢了或对不上时，用屏幕上的拆解重新建一条再确认。 */
export async function confirmAnalysisEntry(input, storage = globalThis.chrome?.storage?.local) {
  const draftId = String(input?.draftId || "").trim();
  const entries = await readAll(storage);
  let entry = draftId ? entries.find((item) => item.id === draftId) : null;
  if (entry?.status === "confirmed") return entry;
  if (!entry) {
    const analysisText = String(input?.analysis || input?.rawAnalysis || "").trim();
    if (!analysisText) throw new Error("还没有可采纳的拆解");
    const reusable = extractReusableKnowledge(analysisText);
    entry = createDraftEntry({
      niche: input?.niche || "",
      source: input?.source || { platform: "unknown", url: "", title: "" },
      analysisSummary: reusable.summary || analysisText.slice(0, 500),
      patterns: reusable.patterns,
      rawAnalysis: String(input?.rawAnalysis || analysisText),
      scripts: Array.isArray(input?.scripts) ? input.scripts : [],
    });
    await saveDraft(entry, storage);
  }
  return confirmEntry(entry.id, storage);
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

  const rank = (entry) => {
    const own = isOwnEntry(entry);
    const same = entry.niche === niche;
    if (own && same) return 0;
    if (same) return 1;
    if (own) return 2;
    return 3;
  };
  const ordered = [...confirmed].sort((a, b) => rank(a) - rank(b)).slice(0, 20);

  const parts = ordered.map((e, i) => {
    const patterns = (e.patterns || []).join("；");
    const mine = isOwnEntry(e) ? "【我的】" : "";
    return `${i + 1}. [${e.niche || "未分赛道"}]${mine} ${e.analysisSummary}${patterns ? `｜套路：${patterns}` : ""}`;
  });

  let out = parts.join("\n");
  if (out.length > maxChars) out = `${out.slice(0, maxChars)}…`;
  return out || "暂无沉淀经验";
}
