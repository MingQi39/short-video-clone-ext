const REUSABLE_HEADING = /^(?:#{1,4}\s*)?(?:\*\*)?可复用(?:经验|知识|套路|规则)/;
const CONCLUSION_LABEL = /^一句话结论\s*[:：]\s*/;
const KNOWN_LABELS =
  /^(适用条件|钩子模板|钩子|留人结构|中段留人|互动诱饵|互动|迁移变量|失效边界|可复用规则|复用规则|反例|风险)\s*[:：]\s*(.+)$/;

function stripBullet(line) {
  return String(line || "")
    .replace(/^[-*•]\s+/, "")
    .replace(/^\d+[.)、]\s*/, "")
    .replace(/\*\*/g, "")
    .replace(/__/g, "")
    .trim();
}

/**
 * 从「爆款拆解」正文中拆出可复用知识和结构化套路。
 * 优先读取「可复用经验/可复用知识」小节；没有小节时按常见字段名兜底。
 */
export function extractReusableKnowledge(analysis) {
  const text = String(analysis || "").trim();
  if (!text) return { summary: "", patterns: [] };

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let sectionStart = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (REUSABLE_HEADING.test(lines[i])) {
      sectionStart = i + 1;
      break;
    }
  }

  const collectPatterns = (sourceLines) => {
    const out = [];
    for (const line of sourceLines) {
      if (/^#{1,4}\s+/.test(line)) continue;
      const cleaned = stripBullet(line);
      if (!cleaned || cleaned.length < 4) continue;
      if (CONCLUSION_LABEL.test(cleaned)) continue;
      if (/^(案例|本案例|这条|该视频)/.test(cleaned)) continue;
      out.push(cleaned);
    }
    return out;
  };

  let patterns = sectionStart >= 0
    ? collectPatterns(lines.slice(sectionStart))
    : [];
  if (!patterns.length) {
    patterns = collectPatterns(
      lines.filter((line) => KNOWN_LABELS.test(stripBullet(line)))
    );
  }
  patterns = [...new Set(patterns)].slice(0, 16);

  let summary = "";
  if (sectionStart >= 0) {
    const conclusion = lines
      .slice(sectionStart)
      .map(stripBullet)
      .find((line) => CONCLUSION_LABEL.test(line));
    if (conclusion) summary = conclusion.replace(CONCLUSION_LABEL, "").trim();
  }
  if (!summary) summary = patterns.slice(0, 2).join("；");
  if (!summary) summary = text.slice(0, 300);

  return { summary: summary.slice(0, 1200), patterns };
}
