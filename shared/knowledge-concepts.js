/**
 * 领域概念词典。概念表示可复用方法或内容属性，不自动等于写作意图。
 */

export const CONCEPT_DICT_VERSION = "concepts-v2";

export const CONCEPTS = {
  "purchase.low_decision_cost": {
    canonical: "低决策成本",
    type: "attribute",
    specificity: "high",
    aliases: ["随手买", "不需要纠结", "买了不亏", "试试也无妨", "不心疼", "花不了多少钱", "十几块", "低客单", "便宜的小东西"],
    weakAliases: ["便宜"],
  },
  "purchase.high_usage_frequency": {
    canonical: "高频使用",
    type: "attribute",
    specificity: "high",
    aliases: ["买回来不会吃灰", "经常能用上", "天天都能用", "不会吃灰"],
  },
  "writing.reduce_ad_feeling": {
    canonical: "降低广告感",
    type: "goal",
    specificity: "high",
    aliases: ["不像广告", "别太营销", "不要硬推", "别像带货", "少点销售味", "不要太营销", "软性", "别那么像广告", "别像广告", "希望别那么像广告"],
    weakAliases: ["自然", "自然一点", "真实", "日常"],
  },
  "writing.visual_proof": {
    canonical: "画面证明",
    type: "goal",
    specificity: "high",
    aliases: ["画面本身更有说服力", "画面更有说服力", "让画面证明", "不要一直说好吃"],
  },
  "writing.increase_trust": {
    canonical: "强化信任",
    type: "goal",
    specificity: "high",
    aliases: ["更可信", "让人相信", "强化信任"],
  },
  "writing.scene_first": {
    canonical: "场景切入",
    type: "method",
    specificity: "high",
    aliases: ["从生活中说起", "先说使用场景", "代入日常", "先讲遇到的麻烦", "生活场景"],
    weakAliases: ["场景", "使用场景", "日常"],
  },
  "writing.action_first": {
    canonical: "动作先行",
    type: "method",
    specificity: "high",
    aliases: ["先给动作", "动作先行", "先展示动作"],
  },
  "writing.natural_transition": {
    canonical: "自然过渡",
    type: "method",
    specificity: "high",
    aliases: ["自然过渡", "顺着场景说"],
  },
  "writing.frequency_scene": {
    canonical: "高频场景",
    type: "method",
    specificity: "high",
    aliases: ["天天都能用上", "经常用到的场景"],
  },
  "writing.low_purchase_barrier": {
    canonical: "降低购买门槛",
    type: "method",
    specificity: "high",
    aliases: ["降低购买门槛", "买了不亏的说法"],
  },
  "writing.result_first": {
    canonical: "结果先行",
    type: "method",
    specificity: "high",
    aliases: ["先展示效果", "直接展示效果", "先给结果", "开头直接给效果"],
    weakAliases: ["展示", "效果"],
  },
  "writing.script_wash": {
    canonical: "洗稿改写",
    type: "method",
    specificity: "high",
    aliases: ["洗稿", "改写", "仿写", "换一种说法"],
  },
  "writing.reduce_narration": {
    canonical: "减少口播堆砌",
    type: "method",
    specificity: "high",
    aliases: ["减少口播", "不要口播堆砌"],
  },
  "visual.product_demo": {
    canonical: "产品演示",
    type: "method",
    specificity: "high",
    aliases: ["展示产品", "实际使用过程"],
  },
  "proof.before_after": {
    canonical: "前后对比",
    type: "method",
    specificity: "high",
    aliases: ["使用前后", "前后对比", "效果对比", "清洁前后", "效果肉眼可见", "肉眼可见", "可视化证明"],
    weakAliases: ["对比"],
  },
  "proof.texture_cut": {
    canonical: "质感断面",
    type: "method",
    specificity: "high",
    aliases: ["断面", "掰开", "掉渣", "拉丝", "一口大小", "切面镜头"],
  },
  "proof.close_up": {
    canonical: "特写镜头",
    type: "method",
    specificity: "high",
    aliases: ["特写", "近景细节"],
  },
  "proof.direct_demonstration": {
    canonical: "直接演示",
    type: "method",
    specificity: "high",
    aliases: ["直接演示", "实际操作展示"],
  },
  "proof.pour_texture": {
    canonical: "倒液质感",
    type: "method",
    specificity: "high",
    aliases: ["倒液", "气泡", "挂杯", "液面", "细泡"],
  },
  "audio.action_sync": {
    canonical: "音效卡点",
    type: "method",
    specificity: "high",
    aliases: ["音效", "卡在动作", "撕开声", "倒液声"],
  },
  "opening.casual_surprise": {
    canonical: "随拍开头",
    type: "method",
    specificity: "high",
    aliases: ["随拍开头", "低价买来"],
  },
  "traffic.natural_flow": {
    canonical: "自然流",
    type: "goal",
    specificity: "high",
    aliases: ["自然流", "非粉丝成交", "选品快"],
  },
};

const ALIAS_INDEX = (() => {
  const rows = [];
  for (const [id, spec] of Object.entries(CONCEPTS)) {
    const terms = [spec.canonical, ...(spec.aliases || [])].filter(Boolean);
    for (const term of terms) rows.push({ id, term: String(term).toLowerCase(), canonical: spec.canonical, strength: spec.specificity === "low" ? "medium" : "high" });
    for (const term of spec.weakAliases || []) {
      rows.push({ id, term: String(term).toLowerCase(), canonical: spec.canonical, strength: "weak" });
    }
  }
  return rows.sort((a, b) => b.term.length - a.term.length);
})();

export function conceptById(id) {
  return CONCEPTS[id] || null;
}

export function conceptIdForTerm(term) {
  const word = String(term || "").trim().toLowerCase();
  if (!word) return "";
  if (CONCEPTS[word]) return word;
  const hit = ALIAS_INDEX.find((item) => item.term === word);
  return hit?.id || "";
}

export function expandConcepts(text, { source = "query" } = {}) {
  const raw = String(text || "");
  const lower = raw.toLowerCase();
  const found = [];
  const seen = new Set();
  const occupied = [];
  const coveredByLonger = (term) => occupied.some((longer) => {
    if (!longer.includes(term) || longer === term) return false;
    let from = 0;
    while (from <= lower.length) {
      const at = lower.indexOf(term, from);
      if (at < 0) return true;
      let inside = false;
      let longerFrom = 0;
      while (longerFrom <= lower.length) {
        const longerAt = lower.indexOf(longer, longerFrom);
        if (longerAt < 0) break;
        if (at >= longerAt && at + term.length <= longerAt + longer.length) {
          inside = true;
          break;
        }
        longerFrom = longerAt + 1;
      }
      if (!inside) return false;
      from = at + 1;
    }
    return true;
  });
  for (const item of ALIAS_INDEX) {
    if (!item.term || item.term.length < 2) continue;
    if (!lower.includes(item.term) || seen.has(item.id)) continue;
    if (coveredByLonger(item.term)) continue;
    if (conceptTypeOf(item.id) === "method" && negatedAround(raw, item.term)) continue;
    seen.add(item.id);
    occupied.push(item.term);
    found.push({
      id: item.id,
      evidence: item.term,
      source,
      strength: item.strength || "high",
      confidence: item.strength === "weak" ? 0.35 : item.term === String(CONCEPTS[item.id]?.canonical || "").toLowerCase() ? 0.98 : 0.9,
    });
  }
  return found;
}

export function expandPlanConcepts(fields = {}) {
  const order = ["requirements", "query", "sellingPoints", "facts", "sourceContent", "subject"];
  const found = [];
  const seen = new Set();
  for (const source of order) {
    const text = (fields[source] || []).join(" ");
    if (!text) continue;
    for (const item of expandConcepts(text, { source })) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      found.push(item);
    }
  }
  return found;
}

export function conceptMatchStrength(id, evidence) {
  const spec = CONCEPTS[id];
  if (!spec) return "medium";
  const term = String(evidence || "").trim().toLowerCase();
  if (!term) return spec.specificity === "high" ? "high" : "medium";
  if ((spec.weakAliases || []).some((item) => String(item).toLowerCase() === term)) return "weak";
  if (term === String(spec.canonical || "").toLowerCase()) return spec.specificity === "high" ? "high" : "medium";
  if ((spec.aliases || []).some((item) => String(item).toLowerCase() === term)) return spec.specificity === "high" ? "high" : "medium";
  return "medium";
}

function clauseBounds(hay, at, needleLen) {
  const left = hay.slice(0, at);
  const right = hay.slice(at + needleLen);
  const breakAt = Math.max(
    left.lastIndexOf("。"),
    left.lastIndexOf("！"),
    left.lastIndexOf("？"),
    left.lastIndexOf("，"),
    left.lastIndexOf("；"),
    left.lastIndexOf("\n"),
    left.lastIndexOf(" "),
    left.lastIndexOf("、"),
  );
  const before = left.slice(breakAt + 1);
  const ends = ["。", "！", "？", "，", "；", "\n", " ", "、"]
    .map((mark) => right.indexOf(mark))
    .filter((index) => index >= 0);
  const after = right.slice(0, ends.length ? Math.min(...ends) : right.length);
  return { before, after };
}

function negatedAround(text, term) {
  const hay = String(text || "");
  const needle = String(term || "");
  if (!needle) return false;
  let from = 0;
  while (from <= hay.length) {
    const at = hay.indexOf(needle, from);
    if (at < 0) return false;
    const { before, after } = clauseBounds(hay, at, needle.length);
    const window = `${before}${needle}${after}`;
    const negatedBefore = /(不要|别用|别再|别|禁止|勿用|勿|不可|不能)(用|再|从|把|写|讲|按)?$/.test(before.trim())
      && !/不要太$|不要不用$|不是不能$/.test(before.trim())
      && !/不要不用|不是不能/.test(window);
    const negatedAfter = /^(不要用|不要|别用|别再|禁止|勿用)/.test(after.trim()) && !/^不要太/.test(after.trim());
    if (negatedBefore || negatedAfter) {
      return true;
    }
    from = at + needle.length;
  }
  return false;
}

export function methodNegated(text, id) {
  const spec = CONCEPTS[id];
  if (!spec) return false;
  const terms = [spec.canonical, ...(spec.aliases || []), ...(spec.weakAliases || [])].filter(Boolean);
  return terms.some((term) => negatedAround(text, term));
}

export function conceptTypeOf(id) {
  return CONCEPTS[id]?.type || "method";
}

export function cardConceptIds(card) {
  const ids = new Set();
  for (const item of [...(card?.concepts || []), ...(card?.methods || []), ...(card?.addresses || []), ...(card?.applicableAttributes || [])]) {
    const id = String(item || "").trim();
    if (CONCEPTS[id]) ids.add(id);
    else {
      const mapped = conceptIdForTerm(id);
      if (mapped) ids.add(mapped);
    }
  }
  return [...ids];
}
