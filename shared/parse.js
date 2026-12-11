const FIELD_MAP = [
  ["字幕文案", "subtitleScript"],
  ["反差钩子", "hook"],
  ["悬念落点", "suspenseAt"],
  ["情绪冲突", "emotionalConflictAt"],
  ["结尾引导评论", "commentCta"],
  ["抖音标题", "douyinTitle"],
  ["抖音描述", "douyinDescription"],
  ["抖音话题", "douyinTopics"],
  ["封面主文案", "coverHeadline"],
  ["封面大字", "coverHeadline"],
  ["封面副文案", "coverSubline"],
  ["横版生图提示词", "coverPromptWide"],
  ["竖版生图提示词", "coverPrompt"],
  ["生图提示词", "coverPrompt"],
  ["封面画面", "coverVisual"],
  ["封面做法", "coverHowTo"],
];

const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5 };

function emptyFields() {
  return {
    subtitleScript: "",
    hook: "",
    suspenseAt: "",
    emotionalConflictAt: "",
    commentCta: "",
    douyinTitle: "",
    douyinDescription: "",
    douyinTopics: "",
    coverHeadline: "",
    coverSubline: "",
    coverPrompt: "",
    coverPromptWide: "",
    coverVisual: "",
    coverHowTo: "",
  };
}

function stripDecor(line) {
  return String(line || "")
    .replace(/^\s*[-*•]\s+/, "")
    .replace(/^\s*\d+[.)、]\s*/, "")
    .replace(/\*\*/g, "")
    .replace(/^#+\s*/, "")
    .trim();
}

function parseFields(block) {
  const out = emptyFields();
  const lines = String(block || "").split(/\r?\n/);
  let current = null;
  let pendingBlank = false;
  for (const rawLine of lines) {
    const line = stripDecor(rawLine);
    if (!line) {
      if (current && out[current]) pendingBlank = true;
      continue;
    }
    let matched = false;
    for (const [label, key] of FIELD_MAP) {
      const re = new RegExp(`^${label}\\s*[:：]\\s*(.*)$`);
      const m = line.match(re);
      if (m) {
        out[key] = (m[1] || "").trim();
        current = key;
        pendingBlank = false;
        matched = true;
        break;
      }
    }
    if (!matched && current) {
      if (!out[current]) out[current] = line;
      else if (pendingBlank) out[current] = `${out[current].replace(/\n+$/, "")}\n\n${line}`;
      else out[current] = `${out[current]}\n${line}`;
      pendingBlank = false;
    }
  }
  return out;
}

function hasAnyField(fields) {
  return Object.values(fields).some((v) => String(v || "").trim());
}

function extractScriptBlocks(text) {
  const blocks = [];
  // ## 文案1 / ## 文案 1 / ### 文案一 / **文案 1**
  const re =
    /(?:^|\n)\s*(?:#{1,3}\s*)?(?:\*\*)?文案\s*([1-5一二三四五])(?:\*\*)?\s*[：:]?\s*\n([\s\S]*?)(?=(?:\n\s*(?:#{1,3}\s*)?(?:\*\*)?文案\s*[1-5一二三四五])|$)/g;
  let m;
  while ((m = re.exec(text))) {
    const token = m[1];
    const index = CN_NUM[token] || Number(token);
    if (!index || index < 1 || index > 5) continue;
    blocks.push({ index, body: m[2] || "" });
  }
  return blocks;
}

export function parseGenerationOutput(raw) {
  const text = String(raw || "");
  const analysisMatch = text.match(
    /(?:#{1,3}\s*)?爆款拆解\s*([\s\S]*?)(?=(?:#{1,3}\s*)?文案\s*[1-5一二三四五]|$)/
  );
  let analysis = analysisMatch ? analysisMatch[1].trim() : "";
  // 去掉分析段里残留的 markdown 装饰行首
  analysis = analysis.replace(/^\*\*|\*\*$/g, "").trim();

  const scripts = [];
  for (const block of extractScriptBlocks(text)) {
    let fields = parseFields(block.body);
    if (!hasAnyField(fields)) {
      // 模型没按字段输出时，整段塞进字幕文案，避免全空
      const body = String(block.body || "").trim();
      if (body) fields = { ...emptyFields(), subtitleScript: body };
    }
    scripts.push({ index: block.index, ...fields });
  }

  scripts.sort((a, b) => a.index - b.index);

  return {
    analysis: analysis || (scripts.length ? "" : text),
    scripts,
    rawModelOutput: text,
  };
}

function hasCoverPrompt(script) {
  return Boolean(
    String(script?.coverPrompt || "").trim() ||
      String(script?.coverPromptWide || "").trim()
  );
}

/** 没有文案，或五条都没有封面提示词时，评分和复制按钮都挂不上去 */
export function needsFormatRepair(parsed) {
  const scripts = Array.isArray(parsed?.scripts) ? parsed.scripts : [];
  if (!scripts.length) return true;
  return scripts.every((script) => !hasCoverPrompt(script));
}
