/**
 * 写作意图解析：只看用户要求，带作用范围、极性和歧义标记。
 * 产品名、卖点和纯检索词不自动当成写作指令。
 */

const INTENT_SPECS = [
  {
    intent: "opening.price",
    concept: "price",
    scope: "opening",
    required: [/第一句直接报价格/, /第一句直接报价/, /开头直接报价格/, /开头可以直接报价格/, /开头直接报价/, /价格开头/, /低价开头/, /第一句.{0,8}(价格|多少钱|报价)/, /上来就说价格/, /开头.{0,6}(报价格|说价格)/],
    preferred: [/可以考虑用价格切入/, /可以考虑价格开头/, /价格切入/],
    forbidden: [/不要用价格开头/, /开头不要讲价格/, /开头别报价格/, /开头不讲价格/, /不要一上来就说多少钱/, /不要用低价作为开头/, /不要.{0,8}(低价|价格).{0,6}开头/, /开头不要.{0,6}(低价|价格)/, /不要用低价/, /不要把价格放在第一句/, /价格不要放在第一句/],
    ambiguous: [/不要不用价格开头/, /不是不能.{0,6}价格开头/],
  },
  {
    intent: "body.price",
    concept: "price",
    scope: "body",
    required: [/中间必须讲价格/, /中间要讲价格/],
    preferred: [/中间可以讲/, /中间可以讲价格/, /后面可以讲价格/],
    forbidden: [/中间不要讲价格/, /后面不要再重复价格/],
    ambiguous: [],
  },
  {
    intent: "opening.casual_surprise",
    concept: "casual_surprise",
    scope: "opening",
    required: [/开头按随拍/, /按随拍写/, /随拍开头/, /用随拍/, /开头.{0,8}(低价买来|很便宜买|没抱多大希望)/, /(低价买来|很便宜买|没抱多大希望).{0,6}开头/, /随拍.{0,8}(低价买来|很便宜买)/],
    preferred: [/可以考虑随拍/, /试试随拍开头/, /随拍开头可以考虑/, /可以考虑.{0,6}随拍/],
    forbidden: [/不要用随拍开头/, /不要写成随拍/, /不要随拍开头/, /不要用随拍/, /别用随拍/, /别随拍/, /不要随拍/, /不要写成很便宜买/, /不要没抱多大希望/],
    ambiguous: [/不要不用随拍/],
  },
  {
    intent: "style.no_hard_sell",
    concept: "ad_feeling",
    scope: "global",
    required: [/不要太营销/, /别写得像广告/, /不要像广告/, /自然一点/, /软性/, /不要硬推/],
    preferred: [/尽量自然/, /少点销售味/],
    forbidden: [/必须硬广/, /写成广告也行/],
    ambiguous: [],
  },
];

function splitClauses(text) {
  return String(text || "")
    .split(/[。！？!?\n；;，,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function firstMatch(patterns, text) {
  const ranked = [...patterns].sort((a, b) => String(b.source || b).length - String(a.source || a).length);
  for (const pattern of ranked) {
    if (pattern.test(text)) return pattern;
  }
  return null;
}

function clauseNegates(clause) {
  return /不要|别用|别再|别写成|别随拍|开头别|禁止|勿用|勿|不可|不能/.test(clause);
}

function mentionsOpeningIntent(spec, clause) {
  return Boolean(
    firstMatch(spec.required || [], clause)
    || firstMatch(spec.preferred || [], clause)
    || firstMatch(spec.forbidden || [], clause)
    || (spec.intent === "opening.casual_surprise" && /随拍|低价买来|很便宜买|没抱多大希望/.test(clause))
    || (spec.intent === "opening.price" && /价格开头|低价开头|报价格|报价|说多少钱/.test(clause))
  );
}

function clauseScope(clause, fallback) {
  if (/开头|第一句|上来|一上来/.test(clause)) return "opening";
  if (/中间|后面|正文/.test(clause)) return "body";
  if (/结尾|最后一句|收尾/.test(clause)) return "closing";
  return fallback;
}

function pushIntent(found, item) {
  const key = `${item.intent}|${item.scope}|${item.mode}`;
  if (found.some((row) => `${row.intent}|${row.scope}|${row.mode}` === key)) return;
  found.push(item);
}

const LOOKS_LIKE_ORDER = /第一句|第[一二三四五六七八九十两\d]+句|开头|短点|短一点|不要有逗号|不要逗号|就一句|变成一句话|放在前面|放在第|这一句|然后说|接着说|不要用|不要讲/;

export function pendingInstructionsFromFields(fields = {}) {
  const pending = [];
  const facts = (fields.facts || []).join("\n");
  const source = (fields.sourceContent || []).join("\n");
  if (facts && LOOKS_LIKE_ORDER.test(facts)) {
    pending.push({ source: "facts", role: "fact", status: "pending", text: facts.slice(0, 160) });
  }
  if (source && LOOKS_LIKE_ORDER.test(source)) {
    pending.push({ source: "sourceContent", role: "content", status: "pending", text: source.slice(0, 160) });
  }
  return pending;
}

export function parseIntentInstructions(fields = {}) {
  const sources = [];
  const requirements = (fields.requirements || []).join("\n");
  const explicit = (fields.explicitInstruction || fields.explicit_instruction || []).join("\n");
  if (requirements) sources.push({ source: "requirements", text: requirements });
  if (explicit) sources.push({ source: "explicit_instruction", text: explicit });

  const found = [];
  for (const { source, text } of sources) {
    const clauses = splitClauses(text);
    const windows = clauses.length ? clauses : [text];
    for (const spec of INTENT_SPECS) {
      for (const clause of windows) {
        if (firstMatch(spec.ambiguous || [], clause)) {
          pushIntent(found, {
            intent: spec.intent,
            concept: spec.concept,
            scope: clauseScope(clause, spec.scope),
            mode: "unspecified",
            polarity: "ambiguous",
            source,
            evidence: clause.slice(0, 80),
            explicit: true,
            confidence: 0.3,
            ambiguous: true,
          });
          continue;
        }
        const forbidden = firstMatch(spec.forbidden || [], clause);
        const required = firstMatch(spec.required || [], clause);
        const preferred = firstMatch(spec.preferred || [], clause);
        if ((spec.intent === "opening.price" || spec.intent === "opening.casual_surprise") && clauseNegates(clause) && mentionsOpeningIntent(spec, clause) && !/不要不用|不是不能/.test(clause)) {
          pushIntent(found, {
            intent: spec.intent,
            concept: spec.concept,
            scope: clauseScope(clause, spec.scope),
            mode: "forbidden",
            polarity: "negative",
            source,
            evidence: clause.slice(0, 80),
            explicit: true,
            confidence: 1,
          });
          continue;
        }
        if (forbidden) {
          pushIntent(found, {
            intent: spec.intent,
            concept: spec.concept,
            scope: clauseScope(clause, spec.scope),
            mode: "forbidden",
            polarity: "negative",
            source,
            evidence: clause.slice(0, 80),
            explicit: true,
            confidence: 1,
          });
          continue;
        }
        if ((preferred || required) && /可以考虑|试试|倾向/.test(clause)) {
          pushIntent(found, {
            intent: spec.intent,
            concept: spec.concept,
            scope: clauseScope(clause, spec.scope),
            mode: "preferred",
            polarity: "positive",
            source,
            evidence: clause.slice(0, 80),
            explicit: true,
            confidence: 0.8,
          });
          continue;
        }
        if (required) {
          pushIntent(found, {
            intent: spec.intent,
            concept: spec.concept,
            scope: clauseScope(clause, spec.scope),
            mode: "required",
            polarity: "positive",
            source,
            evidence: clause.slice(0, 80),
            explicit: true,
            confidence: 1,
          });
          continue;
        }
        if (preferred) {
          pushIntent(found, {
            intent: spec.intent,
            concept: spec.concept,
            scope: clauseScope(clause, spec.scope),
            mode: "preferred",
            polarity: "positive",
            source,
            evidence: clause.slice(0, 80),
            explicit: true,
            confidence: 0.8,
          });
        }
      }
    }
  }

  const joined = sources.map(({ text }) => text).join("\n");
  if (/价格|报价|多少钱|低价/.test(joined) && /不要放在第一句|别放在第一句|不要放在开头|别放在开头/.test(joined) && !found.some((item) => item.intent === "opening.price" && item.mode === "forbidden")) {
    pushIntent(found, {
      intent: "opening.price",
      concept: "price",
      scope: "opening",
      mode: "forbidden",
      polarity: "negative",
      source: "requirements",
      evidence: "不要放在第一句",
      explicit: true,
      confidence: 0.9,
    });
  }

  const rewritePrice = sources.some(({ text }) => /这次换一种|换一种开头|换掉/.test(text) && /低价开头|价格开头/.test(text) && !/还是|仍要|继续/.test(text));
  const rewriteSuipai = sources.some(({ text }) => /这次换一种|换一种开头|换掉/.test(text) && /随拍开头|随拍/.test(text) && !/还是|仍要|继续/.test(text));
  if (rewritePrice) {
    for (let i = found.length - 1; i >= 0; i -= 1) {
      if (found[i].intent === "opening.price" && found[i].polarity === "positive") found.splice(i, 1);
    }
    if (!found.some((item) => item.intent === "opening.price" && item.mode === "forbidden")) {
      pushIntent(found, {
        intent: "opening.price",
        concept: "price",
        scope: "opening",
        mode: "forbidden",
        polarity: "negative",
        source: "requirements",
        evidence: "原脚本用了低价开头，这次换一种",
        explicit: true,
        confidence: 0.9,
      });
    }
  }
  if (rewriteSuipai) {
    for (let i = found.length - 1; i >= 0; i -= 1) {
      if (found[i].intent === "opening.casual_surprise" && found[i].polarity === "positive") found.splice(i, 1);
    }
    if (!found.some((item) => item.intent === "opening.casual_surprise" && item.mode === "forbidden")) {
      pushIntent(found, {
        intent: "opening.casual_surprise",
        concept: "casual_surprise",
        scope: "opening",
        mode: "forbidden",
        polarity: "negative",
        source: "requirements",
        evidence: "原脚本用了随拍开头，这次换一种",
        explicit: true,
        confidence: 0.9,
      });
    }
  }

  return found;
}

export function intentModeOf(intents, intent, scope) {
  const rows = (intents || []).filter((item) => item.intent === intent && (!scope || item.scope === scope));
  if (rows.some((item) => item.ambiguous)) return "ambiguous";
  if (rows.some((item) => item.mode === "forbidden")) return "forbidden";
  if (rows.some((item) => item.mode === "required")) return "required";
  if (rows.some((item) => item.mode === "preferred")) return "preferred";
  return "unspecified";
}

const OPERATIONS = new Set(["require", "prefer", "forbid", "preserve", "replace", "remove"]);
const SCOPES = new Set(["global", "opening", "body", "closing"]);

function operationFromIntent(item) {
  if (!item || item.ambiguous) return null;
  const action = item.mode === "required" ? "require" : item.mode === "preferred" ? "prefer" : item.mode === "forbidden" ? "forbid" : "";
  if (!action) return null;
  return {
    action,
    target: item.intent,
    scope: item.scope || "global",
    evidence: item.evidence || "",
    source: item.source || "requirements",
    inferred: item.inferred === true,
    confidence: item.confidence || 1,
  };
}

export function intentsToOperations(intents = []) {
  return (intents || []).map(operationFromIntent).filter(Boolean);
}

export function validateIntentOperations(operations = [], { sourceText = "", lockedTargets = [] } = {}) {
  const text = String(sourceText || "");
  const locked = new Set(lockedTargets || []);
  const accepted = [];
  const rejected = [];
  for (const raw of operations || []) {
    const item = raw && typeof raw === "object" ? raw : {};
    const action = String(item.action || "").trim();
    const scope = String(item.scope || "global").trim();
    const evidence = String(item.evidence || "").trim();
    const target = String(item.target || "").trim();
    const reasons = [];
    if (!OPERATIONS.has(action)) reasons.push("invalid_action");
    if (!SCOPES.has(scope)) reasons.push("invalid_scope");
    if (!target) reasons.push("missing_target");
    if (!evidence) reasons.push("missing_evidence");
    else if (text && !text.includes(evidence)) reasons.push("missing_evidence");
    if (item.source && !["requirements", "explicit_instruction", "query"].includes(item.source)) reasons.push("invalid_source");
    if (locked.has(target) && (action === "forbid" || action === "replace" || action === "remove")) reasons.push("locked_conflict");
    if (item.inferred && (action === "require" || action === "forbid")) reasons.push("inferred_cannot_hard_gate");
    if (reasons.length) rejected.push({ ...item, reasons });
    else accepted.push({ ...item, action, scope, target, evidence, inferred: item.inferred === true });
  }
  return { accepted, rejected, ok: rejected.length === 0 };
}

export function mergeIntentOperations(ruleOperations = [], modelOperations = [], options = {}) {
  const checked = validateIntentOperations(modelOperations, options);
  const merged = [...(ruleOperations || [])];
  for (const item of checked.accepted) {
    if (item.inferred && (item.action === "require" || item.action === "forbid")) continue;
    if (merged.some((row) => row.action === item.action && row.target === item.target && row.scope === item.scope)) continue;
    merged.push(item);
  }
  return { operations: merged, rejected: checked.rejected };
}
