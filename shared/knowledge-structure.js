/**
 * 结构选择：小规模组合搜索，section 级覆盖后再渲染表示。
 */

const SLOT_LIMIT = { global: 1, opening: 1, body: 2, proof: 1, transition: 1, closing: 1, cta: 1 };
const REQUIRED_SLOTS = ["global", "body"];

function stripHeading(body) {
  return String(body || "")
    .replace(/^#\s+.+\n+/, "")
    .trim();
}

function clipText(text, max) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  if (value.length <= max) return value;
  return value.slice(0, max).trim();
}

function slotOf(card) {
  return card.slot || "body";
}

function sectionText(card, slot) {
  const section = card.sections?.[slot];
  if (!section) return "";
  if (typeof section === "string") return section;
  return String(section.representations?.full || section.full || section.text || "").trim();
}

function cardLength(card) {
  return stripHeading(card.assembledBody || card.body).length + String(card.title || "").length + 16;
}

function openingOverrideNeeded(plan) {
  if (plan?.task === "rewrite") return true;
  const rows = (plan?.intents || []).filter((item) => item.scope === "opening" && !item.ambiguous);
  if (plan?.wantsSuipai) return true;
  if (rows.some((item) => item.intent === "opening.price" && item.mode === "forbidden")) return true;
  return rows.some((item) => (item.mode === "required" || item.mode === "preferred")
    && !rows.some((other) => other.intent === item.intent && other.mode === "forbidden"));
}

export function renderStructureCard(card, { dropOpening = false } = {}) {
  if (!dropOpening || card.layer !== "structure") return card;
  if (card.assembledBody && /开头按这次选中的开头写法/.test(card.assembledBody)) return card;
  const cover = (card.covers || []).find((item) => item.slot === "opening");
  if (!cover || cover.mode === "exclusive" || cover.overridable === false) return card;
  const opening = sectionText(card, "opening");
  const strip = (text) => {
    let next = String(text || "");
    if (opening) next = next.split(opening).join("");
    return next
      .replace(/先讲这个价有多好/g, "")
      .replace(/接着说：，/g, "接着说：")
      .replace(/开头先给一个停人的动作，配音按这次抽到的那条脚本起头。?/g, "")
      .replace(/开头先给一个停人的动作，配音按默认带货逻辑起头。?/g, "")
      .replace(/配音按这次从脚本库抽到的那条模仿改写/g, "配音按这次选中的开头写法")
      .replace(/默认先讲价格有多好。?/g, "")
      .replace(/默认先讲价格。?/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  };
  const original = stripHeading(card.body);
  const keptSections = Object.entries(card.sections || {})
    .filter(([slot]) => slot !== "opening")
    .map(([slot, value]) => `${slot}：${typeof value === "string" ? value : sectionText({ sections: { [slot]: value } }, slot)}`)
    .filter((line) => !line.endsWith("："));
  let nextBody = strip(original);
  if (!nextBody && keptSections.length) nextBody = keptSections.join("\n");
  if (!nextBody) nextBody = keptSections.join("\n");
  const assembled = `${nextBody}\n开头按这次选中的开头写法，不要再用默认开头。`.trim();
  const nextSections = { ...(card.sections || {}) };
  delete nextSections.opening;
  return {
    ...card,
    body: `# ${card.title}\n\n${assembled}`,
    assembledBody: `# ${card.title}\n\n${assembled}`,
    sections: nextSections,
    representations: {
      full: assembled,
      summary: clipText(assembled, 100),
      micro: clipText(assembled, 36),
    },
    activeSections: Object.keys(nextSections),
  };
}

function coversSlot(card, slot) {
  return slotOf(card) === slot || (card.covers || []).some((cover) => cover.slot === slot);
}

function combinationLegal(cards, plan) {
  const slotCount = {};
  const occupied = {};
  const groups = new Set();
  for (const card of cards) {
    const group = String(card.conflictGroup || "").trim();
    if (group && groups.has(group)) return false;
    if (group) groups.add(group);
    const slot = slotOf(card);
    slotCount[slot] = (slotCount[slot] || 0) + 1;
    if (slotCount[slot] > (SLOT_LIMIT[slot] ?? 1)) return false;
    if (occupied[slot] === "exclusive" && slot !== "body") return false;
    const ownMode = (card.covers || []).find((item) => item.slot === slot)?.mode || (slot === "global" || slot === "body" ? "shared" : "exclusive");
    if (ownMode !== "shared") occupied[slot] = ownMode;
    for (const cover of card.covers || []) {
      if (cover.mode === "shared" || cover.slot === slot) continue;
      if (occupied[cover.slot] === "exclusive") return false;
      occupied[cover.slot] = cover.mode;
    }
  }
  if (openingOverrideNeeded(plan)) {
    const hasOpening = cards.some((card) => slotOf(card) === "opening" || (card.intents || []).some((intent) => plan.positiveIntents.includes(intent)));
    if (!hasOpening && cards.some((card) => (card.intents || []).length)) {
      // opening can also be satisfied by a note; structure search only checks structure cards
    }
  }
  return true;
}

function coveredSlots(cards) {
  const slots = new Set();
  for (const card of cards) {
    slots.add(slotOf(card));
    for (const cover of card.covers || []) slots.add(cover.slot);
  }
  return slots;
}

function methodCoverage(cards) {
  return new Set(cards.flatMap((card) => [...(card.methods || []), ...(card.concepts || []), ...(card.addresses || [])].map((item) => String(item || "").trim()).filter(Boolean)));
}

function distinctContent(cards) {
  const titles = new Set(cards.map((card) => String(card.title || card.id || "")));
  return titles.size;
}

function requiredSlotsSatisfied(cards, available) {
  const pool = Array.isArray(available) ? available : cards;
  return REQUIRED_SLOTS.every((slot) => {
    const needed = pool.some((card) => coversSlot(card, slot));
    if (!needed) return true;
    return cards.some((card) => coversSlot(card, slot));
  });
}

function combinationScore(cards, plan, maxChars, available = cards) {
  const length = cards.reduce((sum, card) => sum + cardLength(card), 0);
  if (maxChars && length > maxChars) return -1;
  if (!requiredSlotsSatisfied(cards, available)) return -1;
  const slots = coveredSlots(cards);
  const methods = methodCoverage(cards);
  const requiredHits = (plan?.positiveIntents || []).filter((intent) => cards.some((card) => (card.intents || []).includes(intent))).length;
  const priority = cards.reduce((sum, card) => sum + (card.priority || 0), 0);
  const nicheBonus = cards.filter((card) => card.niche?.length === 1).length;
  const complementary = distinctContent(cards);
  return [
    1,
    requiredHits,
    REQUIRED_SLOTS.filter((slot) => [...slots].includes(slot) || cards.some((card) => coversSlot(card, slot))).length,
    methods.size,
    complementary,
    slots.size,
    nicheBonus,
    priority,
    -length,
  ].reduce((score, value, index) => score + value * (10 ** (8 - index)), 0);
}

function dominatesPlan(left, right) {
  return left.utility >= right.utility && left.cost <= right.cost && (left.utility > right.utility || left.cost < right.cost);
}

function paretoPlans(rows, limit = 5) {
  const kept = [];
  for (const row of rows) {
    if (kept.some((item) => dominatesPlan(item, row))) continue;
    for (let i = kept.length - 1; i >= 0; i -= 1) {
      if (dominatesPlan(row, kept[i])) kept.splice(i, 1);
    }
    kept.push(row);
  }
  return kept
    .sort((a, b) => b.utility - a.utility || a.cost - b.cost || String(a.planId).localeCompare(String(b.planId)))
    .slice(0, limit);
}

function methodKey(card) {
  return [...(card.methods || []), ...(card.concepts || []), ...(card.addresses || [])].map((item) => String(item || "").trim()).filter(Boolean).sort().join("|");
}

function coversKey(card) {
  return (card.covers || []).map((item) => `${item.slot}:${item.mode}`).sort().join("|");
}

function dominates(left, right) {
  if (slotOf(left) !== slotOf(right)) return false;
  if (String(left.conflictGroup || "") !== String(right.conflictGroup || "")) return false;
  if (coversKey(left) !== coversKey(right)) return false;
  if (!methodKey(left) || !methodKey(right) || methodKey(left) !== methodKey(right)) return false;
  if ((left.intents || []).join("|") !== (right.intents || []).join("|")) return false;
  const leftPriority = left.priority || 0;
  const rightPriority = right.priority || 0;
  const leftLen = cardLength(left);
  const rightLen = cardLength(right);
  return leftPriority >= rightPriority && leftLen <= rightLen && (leftPriority > rightPriority || leftLen < rightLen);
}

function removeDominated(cards) {
  return cards.filter((card, index) => !cards.some((other, otherIndex) => otherIndex !== index && dominates(other, card)));
}

function estimateCombinations(cards) {
  const bySlot = {};
  for (const card of cards) {
    const slot = slotOf(card);
    bySlot[slot] = (bySlot[slot] || 0) + 1;
  }
  let total = 1;
  for (const [slot, count] of Object.entries(bySlot)) {
    const limit = SLOT_LIMIT[slot] ?? 1;
    let slotCombos = 1;
    for (let k = 1; k <= Math.min(limit, count); k += 1) {
      slotCombos += binomial(count, k);
    }
    total *= slotCombos;
    if (total > 1e9) return total;
  }
  return total;
}

function binomial(n, k) {
  if (k < 0 || k > n) return 0;
  let out = 1;
  for (let i = 1; i <= k; i += 1) out = (out * (n - k + i)) / i;
  return Math.round(out);
}

function enumerate(cards) {
  const out = [[]];
  for (const card of cards) {
    const next = [];
    for (const combo of out) next.push([...combo, card]);
    out.push(...next);
  }
  return out;
}

function greedyStructures(ranked, maxChars) {
  const selected = [];
  const slotCount = {};
  for (const card of ranked) {
    const slot = slotOf(card);
    if ((slotCount[slot] || 0) >= (SLOT_LIMIT[slot] ?? 1)) continue;
    if (maxChars && selected.reduce((sum, item) => sum + cardLength(item), 0) + cardLength(card) > maxChars && selected.length) continue;
    selected.push(card);
    slotCount[slot] = (slotCount[slot] || 0) + 1;
  }
  return selected;
}

function beamSearch(ranked, plan, maxChars, width = 24, nodeLimit = 4096) {
  let beam = [[]];
  let nodes = 0;
  let best = [];
  let bestScore = -1;
  for (const card of ranked) {
    const next = [];
    for (const combo of beam) {
      next.push(combo);
      const grown = [...combo, card];
      nodes += 1;
      if (nodes > nodeLimit) break;
      if (!combinationLegal(grown, plan)) continue;
      const score = combinationScore(grown, plan, maxChars, ranked);
      if (score > bestScore) {
        bestScore = score;
        best = grown;
      }
      next.push(grown);
    }
    next.sort((a, b) => combinationScore(b, plan, maxChars, ranked) - combinationScore(a, plan, maxChars, ranked));
    beam = next.slice(0, width);
    if (nodes > nodeLimit) break;
  }
  return best;
}

export function pickStructures(cards, plan, { maxChars, nodeLimit = 4096 } = {}) {
  const ranked = removeDominated((Array.isArray(cards) ? cards : [])
    .filter((card) => card.layer === "structure")
    .filter((card) => !(card.intents || []).length || (card.intents || []).some((intent) => plan.positiveIntents.includes(intent)))
    .sort((a, b) => (b.priority || 0) - (a.priority || 0) || String(a.id).localeCompare(String(b.id))));

  const dropOpening = openingOverrideNeeded(plan) || plan.wantsSuipai;
  if (!ranked.length) {
    return { selected: [], alternatives: [], plan: { feasible: true, selected: [], tokenCost: 0, utility: 0, alternatives: [] } };
  }

  let chosen = [];
  const combos = estimateCombinations(ranked);
  const feasible = [];
  let algorithm = "greedy";
  if (combos <= nodeLimit) {
    algorithm = "enumerate";
    let bestScore = -1;
    for (const combo of enumerate(ranked)) {
      if (!combo.length) continue;
      if (!combinationLegal(combo, plan)) continue;
      const score = combinationScore(combo, plan, maxChars, ranked);
      if (score < 0) continue;
      feasible.push({
        cards: combo,
        utility: score,
        cost: combo.reduce((sum, card) => sum + cardLength(card), 0),
      });
      if (score > bestScore) {
        bestScore = score;
        chosen = combo;
      }
    }
  } else if (combos <= Math.max(nodeLimit * 4, 1000000)) {
    algorithm = "beam";
    chosen = beamSearch(ranked, plan, maxChars, 32, nodeLimit);
    if (chosen.length) {
      feasible.push({
        cards: chosen,
        utility: combinationScore(chosen, plan, maxChars, ranked),
        cost: chosen.reduce((sum, card) => sum + cardLength(card), 0),
      });
    }
  }
  if (!chosen.length) {
    algorithm = "greedy";
    chosen = greedyStructures(ranked, maxChars);
    if (chosen.length) {
      feasible.push({
        cards: chosen,
        utility: combinationScore(chosen, plan, maxChars, ranked),
        cost: chosen.reduce((sum, card) => sum + cardLength(card), 0),
      });
    }
  }

  const selected = chosen.map((card) => renderStructureCard(card, { dropOpening }));
  const tokenCost = selected.reduce((sum, card) => sum + cardLength(card), 0);
  const alternatives = paretoPlans(feasible.map((row, index) => ({
    planId: `P${index + 1}`,
    selected: row.cards.map((card) => card.id),
    cards: row.cards.map((card) => renderStructureCard(card, { dropOpening })),
    utility: row.utility,
    cost: row.cost,
  })));
  return {
    selected,
    alternatives,
    plan: {
      feasible: combinationLegal(chosen, plan) && requiredSlotsSatisfied(chosen, ranked) && (!maxChars || tokenCost <= maxChars),
      selected: selected.map((card) => card.id),
      occupiedSlots: [...new Set(selected.flatMap((card) => [slotOf(card), ...(card.covers || []).map((cover) => cover.slot)]))],
      tokenCost,
      utility: combinationScore(chosen, plan, maxChars, ranked),
      algorithm,
      estimatedSpace: combos,
      alternatives: alternatives.map((item) => ({ planId: item.planId, selected: item.selected, utility: item.utility, cost: item.cost })),
    },
  };
}

export function evaluateStructureSearch(cards, plan, options = {}) {
  const exact = pickStructures(cards, plan, { ...options, nodeLimit: 1e9 });
  const beam = pickStructures(cards, plan, { ...options, nodeLimit: 1 });
  const greedy = { selected: greedyStructures((cards || []).filter((card) => card.layer === "structure"), options.maxChars) };
  const exactIds = exact.selected.map((card) => card.id).sort().join(",");
  const beamIds = beam.selected.map((card) => card.id).sort().join(",");
  const greedyIds = greedy.selected.map((card) => card.id).sort().join(",");
  const exactUtility = exact.plan.utility;
  const gap = (utility) => (exactUtility > 0 ? (exactUtility - utility) / Math.max(exactUtility, 1e-6) : 0);
  return {
    feasibilityRate: exact.plan.feasible ? 1 : 0,
    optimalMatchRate: beamIds === exactIds ? 1 : 0,
    greedyMatchRate: greedyIds === exactIds ? 1 : 0,
    optimalityGap: gap(beam.plan.utility),
    greedyGap: gap(combinationScore(greedy.selected, plan, options.maxChars, cards)),
    requiredCoverage: exact.plan.occupiedSlots,
    searchNodes: exact.plan.estimatedSpace,
  };
}

export function missingRequiredSlots(injected, allowed, task) {
  if (task === "analyze") return [];
  return REQUIRED_SLOTS.filter((slot) => {
    const needed = allowed.some((card) => card.layer === "structure" && coversSlot(card, slot));
    if (!needed) return false;
    return !injected.some((card) => card.layer === "structure" && coversSlot(card, slot));
  });
}
