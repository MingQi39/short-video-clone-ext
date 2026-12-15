const THEME_STOP = new Set(["这个", "那个", "一下", "相关", "内容", "方向", "主题", "东西", "一条"]);

const TITLE_RE =
  /标题[^。\n；;]{0,24}?(?:要)?(?:带上|带有|包含|加上|写上|出现|要有)[「"'「]?([A-Za-z0-9][A-Za-z0-9.+_-]{0,24}|[\u4e00-\u9fff]{1,8})/g;

const THEME_RE = /主要就[讲将说]([^。\n；;]{1,40})/g;
const HOPE_RE = /希望这条是([^，。\n；;]{1,24})/g;
const BANNED_RE = /([^，。；;\n]{2,40})[，,]\s*这?也不对/g;
const BAN_CMD_RE = /(?:不要|别|不能)(?:再)?(?:写|提|用|出现)[「"'「]?([^，。\n；;「」"']{1,20})/g;

function cleanToken(raw) {
  let token = String(raw || "").trim();
  token = token.replace(/[的啊吧呢呀嘛哦]+$/u, "");
  token = token.replace(/(?:两个字|这几个字|相关)$/u, "");
  token = token.replace(/[的啊吧呢呀嘛哦]+$/u, "");
  return token.trim();
}

function isUsefulToken(token) {
  if (!token || THEME_STOP.has(token)) return false;
  return token.length >= 2;
}

function splitTheme(chunk) {
  return String(chunk || "")
    .split(/\s*(?:\+|＋|、|，|,|和|与)\s*|\s*加(?!入)/u)
    .map(cleanToken)
    .filter(isUsefulToken);
}

function dedupe(list) {
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const key = String(item).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function sameToken(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
}

/** 从「这次怎么改」里抽出能核对的标题用字、主题词和被否定的说法。 */
export function extractOptimizeNoteChecks(note) {
  const text = String(note || "").trim();
  if (!text) {
    return { titleMustInclude: [], themeMustInclude: [], bannedPhrases: [] };
  }

  const titleMustInclude = [];
  const themeMustInclude = [];
  const bannedPhrases = [];

  for (const match of text.matchAll(TITLE_RE)) {
    const token = cleanToken(match[1]);
    if (isUsefulToken(token)) titleMustInclude.push(token);
  }
  for (const match of text.matchAll(THEME_RE)) themeMustInclude.push(...splitTheme(match[1]));
  for (const match of text.matchAll(HOPE_RE)) themeMustInclude.push(...splitTheme(match[1]));
  for (const match of text.matchAll(BANNED_RE)) {
    const phrase = String(match[1] || "").trim();
    if (phrase.length >= 2) bannedPhrases.push(phrase);
  }
  for (const match of text.matchAll(BAN_CMD_RE)) {
    const phrase = cleanToken(match[1]);
    if (isUsefulToken(phrase)) bannedPhrases.push(phrase);
  }

  const titles = dedupe(titleMustInclude);
  const themes = dedupe(themeMustInclude);
  const required = [...titles, ...themes];
  const bans = dedupe(bannedPhrases).filter(
    (phrase) => !required.some((token) => sameToken(token, phrase))
  );
  return { titleMustInclude: titles, themeMustInclude: themes, bannedPhrases: bans };
}

export function formatOptimizeChecksBlock(checks) {
  const title = checks?.titleMustInclude || [];
  const theme = checks?.themeMustInclude || [];
  const banned = checks?.bannedPhrases || [];
  if (!title.length && !theme.length && !banned.length) return "";
  const lines = [
    ...title.map((token) => `- 抖音标题和封面主文案都要有「${token}」`),
    ...theme.map((token) => `- 字幕文案要讲到「${token}」`),
    ...banned.map((phrase) => `- 成稿不能再出现「${phrase}」`),
  ];
  return `## 从这次改法抽出的硬性检查（交稿前逐条核对）
${lines.join("\n")}
对不上就整条重写。不要把旧故事留下，只在里面嵌这几个词。`;
}

export function mergeOptimizeNoteChecks(...list) {
  const titleMustInclude = [];
  const themeMustInclude = [];
  const bannedPhrases = [];
  for (const checks of list) {
    titleMustInclude.push(...(checks?.titleMustInclude || []));
    themeMustInclude.push(...(checks?.themeMustInclude || []));
    bannedPhrases.push(...(checks?.bannedPhrases || []));
  }
  const titles = dedupe(titleMustInclude);
  const themes = dedupe(themeMustInclude);
  const required = [...titles, ...themes];
  return {
    titleMustInclude: titles,
    themeMustInclude: themes,
    bannedPhrases: dedupe(bannedPhrases).filter(
      (phrase) => !required.some((token) => sameToken(token, phrase))
    ),
  };
}

export function collectScriptNoteMisses(scripts, checks) {
  const out = [];
  for (const script of scripts || []) {
    const misses = scriptMissesOptimizeNote(script, checks);
    if (misses.length) out.push({ index: script.index, misses });
  }
  return out;
}

export function noteMissCount(rows) {
  return (rows || []).reduce((sum, row) => sum + (row.misses?.length || 0), 0);
}

/** 生成稿没按 Prompt 微调写上标题用字时，整份再改一版。 */
export function buildShootCompliancePrompt({ raw, note, misses }) {
  const checks = formatOptimizeChecksBlock(extractOptimizeNoteChecks(note));
  const lines = (misses || [])
    .map((row) => `- 文案 ${row.index}：${row.misses.join("；")}`)
    .join("\n");
  return `下面这份成稿没有落实 Prompt 微调。请输出改完的完整成稿，字段名、文案序号、生图提示词结构都保留。

微调是改法，不是要原句抄进标题或口播。
${checks}

还没过的：
${lines}

五条抖音标题和五条封面主文案都要带上点名的字。口播按主题重写，不要留着旧故事只插一个词。被否定的说法不要出现。

成稿：
${String(raw || "").trim()}`;
}

export function formatNoteMissBlock(misses) {
  const lines = (Array.isArray(misses) ? misses : []).map((line) => String(line || "").trim()).filter(Boolean);
  if (!lines.length) return "";
  return `## 上一版没有通过检查（这轮先改掉）
${lines.map((line) => `- ${line}`).join("\n")}
不要在旧故事里嵌几个新词就算改完。`;
}

function compact(text) {
  return String(text || "").replace(/\s+/g, "").toLowerCase();
}

function hasToken(text, token) {
  const needle = compact(token);
  if (!needle) return false;
  return compact(text).includes(needle);
}

const SPOKEN_KEYS = ["subtitleScript", "hook", "douyinDescription", "commentCta"];
const PUBLIC_KEYS = [...SPOKEN_KEYS, "douyinTitle", "coverHeadline", "douyinTopics"];

/** 新稿没落实改法时返回原因；空数组表示可以换上。 */
export function scriptMissesOptimizeNote(script, checks) {
  const title = checks?.titleMustInclude || [];
  const theme = checks?.themeMustInclude || [];
  const banned = checks?.bannedPhrases || [];
  if (!title.length && !theme.length && !banned.length) return [];

  const misses = [];
  for (const token of title) {
    if (!hasToken(script?.douyinTitle, token)) misses.push(`抖音标题没有「${token}」`);
    if (!hasToken(script?.coverHeadline, token)) misses.push(`封面主文案没有「${token}」`);
  }
  const spoken = SPOKEN_KEYS.map((key) => script?.[key] || "").join("\n");
  for (const token of theme) {
    if (!hasToken(spoken, token)) misses.push(`口播没有讲到「${token}」`);
  }
  const all = PUBLIC_KEYS.map((key) => script?.[key] || "").join("\n");
  for (const phrase of banned) {
    if (hasToken(all, phrase)) misses.push(`还写了被否定的「${phrase}」`);
  }
  return misses;
}
