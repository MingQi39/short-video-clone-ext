(function () {
  const X = globalThis.SVCExtract;
  if (!X) return;

  function parseAwemeIdFromUrl(href) {
    const s = String(href || location.href || "");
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

  function getAwemeId(detail) {
    if (!detail) return "";
    const id = detail.aweme_id || detail.awemeId || detail.group_id || detail.groupId || detail.id;
    return id != null && String(id).trim() ? String(id).trim() : "";
  }

  function asAwemeCandidate(node) {
    if (!node || typeof node !== "object") return null;
    if (node.aweme?.detail && typeof node.aweme.detail.desc === "string") return node.aweme.detail;
    if (node.awemeDetail && typeof node.awemeDetail.desc === "string") return node.awemeDetail;
    if (node.itemStruct && typeof node.itemStruct.desc === "string") return node.itemStruct;
    if (
      typeof node.desc === "string" &&
      node.desc.length > 0 &&
      (node.author || node.authorInfo) &&
      (node.video || node.statistics || node.aweme_id || node.awemeId || node.id)
    ) {
      return node;
    }
    return null;
  }

  function findAwemeDetailById(node, awemeId, depth) {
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

  function findAwemeDetail(node, depth, preferId) {
    if (!node || depth > 14) return null;
    if (typeof node !== "object") return null;
    const want = preferId ? String(preferId) : "";
    if (want) {
      return findAwemeDetailById(node, want, depth);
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

  function parseRenderDataText(raw) {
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

  function stripHashtags(text) {
    return String(text || "")
      .replace(/#[^\s#]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function captionFromAweme(detail) {
    const desc = String(detail?.desc || detail?.caption || "").trim();
    const nickname = String(
      detail?.author?.nickname ||
        detail?.authorInfo?.nickname ||
        detail?.author?.nick_name ||
        ""
    ).trim();
    const cleaned = stripHashtags(desc);
    const firstSentence = cleaned.split(/[!！?？。\n]/)[0]?.trim() || cleaned;
    const title = firstSentence.slice(0, 40);
    return { desc, nickname, title };
  }

  function collectCaptionTracks(detail) {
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

  function parseSubtitleText(raw) {
    const text = String(raw || "").replace(/^\uFEFF/, "").trim();
    if (!text) return "";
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
      if (/^\d+$/.test(t)) continue;
      if (/^\d{2}:\d{2}/.test(t) && t.includes("-->")) continue;
      if (/^(STYLE|REGION)\b/i.test(t)) continue;
      out.push(t.replace(/<[^>]+>/g, "").trim());
    }
    return out.filter(Boolean).join("\n");
  }

  function readEmbeddedAweme() {
    const preferId = parseAwemeIdFromUrl(location.href);
    const ids = ["RENDER_DATA", "__UNIVERSAL_DATA_FOR_REHYDRATION__", "SIGI_STATE"];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el?.textContent) continue;
      const json = parseRenderDataText(el.textContent);
      const detail = findAwemeDetail(json, 0, preferId);
      if (detail) return detail;
    }
    const candidates = [
      globalThis.SSR_RENDER_DATA,
      globalThis.__NEXT_DATA__,
      globalThis._ROUTER_DATA,
    ];
    for (const c of candidates) {
      const detail = findAwemeDetail(c, 0, preferId);
      if (detail) return detail;
    }
    // URL 已切到新作品，但内嵌 JSON 仍是旧页：不要误用首条，改走 DOM
    if (preferId) return null;
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el?.textContent) continue;
      const json = parseRenderDataText(el.textContent);
      const detail = findAwemeDetail(json, 0, "");
      if (detail) return detail;
    }
    for (const c of candidates) {
      const detail = findAwemeDetail(c, 0, "");
      if (detail) return detail;
    }
    return null;
  }

  function extractStickerTexts(detail) {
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
    walk(detail?.interaction_stickers || detail?.interactionStickers || [], 0);
    return out;
  }

  async function fetchSubtitleScript(detail) {
    const tracks = collectCaptionTracks(detail);
    // 中文优先
    tracks.sort((a, b) => {
      const score = (t) => (/zh|cn|chi/i.test(t.lang) ? 0 : 1);
      return score(a) - score(b);
    });
    for (const track of tracks.slice(0, 3)) {
      try {
        const res = await fetch(track.url, { credentials: "include" });
        if (!res.ok) continue;
        const raw = await res.text();
        const text = parseSubtitleText(raw);
        if (text.trim()) return { text: text.trim(), source: "caption_track" };
      } catch {
        /* try next */
      }
    }
    // 退而求其次：文字贴纸（不是完整口播，但比空白有用）
    const stickers = extractStickerTexts(detail);
    if (stickers.length) {
      return { text: stickers.join("\n"), source: "text_stickers" };
    }
    return { text: "", source: "none" };
  }

  function extractFromDom() {
    const description =
      X.firstText([
        '[data-e2e="browse-video-desc"]',
        '[data-e2e="video-desc"]',
        '[data-e2e="video-desc-content"]',
        '[class*="video-info-detail"] [class*="desc"]',
        '[class*="VideoInfo"] [class*="desc"]',
      ]) || X.metaContent(["og:description", "description"]);

    const author =
      X.firstText([
        '[data-e2e="video-author-name"]',
        '[data-e2e="user-info"] a',
        'a[href*="/user/"] span',
      ]) || "";

    const cleaned = stripHashtags(description);
    const title = (cleaned.split(/[!！?？。\n]/)[0] || cleaned).trim().slice(0, 40);

    return {
      title,
      description,
      author,
    };
  }

  function collectMediaCandidates(detail) {
    if (!detail) return [];
    const videoOnes = [];
    const musicOnes = [];
    const seenV = new Set();
    const seenM = new Set();

    const push = (arr, seen, url, kind) => {
      if (typeof url !== "string") return;
      let u = url.trim();
      if (u.startsWith("//")) u = `https:${u}`;
      if (!/^https?:\/\//i.test(u) || seen.has(u)) return;
      seen.add(u);
      const lower = u.toLowerCase();
      let format = "mp4";
      if (lower.includes(".mp3")) format = "mp3";
      else if (lower.includes(".m4a")) format = "m4a";
      else if (lower.includes(".wav")) format = "wav";
      else if (kind === "music") format = "mp3";
      arr.push({ url: u, kind, format });
    };
    const pushList = (arr, seen, list, kind) => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (typeof item === "string") push(arr, seen, item, kind);
        else if (item?.src) push(arr, seen, item.src, kind);
      }
    };

    const video = detail.video || {};
    pushList(videoOnes, seenV, video.play_addr?.url_list, "video");
    pushList(videoOnes, seenV, video.playAddr?.urlList || video.playAddr, "video");
    pushList(videoOnes, seenV, video.download_addr?.url_list, "video");
    pushList(videoOnes, seenV, video.downloadAddr?.urlList, "video");
    pushList(videoOnes, seenV, video.play_addr_lowbr?.url_list, "video");
    const bitRates = video.bit_rate || video.bitRate || [];
    if (Array.isArray(bitRates)) {
      for (const br of bitRates) {
        pushList(videoOnes, seenV, br?.play_addr?.url_list, "video");
        pushList(videoOnes, seenV, br?.playAddr?.urlList, "video");
      }
    }
    if (typeof video.playApi === "string") push(videoOnes, seenV, video.playApi, "video");

    pushList(musicOnes, seenM, detail.music?.play_url?.url_list, "music");
    pushList(musicOnes, seenM, detail.music?.playUrl?.urlList, "music");

    return [...videoOnes, ...musicOnes];
  }

  function appendAbogus(url) {
    try {
      const signer =
        globalThis.byted_acrawler?.frontierSign ||
        globalThis.byted_acrawler?.sign ||
        globalThis._webmsajax?.sign;
      if (typeof signer !== "function") return url;
      const qs = url.includes("?") ? url.split("?")[1] : "";
      const bogus = signer({ url: qs });
      if (!bogus) return url;
      const sep = url.includes("?") ? "&" : "?";
      return `${url}${sep}a_bogus=${encodeURIComponent(bogus)}`;
    } catch {
      return url;
    }
  }

  async function fetchHotCommentsFromWebApi(awemeId, limit = 10) {
    const id = String(awemeId || "").trim();
    if (!id) return [];
    const params = new URLSearchParams({
      device_platform: "webapp",
      aid: "6383",
      channel: "channel_pc_web",
      pc_client_type: "1",
      aweme_id: id,
      cursor: "0",
      count: String(Math.min(20, Math.max(limit * 2, 10))),
      item_type: "0",
    });
    const path = `/aweme/v1/web/comment/list/?${params.toString()}`;
    const url = appendAbogus(`${location.origin}${path}`);
    try {
      const res = await fetch(url, {
        credentials: "include",
        headers: {
          accept: "application/json, text/plain, */*",
          "sec-fetch-mode": "cors",
          "sec-fetch-site": "same-origin",
        },
      });
      if (!res.ok) return [];
      const data = await res.json();
      if (data?.status_code != null && data.status_code !== 0) return [];
      const texts = (data?.comments || [])
        .map((c) => c?.text || c?.content || "")
        .filter(Boolean);
      return X.normalizeHotComments?.(texts, limit) || [];
    } catch {
      return [];
    }
  }

  async function mergeHotComments(sources, limit = 10) {
    const merged = [];
    for (const list of sources) {
      if (!Array.isArray(list) || !list.length) continue;
      merged.push(...list);
      if (merged.length >= limit) break;
    }
    return X.normalizeHotComments?.(merged, limit) || [];
  }

  async function extractDouyinPage() {
    const aweme = readEmbeddedAweme();
    const awemeId = getAwemeId(aweme) || parseAwemeIdFromUrl(location.href);
    let hotComments = await X.collectComments(10);
    if (aweme) {
      const { desc, nickname, title } = captionFromAweme(aweme);
      const sub = await fetchSubtitleScript(aweme);
      // 内嵌 JSON / Web API 补一层（DOM 懒加载失败时）
      const fromJson =
        hotComments.length >= 3 ? [] : X.collectCommentsFromJson?.(aweme, 10) || [];
      let merged = await mergeHotComments([hotComments, fromJson], 10);
      if (merged.length < 3) {
        const fromApi = await fetchHotCommentsFromWebApi(awemeId, 10);
        merged = await mergeHotComments([merged, fromApi], 10);
      }
      const mediaCandidates = collectMediaCandidates(aweme);
      const first = mediaCandidates[0];
      return X.buildPageContent({
        platform: "douyin",
        title: title || stripHashtags(desc).slice(0, 40),
        description: desc,
        // 有平台字幕才填口播；没有则留空，避免把作品简介误当成口播
        scriptText: sub.text,
        hotComments: merged,
        author: nickname,
        scriptSource: sub.source,
        mediaUrl: first?.url || "",
        mediaFormat: first?.format || "",
        mediaCandidates,
      });
    }

    const dom = extractFromDom();
    if (hotComments.length < 3) {
      const fromApi = await fetchHotCommentsFromWebApi(awemeId, 10);
      hotComments = await mergeHotComments([hotComments, fromApi], 10);
    }
    return X.buildPageContent({
      platform: "douyin",
      title: dom.title,
      description: dom.description,
      scriptText: "",
      hotComments,
      author: dom.author,
      scriptSource: "none",
      mediaUrl: "",
      mediaFormat: "",
      mediaCandidates: [],
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "EXTRACT_PAGE") return;
    extractDouyinPage()
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  });
})();
