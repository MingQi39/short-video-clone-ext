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

function coverAspect(platform) {
  const p = String(platform || "").toLowerCase();
  return p === "xhs" || p === "xiaohongshu" || p === "小红书" ? "3:4" : "9:16";
}

function localCoverPrompts(script, { platform, niche } = {}) {
  const headline =
    String(script?.coverHeadline || script?.douyinTitle || "这条视频的重点")
      .replace(/[「」]/g, "")
      .trim()
      .slice(0, 24);
  const aspect = coverAspect(platform);
  const faceless = /不露脸|无露脸|不出镜/.test(String(niche || ""));
  if (faceless) {
    return {
      coverPrompt: `一张${aspect}竖版封面，使用我的原图，保持原物件和拍摄现场。

主体放在画面下半，保留上方留白。不要增加人物，不要换背景。

上方只写「${headline}」，用大号粗黑体，可以折成两行。不要再写第二句。

不要水印，不要播放按钮，不要别的文字。不要棚拍，不要精修摆拍，不要广告感。`,
      coverPromptWide: `一张16:9横版封面，使用我的原图，保持原物件和拍摄现场。

主体放在画面左侧，右侧留白。不要增加人物，不要换背景。

右侧只写「${headline}」，用大号粗黑体，可以折成两行。不要再写第二句。

不要水印，不要播放按钮，不要别的文字。不要棚拍，不要精修摆拍，不要广告感。`,
    };
  }
  return {
    coverPrompt: `一张${aspect}竖版封面，使用我的照片，保持我的脸。

我半身在画面下半，正视镜头，用自然表情和手势指向上方留白。不要改我的脸、发型和衣服，不要换背景。

上方只写「${headline}」，用大号粗黑体，可以折成两行。不要再写第二句。

不要水印，不要播放按钮，不要别的文字。不要磨皮，不要棚拍，不要精修摆拍，不要广告感。`,
    coverPromptWide: `一张16:9横版封面，使用我的照片，保持我的脸。

我半身在画面左侧，正视镜头，用自然表情和手势指向右侧留白。不要改我的脸、发型和衣服，不要换背景。

右侧只写「${headline}」，用大号粗黑体，可以折成两行。不要再写第二句。

不要水印，不要播放按钮，不要别的文字。不要磨皮，不要棚拍，不要精修摆拍，不要广告感。`,
  };
}

export function fillLocalCoverPrompts(script, options = {}) {
  const generated = localCoverPrompts(script, options);
  return {
    ...script,
    coverSubline: String(script?.coverSubline || "").trim() || "无",
    coverPrompt: String(script?.coverPrompt || "").trim() || generated.coverPrompt,
    coverPromptWide: String(script?.coverPromptWide || "").trim() || generated.coverPromptWide,
  };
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

export function parseGenerationOutput(raw, options = {}) {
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
    scripts.push(fillLocalCoverPrompts({ index: block.index, ...fields }, options));
  }

  scripts.sort((a, b) => a.index - b.index);

  return {
    analysis: analysis || (scripts.length ? "" : text),
    scripts,
    rawModelOutput: text,
  };
}

/** 封面提示词由本地补齐；只有完全没有结构化文案时才需要再调模型修格式。 */
export function needsFormatRepair(parsed) {
  const scripts = Array.isArray(parsed?.scripts) ? parsed.scripts : [];
  return !scripts.length;
}
