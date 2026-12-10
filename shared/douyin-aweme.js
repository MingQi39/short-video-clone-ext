/**
 * 从抖音网页内嵌 JSON 中定位 aweme 详情（字段结构会变，做宽容匹配）。
 */
export function findAwemeDetail(node, depth = 0) {
  if (!node || depth > 14) return null;
  if (typeof node !== "object") return null;

  if (node.aweme?.detail && typeof node.aweme.detail.desc === "string") {
    return node.aweme.detail;
  }
  if (node.awemeDetail && typeof node.awemeDetail.desc === "string") {
    return node.awemeDetail;
  }
  // 新版 universal data: itemStruct
  if (node.itemStruct && typeof node.itemStruct.desc === "string") {
    return node.itemStruct;
  }
  if (
    typeof node.desc === "string" &&
    node.desc.length > 0 &&
    (node.author || node.authorInfo) &&
    (node.video || node.statistics || node.aweme_id || node.awemeId || node.id)
  ) {
    return node;
  }

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findAwemeDetail(item, depth + 1);
      if (found) return found;
    }
    return null;
  }

  for (const value of Object.values(node)) {
    const found = findAwemeDetail(value, depth + 1);
    if (found) return found;
  }
  return null;
}

export function stripHashtags(text) {
  return String(text || "")
    .replace(/#[^\s#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function captionFromAweme(detail) {
  if (!detail) return { desc: "", nickname: "", title: "" };
  const desc = String(detail.desc || detail.caption || "").trim();
  const nickname = String(
    detail.author?.nickname ||
      detail.authorInfo?.nickname ||
      detail.author?.nick_name ||
      ""
  ).trim();
  // 标题：去掉话题后的首句，避免整段简介塞进标题
  const cleaned = stripHashtags(desc);
  const firstSentence = cleaned.split(/[!！?？。\n]/)[0]?.trim() || cleaned;
  const title = firstSentence.slice(0, 40);
  return { desc, nickname, title };
}

/** 收集平台字幕轨 URL（有则可用于口播文案） */
export function collectCaptionTracks(detail) {
  const tracks = [];
  const seen = new Set();

  const pushList = (list) => {
    if (!Array.isArray(list)) return;
    for (const c of list) {
      if (!c || typeof c !== "object") continue;
      const url = c.url || c.Url;
      if (!url || seen.has(url)) continue;
      seen.add(url);
      tracks.push({
        url,
        format: String(c.Format || c.format || c.ext || "").toLowerCase(),
        lang: c.lang || c.LanguageCodeName || c.language || "",
      });
    }
  };

  const video = detail?.video || {};
  pushList(video.cla_info?.caption_infos);
  pushList(video.claInfo?.captionInfos);
  pushList(video.subtitle_infos);
  pushList(video.subtitleInfos);

  // interaction stickers / auto captions（部分接口）
  const stickers = detail?.interaction_stickers || detail?.interactionStickers || [];
  for (const s of stickers) {
    const caps =
      s?.auto_video_caption_info?.auto_captions ||
      s?.autoVideoCaptionInfo?.autoCaptions ||
      [];
    for (const cap of caps) {
      const url =
        cap?.url?.url_list?.[0] ||
        cap?.url?.urlList?.[0] ||
        (typeof cap?.url === "string" ? cap.url : null);
      if (url && !seen.has(url)) {
        seen.add(url);
        tracks.push({ url, format: "json", lang: cap.language || "" });
      }
    }
  }

  return tracks;
}

/** 解析 WebVTT / SRT / 部分 JSON 字幕为纯文本口播 */
export function parseSubtitleText(raw) {
  const text = String(raw || "").replace(/^\uFEFF/, "").trim();
  if (!text) return "";

  // JSON utterances（部分 auto caption）
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const data = JSON.parse(text);
      const utterances = data.utterances || data.data?.utterances || [];
      if (Array.isArray(utterances) && utterances.length) {
        return utterances
          .map((u) => String(u.text || "").trim())
          .filter(Boolean)
          .join("\n");
      }
    } catch {
      /* fall through */
    }
  }

  const lines = text.split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    if (/^WEBVTT/i.test(t)) continue;
    if (/^NOTE\b/i.test(t)) continue;
    if (/^\d+$/.test(t)) continue; // SRT index
    if (/^\d{2}:\d{2}/.test(t) && t.includes("-->")) continue; // cue timing
    if (/^(STYLE|REGION)\b/i.test(t)) continue;
    // drop simple VTT tags
    out.push(t.replace(/<[^>]+>/g, "").trim());
  }
  return out.filter(Boolean).join("\n");
}

export function parseRenderDataText(raw) {
  if (!raw || typeof raw !== "string") return null;
  try {
    return JSON.parse(decodeURIComponent(raw));
  } catch {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
}
