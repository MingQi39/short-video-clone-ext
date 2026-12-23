import { contentHash } from "./knowledge-eval.js";

/** 生成提示词里已经编译进去的规则。检索跳过这些卡片前，必须核对版本和内容哈希。 */
export const PROMPT_MANIFEST = {
  promptVersion: "generate-v14",
  injectedRules: [
    {
      logicalId: "sell-out-formula",
      version: "2",
      contentHash: "b264fb10",
      overrideMode: "user_allowed",
    },
  ],
};

export function verifyPromptManifest(manifest, cards = []) {
  const spec = manifest && typeof manifest === "object" ? manifest : PROMPT_MANIFEST;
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
    const promptOk = !spec.promptVersion || spec.promptVersion === PROMPT_MANIFEST.promptVersion;
    if (hash !== rule.contentHash || !versionOk || !promptOk) {
      mismatched.push({ logicalId: rule.logicalId, expected: rule.contentHash, actual: hash, version: card.version || "" });
    }
  }
  return {
    ok: missing.length === 0 && mismatched.length === 0,
    promptVersion: spec.promptVersion || "",
    missing,
    mismatched,
  };
}

export function promptRuleActive(manifest, card, cards = []) {
  if (!card || card.inject !== "prompt") return false;
  if (!manifest) return false;
  const spec = manifest;
  const checked = verifyPromptManifest(spec, cards.length ? cards : [card]);
  if (!checked.ok) return false;
  return (spec.injectedRules || []).some((rule) => rule.logicalId === card.logicalId || rule.logicalId === card.id);
}
