/**
 * 可选语义通道。生产默认关闭，只在影子检索或显式打开时参与候选合并。
 * 语义分可以给准入资格，但不能绕过硬门控。
 */

export function rrfScore(rank, k = 60) {
  const value = Number(rank);
  if (!Number.isFinite(value) || value < 1) return 0;
  return 1 / (k + value);
}

export function fuseCandidateRanks(channels = {}, { k = 60 } = {}) {
  const scores = new Map();
  for (const ranking of Object.values(channels)) {
    (ranking || []).forEach((id, index) => {
      scores.set(id, (scores.get(id) || 0) + rrfScore(index + 1, k));
    });
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .map(([id, score]) => ({ id, rrf: score }));
}

export function semanticEligible({
  semanticScore = 0,
  hardGated = false,
  explicitOnlyBlocked = false,
  negativeIntent = false,
  methodsSatisfied = true,
  factsSatisfied = true,
} = {}) {
  if (hardGated || explicitOnlyBlocked || negativeIntent) return false;
  if (!methodsSatisfied || !factsSatisfied) return false;
  return Number(semanticScore) >= 0.72;
}

export function shadowSemanticRetrieve({
  cards = [],
  query = "",
  vectors = null,
  enabled = false,
} = {}) {
  if (!enabled) {
    return { enabled: false, hits: [], reason: "semantic_disabled" };
  }
  const table = vectors && typeof vectors === "object" ? vectors : {};
  const queryVec = table.query || table[query] || null;
  if (!queryVec) {
    return { enabled: true, hits: [], reason: "missing_query_vector" };
  }
  const hits = [];
  for (const card of cards || []) {
    const vec = table[card.id];
    if (!Array.isArray(vec) || !Array.isArray(queryVec) || vec.length !== queryVec.length) continue;
    let dot = 0;
    let left = 0;
    let right = 0;
    for (let i = 0; i < vec.length; i += 1) {
      dot += vec[i] * queryVec[i];
      left += vec[i] * vec[i];
      right += queryVec[i] * queryVec[i];
    }
    const score = left && right ? dot / (Math.sqrt(left) * Math.sqrt(right)) : 0;
    hits.push({ id: card.id, semanticScore: score });
  }
  hits.sort((a, b) => b.semanticScore - a.semanticScore || String(a.id).localeCompare(String(b.id)));
  return { enabled: true, hits, reason: "shadow" };
}
