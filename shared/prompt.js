import { BUILTIN_PROMPT } from "./builtin-prompt.js";
import { formatCommentTreeForPrompt } from "./comments.js";

export function resolvePromptTemplate(settings) {
  if (settings.useBuiltinPrompt !== false) return BUILTIN_PROMPT;
  const custom = String(settings.customPrompt || "").trim();
  return custom || BUILTIN_PROMPT;
}

export function fillPrompt(template, vars) {
  return template.replace(/\{\{([^}]+)\}\}/g, (m, key) => {
    const k = key.trim();
    return Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k] ?? "") : m;
  });
}

export function buildGenerationPrompt({
  settings,
  page,
  niche,
  durationSec,
  playbookSummary,
  promptOverride,
}) {
  const template = promptOverride?.trim()
    ? promptOverride
    : resolvePromptTemplate(settings);
  const comments = Array.isArray(page.hotComments)
    ? formatCommentTreeForPrompt(page.hotComments)
    : String(page.hotComments || "");
  return fillPrompt(template, {
    赛道: niche,
    时长: String(durationSec),
    原文标题: page.title || "",
    原文简介: page.description || "",
    字幕文案: page.scriptText || "",
    热评: comments,
    平台: page.platform || "unknown",
    经验库摘要: playbookSummary || "暂无沉淀经验",
  });
}
