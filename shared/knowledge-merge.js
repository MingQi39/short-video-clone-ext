/**
 * 知识合并：比较方法、对象、场景、目标和结论方向，避免把相反结论写进同一张卡。
 */

function norm(value) {
  return String(value || "").trim().toLowerCase();
}

export function mergeKnowledgeClaims(left = {}, right = {}) {
  const methodKnown = Boolean(norm(left.method) && norm(right.method));
  const sameMethod = methodKnown && norm(left.method) === norm(right.method);
  const audienceKnown = Boolean(norm(left.audience) && norm(right.audience));
  const sameAudience = audienceKnown && norm(left.audience) === norm(right.audience);
  const sceneKnown = Boolean(norm(left.scene) && norm(right.scene));
  const sameScene = sceneKnown && norm(left.scene) === norm(right.scene);
  const differentScene = sceneKnown && !sameScene;
  const sameGoal = !left.goal || !right.goal || norm(left.goal) === norm(right.goal);
  const sameDirection = !left.direction || !right.direction || norm(left.direction) === norm(right.direction);
  const sameClaim = !left.claim || !right.claim || norm(left.claim) === norm(right.claim);

  if (sameMethod && sameAudience && sameScene && sameGoal && sameDirection && sameClaim) {
    return { action: "merge_evidence", reason: "same_claim_same_scene" };
  }
  if (sameMethod && sameDirection && sameClaim && (differentScene || (!sameAudience && sceneKnown))) {
    return { action: "extend_scope", reason: "same_claim_different_scene" };
  }
  if (sameMethod && sameScene && sameAudience && !sameDirection) {
    return { action: "conflict", reason: "opposite_claim_same_scene" };
  }
  if (sameMethod && !sameDirection && (differentScene || (!sameAudience && sceneKnown))) {
    return { action: "conditional_variant", reason: "opposite_claim_different_scene" };
  }
  if ((!sceneKnown || !methodKnown) && !sameDirection) {
    return { action: "needs_review", reason: "opposite_claim_unscoped" };
  }
  if (!methodKnown || !sceneKnown) {
    return { action: "needs_review", reason: "incomplete_scope" };
  }
  return { action: "keep_separate", reason: "unrelated_or_incomplete" };
}
