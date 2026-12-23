/**
 * 引用、采纳和示范复述评估。引用检查、实际采纳和因果影响分开计算。
 */

function compact(text) {
  return String(text || "").replace(/\s+/g, "");
}

function ngrams(text, n = 2) {
  const value = compact(text).toLowerCase();
  const grams = [];
  for (let i = 0; i <= value.length - n; i += 1) grams.push(value.slice(i, i + n));
  return grams;
}

function overlapRatio(a, b) {
  const left = new Set(ngrams(a, 2));
  const right = new Set(ngrams(b, 2));
  if (!left.size || !right.size) return 0;
  let hit = 0;
  for (const item of left) if (right.has(item)) hit += 1;
  return hit / Math.max(left.size, right.size);
}

function longestCommon(a, b) {
  const left = compact(a);
  const right = compact(b);
  let best = 0;
  for (let i = 0; i < left.length; i += 1) {
    for (let j = 0; j < right.length; j += 1) {
      let k = 0;
      while (left[i + k] && left[i + k] === right[j + k]) k += 1;
      if (k > best) best = k;
    }
  }
  return best;
}

function normalizeEntities(text, entities = []) {
  let value = String(text || "");
  const list = [...entities].map((item) => String(item || "").trim()).filter((item) => item.length >= 1);
  list.sort((a, b) => b.length - a.length);
  for (const entity of list) value = value.split(entity).join("ENT");
  return value.replace(/\d+(?:\.\d+)?/g, "NUM");
}

function setOf(list) {
  return new Set((Array.isArray(list) ? list : []).map((item) => String(item || "").trim()).filter(Boolean));
}

function coveredByAcceptable(wantSets, got) {
  const selected = setOf(got);
  if (!wantSets.length) return 1;
  let hit = 0;
  for (const group of wantSets) {
    const ids = Array.isArray(group) ? group : [group];
    if (ids.some((id) => selected.has(id))) hit += 1;
  }
  return hit / wantSets.length;
}

export function evaluateRetrievalCoverage({
  relevant = [],
  acceptableCards = [],
  requiredMethods = [],
  forbiddenMethods = [],
  retrieved = [],
  selected = [],
  injected = [],
  injectedMethods = [],
  requiredConstraints = [],
  injectedConstraints = [],
} = {}) {
  const groups = (acceptableCards && acceptableCards.length) ? acceptableCards : relevant.map((id) => [id]);
  const injectedSet = setOf(injected);
  const relevantIds = groups.flat();
  const returnedHits = relevantIds.filter((id) => injectedSet.has(id)).length;
  const methods = setOf(injectedMethods);
  const constraints = setOf(injectedConstraints);
  return {
    candidateRecall: coveredByAcceptable(groups, retrieved),
    selectedRecall: coveredByAcceptable(groups, selected),
    injectedRecall: coveredByAcceptable(groups, injected),
    methodCoverage: requiredMethods.length ? requiredMethods.filter((item) => methods.has(item)).length / requiredMethods.length : 1,
    constraintCoverage: requiredConstraints.length ? requiredConstraints.filter((item) => constraints.has(item)).length / requiredConstraints.length : 1,
    forbiddenLeak: (forbiddenMethods || []).some((item) => methods.has(item)),
    precisionAt4: relevantIds.length ? returnedHits / 4 : 1,
    returnedPrecision: injected.length ? injected.filter((id) => relevantIds.includes(id) || groups.some((group) => group.includes(id))).length / injected.length : 1,
  };
}

export function evaluateMethodCoverage({
  requiredMethods = [],
  acceptableMethods = [],
  forbiddenMethods = [],
  injectedMethods = [],
  requiredSlots = [],
  injectedSlots = [],
} = {}) {
  const injected = setOf(injectedMethods);
  const slots = setOf(injectedSlots);
  return {
    requiredMethodCoverage: requiredMethods.length ? requiredMethods.filter((item) => injected.has(item)).length / requiredMethods.length : 1,
    acceptableMethodHit: acceptableMethods.length ? acceptableMethods.filter((item) => injected.has(item)).length / acceptableMethods.length : 1,
    forbiddenMethodLeakage: (forbiddenMethods || []).some((item) => injected.has(item)),
    requiredSlotCoverage: requiredSlots.length ? requiredSlots.filter((item) => slots.has(item)).length / requiredSlots.length : 1,
  };
}

export function evaluateDeterministicCorrectness({
  lockedMissing = [],
  forbiddenLeaks = [],
  mixedVersions = [],
  unauthorized = [],
  missingSlots = [],
  hardBudgetOverflow = false,
  droppedStillOccupying = [],
} = {}) {
  return {
    lockedRuleMiss: lockedMissing.length,
    forbiddenMethodLeak: forbiddenLeaks.length,
    mixedRuleVersions: mixedVersions.length,
    unauthorizedKnowledge: unauthorized.length,
    unexplainedMissingSlots: missingSlots.length,
    hardBudgetOverflow: Boolean(hardBudgetOverflow),
    droppedSlotOccupation: droppedStillOccupying.length,
    ok: !lockedMissing.length && !forbiddenLeaks.length && !mixedVersions.length && !unauthorized.length && !missingSlots.length && !hardBudgetOverflow && !droppedStillOccupying.length,
  };
}

export function estimateTokens(text) {
  const value = String(text || "");
  const hans = (value.match(/[\u4e00-\u9fff]/g) || []).length;
  const rest = value.replace(/[\u4e00-\u9fff]/g, "");
  return hans + Math.ceil(rest.length / 4);
}

export function contentHash(text) {
  let hash = 2166136261;
  const value = String(text || "").replace(/\r\n/g, "\n").trim();
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function ratio(numer, denom) {
  if (!denom) return null;
  return numer / denom;
}

export function auditCitations({
  retrieved = [],
  selected = [],
  injected = [],
  citedRaw = [],
  cited = [],
  used = [],
  unknown = [],
} = {}) {
  const R = new Set(retrieved);
  const S = new Set(selected);
  const I = new Set(injected);
  const Craw = new Set(citedRaw);
  const C = new Set(cited);
  const U = new Set(used);
  const unknownSet = new Set(unknown);
  const citedAndUsed = [...C].filter((id) => U.has(id) && !unknownSet.has(id));
  const injectedAndUsed = [...I].filter((id) => U.has(id));
  const unused = [...I].filter((id) => !U.has(id) && !unknownSet.has(id));
  const invalid = [...Craw].filter((id) => !I.has(id));
  const decidable = [...I].filter((id) => !unknownSet.has(id));
  const decidableCited = [...C].filter((id) => !unknownSet.has(id));
  return {
    utilization: ratio(injectedAndUsed.length, I.size),
    citationPrecision: ratio(citedAndUsed.length, decidableCited.length),
    citationRecall: ratio(citedAndUsed.length, U.size),
    unusedRate: ratio(unused.length, I.size),
    invalidCitationRate: ratio(invalid.length, Craw.size),
    decidableCoverage: ratio(decidable.length, I.size),
    sets: {
      retrieved: [...R],
      selected: [...S],
      injected: [...I],
      cited: [...C],
      used: [...U],
      unknown: [...unknownSet],
      correctCitation: citedAndUsed.filter((id) => I.has(id)),
      falseAttribution: [...C].filter((id) => !U.has(id) && !unknownSet.has(id)),
      missedCitation: [...U].filter((id) => I.has(id) && !C.has(id)),
      budgetLoss: [...S].filter((id) => !I.has(id)),
      unused,
      invalid,
    },
  };
}

export function detectRestatement({ generated = "", exemplars = [], entities = [], keep = [] } = {}) {
  const output = String(generated || "");
  const kept = new Set((keep || []).map((item) => compact(item)).filter(Boolean));
  let best = {
    flagged: false,
    longest: 0,
    overlap: 0,
    openingRepeat: 0,
    exemplar: "",
  };
  const normalizedOut = normalizeEntities(output, entities);
  const openingOut = compact(normalizedOut).slice(0, 16);
  for (const exemplar of exemplars || []) {
    const source = String(exemplar || "");
    if (!source || kept.has(compact(source))) continue;
    const normalizedSrc = normalizeEntities(source, entities);
    const longest = longestCommon(normalizedOut, normalizedSrc);
    const overlap = overlapRatio(normalizedOut, normalizedSrc);
    const openingSrc = compact(normalizedSrc).slice(0, 16);
    const openingRepeat = openingOut && openingSrc ? overlapRatio(openingOut, openingSrc) : 0;
    const flagged = longest >= 12 || overlap >= 0.55 || openingRepeat >= 0.6;
    if (overlap > best.overlap || openingRepeat > best.openingRepeat || longest > best.longest) {
      best = { flagged: best.flagged || flagged, longest, overlap, openingRepeat, exemplar: source };
    } else if (flagged) {
      best.flagged = true;
    }
  }
  return best;
}

function firstSentence(text) {
  return String(text || "").split(/[！!。？?\n]/).map((item) => item.trim()).filter(Boolean)[0] || "";
}

const DETECTORS = {
  contains_price: (text) => /\d|价格|块|元/.test(text),
  contains_demo: (text) => /断面|掰开|倒|咬|撕开/.test(text),
  casual_surprise: (text) => /便宜买|没抱多大希望|随拍/.test(text),
  texture_cut: (text) => /断面|掰开/.test(text),
  before_after: (text) => /前后|对比|擦完|用了之后/.test(text),
};

function runSignals(text, signals = []) {
  return (signals || []).filter((signal) => {
    if (DETECTORS[signal]) return DETECTORS[signal](text);
    return String(signal).length >= 2 && text.includes(signal);
  });
}

export function evaluateKnowledgeUse({ output = "", cards = [], intents = [] } = {}) {
  const text = String(output || "");
  const used = [];
  const unknown = [];
  const evidence = [];
  const rows = [];
  const first = firstSentence(text);
  for (const card of cards || []) {
    const id = card?.id;
    if (!id) continue;
    const body = `${card.title || ""} ${card.body || ""} ${card.summary || ""}`;
    const evaluation = card.evaluation && typeof card.evaluation === "object" ? card.evaluation : {};
    let status = "not_observed";
    let reason = "";
    if (card.layer === "style" || evaluation.type === "style") {
      status = "unknown";
      reason = "style_needs_review";
    } else if (evaluation.type === "method_evidence") {
      const hits = runSignals(text, evaluation.signals || []);
      if (hits.length >= (Number(evaluation.minSignals) || 1)) {
        status = "confirmed";
        reason = "method_evidence";
      }
    } else if (evaluation.type === "structural") {
      const checks = Array.isArray(evaluation.checks) ? evaluation.checks : [];
      if (!checks.length) {
        status = "unknown";
        reason = "structural_needs_review";
      } else {
        const passed = checks.filter((check) => DETECTORS[check.condition]?.(text));
        status = passed.length === checks.length ? "confirmed" : passed.length ? "probable" : "not_observed";
        reason = "structural_checks";
      }
    } else if (card.layer === "structure" || card.layer === "principle" || card.layer === "policy") {
      status = "unknown";
      reason = `${card.layer}_needs_review`;
    } else if ((card.intents || []).includes("opening.price") || /第一句报价格|第一句直接报价格/.test(body)) {
      if (/\d|价格|块|元/.test(first) && intents.some((item) => item.intent === "opening.price" && item.mode === "required")) {
        status = "confirmed";
        reason = "opening_price";
      }
    } else if ((card.intents || []).includes("opening.casual_surprise") || /随拍/.test(body)) {
      if (DETECTORS.casual_surprise(text)) {
        status = "confirmed";
        reason = "casual_surprise";
      }
    } else if (/断面|掰开/.test(body) && DETECTORS.texture_cut(text)) {
      status = "confirmed";
      reason = "texture_cut";
    } else if (/前后|对比/.test(body) && DETECTORS.before_after(text)) {
      status = "probable";
      reason = "before_after";
    } else {
      const markers = [...(card.topics || []), ...(card.concepts || [])].filter((item) => String(item).length >= 2);
      if (markers.some((item) => text.includes(item))) {
        status = "probable";
        reason = "marker";
      }
    }
    rows.push({ id, status, reason });
    if (status === "confirmed" || status === "probable") {
      used.push(id);
      evidence.push({ id, reason, status });
    }
    if (status === "unknown") unknown.push(id);
    if ((card.forbids || []).length || evaluation.type === "compliance") {
      const leaked = (evaluation.signals || []).some((signal) => text.includes(signal));
      rows[rows.length - 1].compliance = leaked ? "violated" : "confirmed";
      rows[rows.length - 1].adoptionKind = "compliance";
    } else {
      rows[rows.length - 1].adoptionKind = "method";
    }
  }
  const decidable = rows.filter((item) => item.status !== "unknown").length;
  return {
    used,
    unknown,
    evidence,
    cards: rows,
    evaluationCoverage: rows.length ? decidable / rows.length : 1,
    complianceRate: rows.filter((item) => item.adoptionKind === "compliance").length
      ? rows.filter((item) => item.compliance === "confirmed").length / rows.filter((item) => item.adoptionKind === "compliance").length
      : 1,
  };
}
