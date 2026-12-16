import {
  applyFacelessNiche,
  applySpokenNiche,
  fillPrompt,
  injectCreatorSupplement,
  injectUserShootBlock,
} from "./prompt.js";
import { EMPTY_NICHE_PRACTICE } from "./niche-research.js";
import { spokenLengthPhrase } from "./spoken-length.js";
import {
  extractOptimizeNoteChecks,
  formatNoteMissBlock,
  formatOptimizeChecksBlock,
} from "./optimize-note.js";

const SCORE_RUBRIC_DOUYIN = `## 抖音侧评审口径（对齐 2026 年官方科普课「多目标」表述，非平台精确权重）
官方逻辑是：综合预测用户行为概率 × 行为价值权重；同时看观看时长、点赞、评论、收藏、分享、关注，以及收藏后复看、关注后追更、看完后搜索等长期价值。完播/前几秒留存仍重要，但已不是唯一核心。
- 前段留存（约 35 分）：前 3–5 秒是否有具体物件/结果/损失与反差，能否降低 2 秒划走风险。
- 中段留人（约 25 分）：悬念与情绪冲突是否兑现；一事一议；字数贴合目标时长。
- 高价值互动（约 25 分）：是否值得评论接话、收藏以后用、分享；避免空泛「你们觉得呢」。描述里点名转给谁，比「觉得有用就转发」加分。结尾有材料里真有的取舍，比空问加分。
- 长期价值与风险（约 15 分）：可复看干货、系列追更理由；空洞鸡汤、恐吓、硬广倾向「不喜欢」扣分。`;

const SCORE_RUBRIC_XHS = `## 小红书侧评审口径（搜索 + 深度种草信号；CES 社区公式仅作互动结构参考，非官方权重）
- 搜索意图匹配（约 30 分）：标题与前 50 字是否含用户会搜的具体痛点/场景/做法（搜索相关性看内容与词是否匹配，不堆无关热词）。
- 深度阅读（约 25 分）：信息密度、结构清楚、能读/看完，不注水。平铺好评标题（「效果特别好」）往下扣。反向标题只要口播把理由讲完，可以加分；标题吓一跳、正文对不上，往下扣。
- 可收藏价值（约 20 分）：步骤、清单、对比、可照做细节（对应收藏/截图/保存类深度互动）。
- 深度评论与分享（约 15 分）：有具体问题或立场，能引发 15 字以上讨论，而非纯寒暄。描述里要点名转给谁。结尾问材料里真有的取舍。空泛「你们觉得呢」、编出来的吵架，往下扣。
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
    `封面主文案：${s.coverHeadline || ""}`,
    `封面副文案：${s.coverSubline || ""}`,
    `生图提示词：${s.coverPrompt || ""}`,
    `横版生图提示词：${s.coverPromptWide || ""}`,
  ];
  return lines.join("\n");
}

const SCORE_TASK_TEMPLATE = `你是独立的短视频「爆款概率」评审 Agent，只打分与写理由，不改写文案。

## 说明
- 分数 0–100 整数，表示：若按当下平台机制发布，成为圈层内爆款/高推荐的**相对概率**（不是播放量预测）。
- 你没有真实播放数据；只根据文本推断能否触发平台公开强调的行为信号。
- reason 用 1–2 句中文，必须点明扣分/加分的维度（如：前 3 秒、中段留人、收藏动机、评论开口、搜索词等）。
- 评分只看口播、标题、描述和话题的文本信号；封面主文案、封面副文案、竖版和横版生图提示词是发布配套，不计入本次爆款概率。
- 同一条文案如果重复评，分数应接近。同批几条质量差一截时，分数必须拉开，不要都写成 70 到 80。
- 不要编造官方未公布的精确权重百分比。

## 分数锚点（先问能不能念，再谈爆款）
80 分以上很少：这句是人会说的话，开头有具体反差，中段有新信息，结尾有人想接，而且和同批其他条不是同一句。
- 60 到 79：能直接拍，但有一处明显弱。
- 40 到 59：听得懂，但是模板腔，或钩子像拍摄说明。
- 39 及以下：不能念、同批只换一个物件、或把评审词写进了口播。
- 字幕、钩子、标题里出现「前3秒、视觉钩子、特写、先给、结果前置、动态悬念」，是扣分，不是加分。这种稿不要超过 45，也不要因为对上了上面的口径就给高分。
- 同批句式相同、只换了一个物件，每条都不要超过 45。
- reason 用观众能看懂的话，点明这句哪里不能念、哪里和另一条重复。不要写「视觉钩子」「结果前置」「动态悬念」。

## 上下文
- 平台：{{平台}}
- 赛道：{{赛道}}
- 目标时长：{{时长}} 秒
- 字幕字数：口播每秒 4～5 个汉字（只数汉字和数字）。字幕文案应有 {{口播字数}}。不到下限的八成，中段留人按没贴合时长扣，不要因为读起来顺就给高分。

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
    口播字数: spokenLengthPhrase(durationSec),
    评分口径: rubric,
    文案列表: list,
  });
}

const OPTIMIZE_RULES = `## 优化原则（必须遵守）
- 这是**针对性优化**：对照上次评分与扣分原因，补强薄弱环节，目标使其爆款概率达到或超过合格线。
- **禁止**无关的换题、换结构重写一篇；保留原选题与核心论点，只改不过线的钩子、中段留人、评论/收藏动机、搜索词等。用户这次写明要换的主题不算无关换题，必须整条重写，不要把新词嵌进旧故事。
- 已经达到合格线、用户仍要点重新生成时：同样保留选题，把钩子、标题和结尾写得更具体，目标超过当前分数，不要原样交回。用户这次要求换主题时，按新主题重写，不要原样交回。
- 若下文有「用户这次的优化要求」，以那段为准。用户要换的主题整条重写；用户否定的说法不能再出现；用户标成「只是例子、不是非要用」的，不要照抄进成稿；标题被点名要带的字必须出现在抖音标题和封面主文案里。这不算乱换题。
- 若上次原因点明「前 3 秒」「悬念」「评论引导」「收藏点」「搜索词」等，必须在优化稿中显式加强对应位置。
- **只增不减**：保留原文已经有效的具体物件、结果、反差和关键信息点，不要为了改而改，更不要删掉原有优势。用户这次要求换掉的主题、例子和说法不在此列。拍摄说明和评审词不算优势，必须改掉。
- 字幕文案和反差钩子必须是能直接念的人话。禁止把「先给、特写、镜头、前3秒、视觉钩子、结果前置、动态悬念」写进字幕、钩子、标题或描述。加强薄弱点时，写成观众听得懂的一句，不要写拍摄说明书。不要把用户的改法说明、吐槽和举例原句写进去。
- 抖音标题先给情绪，再接原文里已有的物件或结果。从这些句式里挑一种：敢不敢、我才意识到、答应我、想想都可怕、谁懂啊、逼自己、后悔没早点、我是不是很，或反向句（劝你别、先别）。原文已是反向句就保留，口播里要把这个反向讲完，不要改回「效果特别好」。一次改多条时不要同一种。不要写成内容摘要，也不要只堆绝了、yyds。原文没有的粉丝、收入、体重不要编。用户点名标题必须带的字优先于这些句式。
- 抖音描述里留一句点名转给谁的转发理由，来自这条口播里的具体事。不要写「觉得有用就转发」。
- 结尾引导评论问材料里真有的取舍。不要问「你们觉得呢」，不要编架引战。
- 一次改多条时，每条换一个开口和冲突，禁止收成同一个句式、只换一个物件。
- **长度**：字幕文案要落在 {{口播字数}}（只数汉字和数字，大约每秒 4 到 5 个字）。短于下限时，用新的场景、步骤和对比补进区间，这不算注水。已经在区间里就不要再拉长，也不要用空话凑字数。
- 输出前自查：前 3–5 秒是否更抓人；中段悬念是否兑现；评论/收藏/搜索动机是否更具体；是否丢掉了原有优势。
- 封面字段必须跟着新口播重写。封面主文案 8 到 16 个字，三选一：数字加痛点、利益加结果、场景加人群。写成用户三秒能对上自己的一句，不要写品类名，不要写提升自己、改变人生。副文案写「无」。竖版生图提示词和横版生图提示词都用「我」写，各 4 行：画幅、我的表情和手势、引号里的原文字、不要的东西。排除行写上不要磨皮、不要棚拍、不要广告感。横版固定 16:9，人在一侧、字在另一侧。不要写背景，不要换背景。不要编年龄、性别、发型、衣服，不要写成另一位男人或女人。不要写像素、安全区、标题分工和拍摄坑。
- 优化稿会按下面的评审口径重新打分，改写时必须对齐：
{{评分口径}}
- 平台：{{平台}} · 赛道：{{赛道}} · 时长约 {{时长}} 秒 · 合格线：{{合格线}} 分`;

function meetsMinScore(previousScore, minViralScore) {
  const line = Number(minViralScore ?? 60);
  const score = Number(previousScore);
  return Number.isFinite(line) && Number.isFinite(score) && score >= line;
}

function regenTaskLine(index, previousScore, minViralScore) {
  const n = String(index ?? "");
  if (meetsMinScore(previousScore, minViralScore)) {
    return `「文案 ${n}」已经达到合格线，用户仍要再出一版。保留选题，写出比当前分数更高的稿，`;
  }
  return `用户对「文案 ${n}」的爆款评审**未达标**，`;
}

function scoreParen(previousScore, minViralScore) {
  const line = String(minViralScore ?? 60);
  if (meetsMinScore(previousScore, minViralScore)) {
    return `已达合格线 ${line}，请超过当前分数`;
  }
  return `未达 ${line}`;
}

const REGEN_TEMPLATE = `你是同赛道短视频文案优化助手。{{任务说明}}请只输出优化后的这一条。

${OPTIMIZE_RULES}

## 待优化原文
{{原文块}}

## 上次评审（优化依据）
分数：{{上次分}}（{{分数对照}}）· 原因：{{上次原因}}

## 输出格式（只输出下面一块，不要拆解、不要其他文案序号）
## 文案 {{序号}}
字幕文案：…
反差钩子：…
悬念落点：…
情绪冲突：…
结尾引导评论：…
抖音标题：…
抖音描述：…
抖音话题：…
封面主文案：…
封面副文案：无
生图提示词：
一张9:16竖版抖音封面。

这里写我怎么出镜：半身位置、表情、手势。不要换背景。

只写「封面主文案」。

不要水印，不要别的文字。

横版生图提示词：
一张16:9横版封面，使用我的照片，保持我的脸。

这里写我在画面左侧或右侧，以及表情和手势。不要换背景。

只写「封面主文案」。

不要水印，不要别的文字。`;

function batchOpening(count, items, minViralScore) {
  const n = String(count);
  const anyPass = (items || []).some((x) => meetsMinScore(x.previousScore, minViralScore));
  if (!anyPass) {
    return `以下 ${n} 条文案的爆款评审**未达合格线**，请逐条做**针对性优化**（不是随便重写）。`;
  }
  return `以下 ${n} 条文案需要重新生成。未达标的对照扣分原因补强；已达标的保留选题，写出比当前分数更高的一版。不要随便换题。`;
}

const BATCH_OPT_TEMPLATE = `你是同赛道短视频文案优化助手。{{开场}}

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
抖音话题：…
封面主文案：…
封面副文案：无
生图提示词：
一张9:16竖版抖音封面。

这里写我怎么出镜：半身位置、表情、手势。不要换背景。

只写「封面主文案」。

不要水印，不要别的文字。

横版生图提示词：
一张16:9横版封面，使用我的照片，保持我的脸。

这里写我在画面左侧或右侧，以及表情和手势。不要换背景。

只写「封面主文案」。

不要水印，不要别的文字。`;

function withNichePractice(text, nichePractice) {
  const block = String(nichePractice || "").trim();
  if (!block || block === EMPTY_NICHE_PRACTICE) return text;
  const section = `## 赛道热门做法（标题、字幕和口播对齐这些）\n${block}\n\n`;
  const idx = text.indexOf("## 待优化");
  if (idx !== -1) return `${text.slice(0, idx)}${section}${text.slice(idx)}`;
  return `${section}${text}`;
}

/** 优化按钮旁用户写的这次修改方向。空则不插入，优化仍只按扣分原因。 */
export function formatOptimizeNoteBlock(note) {
  const text = String(note || "").trim();
  if (!text) return "";
  const checks = formatOptimizeChecksBlock(extractOptimizeNoteChecks(text));
  return `## 用户这次的优化要求（硬约束，压过「不换题」和「只增不减」）
下面是改法，不是要念进字幕的句子。不要把用户的解释、吐槽、举例原句抄进字幕、标题、描述或封面。

先拆开再写：
- 要改成什么：用户说「希望这条是…」「主要讲…」「改成…」时，整条按这个主题重写。原文的旧故事、旧冲突不要留着再塞几个新词。这不算乱换题。
- 只是例子：用户说「可以以…为钩子」「或者什么的」「我就是给个例子」「不是非要用」时，那个例子可以用，也可以换成更贴主题的钩子。不要写成已经发生的事实，也不要照抄例子里的说法。
- 明确不要的：用户说「这不对」「不要」「别写」时，被否定的那句不能再出现，也不能换成同一种说法。刚发布的东西，不能写成「出来那阵」「出来那会儿」。
- 标题用字：用户点名标题要带的字，必须出现在抖音标题和封面主文案里，不能只写在正文里。

例如用户写「可以拿某个新模型当钩子，出来那阵这说法不对，标题要带上 AI，主要讲女性成长和 AI」：整条改成女性成长和 AI，标题和封面主文案里要有 AI；那个模型只是可选钩子，不能写成「出来那阵」，也不能把原来的职场故事留着只插入这几个词。

用户没点名的部分，才按扣分原因补强。每个字段都按新要求写完整，不要留空，以免空字段被原稿补回去。
${checks ? `${checks}\n` : ""}${text}`;
}

function withOptimizeNote(text, note) {
  const block = formatOptimizeNoteBlock(note);
  if (!block) return text;
  const section = `${block}\n\n`;
  let out = String(text || "");
  const sourceAt = out.indexOf("## 待优化");
  if (sourceAt !== -1) out = `${out.slice(0, sourceAt)}${section}${out.slice(sourceAt)}`;
  else out = `${section}${out}`;
  const formatAt = out.indexOf("## 输出格式");
  if (formatAt !== -1) out = `${out.slice(0, formatAt)}${section}${out.slice(formatAt)}`;
  return out;
}

export function firstSpokenLine(script) {
  return (
    String(script?.subtitleScript || script?.hook || "")
      .split(/\n/)
      .map((line) => line.trim())
      .find(Boolean)
      ?.slice(0, 40) || ""
  );
}

/** 第 1 轮只补扣分；还不过线就换讲法。返回空字符串表示沿用原优化规则。 */
export function optimizeAngleBlock(round, avoidOpening = "") {
  const n = Number(round) || 1;
  if (n <= 1) return "";
  const avoid = String(avoidOpening || "").trim();
  const avoidLine = avoid ? `\n- 不要再沿用这个开头：「${avoid}」` : "";
  if (n === 2) {
    return `## 这一轮的改法（换开口，不是换题）
上一轮没过合格线。这一轮必须换第一句的讲法，不要把上一稿再润色一遍。换句式优先于「只增不减」，事实和用户写明的要求仍然不能改。
- 从具体结果、天数或反差起句，第一句就让人知道这条能得到什么。
- 选题、物件和用户写明的事实不能换。句式必须和上一稿不一样。用户要求换成的新主题不能改回原文旧题，被否定的说法不能写回来，标题被点名要带的字必须留在标题和封面主文案里。
- 扣分原因仍要改掉，写成能念的人话，不要写评审词。${avoidLine}`;
  }
  return `## 这一轮的改法（换标题和收束，不是换题）
前两轮都没过线。这一轮不要再改第一句的路子，改标题、中段和结尾。换收束优先于「只增不减」，事实和用户写明的要求仍然不能改。
- 标题先用一种情绪句式（敢不敢、谁懂啊、后悔没早点、我才意识到等），或改成反向句（劝你别、先别），再落到观众会搜的具体结果。反向必须在口播里讲完。话题跟标题用同一个词。用户点名标题必须带的字优先于这些句式。
- 中段收成一个能照做或值得收藏的结果。描述里点名转给谁。结尾问材料里真有的取舍，不要问「你们觉得呢」。
- 选题和用户写明的事实不能换。用户要求换成的新主题不能改回原文旧题，被否定的说法不能写回来，标题被点名要带的字必须留在标题和封面主文案里。${avoidLine}`;
}

export function optimizeAngleLabel(round) {
  const n = Number(round) || 1;
  if (n <= 1) return "按扣分原因重写";
  if (n === 2) return "换开口再写";
  return "换标题和收束再写";
}

function withOptimizeAngle(text, round, avoidOpening) {
  const block = optimizeAngleBlock(round, avoidOpening);
  if (!block) return text;
  const section = `${block}\n\n`;
  const out = String(text || "");
  const sourceAt = out.indexOf("## 待优化");
  if (sourceAt !== -1) return `${out.slice(0, sourceAt)}${section}${out.slice(sourceAt)}`;
  return `${section}${out}`;
}

export function buildRegenerateScriptPrompt({
  platform,
  niche,
  durationSec,
  script,
  previousScore,
  previousReason,
  minViralScore,
  promptOverride,
  nichePractice,
  optimizeNote,
  noteMisses,
  angleRound = 1,
  settings,
}) {
  const line = String(minViralScore ?? 60);
  const avoidOpening = Number(angleRound) > 1 ? firstSpokenLine(script) : "";
  const prompt = injectUserShootBlock(
    injectCreatorSupplement(
    withOptimizeAngle(
    withOptimizeNote(
    withNichePractice(
      applySpokenNiche(applyFacelessNiche(
      fillPrompt(REGEN_TEMPLATE, {
        平台: platform || "unknown",
        赛道: niche || "",
        时长: String(durationSec ?? ""),
        口播字数: spokenLengthPhrase(durationSec),
        合格线: line,
        评分口径: resolveScoreRubric(platform),
        序号: String(script?.index ?? ""),
        任务说明: regenTaskLine(script?.index, previousScore, minViralScore),
        原文块: formatScriptBlock(script || { index: 0 }),
        上次分: String(previousScore ?? ""),
        分数对照: scoreParen(previousScore, minViralScore),
        上次原因: String(previousReason || "").trim() || "（无具体原因，请按评审口径补强钩子、留人、互动动机）",
      }),
      niche
      ), niche),
      nichePractice
    ),
    optimizeNote
    ),
    angleRound,
    avoidOpening
    ),
    settings
    ),
    promptOverride
  );
  const miss = formatNoteMissBlock(noteMisses);
  if (!miss) return prompt;
  const at = prompt.lastIndexOf("## 输出格式");
  if (at === -1) return `${prompt}\n\n${miss}`;
  return `${prompt.slice(0, at)}${miss}\n\n${prompt.slice(at)}`;
}

function formatOptimizeEntry(script, previousScore, previousReason, minViralScore, angleRound, noteMisses) {
  const line = String(minViralScore ?? 60);
  const avoid =
    Number(angleRound) > 1 ? firstSpokenLine(script) : "";
  const avoidLine = avoid ? `\n这一轮不要沿用开头：「${avoid}」` : "";
  const scoreNote = meetsMinScore(previousScore, minViralScore)
    ? `已达合格线 ${line}，请超过当前分数`
    : `合格线 ${line}`;
  const miss = formatNoteMissBlock(noteMisses);
  return `### 文案 ${script.index}
上次分数：${previousScore ?? "—"}（${scoreNote}）
扣分原因：${String(previousReason || "").trim() || "（无，请按平台口径补强）"}${avoidLine}
${miss ? `${miss}\n` : ""}${formatScriptBlock(script)}`;
}

export function buildBatchOptimizeScriptsPrompt({
  platform,
  niche,
  durationSec,
  items,
  minViralScore,
  promptOverride,
  nichePractice,
  optimizeNote,
  angleRound = 1,
  settings,
}) {
  const list = (items || []).filter((x) => x?.script?.index);
  const indices = list.map((x) => x.script.index).sort((a, b) => a - b);
  const entries = list
    .map((x) =>
      formatOptimizeEntry(
        x.script,
        x.previousScore,
        x.previousReason,
        minViralScore,
        angleRound,
        x.noteMisses
      )
    )
    .join("\n\n---\n\n");
  const line = String(minViralScore ?? 60);
  return injectUserShootBlock(
    injectCreatorSupplement(
    withOptimizeAngle(
    withOptimizeNote(
    withNichePractice(
      applySpokenNiche(applyFacelessNiche(
      fillPrompt(BATCH_OPT_TEMPLATE, {
        平台: platform || "unknown",
        赛道: niche || "",
        时长: String(durationSec ?? ""),
        口播字数: spokenLengthPhrase(durationSec),
        合格线: line,
        评分口径: resolveScoreRubric(platform),
        条数: String(indices.length),
        开场: batchOpening(indices.length, list, minViralScore),
        条目列表: entries,
        序号列表: indices.join("、"),
      }),
      niche
      ), niche),
      nichePractice
    ),
    optimizeNote
    ),
    angleRound
    ),
    settings
    ),
    promptOverride
  );
}

export { formatScriptBlock };