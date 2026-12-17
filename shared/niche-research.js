/** 赛道热门做法：先搜抖音/小红书，归纳后入库；同一赛道再用库存对照并更新。 */

/** 热门做法没必要每半天花一次模型费；手动“重新学习”仍可强制刷新。 */
export const NICHE_RESEARCH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const EMPTY_NICHE_PRACTICE = "暂无赛道热门做法";
export const NICHE_RESEARCH_STORAGE_KEY = "nicheResearch";

const SECTION_NAMES = ["标题", "字幕文案", "口播结构", "封面与画面", "不要做"];
const TITLE_NOISE =
  /^(登录|扫码登录|综合|视频|用户|直播|筛选|关注|搜索|相关搜索|最多点赞|最新发布|综合排序|首页|推荐)$/;

function isFacelessNicheText(niche) {
  return /不露脸|不出镜|无露脸|不拍脸|不要露脸|无人出镜/.test(String(niche || ""));
}

export function nicheKey(niche) {
  return String(niche || "").replace(/\s+/g, "").trim();
}

export function parseLikeCount(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.round(raw);
  const s = String(raw ?? "").replace(/,/g, "").trim();
  if (!s) return 0;
  const yi = s.match(/(\d+(?:\.\d+)?)\s*亿/);
  if (yi) return Math.round(Number(yi[1]) * 100000000);
  const wan = s.match(/(\d+(?:\.\d+)?)\s*万/);
  if (wan) return Math.round(Number(wan[1]) * 10000);
  const n = s.match(/(\d+(?:\.\d+)?)/);
  if (!n) return 0;
  return Math.round(Number(n[1]));
}

export function isUsefulHotTitle(title) {
  const t = String(title || "").replace(/\s+/g, " ").trim();
  if (t.length < 4 || t.length > 160) return false;
  if (TITLE_NOISE.test(t)) return false;
  if (/^https?:/i.test(t)) return false;
  return true;
}

export function normalizeHotSample(row, platform) {
  const title = String(row?.title || row?.desc || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
  if (!isUsefulHotTitle(title)) return null;
  const likes = parseLikeCount(row?.likes);
  const rawPlatform = String(platform || row?.platform || "").toLowerCase();
  const plat =
    rawPlatform === "xiaohongshu" || rawPlatform === "小红书"
      ? "xhs"
      : rawPlatform === "抖音"
        ? "douyin"
        : rawPlatform;
  return {
    platform: plat || "unknown",
    title,
    likes,
    url: String(row?.url || "").trim(),
  };
}

export function pickHotSamples(rows, { limit = 8 } = {}) {
  const seen = new Set();
  const out = [];
  for (const row of rows || []) {
    const norm = normalizeHotSample(row, row?.platform);
    if (!norm) continue;
    const key = `${norm.platform}:${norm.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
  }
  out.sort((a, b) => b.likes - a.likes);
  return out.slice(0, limit);
}

export function isNicheBriefFresh(brief, now = Date.now(), ttlMs = NICHE_RESEARCH_TTL_MS) {
  if (!brief?.summary) return false;
  const t = Date.parse(brief.updatedAt || "");
  if (!Number.isFinite(t)) return false;
  return now - t < ttlMs;
}

export function douyinSearchUrl(niche) {
  const q = encodeURIComponent(String(niche || "").trim());
  return `https://www.douyin.com/search/${q}?type=video`;
}

export function xhsSearchUrl(niche) {
  const q = encodeURIComponent(String(niche || "").trim());
  return `https://www.xiaohongshu.com/search_result?keyword=${q}&source=web_search_result_notes`;
}

export function buildNicheResearchPrompt({ niche, prior, samples }) {
  const list = (samples || [])
    .map((s, i) => {
      const plat = s.platform === "xhs" ? "小红书" : s.platform === "douyin" ? "抖音" : s.platform || "未知";
      const like = s.likes ? `，赞 ${s.likes}` : "";
      return `${i + 1}. [${plat}] ${s.title}${like}`;
    })
    .join("\n");
  const priorText = prior?.summary ? String(prior.summary).trim() : "无";
  const faceless = isFacelessNicheText(niche)
    ? "这条赛道不露脸：只归纳杯子、液体、原料、制作过程和屏幕字。不要建议出镜、表情，也不要假设有人对着镜头说话。"
    : "";
  return `你在学习短视频赛道「${String(niche || "").trim()}」。下面是刚刚从抖音和小红书搜到的热门作品标题。只根据这些样本归纳这个赛道的热门实际怎么写标题、字幕和结构，不要编造样本里没有的作品。
${faceless}
若「已有经验」不是「无」，把它当作上一版：新样本能改掉或补上的地方要更新；新样本没覆盖、但上一版仍然具体可套用的做法保留。不要把上一版整段原样交回来。

已有经验：
${priorText}

热门样本：
${list}

只输出下面五段，小标题必须一字不差：
## 标题
2 到 4 句。说明热门标题的句式、字数和常用说法，并给 2 个可套用句式，空位用「」标出。
## 字幕文案
2 到 4 句。前几秒屏幕字写什么，一句多长，信息怎么排。
## 口播结构
2 到 4 句。开头、中段、结尾怎么走。看不出有人说话时，写步骤和屏幕字的节奏。
## 封面与画面
2 到 4 句。热门画面拍什么、不拍什么。
## 不要做
2 到 4 句。这个赛道热门里少见、生成时要避开的写法。`;
}

export function parseNicheResearchOutput(raw) {
  const text = String(raw || "").trim();
  const sections = {};
  const re = /^##\s*(标题|字幕文案|口播结构|封面与画面|不要做)\s*$/gm;
  const marks = [];
  let match;
  while ((match = re.exec(text))) {
    marks.push({ name: match[1], start: match.index, bodyStart: re.lastIndex });
  }
  for (let i = 0; i < marks.length; i += 1) {
    const end = i + 1 < marks.length ? marks[i + 1].start : text.length;
    const body = text.slice(marks[i].bodyStart, end).trim();
    if (body) sections[marks[i].name] = body;
  }
  const summary = SECTION_NAMES.filter((name) => sections[name])
    .map((name) => `## ${name}\n${sections[name]}`)
    .join("\n\n");
  return { sections, summary: summary || text.slice(0, 1800) };
}

export function buildNicheBrief({ niche, raw, samples, now = new Date(), previous }) {
  const parsed = parseNicheResearchOutput(raw);
  const picked = pickHotSamples(samples, { limit: 8 });
  const stamp = now instanceof Date ? now : new Date(now);
  return {
    niche: String(niche || "").trim(),
    key: nicheKey(niche),
    summary: parsed.summary,
    sections: parsed.sections,
    samples: picked,
    updatedAt: stamp.toISOString(),
    searchCount: (Number(previous?.searchCount) || 0) + 1,
  };
}

export function formatNicheBriefForPrompt(brief, { maxChars = 1800 } = {}) {
  if (!brief?.summary) return EMPTY_NICHE_PRACTICE;
  const sampleLine = (brief.samples || [])
    .slice(0, 6)
    .map((s) => {
      const plat = s.platform === "xhs" ? "小红书" : "抖音";
      const like = s.likes ? `赞${s.likes}` : "";
      return `${plat}「${s.title}」${like}`;
    })
    .join("；");
  let out = String(brief.summary).trim();
  if (sampleLine) out += `\n热门样本：${sampleLine}`;
  if (out.length > maxChars) out = `${out.slice(0, maxChars)}…`;
  return out;
}

export function appendNichePractice(text, nichePractice) {
  const block = String(nichePractice || "").trim();
  if (!block || block === EMPTY_NICHE_PRACTICE) return text;
  return `${text}\n\n## 赛道热门做法（标题、字幕和口播对齐这些）\n${block}`;
}

export function pickNewerBrief(a, b) {
  const aOk = Boolean(a?.summary);
  const bOk = Boolean(b?.summary);
  if (!aOk && !bOk) return null;
  if (!aOk) return b;
  if (!bOk) return a;
  const ta = Date.parse(a.updatedAt || "") || 0;
  const tb = Date.parse(b.updatedAt || "") || 0;
  return tb >= ta ? b : a;
}

/**
 * 没有库存或已过期：先搜再归纳再存。
 * 库存还新鲜：直接用，避免同一次创作里反复打开搜索页。
 * 过期或强制刷新：用库存当上一版，再搜一轮改写后覆盖。
 */
export async function resolveNicheBrief({
  niche,
  now = Date.now(),
  ttlMs = NICHE_RESEARCH_TTL_MS,
  force = false,
  loadPrior,
  searchSamples,
  summarize,
  save,
}) {
  const key = nicheKey(niche);
  if (!key) return { brief: null, meta: { used: false, note: "没有赛道" } };

  const prior = typeof loadPrior === "function" ? await loadPrior() : null;
  if (prior?.summary && isNicheBriefFresh(prior, now, ttlMs) && !force) {
    return {
      brief: prior,
      meta: {
        used: true,
        refreshed: false,
        cached: true,
        sampleCount: prior.samples?.length || 0,
        updatedAt: prior.updatedAt,
        note: "沿用已存的赛道热门做法",
      },
    };
  }

  let samples = [];
  let searchError = "";
  try {
    const found = await searchSamples({ niche, prior: prior?.summary ? prior : null });
    samples = pickHotSamples(found, { limit: 12 });
  } catch (e) {
    searchError = String(e?.message || e);
    samples = [];
  }

  if (samples.length < 2) {
    if (prior?.summary) {
      return {
        brief: prior,
        meta: {
          used: true,
          refreshed: false,
          cached: true,
          sampleCount: prior.samples?.length || 0,
          updatedAt: prior.updatedAt,
          note: searchError
            ? `没搜到足够的新热门，沿用已存经验（${searchError}）`
            : "没搜到足够的新热门，沿用已存经验",
        },
      };
    }
    return {
      brief: null,
      meta: {
        used: false,
        refreshed: false,
        cached: false,
        sampleCount: samples.length,
        note: searchError
          ? `没搜到这个赛道的热门作品（${searchError}）。请先在浏览器登录抖音或小红书后再生成`
          : "没搜到这个赛道的热门作品。请先在浏览器登录抖音或小红书后再生成",
      },
    };
  }

  let raw = "";
  try {
    raw = await summarize({
      niche,
      prior: prior?.summary ? prior : null,
      samples,
    });
  } catch (e) {
    if (prior?.summary) {
      return {
        brief: prior,
        meta: {
          used: true,
          refreshed: false,
          cached: true,
          note: `归纳失败，沿用已存经验（${e?.message || e}）`,
        },
      };
    }
    return { brief: null, meta: { used: false, note: `归纳失败：${e?.message || e}` } };
  }

  const brief = buildNicheBrief({
    niche,
    raw,
    samples,
    now: new Date(now),
    previous: prior,
  });
  if (!String(brief.summary || "").trim()) {
    if (prior?.summary) {
      return {
        brief: prior,
        meta: { used: true, refreshed: false, cached: true, note: "归纳失败，沿用已存经验" },
      };
    }
    return { brief: null, meta: { used: false, note: "热门作品归纳失败" } };
  }
  if (typeof save === "function") await save(brief);
  return {
    brief,
    meta: {
      used: true,
      refreshed: true,
      cached: false,
      optimized: Boolean(prior?.summary),
      sampleCount: samples.length,
      updatedAt: brief.updatedAt,
      note: prior?.summary
        ? `已用库存经验对照 ${samples.length} 条新热门，更新了赛道做法`
        : `已学习 ${samples.length} 条抖音/小红书热门，并写入经验`,
    },
  };
}
