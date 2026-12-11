/** 口播、钩子、标题、描述里出现这些，就是拍摄说明或评审笔记，不是人话。 */
const DIRECTOR_RE =
  /特写|先给|运镜|视觉钩子|结果前置|动态悬念|开头先给|前\s*[0-9一二三四五两]\s*秒/;

const SPOKEN_KEYS = ["hook", "subtitleScript", "douyinTitle", "douyinDescription", "commentCta"];

function spokenBlob(script) {
  return SPOKEN_KEYS.map((key) => String(script?.[key] || "")).join("\n");
}

export function isDirectorSpeak(script) {
  return DIRECTOR_RE.test(spokenBlob(script));
}

/** 第N天 + 先给/特写/前几秒/评审词，凑齐两种以上视为同一套句式。 */
export function templateFamily(script) {
  const text = `${script?.hook || ""}\n${script?.subtitleScript || ""}\n${script?.douyinTitle || ""}`;
  const tags = [];
  if (/第\s*\d+\s*天/.test(text)) tags.push("day");
  if (/先给/.test(text)) tags.push("give");
  if (/特写/.test(text)) tags.push("closeup");
  if (/前\s*[0-9一二三四五两]\s*秒/.test(text)) tags.push("sec");
  if (/视觉钩子|结果前置|动态悬念/.test(text)) tags.push("jargon");
  return tags.length >= 2 ? tags.join("+") : "";
}

function headline(script) {
  return String(script?.subtitleScript || script?.hook || script?.douyinTitle || "");
}

function normalizeLine(text) {
  return String(text || "")
    .replace(/第\s*\d+\s*天/g, "")
    .replace(/[^\u4e00-\u9fff]/g, "");
}

function bigramJaccard(a, b) {
  if (a.length < 8 || b.length < 8) return 0;
  const left = new Set();
  const right = new Set();
  for (let i = 0; i < a.length - 1; i += 1) left.add(a.slice(i, i + 2));
  for (let i = 0; i < b.length - 1; i += 1) right.add(b.slice(i, i + 2));
  let inter = 0;
  for (const token of left) if (right.has(token)) inter += 1;
  const union = left.size + right.size - inter;
  return union ? inter / union : 0;
}

function duplicateIndexes(scripts) {
  const dup = new Set();
  const families = new Map();
  for (const script of scripts) {
    const key = templateFamily(script);
    if (!key) continue;
    if (!families.has(key)) families.set(key, []);
    families.get(key).push(script.index);
  }
  for (const indexes of families.values()) {
    if (indexes.length >= 2) indexes.forEach((index) => dup.add(index));
  }

  const lines = scripts.map((script) => ({
    index: script.index,
    text: normalizeLine(headline(script)),
  }));
  for (let i = 0; i < lines.length; i += 1) {
    for (let j = i + 1; j < lines.length; j += 1) {
      if (bigramJaccard(lines[i].text, lines[j].text) < 0.62) continue;
      dup.add(lines[i].index);
      dup.add(lines[j].index);
    }
  }
  return dup;
}

/**
 * 模型容易按口径里的词给 70–80。这里把「不是人话」和「同批只换一个物件」压到 50 分以下。
 * 只降不升。没分的稿子不动。
 */
export function calibrateViralScores(scripts) {
  const list = Array.isArray(scripts) ? scripts : [];
  const dup = duplicateIndexes(list);
  return list.map((script) => {
    if (!Number.isInteger(script?.viralScore)) return script;
    const director = isDirectorSpeak(script);
    const repeated = dup.has(script.index);
    let cap = 100;
    let reason = "";
    if (director && repeated) {
      cap = 36;
      reason = "这句是拍摄说明，不是能念的口播，而且和同批是同一个句式，只换了物件";
    } else if (director) {
      cap = 44;
      reason = "这句是拍摄说明（先给、特写或前几秒），不是能念的口播";
    } else if (repeated) {
      cap = 46;
      reason = "和同批另一条是同一个句式，只换了物件";
    }
    if (script.viralScore <= cap) return script;
    return {
      ...script,
      viralScore: cap,
      viralReason: reason,
    };
  });
}
