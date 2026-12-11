/** 本次拍摄微调。页面切换、生成、重新优化都不能把已填内容清空。 */

export const PROMPT_OVERRIDE_KEY = "promptOverride";

export function normalizePromptOverride(value) {
  return String(value ?? "");
}

/**
 * 空值不能盖掉已有内容。
 * explicit 为 true 时表示用户在编辑框里亲手保存，允许清空。
 * 两边都有字时保留 current，避免旧的页面缓存把刚填的内容盖回去。
 */
export function mergePromptOverride(current, incoming, { explicit = false } = {}) {
  const cur = normalizePromptOverride(current);
  if (explicit) return normalizePromptOverride(incoming);
  if (incoming == null) return cur;
  const next = normalizePromptOverride(incoming);
  if (!next.trim()) return cur;
  if (cur.trim()) return cur;
  return next;
}
