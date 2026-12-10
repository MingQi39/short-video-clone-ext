(function () {
  const X = globalThis.SVCExtract;
  if (!X) return;

  function parseMaybeJson(raw) {
    const text = String(raw || "").trim();
    if (!text) return null;
    const candidates = [text, text.replace(/\bundefined\b/g, "null")];
    for (const candidate of candidates) {
      try {
        return JSON.parse(candidate);
      } catch {
        /* try next */
      }
    }
    try {
      const decoded = decodeURIComponent(text);
      return JSON.parse(decoded.replace(/\bundefined\b/g, "null"));
    } catch {
      return null;
    }
  }

  function sliceObjectLiteral(text, start) {
    let depth = 0;
    let inString = false;
    let quote = "";
    let escape = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escape) escape = false;
        else if (ch === "\\") escape = true;
        else if (ch === quote) inString = false;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inString = true;
        quote = ch;
        continue;
      }
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) return text.slice(start, i + 1);
      }
    }
    return "";
  }

  function readInitialState() {
    for (const script of document.scripts) {
      const text = script.textContent || "";
      const marker = /__INITIAL_STATE__\s*=\s*/.exec(text);
      if (!marker) continue;
      const literal = sliceObjectLiteral(
        text,
        marker.index + marker[0].length
      );
      const data = parseMaybeJson(literal);
      if (data && typeof data === "object") return data;
    }
    return null;
  }

  function getNoteIdFromUrl() {
    const direct =
      location.pathname.match(/\/(?:explore|discovery\/item)\/([a-f0-9]{24})/i) ||
      location.href.match(/[?&](?:noteId|note_id|modal_id)=([a-f0-9]{24})/i);
    if (direct?.[1]) return direct[1];

    // /user/profile/{userId}/{noteId} 这类弹窗链接：取最后一个作品 ID
    const pathIds = location.pathname.match(/[a-f0-9]{24}/gi) || [];
    if (pathIds.length >= 2) return pathIds[pathIds.length - 1];
    return "";
  }

  function findNoteDeep(node, noteId, depth = 0) {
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
  }

  function findCurrentNote() {
    const state = readInitialState();
    const noteState = state?.note;
    const map = noteState?.noteDetailMap;
    const hasMap = map && typeof map === "object";

    const noteId = getNoteIdFromUrl();
    if (noteId) {
      // URL 已指定作品时只认这个 note，避免 SPA 下读到首屏旧作品
      const hit = hasMap ? map[noteId]?.note || map[noteId] || null : null;
      if (hit) return hit;
      if (hasMap) {
        for (const value of Object.values(map)) {
          const candidate = value?.note || value;
          if (candidate?.noteId === noteId) return candidate;
        }
      }
      return findNoteDeep(state, noteId);
    }

    if (!hasMap) return null;
    const fallbackId = noteState?.currentNoteId || noteState?.firstNoteId || "";
    if (fallbackId && map[fallbackId]) {
      return map[fallbackId]?.note || map[fallbackId];
    }
    for (const value of Object.values(map)) {
      const note = value?.note || value;
      if (note?.noteId) return note;
    }
    return null;
  }

  function isVisibleElement(el) {
    const rect = el?.getBoundingClientRect?.();
    if (!rect) return false;
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.top < window.innerHeight
    );
  }

  function findVisibleNoteRoot() {
    const selectors = [
      "#noteContainer",
      '[class*="note-container"]',
      '[class*="noteContainer"]',
      '[class*="note-detail"]',
      '[class*="noteDetail"]',
      '[class*="note-content"]',
      '[role="dialog"]',
      '[class*="modal"]',
    ];
    for (const selector of selectors) {
      let list = [];
      try {
        list = [...document.querySelectorAll(selector)];
      } catch {
        continue;
      }
      for (const el of list) {
        if (!isVisibleElement(el)) continue;
        if (
          el.querySelector(
            "h1, [id*='title'], [id*='desc'], [class*='title'], [class*='desc'], [class*='note-text']"
          )
        ) {
          return el;
        }
      }
    }
    return null;
  }

  function collectSubtitleTracks(note) {
    const tracks = [];
    const seen = new Set();
    const add = (url, lang, group) => {
      const href = String(url || "")
        .trim()
        .replace(/^http:\/\//i, "https://");
      if (!href || seen.has(href)) return;
      seen.add(href);
      tracks.push({ url: href, lang: String(lang || ""), group: String(group || "") });
    };

    const video = note?.video || {};
    const mediaV2 =
      typeof video.mediaV2 === "string"
        ? parseMaybeJson(video.mediaV2)
        : video.mediaV2;
    const subtitleMap =
      mediaV2?.video?.subtitles || mediaV2?.subtitles || video.subtitles;

    if (subtitleMap && typeof subtitleMap === "object") {
      for (const [group, list] of Object.entries(subtitleMap)) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          add(item?.url, item?.language || group, group);
        }
      }
    }

    for (const el of document.querySelectorAll(
      "video track, track[kind='subtitles'], track[kind='captions']"
    )) {
      add(
        el.getAttribute("src") || el.src || "",
        el.getAttribute("srclang") || "",
        "dom"
      );
    }

    // 弹窗播放器可能已加载字幕，但 state 尚未更新；从资源记录里补一层。
    try {
      for (const entry of performance.getEntriesByType("resource")) {
        const url = entry?.name || "";
        if (/\.(srt|vtt)(?:[?#]|$)/i.test(url)) add(url, "", "performance");
      }
    } catch {
      /* ignore */
    }

    tracks.sort((a, b) => {
      const rank = (track) => {
        const lang = track.lang.toLowerCase();
        if (lang.includes("zh") || track.group === "source") return 0;
        if (!lang) return 1;
        return 2;
      };
      return rank(a) - rank(b);
    });
    return tracks;
  }

  function readDomSubtitleText() {
    for (const video of document.querySelectorAll("video")) {
      const tracks = Array.from(video.textTracks || []);
      for (const track of tracks) {
        const cues = track?.cues;
        if (!cues || !cues.length) continue;
        const text = Array.from(cues)
          .map((cue) => String(cue?.text || "").trim())
          .filter(Boolean)
          .join("\n");
        if (text) return text;
      }
    }
    return "";
  }

  async function fetchSubtitleScript(note) {
    const domText = readDomSubtitleText();
    if (domText) return { text: domText, source: "caption_track" };

    const tracks = collectSubtitleTracks(note);
    for (const track of tracks.slice(0, 4)) {
      try {
        const res = await fetch(track.url);
        if (!res.ok) continue;
        const text = X.parseSubtitleText(await res.text());
        if (text.trim()) return { text: text.trim(), source: "caption_track" };
      } catch {
        /* try next track */
      }
    }
    return { text: "", source: "none" };
  }

  function videoAtViewportCenter() {
    if (!document.elementsFromPoint) return null;
    try {
      const elements = document.elementsFromPoint(
        window.innerWidth / 2,
        window.innerHeight / 2
      );
      for (const el of elements) {
        if (el?.tagName === "VIDEO") return el;
        const video = el?.querySelector?.("video");
        if (video) return video;
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  function collectMediaCandidates(note) {
    const out = [];
    const seen = new Set();
    const add = (url, format = "mp4") => {
      let href = String(url || "").trim();
      if (!href) return;
      href = href.replace(/^http:\/\//i, "https://");
      if (seen.has(href)) return;
      seen.add(href);
      out.push({ url: href, format });
    };

    // 当前可见的 <video> 最可靠：弹窗播放时优先用它，避免拿到背后 feed 的旧视频。
    const videos = [...document.querySelectorAll("video")];
    const centered = videoAtViewportCenter();
    const ordered = centered
      ? [centered, ...videos.filter((v) => v !== centered)]
      : videos;
    const visible = ordered.filter((el) => {
      const rect = el.getBoundingClientRect();
      return (
        rect.width > 80 &&
        rect.height > 80 &&
        rect.bottom > 0 &&
        rect.top < window.innerHeight
      );
    });
    for (const el of [...visible, ...ordered.filter((v) => !visible.includes(v))]) {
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
        add(url, /\.m3u8(?:[?#]|$)/i.test(url) ? "m3u8" : "mp4");
      }
    }

    const video = note?.video || {};
    const mediaV2 =
      typeof video.mediaV2 === "string"
        ? parseMaybeJson(video.mediaV2)
        : video.mediaV2;
    const asList = (value) => (Array.isArray(value) ? value : value ? [value] : []);
    const streams = [
      ...asList(video.media?.stream?.h264),
      ...asList(video.media?.stream?.h265),
      ...asList(mediaV2?.stream?.h264),
      ...asList(mediaV2?.stream?.h265),
    ];
    for (const stream of streams) {
      add(stream?.masterUrl || stream?.master_url, "mp4");
      for (const backup of asList(stream?.backupUrls || stream?.backup_urls)) {
        add(backup, "mp4");
      }
    }

    // 最后从已加载资源里找直链（播放器内部可能不暴露 src）。
    try {
      for (const entry of performance.getEntriesByType("resource")) {
        const url = entry?.name || "";
        if (!/\.(mp4|m3u8)(?:[?#]|$)/i.test(url)) continue;
        add(url, /\.m3u8(?:[?#]|$)/i.test(url) ? "m3u8" : "mp4");
      }
    } catch {
      /* ignore */
    }
    return out;
  }

  async function extractXhsPage() {
    const note = findCurrentNote();
    const noteRoot = findVisibleNoteRoot() || document;
    const title =
      X.firstText(
        [
          "#detail-title",
          "[id*='title']",
          "h1",
          "[class*='title']",
        ],
        noteRoot
      ) ||
      note?.title ||
      X.metaContent(["og:title"]) ||
      document.title;

    const description =
      X.firstText(
        [
          "#detail-desc",
          "[id*='desc']",
          "[class*='desc']",
          "[class*='note-text']",
          "article",
        ],
        noteRoot
      ) ||
      note?.desc ||
      X.metaContent(["og:description", "description"]);

    const author =
      X.firstText(
        [
          ".author-wrapper .username",
          ".author-container .username",
          ".author-wrapper .name",
          ".author-container .name",
          "[class*='user-name']",
          "[class*='userName']",
        ],
        noteRoot
      ) ||
      note?.user?.nickname ||
      note?.user?.name ||
      "";

    const sub = await fetchSubtitleScript(note);
    const mediaCandidates = collectMediaCandidates(note);
    const hotComments = await X.collectComments(10);

    return X.buildPageContent({
      platform: "xhs",
      title,
      description,
      scriptText: sub.text,
      author,
      scriptSource: sub.source,
      mediaUrl: mediaCandidates[0]?.url || "",
      mediaFormat: mediaCandidates[0]?.format || "",
      mediaCandidates,
      hotComments,
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "EXTRACT_PAGE") return;
    extractXhsPage()
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  });
})();
