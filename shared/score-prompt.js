import { fillPrompt } from "./prompt.js";

const SCORE_RUBRIC_DOUYIN = `## 抖音侧评审口径（对齐 2026 年官方科普课「多目标」表述，非平台精确权重）
官方逻辑是：综合预测用户行为概率 × 行为价值权重；同时看观看时长、点赞、评论、收藏、分享、关注，以及收藏后复看、关注后追更、看完后搜索等长期价值。完播/前几秒留存仍重要，但已不是唯一核心。
- 前段留存（约 35 分）：前 3–5 秒是否有具体物件/结果/损失与反差，能否降低 2 秒划走风险。
- 中段留人（约 25 分）：悬念与情绪冲突是否兑现；一事一议；字数贴合目标时长。
- 高价值互动（约 25 分）：是否值得评论接话、收藏以后用、分享；避免空泛「你们觉得呢」。
- 长期价值与风险（约 15 分）：可复看干货、系列追更理由；空洞鸡汤、恐吓、硬广倾向「不喜欢」扣分。`;

const SCORE_RUBRIC_XHS = `## 小红书侧评审口径（搜索 + 深度种草信号；CES 社区公式仅作互动结构参考，非官方权重）
- 搜索意图匹配（约 30 分）：标题与前 50 字是否含用户会搜的具体痛点/场景/做法（搜索相关性看内容与词是否匹配，不堆无关热词）。
- 深度阅读（约 25 分）：信息密度、结构清楚、能读/看完，不注水。
- 可收藏价值（约 20 分）：步骤、清单、对比、可照做细节（对应收藏/截图/保存类深度互动）。
- 深度评论与分享（约 15 分）：有具体问题或立场，能引发 15 字以上讨论，而非纯寒暄。
- 追更与真实感（约 10 分）：系列/续集理由；模板腔、空泛种草扣分。`;

const SCORE_RUBRIC_BLEND = `## 平台未明确时（unknown）
抖音与小红书两条口径各打一半倾向分，取综合爆款概率。`;

export function resolveScoreRubric(platform) {
  const p = String(platform || "").toLowerCase();
  if (p === "douyin" || p === "抖音") return SCORE_RUBRIC_DOUYIN;
  if (p === "xhs" || p === "xiaohongshu" || p === "小红书") return SCORE_RUBRIC_XHS;
  return SCORE_RUBRIC_BLEND;
}

function formatScriptBlock(s) {
  const lines = [
    `文案 ${s.index}`,
    `字幕文案：${s.subtitleScript || ""}`,
    `反差钩子：${s.hook || ""}`,
    `悬念落点：${s.suspenseAt || ""}`,
    `情绪冲突：${s.emotionalConflictAt || ""}`,
    `结尾引导评论：${s.commentCta || ""}`,
    `抖音标题：${s.douyinTitle || ""}`,
    `抖音描述：${s.douyinDescription || ""}`,
    `抖音话题：${s.douyinTopics || ""}`,
  ];
  return lines.join("\n");
}

const SCORE_TASK_TEMPLATE = `你是独立的短视频「爆款概率」评审 Agent，只打分与写理由，不改写文案。

## 说明
- 分数 0–100 整数，表示：若按当下平台机制发布，成为圈层内爆款/高推荐的**相对概率**（不是播放量预测）。
- 你没有真实播放数据；只根据文本推断能否触发平台公开强调的行为信号。
- reason 用 1–2 句中文，必须点明扣分/加分的维度（如：前 3 秒、中段留人、收藏动机、评论开口、搜索词等）。
- 评分只看文本信号；同一文案应给出接近的分数，不要因措辞风格偏好或文案序号大幅波动。
- 不要编造官方未公布的精确权重百分比。

## 上下文
- 平台：{{平台}}
- 赛道：{{赛道}}
- 目标时长：{{时长}} 秒

{{评分口径}}

## 待评文案
{{文案列表}}

## 输出要求（严格遵守）
仅输出一个 JSON 对象，不要 markdown 代码围栏，不要其他文字：
{"scripts":[{"index":1,"score":0,"reason":""},{"index":2,"score":0,"reason":""},{"index":3,"score":0,"reason":""},{"index":4,"score":0,"reason":""},{"index":5,"score":0,"reason":""}]}

必须为每条文案都给出 index、score、reason。`;

export function buildViralScorePrompt({ platform, niche, durationSec, scripts }) {
  const list = (scripts || []).map((s) => formatScriptBlock(s)).join("\n\n---\n\n");
  const rubric = resolveScoreRubric(platform);
  return fillPrompt(SCORE_TASK_TEMPLATE, {
    平台: platform || "unknown",
    赛道: niche || "",
    时长: String(durationSec ?? ""),
    评分口径: rubric,
    文案列表: list,
  });
}

const OPTIMIZE_RULES = `## 优化原则（必须遵守）
- 这是**针对性优化**：对照上次评分与扣分原因，补强薄弱环节，目标使其爆款概率达到或超过合格线。
- **禁止**无关的换题、换结构重写一篇；保留原选题与核心论点，只改不过线的钩子、中段留人、评论/收藏动机、搜索词等。
- 若上次原因点明「前 3 秒」「悬念」「评论引导」「收藏点」「搜索词」等，必须在优化稿中显式加强对应位置。
- **只增不减**：保留原文已经有效的具体物件、结果、反差和关键信息点，不要为了改而改，更不要删掉原有优势。
- **长度控制**：目标时长约 {{时长}} 秒，不要靠注水拉长；在相近篇幅内提高信息密度和信号强度。
- 输出前自查：前 3–5 秒是否更抓人；中段悬念是否兑现；评论/收藏/搜索动机是否更具体；是否丢掉了原有优势。
- 优化稿会按下面的评审口径重新打分，改写时必须对齐：
{{评分口径}}
- 平台：{{平台}} · 赛道：{{赛道}} · 时长约 {{时长}} 秒 · 合格线：{{合格线}} 分`;

const REGEN_TEMPLATE = `你是同赛道短视频文案优化助手。用户对「文案 {{序号}}」的爆款评审**未达标**，请只输出优化后的这一条。

${OPTIMIZE_RULES}

## 待优化原文
{{原文块}}

## 上次评审（优化依据）
分数：{{上次分}}（未达 {{合格线}}）· 原因：{{上次原因}}

## 输出格式（只输出下面一块，不要拆解、不要其他文案序号）
## 文案 {{序号}}
字幕文案：…
反差钩子：…
悬念落点：…
情绪冲突：…
结尾引导评论：…
抖音标题：…
抖音描述：…
抖音话题：…`;

const BATCH_OPT_TEMPLATE = `你是同赛道短视频文案优化助手。以下 {{条数}} 条文案的爆款评审**未达合格线**，请逐条做**针对性优化**（不是随便重写）。

${OPTIMIZE_RULES}

## 待优化列表（按序号，勿漏条）
{{条目列表}}

## 输出要求
- 只为下列序号各输出一块「## 文案 N」，N 必须为：{{序号列表}}
- 不要输出拆解、不要输出未在列表中的文案序号
- 每条字段名与格式与插件解析一致

## 输出格式示例
## 文案 2
字幕文案：…
反差钩子：…
悬念落点：…
情绪冲突：…
结尾引导评论：…
抖音标题：…
抖音描述：…
抖音话题：…`;

export function buildRegenerateScriptPrompt({
  platform,
  niche,
  durationSec,
  script,
  previousScore,
  previousReason,
  minViralScore,
}) {
  const line = String(minViralScore ?? 60);
  return fillPrompt(REGEN_TEMPLATE, {
    平台: platform || "unknown",
    赛道: niche || "",
    时长: String(durationSec ?? ""),
    合格线: line,
    评分口径: resolveScoreRubric(platform),
    序号: String(script?.index ?? ""),
    原文块: formatScriptBlock(script || { index: 0 }),
    上次分: String(previousScore ?? ""),
    上次原因: String(previousReason || "").trim() || "（无具体原因，请按评审口径补强钩子、留人、互动动机）",
  });
}

function formatOptimizeEntry(script, previousScore, previousReason, minViralScore) {
  const line = String(minViralScore ?? 60);
  return `### 文案 ${script.index}
上次分数：${previousScore ?? "—"}（合格线 ${line}）
扣分原因：${String(previousReason || "").trim() || "（无，请按平台口径补强）"}
${formatScriptBlock(script)}`;
}

export function buildBatchOptimizeScriptsPrompt({
  platform,
  niche,
  durationSec,
  items,
  minViralScore,
}) {
  const list = (items || []).filter((x) => x?.script?.index);
  const indices = list.map((x) => x.script.index).sort((a, b) => a - b);
  const entries = list
    .map((x) =>
      formatOptimizeEntry(
        x.script,
        x.previousScore,
        x.previousReason,
        minViralScore
      )
    )
    .join("\n\n---\n\n");
  const line = String(minViralScore ?? 60);
  return fillPrompt(BATCH_OPT_TEMPLATE, {
    平台: platform || "unknown",
    赛道: niche || "",
    时长: String(durationSec ?? ""),
    合格线: line,
    评分口径: resolveScoreRubric(platform),
    条数: String(indices.length),
    条目列表: entries,
    序号列表: indices.join("、"),
  });
}

export { formatScriptBlock };