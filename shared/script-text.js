/** 结构化文案的纯文本 / Markdown 展示，创作页和收藏页共用。 */

export const SCRIPT_FIELDS = [
  ["douyinTitle", "抖音标题"],
  ["douyinDescription", "抖音描述"],
  ["subtitleScript", "字幕文案"],
  ["douyinTopics", "抖音话题"],
  ["hook", "反差钩子"],
  ["suspenseAt", "悬念落点"],
  ["emotionalConflictAt", "情绪冲突"],
  ["commentCta", "结尾引导评论"],
  ["coverHeadline", "封面主文案"],
  ["coverSubline", "封面副文案"],
  ["coverPrompt", "竖版生图提示词"],
  ["coverPromptWide", "横版生图提示词"],
];

export function scriptPlainText(script) {
  return SCRIPT_FIELDS.map(([key, label]) => `${label}：${script?.[key] || ""}`).join("\n");
}

export function scriptSummaryLine(script) {
  return script?.subtitleScript || script?.hook || script?.douyinTitle || "";
}

export function scriptCoverLine(script) {
  const headline = String(script?.coverHeadline || "")
    .split(/\n/)[0]
    .trim();
  return headline ? `封面：${headline}` : "";
}

export function scriptDetailMarkdown(script, { omitEmpty = false } = {}) {
  const blocks = [];
  let coverStarted = false;
  for (const [key, label] of SCRIPT_FIELDS) {
    const val = String(script?.[key] || "").trim();
    if (!val && (omitEmpty || key === "coverSubline")) continue;
    if (key.startsWith("cover") && !coverStarted) {
      coverStarted = true;
      blocks.push("---");
    }
    blocks.push(`**${label}**\n${val || "（空）"}`);
  }
  if (!String(script?.coverPrompt || "").trim()) {
    if (String(script?.coverVisual || "").trim()) {
      blocks.push(`**封面画面**\n${String(script.coverVisual).trim()}`);
    }
    if (String(script?.coverHowTo || "").trim()) {
      blocks.push(`**封面做法**\n${String(script.coverHowTo).trim()}`);
    }
  }
  if (Number.isInteger(script?.viralScore)) {
    blocks.push(`**爆款概率**\n${script.viralScore}%`);
  }
  if (script?.viralReason) {
    blocks.push(`**评分说明**\n${String(script.viralReason).trim()}`);
  }
  return blocks.join("\n\n");
}
