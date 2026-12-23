/**
 * 一跳领域关系：属性/目标只推荐方法，不产生 required 意图，也不绕过激活条件。
 */

export const RELATIONS = {
  "writing.reduce_ad_feeling": {
    suggestedMethods: ["writing.scene_first", "writing.action_first", "writing.natural_transition"],
  },
  "writing.visual_proof": {
    suggestedMethods: ["proof.texture_cut", "proof.close_up", "proof.direct_demonstration"],
  },
  "writing.increase_trust": {
    suggestedMethods: ["proof.before_after", "proof.direct_demonstration"],
  },
  "purchase.low_decision_cost": {
    suggestedMethods: ["writing.frequency_scene", "writing.low_purchase_barrier"],
  },
  "purchase.high_usage_frequency": {
    suggestedMethods: ["writing.frequency_scene"],
  },
  "proof.texture_cut": {
    suggestedMethods: ["proof.close_up"],
  },
};

export function expandOneHop(concepts = []) {
  const found = [];
  const seen = new Set((concepts || []).map((item) => item.id));
  for (const item of concepts || []) {
    if (!item?.id || item.strength === "weak" || item.suggested) continue;
    const rel = RELATIONS[item.id];
    if (!rel) continue;
    for (const method of rel.suggestedMethods || []) {
      if (seen.has(method)) continue;
      seen.add(method);
      found.push({
        id: method,
        evidence: item.evidence || item.id,
        source: "relation",
        strength: "medium",
        confidence: 0.62,
        suggested: true,
        from: item.id,
      });
    }
  }
  return found;
}
