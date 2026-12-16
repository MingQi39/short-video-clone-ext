import { parseGenerationOutput, needsFormatRepair } from "./parse.js";
import { spokenLengthPhrase } from "./spoken-length.js";
import { extractOptimizeNoteChecks } from "./optimize-note.js";

export const DEAI_SYSTEM =
  "你是短视频成稿的去AI味编辑。只改观众能听到或读到的句子。不改事实，不改字段名，不输出解释。";

/** 成稿已经齐了之后再过一遍。没有旧稿时不做风格复刻，也不停下来追问。 */
function deaiNoteGuard(note) {
  const text = String(note || "").trim();
  if (!text) return "";
  const checks = extractOptimizeNoteChecks(text);
  const lines = [
    ...(checks.titleMustInclude || []).map((token) => `- 抖音标题和封面主文案必须还有「${token}」`),
    ...(checks.themeMustInclude || []).map((token) => `- 口播必须还在讲「${token}」，不要改回旧主题`),
    ...(checks.bannedPhrases || []).map((phrase) => `- 删掉「${phrase}」，这句被用户否定了`),
  ];
  if (!lines.length) return "用户另有改法。去味时不要把主题改回旧稿，也不要把用户的说明原句写进正文。\n";
  return `用户这次的改法要守住：\n${lines.join("\n")}\n不要把用户的说明原句写进正文。\n`;
}

export function buildDeaiPassPrompt({ raw, durationSec, niche, optimizeNote }) {
  const length = spokenLengthPhrase(durationSec);
  const track = String(niche || "").trim();
  const guard = deaiNoteGuard(optimizeNote);
  return `下面是已经写完的完整成稿。请按四步改一版，然后只输出改完的成稿。

1. 破工整：字幕文案、反差钩子、抖音标题、抖音描述、结尾引导评论，长短句错开。删掉「首先、其次、最后、总而言之、综上所述、值得一提的是」。不要排比句。读起来像跟同事当面聊天。
2. 清黑话：用主动语态。把「赋能、抓手、显著、闭环、生态、维度、底层逻辑」换成成稿里已有的动作、数字或例子。没有的数字不要编。不要把推理过程写进正文。
3. 砍废话：不改原意，不改事实，不改物件和步骤。删掉重复铺垫和空修饰，意思一样的并成一句。字幕因此短于 ${length} 时，只用成稿里已有的事实补回，不要为了短而删掉事实。
4. 调语气：读者是刷到这条的人。不浮夸，不打官腔，不拔高成改变人生。顺着说，不跑题。反向标题、点名转给谁的那句、基于真实取舍的分歧，都留住。不要改回「效果特别好」，也不要改成「你们觉得呢」或「觉得有用就转发」。

风格复刻跳过：没有附上旧稿范文。不要追问，不要自己编一篇范文。

不要改：字段名、「## 爆款拆解」、「## 文案 N」、悬念落点、情绪冲突、封面主文案、封面副文案、生图提示词、横版生图提示词、抖音话题。生图提示词是给画图模型的，原样保留。
${track ? `赛道：${track}。口气跟着这个赛道，不要改成另一类内容。` : ""}
${guard ? `\n${guard}` : ""}
成稿：
${String(raw || "").trim()}`;
}

function scriptByIndex(parsed, index) {
  return (parsed?.scripts || []).find((script) => script.index === index);
}

/** 去味结果丢了文案、字幕或封面提示词时，沿用去味前的成稿。 */
export function choosePolishedRaw(beforeRaw, afterRaw) {
  const before = parseGenerationOutput(beforeRaw);
  const after = parseGenerationOutput(afterRaw);
  if (!after.scripts?.length) return String(beforeRaw || "");
  for (const prev of before.scripts || []) {
    const next = scriptByIndex(after, prev.index);
    if (!next) return String(beforeRaw || "");
    if (String(prev.subtitleScript || "").trim() && !String(next.subtitleScript || "").trim()) {
      return String(beforeRaw || "");
    }
    if (String(prev.coverPrompt || "").trim() && !String(next.coverPrompt || "").trim()) {
      return String(beforeRaw || "");
    }
    if (String(prev.coverPromptWide || "").trim() && !String(next.coverPromptWide || "").trim()) {
      return String(beforeRaw || "");
    }
  }
  if (needsFormatRepair(after) && !needsFormatRepair(before)) return String(beforeRaw || "");
  return String(afterRaw || "");
}

export async function polishCompleteRaw({ complete, raw, durationSec, niche, optimizeNote }) {
  const source = String(raw || "");
  if (!source.trim() || typeof complete !== "function") return source;
  try {
    const polished = await complete({
      messages: [
        { role: "system", content: DEAI_SYSTEM },
        { role: "user", content: buildDeaiPassPrompt({ raw: source, durationSec, niche, optimizeNote }) },
      ],
      temperature: 0.3,
    });
    return choosePolishedRaw(source, polished);
  } catch {
    return source;
  }
}
