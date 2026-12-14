/** 中文口播大约每秒 4～5 个汉字（不含标点、空格、换行）。 */

export function spokenCharBudget(durationSec) {
  const sec = Math.round(Number(durationSec));
  if (!Number.isInteger(sec) || sec < 1) return null;
  return { sec, min: sec * 4, max: sec * 5 };
}

export function spokenLengthPhrase(durationSec) {
  const budget = spokenCharBudget(durationSec);
  if (!budget) return "与目标时长相符的字数";
  return `${budget.min}到${budget.max}个汉字`;
}

/** 只数汉字和数字，标点和空格不计入口播字数。 */
export function countSpokenChars(text) {
  const matched = String(text || "").match(/[\p{Script=Han}\p{N}]/gu);
  return matched ? matched.length : 0;
}

export function spokenLengthBlock(durationSec) {
  const budget = spokenCharBudget(durationSec);
  if (!budget) return "";
  return `## 字幕字数（硬约束）
口播按每秒 4 到 5 个汉字来念。只数汉字和数字，标点、空格、换行不算。
这次目标 ${budget.sec} 秒，每条「字幕文案」单独写到 ${spokenLengthPhrase(durationSec)}。五条各自都要落在这个区间，不能加在一起才够，也不能只写一两分钟就收。
钩子、标题、描述、话题都不算进这串字数。
少了就补这一条里的具体场景、步骤、对比和结果；多了就删重复。禁止用「然后、其实、就是、你懂的」把字数灌满。`;
}

export function spokenLengthHint(text, durationSec) {
  const chars = countSpokenChars(text);
  if (!chars) return null;
  const budget = spokenCharBudget(durationSec);
  let fit = "ok";
  if (budget && chars < budget.min) fit = "short";
  else if (budget && chars > budget.max) fit = "long";
  return {
    chars,
    minSec: Math.round(chars / 5),
    maxSec: Math.round(chars / 4),
    budget,
    fit,
  };
}

export function formatSpokenClock(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const minutes = Math.floor(s / 60);
  const rest = s % 60;
  if (minutes <= 0) return `${rest}秒`;
  if (rest === 0) return `${minutes}分钟`;
  return `${minutes}分${rest}秒`;
}

export function formatSpokenLengthHint(text, durationSec) {
  const hint = spokenLengthHint(text, durationSec);
  if (!hint) return null;
  const clock = `${formatSpokenClock(hint.minSec)}～${formatSpokenClock(hint.maxSec)}`;
  if (!hint.budget) {
    return {
      clock,
      fit: hint.fit,
      detail: `${hint.chars}个字，大约能念${clock}。`,
    };
  }
  const target =
    hint.budget.sec % 60 === 0 ? `${hint.budget.sec / 60}分钟` : `${hint.budget.sec}秒`;
  const gap =
    hint.fit === "short" ? "，这条偏短。" : hint.fit === "long" ? "，这条偏长。" : "。";
  return {
    clock,
    fit: hint.fit,
    detail: `${hint.chars}个字，大约能念${clock}。目标${target}需要${hint.budget.min}～${hint.budget.max}个字${gap}`,
  };
}
