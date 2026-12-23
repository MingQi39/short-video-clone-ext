/**
 * 素材可执行性：相关、允许、有依据、可执行分开判断。
 */

function listOf(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean);
  return String(value || "")
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .split(/[,，]/)
    .map((item) => item.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

export function parseRequires(raw) {
  if (!raw) return { productAttributes: [], visualFacts: [], availableActions: [], evidence: [] };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { productAttributes: [], visualFacts: [], availableActions: listOf(raw), evidence: [] };
  }
  return {
    productAttributes: listOf(raw.productAttributes || raw.product_attributes),
    visualFacts: listOf(raw.visualFacts || raw.visual_facts),
    availableActions: listOf(raw.availableActions || raw.available_actions),
    evidence: listOf(raw.evidence),
  };
}

export function inferAvailability(input = {}) {
  const shots = Array.isArray(input.shots) ? input.shots.map((item) => String(item?.text || item || "").trim()).filter(Boolean) : [];
  const factsText = [input.visibleFacts, input.availableFacts, ...shots].flat().map((item) => String(item || "")).join(" ");
  const assets = listOf(input.availableAssets);
  const facts = new Set(listOf(input.availableFacts));
  const actions = new Set(listOf(input.availableActions));
  if (/包装|正面/.test(factsText)) facts.add("packaging_visible");
  if (/只有.{0,8}包装|包装正面|密封包装|只有商品包装/.test(factsText)) facts.add("sealed_package_only");
  if (/切开|断面|夹心|内部/.test(factsText)) {
    facts.add("interior_visible");
    actions.add("cutting");
  }
  if (/倒|气泡|液面/.test(factsText)) actions.add("pouring");
  if (/撕开|拆开/.test(factsText)) actions.add("opening");
  const asked = String(input.taskMode || "").trim();
  const taskMode = asked === "from_assets" || asked === "plan_shots"
    ? asked
    : (assets.length ? "from_assets" : "plan_shots");
  return {
    availableFacts: [...facts],
    availableActions: [...actions],
    availableAssets: assets,
    taskMode,
  };
}

function missing(required, available) {
  return (required || []).filter((item) => !(available || []).includes(item));
}

export function judgeExecutability(card, plan = {}) {
  const requires = card?.requires && typeof card.requires === "object" ? card.requires : parseRequires(card?.requires);
  const forbids = listOf(card?.forbids);
  const facts = plan.availableFacts || [];
  const actions = plan.availableActions || [];
  const attributes = plan.productAttributes || [];
  if (plan.taskMode === "from_assets" && forbids.some((item) => facts.includes(item) || actions.includes(item) || attributes.includes(item))) {
    return { status: "unsupported", reason: "forbidden_condition" };
  }
  const neededFacts = [...(requires.visualFacts || []), ...(requires.evidence || [])];
  const neededActions = requires.availableActions || [];
  const neededAttrs = requires.productAttributes || [];
  const hasRequirements = neededFacts.length + neededActions.length + neededAttrs.length > 0;
  if (!hasRequirements) return { status: "supported", reason: "no_requirements" };
  const unknownFacts = missing(neededFacts, facts);
  const unknownActions = missing(neededActions, actions);
  const unknownAttrs = missing(neededAttrs, attributes);
  if (!unknownFacts.length && !unknownActions.length && !unknownAttrs.length) {
    return { status: "supported", reason: "requirements_met" };
  }
  if (plan.taskMode === "from_assets") {
    return { status: "unsupported", reason: "missing_asset_support", applicability: "unsupported" };
  }
  return { status: "unknown", reason: "plan_shots_unknown", applicability: "unknown", usage: "conditional" };
}
