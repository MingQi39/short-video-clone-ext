/**
 * 知识编译：规则卡片是业务文本的唯一来源，生成模板只保留稳定骨架。
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { contentHash } from "./knowledge-eval.js";
import { buildLexicalCorpus } from "./knowledge-score.js";

const SKIP = new Set(["README.md", "INDEX.md"]);

function stripHeading(body) {
  return String(body || "")
    .replace(/^#\s+.+\n*/, "")
    .trim();
}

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

function compiledDelivery(card) {
  return card?.inject === "prompt" || card?.delivery === "compiled";
}

function compileRuleText(card) {
  const body = stripHeading(card.body);
  const kept = [];
  let skippingExamples = false;
  for (const line of body.split("\n")) {
    if (/^下面两段是别的品类/.test(line)) {
      skippingExamples = true;
      continue;
    }
    if (skippingExamples) {
      if (/^[-*]\s+/.test(line) || !line.trim()) continue;
      skippingExamples = false;
    }
    if (/^[-*]\s+/.test(line) && /乌龙茶|抽纸|百福园/.test(line)) continue;
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const RELEASE_CACHE = new Map();

function releaseCacheKey(cards) {
  return contentHash((Array.isArray(cards) ? cards : []).map((card) => [
    card?.id || "",
    card?.title || "",
    card?.version || "",
    card?.inject || "",
    card?.delivery || "",
    (card?.topics || []).join(","),
    (card?.aliases || []).join(","),
    (card?.concepts || []).join(","),
    (card?.methods || []).join(","),
    (card?.addresses || []).join(","),
    (card?.topicsAuto || []).join(","),
    contentHash(`${card?.summary || ""}\n${card?.body || ""}`),
  ].join(":")).join("|"));
}

export function compileKnowledgeRelease(cards = [], { parseCard } = {}) {
  const cacheKey = !parseCard ? releaseCacheKey(cards) : "";
  if (cacheKey && RELEASE_CACHE.has(cacheKey)) return RELEASE_CACHE.get(cacheKey);
  const list = (Array.isArray(cards) ? cards : [])
    .map((card) => (card?.body && card?.id ? card : parseCard ? parseCard(card?.raw || card, card?.file) : card))
    .filter((card) => card && card.title && card.body);
  const compiledRules = [];
  const promptFragments = {};
  const errors = [];
  for (const card of list) {
    if (!compiledDelivery(card)) continue;
    const compiledText = compileRuleText(card);
    if (!compiledText) {
      errors.push({ logicalId: card.logicalId || card.id, reason: "empty_compiled_rule" });
      continue;
    }
    const rule = {
      logicalId: card.logicalId || card.id,
      id: card.id,
      sourceVersion: String(card.version || ""),
      sourceHash: contentHash(card.body),
      compiledHash: contentHash(compiledText),
      compiledText,
      delivery: "compiled",
      overrideMode: card.overrideMode || "user_allowed",
    };
    compiledRules.push(rule);
    promptFragments[rule.logicalId] = compiledText;
  }
  const corpus = buildLexicalCorpus(list, {
    corpusVersion: `knowledge-${contentHash(list.map((card) => `${card.id}:${card.version || ""}:${contentHash(card.body)}`).join("|"))}`,
  });
  const releaseId = `knowledge-release-${contentHash(compiledRules.map((rule) => `${rule.logicalId}:${rule.sourceHash}:${rule.compiledHash}`).join("|") || "empty")}`;
  const manifest = {
    releaseId,
    promptVersion: "generate-v14",
    injectedRules: compiledRules.map((rule) => ({
      logicalId: rule.logicalId,
      version: rule.sourceVersion,
      contentHash: rule.sourceHash,
      compiledHash: rule.compiledHash,
      delivery: "compiled",
      overrideMode: rule.overrideMode,
    })),
  };
  const release = {
    ok: errors.length === 0,
    releaseId,
    compiledRules,
    promptFragments,
    manifest,
    corpus: {
      corpusVersion: corpus.corpusVersion,
      documentCount: corpus.documentCount,
      averageDocumentLength: corpus.averageDocumentLength,
      tokenizerVersion: corpus.tokenizerVersion,
    },
    lexicalIndex: corpus,
    errors,
  };
  if (cacheKey) RELEASE_CACHE.set(cacheKey, release);
  return release;
}

export function verifyCompiledManifest(manifest, cards = []) {
  const spec = manifest && typeof manifest === "object" ? manifest : { injectedRules: [] };
  const list = Array.isArray(cards) ? cards : [];
  const missing = [];
  const mismatched = [];
  for (const rule of spec.injectedRules || []) {
    const card = list.find((item) => item.logicalId === rule.logicalId || item.id === rule.logicalId);
    if (!card) {
      missing.push(rule.logicalId);
      continue;
    }
    const hash = contentHash(card.body);
    const versionOk = !rule.version || String(card.version || "") === String(rule.version);
    const promptOk = !spec.promptVersion || spec.promptVersion === "generate-v14";
    const compiledOk = !rule.compiledHash || rule.compiledHash === contentHash(compileRuleText(card));
    if (hash !== rule.contentHash || !versionOk || !promptOk || !compiledOk) {
      mismatched.push({
        logicalId: rule.logicalId,
        expected: rule.contentHash,
        actual: hash,
        version: card.version || "",
      });
    }
  }
  return {
    ok: missing.length === 0 && mismatched.length === 0,
    promptVersion: spec.promptVersion || "",
    missing,
    mismatched,
  };
}

export function compiledRuleActive(release, card) {
  if (!card || !compiledDelivery(card)) return false;
  const logicalId = card.logicalId || card.id;
  return Boolean(release?.compiledRules?.some((rule) => rule.logicalId === logicalId || rule.id === card.id));
}
