import {
  annotatePublished,
  formatCompletion,
  formatCount,
  formatFollower,
  heatScore,
  normalizePublishPlatform,
} from "./published.js";

function clip(value, max) {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function adviceFingerprint(work) {
  const metrics = work?.metrics || {};
  return [
    normalizePublishPlatform(work?.platform),
    metrics.completionRate ?? "",
    metrics.fiveSecondRate ?? "",
    metrics.twoSecondBounce ?? "",
    metrics.followerGain ?? "",
    metrics.collects ?? "",
    metrics.comments ?? "",
    metrics.trafficSource || "",
    work?.title || "",
    work?.hook || "",
  ].join("|");
}

function weakFlags(work, averages = {}) {
  if (
    typeof work?.finishWeak === "boolean" ||
    typeof work?.heatWeak === "boolean" ||
    typeof work?.fiveWeak === "boolean" ||
    typeof work?.bounceWeak === "boolean" ||
    typeof work?.clickWeak === "boolean"
  ) {
    return work;
  }
  const metrics = work?.metrics || {};
  return {
    finishWeak:
      typeof metrics.completionRate === "number" &&
      typeof averages.avgCompletion === "number" &&
      metrics.completionRate <= averages.avgCompletion,
    fansWeak:
      typeof metrics.followerGain === "number" &&
      typeof averages.avgFollower === "number" &&
      metrics.followerGain <= averages.avgFollower,
    fiveWeak: false,
    bounceWeak:
      typeof metrics.twoSecondBounce === "number" &&
      typeof averages.avgTwoSecondBounce === "number" &&
      metrics.twoSecondBounce >= averages.avgTwoSecondBounce,
    heatWeak: false,
    clickWeak: false,
  };
}

export function suggestForWeakWork(work, averages = {}) {
  const flags = weakFlags(work, averages);
  if (
    !flags.finishWeak &&
    !flags.fansWeak &&
    !flags.fiveWeak &&
    !flags.bounceWeak &&
    !flags.heatWeak &&
    !flags.clickWeak
  ) {
    return [];
  }
  const platform = normalizePublishPlatform(work?.platform);
  const source = String(work?.metrics?.trafficSource || "");
  const hook = clip(work?.hook, 24);
  const cover = clip(work?.coverHeadline, 16);
  const tips = [];

  if (platform === "xhs") {
    if (flags.clickWeak) {
      tips.push(
        cover
          ? `点击偏低。小红书先过封面和标题。把封面「${cover}」写成具体结果，标题用这个人会搜的词。`
          : "点击偏低。小红书先过封面和标题，写成具体结果和会搜的词，不要先改口播前几秒。"
      );
    }
    if (flags.heatWeak) {
      tips.push("热度偏低。收藏、评论和转发比点赞更能把笔记送进下一层。正文写成能照做的步骤或清单，结尾问一个具体问题。");
    }
    if (flags.fansWeak) {
      tips.push("涨粉偏低。让人看出你还会继续写这一类，点明下一篇写什么，主页简介和置顶要接得住。");
    }
    if (/搜索/.test(source)) {
      tips.push("来源里有搜索。标题、封面和正文用同一个词，搜到的人才会留下来。");
    } else if (flags.heatWeak || flags.clickWeak) {
      tips.push("想要长尾就写进搜索词。小红书的热度不靠完播，靠点得开、收藏得下、评论说得出。");
    }
    return tips.slice(0, 3);
  }

  const openingWeak = flags.fiveWeak || flags.bounceWeak;
  if (flags.bounceWeak && !flags.fiveWeak) {
    tips.push("2秒跳出偏高。抖音先看开头有没有留住人：只改第一句和第一帧，先不要改结尾。");
  } else if (flags.fiveWeak) {
    tips.push("5秒完播偏低。抖音先看开头有没有留住人：只改第一句和第一帧，先不要改结尾。");
  } else if (flags.finishWeak) {
    tips.push(
      hook
        ? `完播偏低。把钩子「${hook}」改成第一句就给结果或反差，前 2 秒不要铺背景。`
        : "完播偏低。第一句就给结果或反差，前 2 秒不要铺背景。"
    );
  }
  if (flags.fansWeak && !openingWeak) {
    tips.push("涨粉偏低。结尾留一个具体的关注理由，比如下一条会更新什么，并给一个值得收藏的结果，不要只求点赞。");
  }
  if (/推荐/.test(source) && (flags.finishWeak || openingWeak)) {
    tips.push("来源偏推荐。把最有冲突的那句放到第一句，封面也只写这个结果。推荐流的完播不要拿去和搜索流比。");
  } else if (/搜索/.test(source)) {
    tips.push("来源偏搜索。搜索观众的完播会天然高一些。标题里的词在前三句兑现，并收成一个系列。");
  } else if (flags.finishWeak && cover && !openingWeak) {
    tips.push(`封面「${cover}」改成观众能得到的具体结果，少写抽象词。`);
  }
  return tips.slice(0, 3);
}

export function tipsForWork(work, view) {
  if (!work?.hasWeakMetric) return [];
  const fingerprint = adviceFingerprint(work);
  const stored = work.advice;
  if (
    stored?.fingerprint === fingerprint &&
    Array.isArray(stored.tips) &&
    stored.tips.length
  ) {
    return stored.tips.slice(0, 3);
  }
  return suggestForWeakWork(work, view);
}

function platformBench(row, view) {
  return row?.benchmark || view?.byPlatform?.[normalizePublishPlatform(row?.platform)] || view || {};
}

export function buildAdvicePrompt(rows, view) {
  const blocks = (rows || []).map((row) => {
    const metrics = row.metrics || {};
    const bench = platformBench(row, view);
    const platform = normalizePublishPlatform(row.platform) === "xhs" ? "小红书" : "抖音";
    const lines = [
      `id: ${row.id}`,
      `平台: ${platform}`,
      `标题: ${row.title || ""}`,
      `钩子: ${row.hook || "无"}`,
      `封面: ${row.coverHeadline || "无"}`,
      `口播: ${String(row.subtitleScript || "").slice(0, 180) || "无"}`,
      `涨粉: ${formatFollower(metrics.followerGain)}，同平台近期平均 ${formatFollower(bench.avgFollower)}`,
      `来源: ${metrics.trafficSource || "未知"}`,
    ];
    if (platform === "小红书") {
      lines.push(
        `观看: ${formatCount(metrics.views)}`,
        `曝光: ${formatCount(metrics.exposure)}`,
        `收藏: ${formatCount(metrics.collects)}`,
        `评论: ${formatCount(metrics.comments)}`,
        `互动热度: ${heatScore(metrics) == null ? "无" : Math.round(heatScore(metrics))}，近期平均 ${bench.avgHeat == null ? "无" : Math.round(bench.avgHeat)}`
      );
    } else {
      lines.push(
        `5秒完播: ${formatCompletion(metrics.fiveSecondRate)}，近期平均 ${formatCompletion(bench.avgFiveSecond)}`,
        `2秒跳出: ${formatCompletion(metrics.twoSecondBounce)}，近期平均 ${formatCompletion(bench.avgTwoSecondBounce)}`,
        `完播: ${formatCompletion(metrics.completionRate)}，近期平均 ${formatCompletion(bench.avgCompletion)}`
      );
    }
    return lines.join("\n");
  });
  return `下面这些已发布作品里，至少有一项没有高于作者自己在同一平台的近期平均。抖音和小红书不要用同一套改法。

抖音：推荐看的是预测用户会不会点赞、收藏、评论、转发、关注和反复看。5秒完播低就只改第一句和第一帧，不要先改结尾。整体完播低再剪铺垫。涨粉低就补值得收藏的结果和下一集理由。搜索来的完播会天然高于推荐流，不要混着比。

小红书：热度主要看封面标题点得开，以及收藏、评论、转发、关注。点赞权重低。不要把完播当成主建议。点击低就改封面和搜索词。互动低就把正文写成能收藏的步骤，并留一个具体问题。涨粉低就让人看到这个账号还会继续写这一类。

针对每一条写 2 条可以马上试的改法，只改偏低的那一项。每条以「可以试」开头。不要写「加强内容」「提高质量」。

只输出 JSON 数组，不要其他文字：
[{"id":"...","tips":["可以试……","可以试……"]}]

${blocks.join("\n\n")}`;
}

export function parseAdviceOutput(text) {
  const raw = String(text || "").trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf("[");
  const end = body.lastIndexOf("]");
  if (start < 0 || end <= start) return {};
  let arr;
  try {
    arr = JSON.parse(body.slice(start, end + 1));
  } catch {
    return {};
  }
  if (!Array.isArray(arr)) return {};
  const out = {};
  for (const item of arr) {
    const id = String(item?.id || "").trim();
    const tips = (Array.isArray(item?.tips) ? item.tips : [])
      .map((tip) => String(tip || "").trim())
      .filter(Boolean)
      .slice(0, 3);
    if (id && tips.length) out[id] = tips;
  }
  return out;
}

export function applyAdviceTips(works, tipsById) {
  const map = tipsById || {};
  return (works || []).map((work) => {
    const tips = map[work.id];
    if (!tips?.length) return work;
    return {
      ...work,
      advice: {
        tips: tips.slice(0, 3),
        fingerprint: adviceFingerprint(work),
        at: new Date().toISOString(),
      },
    };
  });
}

export function buildAdviceSummary(works, { niche, platform, maxChars = 1200 } = {}) {
  const view = annotatePublished(works);
  let weak = view.rows.filter((row) => row.hasWeakMetric);
  if (platform && platform !== "unknown") {
    const want = normalizePublishPlatform(platform);
    weak = weak.filter((row) => normalizePublishPlatform(row.platform) === want);
  }
  if (!weak.length) return "暂无改进建议";
  const same = weak.filter((row) => row.niche === niche);
  const others = weak.filter((row) => row.niche !== niche);
  const ordered = [...same, ...others].slice(0, 3);
  let out = ordered
    .map((row) => {
      const label = normalizePublishPlatform(row.platform) === "xhs" ? "小红书" : "抖音";
      const tips = tipsForWork(row, view).map((tip) => `- ${tip}`).join("\n");
      return `【${label}】《${row.title}》\n${tips}`;
    })
    .join("\n");
  if (out.length > maxChars) out = `${out.slice(0, maxChars)}…`;
  return out || "暂无改进建议";
}
