import { BUILTIN_PROMPT } from "./builtin-prompt.js";
import { formatCommentTreeForPrompt } from "./comments.js";
import { EMPTY_NICHE_PRACTICE } from "./niche-research.js";
import { spokenLengthBlock } from "./spoken-length.js";
import {
  extractOptimizeNoteChecks,
  formatOptimizeChecksBlock,
} from "./optimize-note.js";

export const PROMPT_MODE_APPEND = "append";
export const PROMPT_MODE_REPLACE = "replace";

/** 完全使用自己的 Prompt 时，要按这些占位符写完，生成时换成真实内容。 */
export const CUSTOM_PROMPT_VARIABLES = [
  "赛道",
  "时长",
  "原文标题",
  "原文简介",
  "字幕文案",
  "热评",
  "平台",
  "经验库摘要",
  "赛道热门做法",
];

export function resolvePromptMode(settings = {}) {
  const mode = settings?.promptMode;
  if (mode === PROMPT_MODE_REPLACE) return PROMPT_MODE_REPLACE;
  if (mode === PROMPT_MODE_APPEND) return PROMPT_MODE_APPEND;
  if (settings?.useBuiltinPrompt === false) return PROMPT_MODE_REPLACE;
  return PROMPT_MODE_APPEND;
}

export function resolvePromptTemplate(settings = {}) {
  const custom = String(settings?.customPrompt || "").trim();
  if (resolvePromptMode(settings) === PROMPT_MODE_REPLACE) return custom || BUILTIN_PROMPT;
  return BUILTIN_PROMPT;
}

const SKIP_SPLICED_VALUES = new Set(["", "暂无沉淀经验", "暂无实测", "暂无改进建议", EMPTY_NICHE_PRACTICE]);

function templateHasVariable(template, key) {
  return new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`).test(String(template || ""));
}

/**
 * 自己的 Prompt 里没写到的变量，按设置页那份名字补到文末。
 * 赛道热门做法、我的实测、改进建议另有专门段落，这里不重复拼。
 */
export function spliceMissingPromptVariables(template, filled, vars) {
  const skip = new Set(["赛道热门做法", "我的实测", "改进建议"]);
  const lines = [];
  for (const key of CUSTOM_PROMPT_VARIABLES) {
    if (skip.has(key) || templateHasVariable(template, key)) continue;
    const value = String(vars?.[key] ?? "").trim();
    if (SKIP_SPLICED_VALUES.has(value)) continue;
    lines.push(`${key}：${value}`);
  }
  if (!lines.length) return filled;
  return `${filled}\n\n## 按变量拼入\n${lines.join("\n")}`;
}

export function formatCreatorSupplement(text) {
  const tweak = String(text || "").trim();
  if (!tweak || tweak === String(BUILTIN_PROMPT || "").trim()) return "";
  return `## 创作者补充要求（和内置规则一起生效）
下面是创作者长期要遵守的要求。标题、字幕文案、描述、钩子和封面都要体现。输出格式、字段名、五条文案和封面提示词照旧保留。
${tweak}`;
}

export function injectCreatorSupplement(template, settings) {
  if (resolvePromptMode(settings) !== PROMPT_MODE_APPEND) return String(template || "");
  const block = formatCreatorSupplement(settings?.customPrompt);
  if (!block) return String(template || "");
  const text = String(template || "");
  const markers = ["## 本次实际拍摄", "## 输出格式", "## 爆款拆解", "## 待优化"];
  for (const marker of markers) {
    const idx = text.indexOf(marker);
    if (idx !== -1) return `${text.slice(0, idx)}${block}\n\n${text.slice(idx)}`;
  }
  return `${text}\n\n${block}`;
}

export function fillPrompt(template, vars) {
  return template.replace(/\{\{([^}]+)\}\}/g, (m, key) => {
    const k = key.trim();
    return Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k] ?? "") : m;
  });
}

/** 赛道写明不露脸时，成片里没有出镜的人。 */
export function isFacelessNiche(niche) {
  return /不露脸|不出镜|无露脸|不拍脸|不要露脸|无人出镜/.test(String(niche || ""));
}

const FACELESS_PREAMBLE = `## 赛道画面（优先于后文）
当前赛道是不露脸：要拍的成片里没有出镜的人。
- 「案例事实」可以写对标原片里的人。从「可复用经验」起，五条字幕文案、钩子、标题、描述、评论引导和封面都不要写人。
- 这些成片文案里禁止「有人」「一个人」「他」「她」「男生」「女生」「博主」「我」在做某事。对标里的人物全部拿掉，只迁移钩子和步骤。主语只能是饮品、原料、步骤和成品。可以用「你」称呼观众。
- 后文关于出镜、表情、手势、照片和脸的要求，这次作废。封面只拍成品、原料和制作过程，不要脸，不要人。

`;

const FACELESS_COVER = `## 封面（不露脸：画面里没有人，写成能直接贴进即梦、可灵、豆包的生图提示词）
用户会把提示词原样粘贴去出图。每条要给两段，分开写，不要并进同一段。竖版按当前平台 {{平台}}：抖音 9:16，小红书 3:4，平台不明 9:16。横版一律 16:9，给横屏封面、B 站和转发卡片用。

封面主文案按上一节写，8 到 16 个字，三选一：数字加痛点、利益加结果、场景加人群。饮品也要写成具体的一句，例如「怕苦的人也能喝完这一杯」，不要写「气泡饮推荐」。抖音标题按上一节先给情绪，和封面主文案不要一样。封面副文案写「无」。不要用「最、第一、保证」。

这条赛道不露脸，画面里没有人。不要写「有人」，不要写我、他、她，不要人脸，不要上半身。只拍杯子、液体、原料和制作过程。手只在倒、搅、加料时露出局部，不要把人写成主体。不要写背景颜色或「干净背景」。

竖版「生图提示词」和横版「横版生图提示词」都是 4 行，行与行之间空一行。
1. 画幅：竖版写「一张9:16竖版抖音封面，画面里没有人」，小红书改成 3:4。横版写「一张16:9横版封面，画面里没有人」。
2. 拍什么：杯子、液体、原料或制作过程特写。不要脸，不要人。
3. 文字：字不要压在杯子上。主文案放进「」，用大号白色或黑色粗黑体，可加描边，大到一眼能看完。这一句可以排成一行或两行。竖版字在上方或下方，横版字在饮品对面那一侧。写「不要再写第二句」。
4. 排除：不要水印，不要播放按钮，不要点赞数字，不要别的文字，不要出现人。另写：不要磨皮，不要棚拍，不要精修摆拍，不要广告感。杯子和桌面保持家里随手拍的样子，轻微不完美可以留着。不要为了生活感去写背景。

禁止写进生图提示词：背景、像素、安全区、距顶部多少、标题和封面怎么分工、坑、配色理论。也不要出现人物。

好例子：
封面主文案：怕苦的人也能喝完这一杯
封面副文案：无
生图提示词：
一张9:16竖版抖音封面，画面里没有人。

俯拍一只玻璃杯，深色液体刚没过冰块，旁边一颗切开的橙子。不要脸，不要人。

画面上方留白，用大号白色粗黑体、亮黄描边，只写「怕苦的人也能喝完这一杯」，可以折成两行。不要再写第二句。

不要水印，不要播放按钮，不要别的文字，不要出现人。不要磨皮，不要棚拍，不要广告感。

横版生图提示词：
一张16:9横版封面，画面里没有人。

玻璃杯在画面左侧，深色液体刚没过冰块，旁边一颗切开的橙子。不要脸，不要人。

画面右侧留白，用大号白色粗黑体、亮黄描边，只写「怕苦的人也能喝完这一杯」，可以折成两行。不要再写第二句。

不要水印，不要播放按钮，不要别的文字，不要出现人。不要磨皮，不要棚拍，不要广告感。

坏例子（不要这样写）：
有人把橙子挤进杯里。或：我半身看镜头。或：一位男性讲师。

输出时不要保留「这里写」「例如」「好例子」这些提示语。五条只换饮品状态、原料和「」里的字，不要五条套同一句，也不要画出一个人。
`;

const FACELESS_SWAPS = [
  [
    "竖版生图提示词和横版生图提示词都用「我」写，各 4 行：画幅、我的表情和手势、引号里的原文字、不要的东西。排除行写上不要磨皮、不要棚拍、不要广告感。横版固定 16:9，人在一侧、字在另一侧。不要写背景，不要换背景。不要编年龄、性别、发型、衣服，不要写成另一位男人或女人。不要写像素、安全区、标题分工和拍摄坑。",
    "竖版生图提示词和横版生图提示词都写成没有人的成品或过程特写，各 4 行：画幅、饮品或步骤、引号里的原文字、不要的东西。排除行写上不要磨皮、不要棚拍、不要广告感。横版固定 16:9，饮品在一侧、字在另一侧。不要脸，不要人，不要写「有人」。不要写像素、安全区、标题分工和拍摄坑。",
  ],
  [
    "生图提示词用「我」写：画幅、表情和手势、引号里的原文字、不要的东西。排除行写上不要磨皮、不要棚拍、不要广告感。不要写背景，不要编年龄、性别、发型和衣服",
    "生图提示词写成没有人的成品或过程特写：画幅、饮品或步骤、引号里的原文字、不要的东西。排除行写上不要磨皮、不要棚拍、不要广告感。不要脸，不要人，不要写「有人」",
  ],
  [
    "这里写画幅，并写使用我的照片，保持我的脸。",
    "这里写画幅，并写画面里没有人。",
  ],
  [
    "这里写我怎么出镜：半身位置、表情、手势。不要改我的脸，不要换背景。",
    "这里写杯子、液体、原料或制作过程特写。不要脸，不要人。",
  ],
  [
    "这里写我怎么出镜：半身位置、表情、手势。不要换背景。",
    "这里写杯子、液体、原料或制作过程特写。不要脸，不要人。",
  ],
  [
    "这里写我在画面左侧或右侧，以及表情和手势。不要改我的脸，不要换背景。",
    "这里写饮品在画面左侧或右侧。不要脸，不要人。",
  ],
  [
    "这里写我在画面左侧或右侧，以及表情和手势。不要换背景。",
    "这里写饮品在画面左侧或右侧。不要脸，不要人。",
  ],
  ["使用我的照片，保持我的脸", "画面里没有人"],
  ["我怎么出镜。不要换背景。", "饮品或制作过程特写。不要脸，不要人。"],
  ["我在画面左侧或右侧。不要换背景。", "饮品在画面左侧或右侧。不要脸，不要人。"],
  ["一张对应平台画幅的封面。", "一张对应平台画幅的封面，画面里没有人。"],
];

/** 侧栏「Prompt 微调」：生成和重新生成都要落实。多数时候是改法，不是要原句抄进成片。 */
export function formatUserShootBlock(promptOverride) {
  const tweak = String(promptOverride || "").trim();
  if (!tweak) return "";
  const checks = formatOptimizeChecksBlock(extractOptimizeNoteChecks(tweak));
  return `## 本次实际拍摄（硬约束，优先于同赛道改写、标题先给情绪，也优先于「去掉一次性数字」）
下面是用户这次的微调。它经常是改法，不是要原句抄进成片的事实。不要把「我希望」「或者什么的」「我就是给个例子」「这也不对」写进五条字幕文案、钩子、标题、描述或封面。

五条都要落实，不要只留在拆解里：
- 要改成什么：用户说「希望这条是…」「主要讲…」时，五条都按这个主题写。不要留着原视频的旧故事，只插入一两个新词。
- 只是例子：用户说「可以以…为钩子」「或者什么的」「不是非要用」时，那个例子可以用，也可以换成更贴主题的钩子。不要写成已经发生很久的事实，也不要照抄例子里的说法。
- 明确不要的：用户说「这不对」的那句不能再出现。刚发布的东西不能写成「出来那阵」「出来那会儿」。
- 标题用字：用户点名标题要带的字，五条抖音标题和五条封面主文案都必须有，不能只写在正文里。这优先于「标题先给情绪」的句式。

重新生成时，原文如果漏了这些，这次补上，不算换题。输出格式、字段名、五条文案和封面提示词照旧保留。
${checks ? `${checks}\n` : ""}${tweak}`;
}

const USER_SHOOT_ANCHOR = "___USER_SHOOT_BLOCK___";
const SPOKEN_LENGTH_ANCHOR = "___SPOKEN_LENGTH_BLOCK___";

/** 把目标秒数换成口播字数，放在输出格式前面。自定义 Prompt 没写锚点时也补上。 */
export function injectSpokenLengthBlock(template, durationSec) {
  const block = spokenLengthBlock(durationSec);
  let text = String(template || "");
  if (text.includes(SPOKEN_LENGTH_ANCHOR)) {
    const replacement = block ? `${block}\n\n` : "";
    return text.replaceAll(SPOKEN_LENGTH_ANCHOR, replacement);
  }
  if (!block || text.includes("## 字幕字数（硬约束）")) return text;
  const formatAt = text.lastIndexOf("## 输出格式");
  if (formatAt !== -1) return `${text.slice(0, formatAt)}${block}\n\n${text.slice(formatAt)}`;
  return `${text}\n\n${block}`;
}

/** 插在输出模板前面。放在模板后面时，模型会按模板开写，不再读这段。 */
export function injectUserShootBlock(template, promptOverride) {
  const block = formatUserShootBlock(promptOverride);
  let text = String(template || "");
  if (text.includes(USER_SHOOT_ANCHOR)) {
    const replacement = block ? `${block}\n\n` : "";
    return text.replaceAll(USER_SHOOT_ANCHOR, replacement);
  }
  if (!block) return text;
  const markers = ["## 输出格式", "## 爆款拆解"];
  for (const marker of markers) {
    const idx = text.indexOf(marker);
    if (idx !== -1) return `${text.slice(0, idx)}${block}\n\n${text.slice(idx)}`;
  }
  return `${block}\n\n${text}`;
}

/**
 * 生活记录 vlog 才用「普通人把一天说热」的口气。
 * 饮品、教程、穿搭、职场、探店即使名字里带 vlog，也不算。
 */
export function isLifeVlogNiche(niche) {
  const s = String(niche || "").trim();
  if (!s) return false;
  if (/教程|测评|干货|带货|制作|饮品|穿搭|职场|探店|科普|知识|面试|攻略/.test(s)) return false;
  return /生活记录|记录生活|记录一天|普通人的一天|碎片日常|一日生活|跟着我过一天|日常vlog|生活vlog|vlog/i.test(
    s
  );
}

const VLOG_VOICE_BLOCK = `## 生活 vlog 的口气（只有生活记录才用）
这段只给生活记录 vlog。教程、测评、干货、带货、饮品制作、穿搭、职场不要学。五条换着用来，不要照抄原句，也不要五条都说「今天这个vlog」。

开头第一句从下面挑一种，马上落到今天真实发生的一件小事：
- 压低期待再翻：本来只是普通出门，结果没想到发生了这么多
- 对同一种累的人说话：如果你最近也很累，今天这段可能会让你松一点
- 承认自己普通：一边崩溃一边继续过；或第一次拍，还有点尴尬；或不讲大道理
- 怕以后忘了才记：今天认真记一下
- 预告后面更绝，但不剧透：本来已经很开心了，结果后面更绝

换场景时用一句过渡，下一句必须是具体的事：结果开始不对劲、我以为就这样结束了、重点来了、下一秒我笑出声、换了个地方氛围变了。不要空喊重点。

描述贴着画面里真有的感官，热气、风、灯光、街边的声音、吃下去的那一口、夕阳。画面里没有的不要写。把平凡说暖，不要滤镜腔。

结尾收在今天这件事上：先到这里、谢谢看到最后、快乐先存档下次继续、日子普通但认真过就好。不要空喊治愈人生。`;

/** 仅生活记录赛道插入 vlog 口气。其他赛道的提示词里不出现这些句子。 */
export function applyVlogVoice(prompt, niche) {
  if (!isLifeVlogNiche(niche)) return prompt;
  const out = String(prompt || "");
  if (out.includes("## 生活 vlog 的口气")) return out;
  const block = `${VLOG_VOICE_BLOCK}\n\n`;
  const markers = ["## 标题先给情绪", "## 待优化", "## 输出格式", "## 爆款拆解"];
  for (const marker of markers) {
    const idx = out.indexOf(marker);
    if (idx !== -1) return `${out.slice(0, idx)}${block}${out.slice(idx)}`;
  }
  return `${out}\n\n${VLOG_VOICE_BLOCK}`;
}

/** 带货讲品才用。饮品制作、生活 vlog、职场干货不算。 */
export function isProductPitchNiche(niche) {
  const s = String(niche || "").trim();
  if (!s) return false;
  return /带货|讲品|挂车|卖货|橱窗/.test(s);
}

const PRODUCT_PITCH_BLOCK = `## 带货讲品的框架（只有卖货才用）
这段只给带货讲品。生活 vlog、教程、测评、干货不要学。带货不用写一篇完整文案，一条片子按这个框架讲完。

少去圈人群。不要用「如果你跟我一样，秋冬天懒得擦身体乳」这种开头把人圈进来。封面也不要用场景加人群。封面写这一个卖点，或者没买之前损失的那笔钱。

一个产品可以有 3 到 5 个卖点，一条只讲一个。五条可以各挑一个不同的卖点，但每一条里面只放大一个。卖点必须来自材料里这个东西的具体设计或用起来的手感，例如多一个口、擦得又快又薄又均匀、摸上去很软。没有的功效、价格、销量不要编。

每一条口播按这个顺序讲，不要写成清单：
- 先抛这一个卖点
- 再讲为什么买它、用下来的感受
- 把这个优点再放大一次
- 从这个优点长出一个额外的价值，不要另起一个卖点
- 最后讲没买它之前损失掉的钱，和因此扔掉、重新买的东西

标题仍然可以带情绪，但要落在这一个卖点或这笔损失上，不要改回圈人群。`;

/** 仅带货讲品赛道插入卖货框架。其他赛道的提示词里不出现这些句子。 */
export function applyProductPitchVoice(prompt, niche) {
  if (!isProductPitchNiche(niche)) return prompt;
  const out = String(prompt || "");
  if (out.includes("## 带货讲品的框架")) return out;
  const block = `${PRODUCT_PITCH_BLOCK}\n\n`;
  const markers = ["## 标题先给情绪", "## 待优化", "## 输出格式", "## 爆款拆解"];
  for (const marker of markers) {
    const idx = out.indexOf(marker);
    if (idx !== -1) return `${out.slice(0, idx)}${block}${out.slice(idx)}`;
  }
  return `${out}\n\n${PRODUCT_PITCH_BLOCK}`;
}

export function applySpokenNiche(prompt, niche) {
  return applyProductPitchVoice(applyVlogVoice(prompt, niche), niche);
}

/** 不露脸赛道：拿掉「我出镜」规则，成片文案和封面都不写人。 */
export function applyFacelessNiche(prompt, niche) {
  if (!isFacelessNiche(niche)) return prompt;
  let out = String(prompt || "");
  if (out.includes("## 封面（写成能直接贴进即梦、可灵、豆包的生图提示词）")) {
    out = out.replace(
      /## 封面（写成能直接贴进即梦、可灵、豆包的生图提示词）[\s\S]*?(?=\n## 输出格式)/,
      FACELESS_COVER
    );
  }
  for (const [from, to] of FACELESS_SWAPS) {
    if (out.includes(from)) out = out.replaceAll(from, to);
  }
  if (!out.startsWith("## 赛道画面")) out = `${FACELESS_PREAMBLE}${out}`;
  return out;
}

export function buildGenerationPrompt({
  settings,
  page,
  niche,
  durationSec,
  playbookSummary,
  measuredSummary = "暂无实测",
  adviceSummary = "暂无改进建议",
  nichePractice = "",
  promptOverride,
}) {
  const template = applySpokenNiche(applyFacelessNiche(resolvePromptTemplate(settings), niche), niche);
  const comments = Array.isArray(page.hotComments)
    ? formatCommentTreeForPrompt(page.hotComments)
    : String(page.hotComments || "");
  const measured = measuredSummary || "暂无实测";
  const advice = adviceSummary || "暂无改进建议";
  const practice = String(nichePractice || "").trim() || EMPTY_NICHE_PRACTICE;
  const vars = {
    赛道: niche,
    时长: String(durationSec),
    原文标题: page.title || "",
    原文简介: page.description || "",
    字幕文案: page.scriptText || "",
    热评: comments,
    平台: page.platform || "unknown",
    经验库摘要: playbookSummary || "暂无沉淀经验",
    我的实测: measured,
    改进建议: advice,
    赛道热门做法: practice,
  };
  const filled = spliceMissingPromptVariables(template, fillPrompt(template, vars), vars);
  const extras = [];
  if (!templateHasVariable(template, "赛道热门做法") && practice !== EMPTY_NICHE_PRACTICE) {
    extras.push(`## 赛道热门做法（写标题、字幕和口播时优先对齐）\n${practice}`);
  }
  if (!templateHasVariable(template, "我的实测") && measured !== "暂无实测") {
    extras.push(`## 我的实测（优先参考，来自已发布作品的真实数据）\n${measured}`);
  }
  if (!templateHasVariable(template, "改进建议") && advice !== "暂无改进建议") {
    extras.push(`## 改进建议（数据偏低的作品，下次避开并试一条）\n${advice}`);
  }
  const withExtras = extras.length ? `${filled}\n\n${extras.join("\n\n")}` : filled;
  return injectSpokenLengthBlock(
    injectUserShootBlock(injectCreatorSupplement(withExtras, settings), promptOverride),
    durationSec
  );
}

function coverAspect(platform) {
  const p = String(platform || "").toLowerCase();
  if (p === "xhs" || p === "xiaohongshu" || p === "小红书") return "3:4";
  return "9:16";
}

/** 模型跑成「标题优化」这类成稿时，逼它改回可评分、可复制封面的字段 */
export function buildFormatRepairPrompt({ raw, platform, niche, durationSec, promptOverride, settings }) {
  const aspect = coverAspect(platform);
  const prompt = `下面这份输出没有按插件的字段写，评分和封面提示词都接不上。请只根据材料整理，不要再写成一篇成稿。

平台：${platform || "unknown"}
赛道：${niche || ""}
目标时长：${durationSec ?? ""} 秒
竖版画幅：${aspect}
横版画幅：16:9

材料：
${String(raw || "").trim()}

硬性要求：
- 只允许「## 爆款拆解」和「## 文案 1」到「## 文案 5」
- 禁止「标题优化」「3选1」「正文改写」
- 材料若不是五条，就拆成五条同赛道、约 ${durationSec ?? ""} 秒的可拍口播
- 每条字幕文案按口播写够字数，短了不算整理完成
- 每条字段名必须一字不差，且都要有竖版生图提示词和横版生图提示词
- 字幕文案和反差钩子必须是能直接念的人话，不要写先给、特写、前3秒、视觉钩子。五条不要同一个句式只换一个物件
- 抖音标题先给情绪再给这条材料里的具体结果。五条各用一种：敢不敢、我才意识到、答应我、想想都可怕、谁懂啊、逼自己、后悔没早点、我是不是很。其中至少两条用反向句（劝你别、先别），口播里要把这个反向讲完。不要只堆绝了、yyds，也不要编造材料里没有的数字。不要改成「效果特别好」这种平铺好评
- 抖音描述里写一句点名转给谁的转发理由，必须来自这条口播里的具体事。不要写「觉得有用就转发」
- 结尾引导评论问材料里真有的取舍。不要问「你们觉得呢」，不要编架引战
- 封面主文案 8 到 16 个字，用痛点、具体好处或点名人群里的一种，三秒能看懂这条跟他有什么关系。不要写品类名，不要写提升自己、改变人生。生图提示词用「我」写：画幅、表情和手势、引号里的原文字、不要的东西。排除行写上不要磨皮、不要棚拍、不要广告感。不要写背景，不要编年龄、性别、发型和衣服
- 字段名不要加粗、不要改字

___USER_SHOOT_BLOCK___
___SPOKEN_LENGTH_BLOCK___
## 爆款拆解
### 案例事实
- 开头钩子：
- 中段留人：
- 互动/评论动机：
- 可验证的信号：
- 本案例短板：

### 可复用经验
一句话结论：
- 适用条件：
- 钩子模板：
- 留人结构：
- 互动诱饵：
- 迁移变量：
- 失效边界：
- 可复用规则：

## 文案 1
字幕文案：
反差钩子：
悬念落点：
情绪冲突：
结尾引导评论：
抖音标题：
抖音描述：
抖音话题：
封面主文案：
封面副文案：无
生图提示词：
一张${aspect}竖版封面，使用我的照片，保持我的脸。

我怎么出镜。不要换背景。

只写「封面主文案」。

不要水印，不要别的文字。

横版生图提示词：
一张16:9横版封面，使用我的照片，保持我的脸。

我在画面左侧或右侧。不要换背景。

只写「封面主文案」。

不要水印，不要别的文字。

按同样字段继续写完 ## 文案 2、## 文案 3、## 文案 4、## 文案 5。

成本规则（优先于上面的旧格式示例）：每条只输出到「封面副文案：无」为止，不要输出两种生图提示词，插件会在本地补齐。`;
  return injectSpokenLengthBlock(
    injectUserShootBlock(
      injectCreatorSupplement(applySpokenNiche(applyFacelessNiche(prompt, niche), niche), settings),
      promptOverride
    ),
    durationSec
  );
}
