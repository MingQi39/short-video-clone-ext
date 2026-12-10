export const SCRIPT_FIELDS = [
  "subtitleScript",
  "hook",
  "suspenseAt",
  "emotionalConflictAt",
  "commentCta",
  "douyinTitle",
  "douyinDescription",
  "douyinTopics",
];

export function scriptScore(script) {
  return Number.isInteger(script?.viralScore) ? script.viralScore : null;
}

/**
 * 模型优化时偶尔会漏掉某些字段；空字段沿用原稿，避免因丢字段导致评分下降。
 */
export function fillMissingFields(previous, candidate) {
  const out = { ...(candidate || {}) };
  for (const key of SCRIPT_FIELDS) {
    if (
      !String(out[key] ?? "").trim() &&
      String(previous?.[key] ?? "").trim()
    ) {
      out[key] = previous[key];
    }
  }
  return out;
}

/**
 * 优化稿只有在分数严格更高时才替换原稿。
 * 无分旧稿可被有分新稿替换；新稿无分时保留旧稿，避免静默降级。
 * @returns {{ script: object|null, keptPrevious: boolean, candidateScore: number|null }}
 */
export function pickBetterScript(previous, candidate) {
  const before = scriptScore(previous);
  const after = scriptScore(candidate);

  if (after === null) {
    return {
      script: previous || null,
      keptPrevious: Boolean(previous),
      candidateScore: null,
    };
  }
  if (before === null) {
    return { script: candidate, keptPrevious: false, candidateScore: after };
  }
  if (after > before) {
    return { script: candidate, keptPrevious: false, candidateScore: after };
  }
  return { script: previous, keptPrevious: true, candidateScore: after };
}
