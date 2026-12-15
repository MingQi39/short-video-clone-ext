export const SCRIPT_FIELDS = [
  "subtitleScript",
  "hook",
  "suspenseAt",
  "emotionalConflictAt",
  "commentCta",
  "douyinTitle",
  "douyinDescription",
  "douyinTopics",
  "coverHeadline",
  "coverSubline",
  "coverPrompt",
  "coverPromptWide",
  "coverVisual",
  "coverHowTo",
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

function candidateHasBody(candidate) {
  return SCRIPT_FIELDS.some((key) => String(candidate?.[key] ?? "").trim());
}

/**
 * 默认只在分数严格更高时替换原稿。
 * requireHigherScore 为 false 时（用户写了这次怎么改），只要新稿有正文就换上，
 * 避免「不要有过节」被分数门退回成原文。
 * 无分旧稿可被有分新稿替换；新稿无分且仍要求更高分时保留旧稿。
 * @returns {{ script: object|null, keptPrevious: boolean, candidateScore: number|null }}
 */
export function pickBetterScript(previous, candidate, { requireHigherScore = true } = {}) {
  const before = scriptScore(previous);
  const after = scriptScore(candidate);

  if (!requireHigherScore && candidateHasBody(candidate)) {
    return { script: candidate, keptPrevious: false, candidateScore: after };
  }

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

/** 单条优化结果，给卡片上的那一行说明用。 */
export function describeOptimizeResult(result) {
  if (result?.error) return { tone: "same", text: `改写失败：${result.error}` };
  if (result?.kept && String(result.noteMiss || "").trim()) {
    return { tone: "same", text: `新稿没按你的要求改（${result.noteMiss}），卡片仍是原文` };
  }
  const before = Number.isInteger(result?.before) ? result.before : null;
  const after = Number.isInteger(result?.after) ? result.after : null;
  const candidate = Number.isInteger(result?.candidate) ? result.candidate : null;
  if (result?.kept) {
    const tried = candidate != null ? `新稿 ${candidate}%` : "新稿";
    const now = before != null ? `${before}%` : "原文";
    return { tone: "same", text: `${tried}没超过现在的 ${now}，卡片仍是原文` };
  }
  if (before != null && after != null && after > before) {
    return { tone: "up", text: `已换成新稿，${before}% → ${after}%` };
  }
  if (before != null && after != null) {
    return { tone: "up", text: `已按你的要求换成新稿，${before}% → ${after}%` };
  }
  if (after != null) {
    return { tone: "up", text: `已换成新稿，现在 ${after}%` };
  }
  return { tone: "up", text: "已按你的要求换成新稿" };
}

/** 按钮下方的总说明。 */
export function summarizeOptimizeRun(results) {
  const list = Array.isArray(results) ? results : [];
  if (!list.length) return "没有返回优化结果";
  const failed = list.filter((r) => r?.error);
  const rest = list.filter((r) => !r?.error);
  const failText = failed.length ? `文案 ${failed.map((r) => r.index).join("、")} 改写失败` : "";
  if (!rest.length) return failText;
  const ups = rest.filter(
    (r) => !r.kept && Number.isInteger(r.before) && Number.isInteger(r.after) && r.after > r.before
  );
  const followed = rest.filter(
    (r) => !r.kept && !(Number.isInteger(r.before) && Number.isInteger(r.after) && r.after > r.before)
  );
  const noteFails = rest.filter((r) => r.kept && String(r.noteMiss || "").trim());
  const sames = rest.filter((r) => r.kept && !String(r.noteMiss || "").trim());
  const followedText = followed
    .map((r) =>
      Number.isInteger(r.before) && Number.isInteger(r.after)
        ? `文案 ${r.index} ${r.before}%→${r.after}%`
        : `文案 ${r.index}`
    )
    .join("，");
  let summary;
  const noteText = noteFails.length ? `文案 ${noteFails.map((r) => r.index).join("、")} 没按要求改，仍用原来的` : "";
  if (!ups.length && followed.length) {
    summary = `已按你的要求换成新稿：${followedText}`;
  } else if (!ups.length && noteFails.length && !sames.length) {
    summary = `新稿没按你的要求改，卡片仍是原文`;
  } else if (!ups.length) {
    summary = `优化跑完了，${sames.length || rest.length} 条新稿都没超过原来的分数，卡片仍是原文`;
  } else {
    const upText = ups.map((r) => `文案 ${r.index} ${r.before}%→${r.after}%`).join("，");
    if (followed.length) summary = `已换成新稿：${upText}。另按你的要求换了 ${followedText}`;
    else if (!sames.length) summary = `已换成新稿：${upText}`;
    else summary = `已换成新稿：${upText}。另有 ${sames.length} 条没超过原文，仍用原来的`;
  }
  if (noteText && (ups.length || followed.length || sames.length)) summary = `${summary}。${noteText}`;
  return failText ? `${summary}。${failText}` : summary;
}
