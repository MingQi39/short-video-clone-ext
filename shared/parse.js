const FIELD_MAP = [
  ["字幕文案", "subtitleScript"],
  ["反差钩子", "hook"],
  ["悬念落点", "suspenseAt"],
  ["情绪冲突", "emotionalConflictAt"],
  ["结尾引导评论", "commentCta"],
  ["抖音标题", "douyinTitle"],
  ["抖音描述", "douyinDescription"],
  ["抖音话题", "douyinTopics"],
];

function parseFields(block) {
  const out = {
    subtitleScript: "",
    hook: "",
    suspenseAt: "",
    emotionalConflictAt: "",
    commentCta: "",
    douyinTitle: "",
    douyinDescription: "",
    douyinTopics: "",
  };
  const lines = String(block || "").split(/\r?\n/);
  let current = null;
  for (const line of lines) {
    let matched = false;
    for (const [label, key] of FIELD_MAP) {
      const re = new RegExp(`^${label}[:：]\\s*(.*)$`);
      const m = line.match(re);
      if (m) {
        out[key] = m[1] || "";
        current = key;
        matched = true;
        break;
      }
    }
    if (!matched && current && line.trim()) {
      out[current] = `${out[current]}\n${line}`.trim();
    }
  }
  return out;
}

export function parseGenerationOutput(raw) {
  const text = String(raw || "");
  const analysisMatch = text.match(/##\s*爆款拆解\s*([\s\S]*?)(?=##\s*文案\s*1|$)/);
  const analysis = analysisMatch ? analysisMatch[1].trim() : "";

  const scripts = [];
  for (let i = 1; i <= 5; i++) {
    const re = new RegExp(
      `##\\s*文案\\s*${i}\\s*([\\s\\S]*?)(?=##\\s*文案\\s*${i + 1}|$)`
    );
    const m = text.match(re);
    if (!m) continue;
    const fields = parseFields(m[1]);
    scripts.push({ index: i, ...fields });
  }

  return {
    analysis: analysis || (scripts.length ? "" : text),
    scripts,
    rawModelOutput: text,
  };
}
