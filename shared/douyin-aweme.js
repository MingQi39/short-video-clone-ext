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

/**
 * 尝试从 interaction_stickers 等结构抽出「画面文字贴纸」文案。
 * 注意：烧录进视频画面的字幕通常不在这里，需要 OCR，插件拿不到。
 */
export function extractStickerTexts(detail, depth = 0) {
  const out = [];
  const seen = new Set();

  function add(t) {
    const s = String(t || "").trim();
    if (!s || s.length > 80) return;
    if (/^https?:/i.test(s)) return;
    if (seen.has(s)) return;
    seen.add(s);
    out.push(s);
  }

  function walk(node, d) {
    if (!node || d > 10) return;
    if (typeof node === "string") {
      // 只在明确文字字段里收集，避免扫到无关长串
      return;
    }
    if (typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, d + 1);
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      const key = k.toLowerCase();
      if (
        typeof v === "string" &&
        (key === "text" ||
          key === "text_info" ||
          key.endsWith("_text") ||
          key === "content" ||
          key === "subtitle_data")
      ) {
        add(v);
      } else if (v && typeof v === "object") {
        if (key.includes("text") || key.includes("sticker") || key.includes("caption")) {
          if (typeof v.text === "string") add(v.text);
          if (typeof v.content === "string") add(v.content);
        }
        walk(v, d + 1);
      }
    }
  }

  const stickers = detail?.interaction_stickers || detail?.interactionStickers || [];
  walk(stickers, 0);
  // 部分结构把字幕数据直接挂在 sticker 上
  for (const s of stickers) {
    if (typeof s?.subtitle_data === "string") add(s.subtitle_data);
  }
  return out;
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

/** 从 aweme detail 尽量抽出可公网访问的音/视频直链（供 ASR） */
export function extractMediaUrlFromAweme(detail) {
  if (!detail) return "";
  const candidates = [];

  const pushList = (list) => {
    if (!Array.isArray(list)) return;
    for (const u of list) {
      if (typeof u === "string" && /^https?:/i.test(u)) candidates.push(u);
      if (u?.src && /^https?:/i.test(u.src)) candidates.push(u.src);
    }
  };

  const video = detail.video || {};
  pushList(video.play_addr?.url_list);
  pushList(video.playAddr?.urlList || video.playAddr);
  pushList(video.download_addr?.url_list);
  pushList(video.downloadAddr?.urlList);
  if (typeof video.playApi === "string") {
    const api = video.playApi.startsWith("//") ? `https:${video.playApi}` : video.playApi;
    if (/^https?:/i.test(api)) candidates.push(api);
  }
  pushList(detail.music?.play_url?.url_list);
  pushList(detail.music?.playUrl?.urlList);

  return candidates.find((u) => /^https?:/i.test(u)) || "";
}
