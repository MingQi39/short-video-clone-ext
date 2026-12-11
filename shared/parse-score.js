import { calibrateViralScores } from "./score-guard.js";

function clampScore(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return null;
  return Math.min(100, Math.max(0, v));
}

/**
 * @returns {Array<{ index: number, score: number, reason: string }>}
 */
export function parseViralScoreOutput(raw) {
  const text = String(raw || "").trim();
  if (!text) return [];

  let jsonText = text;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) jsonText = fence[1].trim();
  else {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) jsonText = text.slice(start, end + 1);
  }

  try {
    const data = JSON.parse(jsonText);
    const list = Array.isArray(data?.scripts) ? data.scripts : Array.isArray(data) ? data : [];
    return normalizeScoreItems(list);
  } catch {
  }

  return parseViralScoreFallback(text);
}

function normalizeScoreItems(list) {
  const out = [];
  for (const item of list) {
    const index = Number(item?.index);
    if (!Number.isInteger(index) || index < 1 || index > 5) continue;
    const score = clampScore(item?.score);
    if (score === null) continue;
    const reason = String(item?.reason || item?.评语 || "").trim();
    out.push({ index, score, reason });
  }
  return out;
}

function parseViralScoreFallback(text) {
  const out = [];
  const re =
    /(?:文案\s*([1-5])|index\s*[:：]?\s*([1-5]))[\s\S]*?(?:score|分数|概率)\s*[:：]?\s*(\d{1,3})[\s\S]*?(?:reason|原因)\s*[:：]?\s*([^\n]+)/gi;
  let m;
  while ((m = re.exec(text))) {
    const index = Number(m[1] || m[2]);
    const score = clampScore(m[3]);
    if (!index || score === null) continue;
    out.push({ index, score, reason: String(m[4] || "").trim() });
  }
  return out;
}

/**
 * @param {Array<{ index: number, [key: string]: unknown }>} scripts
 * @param {Array<{ index: number, score: number, reason: string }>} scores
 */
export function mergeViralScores(scripts, scores) {
  const map = new Map(scores.map((s) => [s.index, s]));
  const merged = scripts.map((s) => {
    const hit = map.get(s.index);
    if (!hit) return { ...s };
    return {
      ...s,
      viralScore: hit.score,
      viralReason: hit.reason,
      viralScoredAt: new Date().toISOString(),
    };
  });
  return calibrateViralScores(merged);
}