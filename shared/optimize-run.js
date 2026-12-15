import { parseGenerationOutput } from "./parse.js";
import { polishCompleteRaw } from "./deai-pass.js";
import {
  buildBatchOptimizeScriptsPrompt,
  buildRegenerateScriptPrompt,
  optimizeAngleLabel,
} from "./score-prompt.js";
import { pickScriptFromModelOutput } from "./viral-score.js";
import { fillMissingFields, pickBetterScript } from "./optimize-best.js";

export const OPTIMIZE_SYSTEM =
  "你是短视频文案优化助手：根据评审扣分原因针对性补强，严格按用户要求的字段名与结构输出，不要输出推理过程。把文案改成能念的人话，不要把评审词和镜头指令写进去。一次改多条时，不要收成同一个句式。";

export const MAX_OPTIMIZE_ROUNDS = 3;

export function optimizeTemperature(round) {
  if (round <= 1) return 0.7;
  if (round === 2) return 0.85;
  return 0.95;
}

/** 收藏文案的序号可能缺失；改写和评分只认 1–5。 */
export function normalizeOptimizeScript(script) {
  const index = Number(script?.index);
  return {
    ...(script || {}),
    index: Number.isInteger(index) && index >= 1 && index <= 5 ? index : 1,
  };
}

export async function rewriteOptimizedScripts({
  complete,
  platform,
  niche,
  durationSec,
  minViralScore,
  promptOverride,
  optimizeNote,
  nichePractice,
  settings,
  items,
  round,
}) {
  const list = (items || []).filter((item) => item?.script);
  let userPrompt;
  if (list.length === 1) {
    const one = list[0];
    userPrompt = buildRegenerateScriptPrompt({
      platform,
      niche,
      durationSec,
      script: one.script,
      previousScore: one.previousScore,
      previousReason: one.previousReason,
      minViralScore,
      promptOverride,
      optimizeNote,
      nichePractice,
      angleRound: round,
      settings,
    });
  } else {
    userPrompt = buildBatchOptimizeScriptsPrompt({
      platform,
      niche,
      durationSec,
      items: list,
      minViralScore,
      promptOverride,
      optimizeNote,
      nichePractice,
      angleRound: round,
      settings,
    });
  }

  const raw = await complete({
    messages: [
      { role: "system", content: OPTIMIZE_SYSTEM },
      { role: "user", content: userPrompt },
    ],
    temperature: optimizeTemperature(round),
    round,
  });
  const spokenRaw = await polishCompleteRaw({ complete, raw, durationSec, niche });

  const parsed = parseGenerationOutput(spokenRaw);
  const keepGaps = !String(optimizeNote || "").trim();
  const out = [];
  for (const item of list) {
    const index = item.script.index;
    const next =
      parsed.scripts.find((script) => script.index === index) ||
      pickScriptFromModelOutput(raw, index);
    if (!next) throw new Error(`未能解析优化后的文案 ${index}，请重试`);
    out.push(keepGaps ? fillMissingFields(item.script, next) : next);
  }
  return out;
}

/**
 * 和创作页同一套：写了修改说明时，第一轮有正文就换上；
 * 之后每轮只留分数更高的，不过线就换讲法，最多 3 轮。
 */
export async function runScriptOptimizeLoop({
  items,
  minViralScore,
  followNote = false,
  rewrite,
  score,
  onStatus,
}) {
  const list = (Array.isArray(items) ? items : []).filter((item) => item?.script);
  if (!list.length) throw new Error("请选择要优化的文案");

  const bestById = new Map(list.map(({ script }) => [script.index, script]));
  const baselineById = new Map(bestById);
  const candidateById = new Map();
  const replacedIds = new Set();
  let pending = [...list];
  let attempts = 0;
  let scoringOk = false;
  let scoringError = "";

  while (pending.length && attempts < MAX_OPTIMIZE_ROUNDS) {
    attempts += 1;
    onStatus?.(`第 ${attempts}/${MAX_OPTIMIZE_ROUNDS} 轮：${optimizeAngleLabel(attempts)}…`);
    const roundItems = pending.map(({ script }) => {
      const best = bestById.get(script.index) || script;
      return {
        script: best,
        previousScore: best.viralScore,
        previousReason: best.viralReason,
      };
    });

    let nextScripts;
    try {
      nextScripts = await rewrite(roundItems, attempts);
    } catch (error) {
      if (attempts === 1) throw error;
      break;
    }

    let scored;
    try {
      scored = await score(nextScripts);
      scoringOk = true;
      scoringError = "";
    } catch (error) {
      scoringError = String(error?.message || error);
      break;
    }

    for (const candidate of scored) {
      const previous = bestById.get(candidate.index);
      if (!previous) continue;
      const picked = pickBetterScript(previous, candidate, {
        requireHigherScore: !(followNote && attempts === 1),
      });
      bestById.set(candidate.index, picked.script || previous);
      if (!picked.keptPrevious) replacedIds.add(candidate.index);
      if (picked.candidateScore != null) {
        const prevCandidate = candidateById.get(candidate.index);
        if (prevCandidate == null || picked.candidateScore > prevCandidate) {
          candidateById.set(candidate.index, picked.candidateScore);
        }
      }
    }

    pending = pending.filter(({ script }) => {
      const best = bestById.get(script.index);
      return !Number.isInteger(best?.viralScore) || best.viralScore < minViralScore;
    });
  }

  const scripts = list.map(({ script }) => bestById.get(script.index)).filter(Boolean);
  const keptPrevious = list.filter(({ script }) => {
    const before = baselineById.get(script.index)?.viralScore;
    const after = bestById.get(script.index)?.viralScore;
    return Number.isInteger(before) && Number.isInteger(after) && after <= before;
  }).length;

  return {
    scripts,
    viralScoringOk: scoringOk,
    viralScoringError: scoringOk ? "" : scoringError,
    minViralScore,
    optimization: {
      attempts,
      keptPrevious,
      results: list.map(({ script }) => {
        const best = bestById.get(script.index);
        const before = Number.isInteger(script.viralScore) ? script.viralScore : null;
        const after = Number.isInteger(best?.viralScore) ? best.viralScore : null;
        return {
          index: script.index,
          before,
          after,
          candidate: candidateById.has(script.index) ? candidateById.get(script.index) : null,
          kept: !replacedIds.has(script.index),
        };
      }),
    },
  };
}
