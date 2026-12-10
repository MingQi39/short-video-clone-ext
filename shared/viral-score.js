import { chatCompletions } from "./llm.js";
import { buildViralScorePrompt } from "./score-prompt.js";
import { parseViralScoreOutput, mergeViralScores } from "./parse-score.js";
import { parseGenerationOutput } from "./parse.js";

const SCORE_SYSTEM =
  "你是短视频爆款概率评审助手。严格按用户要求的 JSON 格式输出，不要输出推理过程或 markdown。";

export async function scoreScriptsWithModel({
  apiBaseUrl,
  apiKey,
  model,
  platform,
  niche,
  durationSec,
  scripts,
  signal,
}) {
  const list = (scripts || []).filter((s) => s && s.index);
  if (!list.length) return [];

  const userPrompt = buildViralScorePrompt({
    platform,
    niche,
    durationSec,
    scripts: list,
  });

  const raw = await chatCompletions({
    apiBaseUrl,
    apiKey,
    model,
    messages: [
      { role: "system", content: SCORE_SYSTEM },
      { role: "user", content: userPrompt },
    ],
    signal,
    // 评分需要稳定可复现，避免同一文案每次分数大幅漂移
    temperature: 0.1,
  });

  const parsed = parseViralScoreOutput(raw);
  if (!parsed.length) {
    throw new Error("爆款评分解析失败，请重试或查看模型原文");
  }
  return parsed;
}

export async function attachViralScores({
  settings,
  apiBaseUrl,
  page,
  niche,
  durationSec,
  scripts,
}) {
  const scores = await scoreScriptsWithModel({
    apiBaseUrl: apiBaseUrl || settings.apiBaseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    platform: page?.platform,
    niche,
    durationSec,
    scripts,
  });
  return mergeViralScores(scripts, scores);
}

/**
 * 从模型输出中取出指定序号的结构化文案
 */
export function pickScriptFromModelOutput(raw, index) {
  const { scripts } = parseGenerationOutput(String(raw || ""));
  const hit = scripts.find((s) => s.index === index);
  if (hit) return hit;
  const wrapped = `## 文案 ${index}\n${String(raw || "").trim()}`;
  const again = parseGenerationOutput(wrapped);
  return again.scripts.find((s) => s.index === index) || null;
}