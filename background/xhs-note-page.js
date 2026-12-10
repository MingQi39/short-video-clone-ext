/**
 * 在主世界读取小红书当前笔记数据（SPA 切换后 window.__INITIAL_STATE__ 比 DOM 更新更及时）。
 * 该函数会被 chrome.scripting.executeScript 序列化执行，不能引用模块作用域变量。
 */
export function extractXhsNoteInPage() {
  const parseMaybeJson = (raw) => {
    const text = String(raw || "").trim();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      try {
        return JSON.parse(text.replace(/\bundefined\b/g, "null"));
      } catch {
        return null;
      }
    }
  };

  const state = globalThis.__INITIAL_STATE__;
  const noteState = state?.note;
  const map = noteState?.noteDetailMap;

  const path = location.pathname;
  const directId =
    path.match(/\/(?:explore|discovery\/item)\/([a-f0-9]{24})/i)?.[1] || "";
  const pathIds = path.match(/[a-f0-9]{24}/gi) || [];
  const fromPath =
    directId || (pathIds.length >= 2 ? pathIds[pathIds.length - 1] : "");
  const params = new URL(location.href).searchParams;
  const fromUrl =
    fromPath ||
    params.get("noteId") ||
    params.get("note_id") ||
    params.get("modal_id") ||
    "";

  const findNoteDeep = (node, noteId, depth = 0) => {
    if (!node || depth > 10 || typeof node !== "object") return null;
    if (
      node.noteId === noteId &&
      (node.video || node.desc || node.title || node.noteId)
    ) {
      return node;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = findNoteDeep(item, noteId, depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    for (const value of Object.values(node)) {
      const hit = findNoteDeep(value, noteId, depth + 1);
      if (hit) return hit;
    }
    return null;
  };

  let note = null;
  if (map && typeof map === "object") {
    if (fromUrl) {
      // URL 已指定作品时，只认这个 note，避免 SPA 中拿到旧作品数据
      note = map[fromUrl]?.note || map[fromUrl] || null;
      if (!note) {
        for (const value of Object.values(map)) {
          const candidate = value?.note || value;
          if (candidate?.noteId === fromUrl) {
            note = candidate;
            break;
          }
        }
      }
    } else {
      const ids = [noteState?.currentNoteId, noteState?.firstNoteId].filter(Boolean);
      for (const id of ids) {
        if (map[id]) {
          note = map[id]?.note || map[id];
          break;
        }
      }
      if (!note) {
        for (const value of Object.values(map)) {
          const candidate = value?.note || value;
          if (candidate && (candidate.video || candidate.desc || candidate.title)) {
            note = candidate;
            break;
          }
        }
      }
    }
  }
  if (!note && fromUrl) note = findNoteDeep(state, fromUrl);

  const video = note?.video || {};
  const mediaV2 =
    typeof video.mediaV2 === "string"
      ? parseMaybeJson(video.mediaV2)
      : video.mediaV2;
  const subtitleMap =
    mediaV2?.video?.subtitles || mediaV2?.subtitles || video.subtitles;

  const subtitleTracks = [];
  const seenSubtitle = new Set();
  const addSubtitle = (url, language, group) => {
    let href = String(url || "").trim();
    if (!href) return;
    href = href.replace(/^http:\/\//i, "https://");
    try {
      href = new URL(href, location.href).href;
    } catch {
      /* keep original */
    }
    if (seenSubtitle.has(href)) return;
    seenSubtitle.add(href);
    subtitleTracks.push({
      url: href,
      lang: String(language || ""),
      group: String(group || ""),
    });
  };
  if (subtitleMap && typeof subtitleMap === "object") {
    for (const [group, list] of Object.entries(subtitleMap)) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        addSubtitle(item?.url, item?.language || group, group);
      }
    }
  }
  for (const el of document.querySelectorAll(
    "video track, track[kind='subtitles'], track[kind='captions']"
  )) {
    addSubtitle(
      el.getAttribute("src") || el.src || "",
      el.getAttribute("srclang") || "",
      "dom"
    );
  }
  try {
    for (const entry of performance.getEntriesByType("resource")) {
      const url = entry?.name || "";
      if (/\.(srt|vtt)(?:[?#]|$)/i.test(url)) {
        addSubtitle(url, "", "performance");
      }
    }
  } catch {
    /* ignore */
  }
  subtitleTracks.sort((a, b) => {
    const rank = (track) => {
      const lang = track.lang.toLowerCase();
      if (lang.includes("zh") || track.group === "source") return 0;
      if (!lang) return 1;
      return 2;
    };
    return rank(a) - rank(b);
  });

  const mediaCandidates = [];
  const seenMedia = new Set();
  const addMedia = (url, format = "mp4") => {
    let href = String(url || "").trim();
    if (!href) return;
    href = href.replace(/^http:\/\//i, "https://");
    if (seenMedia.has(href)) return;
    seenMedia.add(href);
    mediaCandidates.push({ url: href, format });
  };
  const asList = (value) => (Array.isArray(value) ? value : value ? [value] : []);
  const streams = [
    ...asList(video.media?.stream?.h264),
    ...asList(video.media?.stream?.h265),
    ...asList(mediaV2?.stream?.h264),
    ...asList(mediaV2?.stream?.h265),
  ];
  for (const stream of streams) {
    addMedia(stream?.masterUrl || stream?.master_url, "mp4");
    for (const backup of asList(stream?.backupUrls || stream?.backup_urls)) {
      addMedia(backup, "mp4");
    }
  }

  let centeredVideo = null;
  try {
    if (document.elementsFromPoint) {
      const elements = document.elementsFromPoint(
        window.innerWidth / 2,
        window.innerHeight / 2
      );
      for (const el of elements) {
        if (el?.tagName === "VIDEO") {
          centeredVideo = el;
          break;
        }
        const found = el?.querySelector?.("video");
        if (found) {
          centeredVideo = found;
          break;
        }
      }
    }
  } catch {
    /* ignore */
  }
  const videos = [...document.querySelectorAll("video")];
  const orderedVideos = centeredVideo
    ? [centeredVideo, ...videos.filter((v) => v !== centeredVideo)]
    : videos;
  for (const el of orderedVideos) {
    const sources = [
      el.currentSrc,
      el.getAttribute("src"),
      el.src,
      ...[...el.querySelectorAll("source")].map(
        (s) => s.getAttribute("src") || s.src
      ),
    ];
    for (const source of sources) {
      const url = String(source || "").trim();
      if (!url || /^blob:/i.test(url)) continue;
      addMedia(url, /\.m3u8(?:[?#]|$)/i.test(url) ? "m3u8" : "mp4");
    }
  }
  try {
    for (const entry of performance.getEntriesByType("resource")) {
      const url = entry?.name || "";
      if (!/\.(mp4|m3u8)(?:[?#]|$)/i.test(url)) continue;
      addMedia(url, /\.m3u8(?:[?#]|$)/i.test(url) ? "m3u8" : "mp4");
    }
  } catch {
    /* ignore */
  }

  let domSubtitleText = "";
  for (const video of document.querySelectorAll("video")) {
    for (const track of Array.from(video.textTracks || [])) {
      const cues = track?.cues;
      if (!cues || !cues.length) continue;
      const text = Array.from(cues)
        .map((cue) => String(cue?.text || "").trim())
        .filter(Boolean)
        .join("\n");
      if (text) {
        domSubtitleText = text;
        break;
      }
    }
    if (domSubtitleText) break;
  }

  const hasData = Boolean(
    note || subtitleTracks.length || mediaCandidates.length || domSubtitleText
  );
  if (!hasData) return null;

  return {
    noteId: String(note?.noteId || fromUrl || ""),
    title: String(note?.title || ""),
    description: String(note?.desc || ""),
    author: String(note?.user?.nickname || note?.user?.name || ""),
    subtitleTracks,
    mediaCandidates,
    domSubtitleText,
  };
}
