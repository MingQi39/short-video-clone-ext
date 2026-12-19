import { buildDouyinTitleAndDescription } from "./douyin-caption.js";

/** 从页面 URL 解析当前作品 ID（切换视频后以它为准） */
export function parseAwemeIdFromUrl(href = "") {
  const s = String(href || "");
  const patterns = [
    /\/video\/(\d+)/,
    /\/note\/(\d+)/,
    /[?&]modal_id=(\d+)/,
    /[?&]aweme_id=(\d+)/,
    /[?&]awemeId=(\d+)/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m?.[1]) return m[1];
  }
  return "";
}

export function getAwemeId(detail) {
  if (!detail || typeof detail !== "object") return "";
  const id = detail.aweme_id || detail.awemeId || detail.group_id || detail.groupId || detail.id;
  return id != null && String(id).trim() ? String(id).trim() : "";
}

function isAwemeLike(node) {
  return (
    node &&
    typeof node === "object" &&
    typeof node.desc === "string" &&
    node.desc.length > 0 &&
    (node.author || node.authorInfo) &&
    (node.video || node.statistics || node.aweme_id || node.awemeId || node.id)
  );
}

function asAwemeCandidate(node) {
  if (!node || typeof node !== "object") return null;
  if (node.aweme?.detail && typeof node.aweme.detail.desc === "string") return node.aweme.detail;
  if (node.awemeDetail && typeof node.awemeDetail.desc === "string") return node.awemeDetail;
  if (node.itemStruct && typeof node.itemStruct.desc === "string") return node.itemStruct;
  if (isAwemeLike(node)) return node;
  return null;
}

/**
 * 从抖音网页内嵌 JSON 中定位 aweme 详情（字段结构会变，做宽容匹配）。
 * @param {string} [preferId] 若提供，优先返回该作品（避免 SPA 仍命中首条旧数据）
 */
export function findAwemeDetail(node, depth = 0, preferId = "") {
  if (!node || depth > 14) return null;
  if (typeof node !== "object") return null;

  const want = preferId ? String(preferId) : "";
  if (want) {
    const matched = findAwemeDetailById(node, want, depth);
    if (matched) return matched;
    // 有明确作品 ID 却匹配不到时，不要退回首条旧视频
    return null;
  }

  const direct = asAwemeCandidate(node);
  if (direct) return direct;

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findAwemeDetail(item, depth + 1, "");
      if (found) return found;
    }
    return null;
  }

  for (const value of Object.values(node)) {
    const found = findAwemeDetail(value, depth + 1, "");
    if (found) return found;
  }
  return null;
}

export function findAwemeDetailById(node, awemeId, depth = 0) {
  if (!node || depth > 16 || !awemeId) return null;
  if (typeof node !== "object") return null;

  const cand = asAwemeCandidate(node);
  if (cand && getAwemeId(cand) === String(awemeId)) return cand;

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findAwemeDetailById(item, awemeId, depth + 1);
      if (found) return found;
    }
    return null;
  }

  for (const value of Object.values(node)) {
    const found = findAwemeDetailById(value, awemeId, depth + 1);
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
  const raw = String(detail.desc || detail.caption || "").trim();
  const nickname = String(
    detail.author?.nickname ||
      detail.authorInfo?.nickname ||
      detail.author?.nick_name ||
      ""
  ).trim();
  const { title, description: desc } = buildDouyinTitleAndDescription(raw);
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

const DOUYIN_PLAY_ORIGINS = [
  "https://www.douyin.com",
  "https://aweme.snssdk.com",
  "https://www.iesdouyin.com",
];

/** 抖音 play 跳转口；比 url_list 里靠前的 CDN 直链更稳。 */
export function isDouyinPlayApiUrl(url) {
  return /\/aweme\/v1\/play\/?/i.test(String(url || ""));
}

export function sanitizeDouyinPlayUrl(url) {
  if (typeof url !== "string") return "";
  let u = url.trim();
  if (!u) return "";
  if (u.startsWith("//")) u = `https:${u}`;
  try {
    const parsed = new URL(u);
    if (parsed.pathname.includes("/playwm/")) {
      parsed.pathname = parsed.pathname.replace("/playwm/", "/play/");
    }
    for (const key of [...parsed.searchParams.keys()]) {
      if (/logo/i.test(key)) parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return u
      .replace(/\/playwm\//gi, "/play/")
      .replace(/([?&])logo_name=[^&]*&?/gi, "$1")
      .replace(/\?&/, "?")
      .replace(/[?&]$/, "");
  }
}

/**
 * 页面 performance 里大量 douyinstatic 的 js/css 也会带 douyin 字样。
 * 那些文件没有 ftyp，不能拿去当音视频。
 */
export function isDouyinPlayableMediaUrl(url) {
  const href = String(url || "").trim();
  if (!href || /^(blob:|data:)/i.test(href)) return false;
  if (/\.m3u8(?:[?#]|$)/i.test(href)) return false;
  if (/\.(js|mjs|css|map|woff2?|ttf|otf|png|jpe?g|gif|webp|svg|ico)(?:[?#]|$)/i.test(href)) {
    return false;
  }
  if (/douyinstatic\.com/i.test(href)) return false;
  if (/\.(mp4|m4a|mp3|aac|wav)(?:[?#]|$)/i.test(href)) return true;
  if (/\/aweme\/v1\/play\/?/i.test(href)) return true;
  if (/mime_type=(video|audio)_/i.test(href)) return true;
  return /douyinvod\.com|bytecdn\.cn|zjcdn|ixigua\.com/i.test(href);
}

/** 带签名的接口/直链优先；无签名的 play 构造链常返回非 MP4。 */
export function rankDouyinMediaUrl(url) {
  const u = String(url || "");
  const lower = u.toLowerCase();
  const signed =
    /[?&](signature|x-signature|sig|expire|rc|br|btag|dy_q|x-expires)/i.test(u) || u.length > 160;
  if (/\/aweme\/v1\/play\/?/i.test(u)) return signed ? 0 : 4;
  if (/douyinvod|zjcdn|bytecdn|byteimg|snssdk\.com/i.test(lower)) {
    if (/playwm/i.test(lower)) return 6;
    return signed ? 1 : 5;
  }
  if (/download/i.test(lower)) return signed ? 2 : 5;
  return 7;
}

export function buildDouyinPlayUrlsFromUri(uri, { ratios = ["1080p", "720p", ""] } = {}) {
  const id = String(uri || "").trim();
  if (!id) return [];
  const out = [];
  const seen = new Set();
  for (const origin of DOUYIN_PLAY_ORIGINS) {
    for (const ratio of ratios) {
      const params = new URLSearchParams({ video_id: id, line: "0" });
      if (ratio) params.set("ratio", ratio);
      const url = `${origin}/aweme/v1/play/?${params.toString()}`;
      if (seen.has(url)) continue;
      seen.add(url);
      out.push(url);
    }
  }
  return out;
}

function pushMediaUrl(out, seen, url, kind) {
  if (typeof url !== "string") return;
  let u = sanitizeDouyinPlayUrl(url.trim());
  if (u.startsWith("//")) u = `https:${u}`;
  if (!/^https?:\/\//i.test(u) || seen.has(u)) return;
  if (/\.m3u8(?:[?#]|$)/i.test(u)) return;
  seen.add(u);
  out.push({ url: u, kind });
}

function pushMediaList(out, seen, list, kind) {
  if (!Array.isArray(list)) return;
  for (const item of list) {
    if (typeof item === "string") pushMediaUrl(out, seen, item, kind);
    else if (item?.src) pushMediaUrl(out, seen, item.src, kind);
  }
}

/** 抖音 bit_rate_audio 的 main_url 经常是 base64，不是明文 https。 */
export function decodeDouyinPackedUrl(value) {
  const raw = String(value || "").replace(/\s+/g, "");
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw) || raw.startsWith("//")) return raw;
  if (!/^[A-Za-z0-9+/_=-]+$/.test(raw) || raw.length < 16) return "";
  try {
    const pad = raw.length % 4 === 0 ? "" : "=".repeat(4 - (raw.length % 4));
    const norm = raw.replace(/-/g, "+").replace(/_/g, "/") + pad;
    const binary = atob(norm);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const text = new TextDecoder().decode(bytes).trim();
    if (/^https?:\/\//i.test(text) || text.startsWith("//")) return text;
  } catch {
    return "";
  }
  return "";
}

function pushPackedMediaUrl(out, seen, value, kind) {
  pushMediaUrl(out, seen, decodeDouyinPackedUrl(value), kind);
}

function pushAudioUrlList(out, seen, urlList) {
  if (!urlList) return;
  if (typeof urlList === "string") {
    pushPackedMediaUrl(out, seen, urlList, "audio");
    return;
  }
  if (Array.isArray(urlList)) {
    for (const item of urlList) {
      if (typeof item === "string") pushPackedMediaUrl(out, seen, item, "audio");
      else if (item?.src) pushPackedMediaUrl(out, seen, item.src, "audio");
    }
    return;
  }
  if (typeof urlList !== "object") return;
  for (const key of [
    "main_url",
    "mainUrl",
    "backup_url",
    "backupUrl",
    "fallback_url",
    "fallbackUrl",
    "url",
    "src",
  ]) {
    pushPackedMediaUrl(out, seen, urlList[key], "audio");
  }
}

/** 画面 MP4 经常没有音轨，口播在 bit_rate_audio。最多留 4 条，避免把视频候选挤掉。 */
export function collectSeparatedAudioFromVideo(video) {
  const out = [];
  const seen = new Set();
  if (!video || typeof video !== "object") return out;
  const groups = [video.bit_rate_audio, video.bitRateAudio, video.audio_bit_rate, video.audioBitRate].filter(
    Array.isArray
  );
  const metas = [];
  for (const group of groups) {
    for (const item of group) {
      const meta = item?.audio_meta || item?.audioMeta || item;
      if (meta && typeof meta === "object") metas.push(meta);
    }
  }
  metas.sort(
    (a, b) =>
      Number(b.bitrate || b.bit_rate || b.bitRate || 0) - Number(a.bitrate || a.bit_rate || a.bitRate || 0)
  );
  for (const meta of metas) pushAudioUrlList(out, seen, meta.url_list || meta.urlList);
  const play = video.audio?.play_addr || video.audio?.playAddr || video.audioPlayAddr;
  if (play) pushAudioUrlList(out, seen, play.url_list || play.urlList || play);
  return out.slice(0, 4);
}

/** 抖音 CDN 常无后缀；视频误标 mp3 会导致 ASR 识别成静音 */
export function guessMediaFormat(url, kind = "video") {
  const u = String(url || "").toLowerCase();
  if (u.includes(".wav")) return "wav";
  if (u.includes(".m4a")) return "m4a";
  if (u.includes(".aac")) return "aac";
  if (u.includes(".ogg")) return "ogg";
  if (u.includes(".mp3")) return "mp3";
  if (u.includes(".mp4") || u.includes(".m3u8")) return "mp4";
  if (kind === "music") return "mp3";
  if (kind === "audio") return "m4a";
  return "mp4";
}

/**
 * 收集 ASR 候选直链：独立口播优先（画面 MP4 可能没有音轨），BGM 仅兜底。
 * @returns {{ url: string, kind: 'audio'|'video'|'music', format: string }[]}
 */
export function collectMediaCandidatesFromAweme(detail) {
  if (!detail) return [];
  const audioOnes = [];
  const videoOnes = [];
  const musicOnes = [];
  const seenA = new Set();
  const seenV = new Set();
  const seenM = new Set();
  const video = detail.video || {};
  for (const item of collectSeparatedAudioFromVideo(video)) {
    pushMediaUrl(audioOnes, seenA, item.url, "audio");
  }
  const playAddr = video.play_addr || video.playAddr || {};

  const pushVideo = (url) => pushMediaUrl(videoOnes, seenV, url, "video");

  const urlLists = [
    playAddr.url_list || playAddr.urlList,
    video.download_addr?.url_list || video.downloadAddr?.urlList,
    video.play_addr_lowbr?.url_list || video.playAddrLowbr?.urlList,
  ];
  for (const list of urlLists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const raw = typeof item === "string" ? item : item?.src || "";
      pushVideo(sanitizeDouyinPlayUrl(raw));
    }
  }

  const bitRates = video.bit_rate || video.bitRate || [];
  if (Array.isArray(bitRates)) {
    for (const br of bitRates) {
      const brAddr = br?.play_addr || br?.playAddr || {};
      pushMediaList(videoOnes, seenV, brAddr.url_list || brAddr.urlList, "video");
    }
  }

  if (typeof video.playApi === "string") pushVideo(video.playApi);
  for (const url of buildDouyinPlayUrlsFromUri(playAddr.uri || playAddr.Uri)) {
    pushVideo(url);
  }
  for (const br of bitRates) {
    const brAddr = br?.play_addr || br?.playAddr || {};
    for (const url of buildDouyinPlayUrlsFromUri(brAddr.uri || brAddr.Uri)) {
      pushVideo(url);
    }
  }

  pushMediaList(musicOnes, seenM, detail.music?.play_url?.url_list, "music");
  pushMediaList(musicOnes, seenM, detail.music?.playUrl?.urlList, "music");

  audioOnes.sort((a, b) => rankDouyinMediaUrl(a.url) - rankDouyinMediaUrl(b.url));
  videoOnes.sort((a, b) => rankDouyinMediaUrl(a.url) - rankDouyinMediaUrl(b.url));

  const withFormat = (items) =>
    items.map((x) => ({ ...x, format: guessMediaFormat(x.url, x.kind) }));

  return [...withFormat(audioOnes), ...withFormat(videoOnes), ...withFormat(musicOnes)];
}

/** 从 aweme detail 尽量抽出可公网访问的音/视频直链（供 ASR） */
export function extractMediaUrlFromAweme(detail) {
  return collectMediaCandidatesFromAweme(detail)[0]?.url || "";
}

export function extractMediaForAsrFromAweme(detail) {
  return collectMediaCandidatesFromAweme(detail)[0] || null;
}
