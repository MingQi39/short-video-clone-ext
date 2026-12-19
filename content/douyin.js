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

  function buildDouyinCaption(raw) {
    const Cap = globalThis.SVCDouyinCaption;
    if (Cap?.buildDouyinTitleAndDescription) {
      return Cap.buildDouyinTitleAndDescription(raw);
    }
    if (Cap?.cleanDouyinDescription && Cap?.douyinTitleFromDescription) {
      const description = Cap.cleanDouyinDescription(raw);
      const title = Cap.douyinTitleFromDescription(description);
      return { title, description };
    }
    const desc = stripHashtags(String(raw || ""));
    const firstSentence = desc.split(/[!！?？。\n]/)[0]?.trim() || desc;
    return { title: firstSentence.slice(0, 40), description: desc };
  }

  function scrubAuthorDisplay(name) {
    return String(name || "")
      .replace(/认证徽章|官方认证|企业认证|个人认证|已认证/g, "")
      .replace(/^@+/, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function authorTextFromElement(el) {
    if (!el) return "";
    const clone = el.cloneNode(true);
    try {
      clone
        .querySelectorAll(
          [
            "img",
            "svg",
            '[class*="badge"]',
            '[class*="Badge"]',
            '[class*="verify"]',
            '[class*="Verify"]',
            '[aria-label*="认证"]',
            '[data-e2e*="badge"]',
          ].join(",")
        )
        .forEach((n) => n.remove());
    } catch {
      /* ignore */
    }
    const t = X.textOf ? X.textOf(clone) : (clone.innerText || clone.textContent || "").trim();
    return scrubAuthorDisplay(t);
  }

  function captionFromAweme(detail) {
    const raw = String(detail?.desc || detail?.caption || "").trim();
    const nickname = authorFromAweme(detail);
    const { title, description: desc } = buildDouyinCaption(raw);
    return { desc, nickname, title };
  }

  function authorFromAweme(detail) {
    if (!detail || typeof detail !== "object") return "";
    const a = detail.author || detail.authorInfo || detail.author_user || {};
    return scrubAuthorDisplay(
      a.nickname ||
        a.nick_name ||
        a.name ||
        a.display_name ||
        a.displayName ||
        detail.nickname ||
        a.unique_id ||
        a.uniqueId ||
        a.short_id ||
        a.shortId ||
        ""
    );
  }

  function isLikelyAuthorLabel(text) {
    const s = String(text || "").trim();
    if (!s || s.length > 48) return false;
    if (/^[\d+.,万wWkK\s]+$/.test(s)) return false;
    if (/^(关注|粉丝|获赞|点赞|分享|收藏|评论|转发|推荐|展开|收起)$/.test(s)) return false;
    return true;
  }

  function authorFromPageMeta() {
    const og = X.metaContent(["og:title", "twitter:title"]) || "";
    const title = og || document.title || "";
    const at = title.match(/@([^\s@#|｜\-–—]{2,32})/);
    if (at?.[1] && isLikelyAuthorLabel(at[1])) return at[1].trim();
    const tail = title.match(/[-|｜]\s*([^-|｜]{2,32}?)\s*[-|｜]\s*抖音/);
    if (tail?.[1] && isLikelyAuthorLabel(tail[1])) return tail[1].trim();
    return "";
  }

  function parseAwemeIdFromDom() {
    const scopes = [];
    const active = document.querySelector('[data-e2e="feed-active-video"]');
    if (active) {
      scopes.push(active);
      let parent = active.parentElement;
      for (let i = 0; i < 10 && parent; i++) {
        scopes.push(parent);
        parent = parent.parentElement;
      }
    }
    const browse = document.querySelector('[data-e2e="browse-video"]');
    if (browse) scopes.push(browse);

    for (const scope of scopes) {
      if (!scope?.querySelectorAll) continue;
      const attrEls = scope.querySelectorAll(
        "[data-aweme-id], [data-e2e-aweme-id], [data-item-id], [data-video-id]"
      );
      for (const el of attrEls) {
        const v = String(
          el.getAttribute("data-aweme-id") ||
            el.getAttribute("data-e2e-aweme-id") ||
            el.getAttribute("data-item-id") ||
            el.getAttribute("data-video-id") ||
            ""
        ).trim();
        if (/^\d{10,}$/.test(v)) return v;
      }
      for (const a of scope.querySelectorAll(
        'a[href*="/video/"], a[href*="/note/"], a[href*="modal_id="]'
      )) {
        const id = parseAwemeIdFromUrl(a.href);
        if (id) return id;
      }
    }
    return "";
  }

  function resolveAuthor(aweme) {
    const fromAweme = aweme ? authorFromAweme(aweme) : "";
    const domAuthor = extractAuthorFromDom();
    const onFeed = Boolean(document.querySelector('[data-e2e="feed-active-video"]'));
    if (onFeed) {
      return domAuthor || fromAweme || authorFromPageMeta();
    }
    return fromAweme || domAuthor || authorFromPageMeta();
  }

  function isVisibleInViewport(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 24 && r.height > 12 && r.bottom > 0 && r.top < window.innerHeight;
  }

  /** 当前正在播放/浏览的作品容器，避免从整页误取其他账号名 */
  function getActiveVideoRoot() {
    const active = document.querySelector('[data-e2e="feed-active-video"]');
    if (active && isVisibleInViewport(active)) return active;
    const browse = document.querySelector('[data-e2e="browse-video"]');
    if (browse && isVisibleInViewport(browse)) return browse;
    const detail =
      document.querySelector('[data-e2e="video-detail"]') ||
      document.querySelector('[data-e2e="modal-video-container"]');
    if (detail) return detail;
    return document;
  }

  function extractAuthorFromDom(scopeRoot) {
    const selectors = [
      '[data-e2e="video-author-name"]',
      '[data-e2e="browse-user-name"]',
      '[data-e2e="browse-author-name"]',
      '[data-e2e="feed-video-nickname"]',
      '[data-e2e="video-info-author"]',
      '[data-e2e="video-info-author"] a',
      '[data-e2e="user-info"] [data-e2e="user-name"]',
      '[data-e2e="user-info"] a',
      '[data-e2e="live-avatar"] + a',
      '[class*="author-card"] [class*="name"]',
      '[class*="authorCard"] [class*="name"]',
      '[class*="account-name"]',
      '[class*="AccountName"]',
      'a[href*="/user/"] [data-e2e="user-name"]',
    ];

    const roots = [];
    const active = document.querySelector('[data-e2e="feed-active-video"]');
    if (active) {
      roots.push(active);
      let parent = active.parentElement;
      for (let i = 0; i < 8 && parent; i++) {
        roots.push(parent);
        parent = parent.parentElement;
      }
    }
    const browse = document.querySelector('[data-e2e="browse-video"]');
    if (browse) roots.push(browse);
  if (scopeRoot && scopeRoot !== document) roots.unshift(scopeRoot);
    roots.push(getActiveVideoRoot());
    roots.push(document);

    const seen = new Set();
    for (const root of roots) {
      if (!root) continue;
      for (const sel of selectors) {
        let nodes = [];
        try {
          nodes = root === document ? [] : [...root.querySelectorAll(sel)];
          if (!nodes.length && root.querySelector) {
            const one = root.querySelector(sel);
            if (one) nodes = [one];
          }
          if (!nodes.length && root === document) {
            const one = document.querySelector(sel);
            if (one) nodes = [one];
          }
        } catch {
          continue;
        }
        for (const el of nodes) {
          const t = authorTextFromElement(el);
          if (!isLikelyAuthorLabel(t) || seen.has(t)) continue;
          seen.add(t);
          return t;
        }
      }
    }

    // 兼容旧版：详情页作者链接文案（仅高置信选择器，避免扫到推荐区）
    const legacy = X.firstText([
      '[data-e2e="video-author-name"]',
      '[data-e2e="browse-user-name"]',
      '[data-e2e="feed-video-nickname"]',
      '[data-e2e="user-info"] a',
    ]);
    if (isLikelyAuthorLabel(legacy)) return scrubAuthorDisplay(legacy);

    for (const root of roots) {
      if (!root?.querySelectorAll) continue;
      let links = [];
      try {
        links = [...root.querySelectorAll('a[href*="/user/"]')];
      } catch {
        continue;
      }
      for (const a of links) {
        const t = authorTextFromElement(a);
        if (isLikelyAuthorLabel(t)) return t;
      }
    }
    return "";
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

  function readEmbeddedAweme(preferId = "") {
    const want =
      String(preferId || "").trim() ||
      parseAwemeIdFromUrl(location.href) ||
      parseAwemeIdFromDom();
    const ids = ["RENDER_DATA", "__UNIVERSAL_DATA_FOR_REHYDRATION__", "SIGI_STATE"];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el?.textContent) continue;
      const json = parseRenderDataText(el.textContent);
      const detail = findAwemeDetail(json, 0, want);
      if (detail) return detail;
    }
    const candidates = [
      globalThis.SSR_RENDER_DATA,
      globalThis.__NEXT_DATA__,
      globalThis._ROUTER_DATA,
    ];
    for (const c of candidates) {
      const detail = findAwemeDetail(c, 0, want);
      if (detail) return detail;
    }
    // URL 已切到新作品，但内嵌 JSON 仍是旧页：不要误用首条，改走 DOM
    if (want) return null;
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

  function extractDescriptionFromDom(root) {
    const selectors = [
      '[data-e2e="video-desc"]',
      '[data-e2e="video-desc-content"]',
      '[data-e2e="browse-video-desc"]',
      '[class*="video-info-detail"] [class*="desc"]',
      '[class*="VideoInfo"] [class*="desc"]',
    ];
    const Cap = globalThis.SVCDouyinCaption;
    const clean = (t) =>
      Cap?.cleanDouyinDescription ? Cap.cleanDouyinDescription(t) : stripHashtags(t);

    const candidates = [];
    const scopes = root?.querySelectorAll ? [root] : [document];
    for (const scope of scopes) {
      for (const sel of selectors) {
        let nodes = [];
        try {
          nodes = [...scope.querySelectorAll(sel)];
        } catch {
          continue;
        }
        for (const el of nodes) {
          const t = X.textOf ? X.textOf(el) : (el.innerText || el.textContent || "").trim();
          if (t) candidates.push(t);
        }
      }
    }
    if (!candidates.length && root === document) {
      const meta = X.metaContent(["og:description", "description"]);
      if (meta) candidates.push(meta);
    }

    const cleaned = candidates.map(clean).filter(Boolean);
    if (!cleaned.length) return "";
    cleaned.sort((a, b) => a.length - b.length);
    const longest = cleaned[cleaned.length - 1];
    const shortest = cleaned[0];
    if (
      longest &&
      shortest &&
      longest !== shortest &&
      longest.includes(shortest) &&
      shortest.length < longest.length * 0.85
    ) {
      return longest;
    }
    return cleaned.reduce((best, cur) => (cur.length > best.length ? cur : best), "");
  }

  function extractFromDom() {
    const root = getActiveVideoRoot();
    const rawDescription = extractDescriptionFromDom(root);
    const { title, description } = buildDouyinCaption(rawDescription);
    const author = extractAuthorFromDom(root);

    return {
      title,
      description,
      author,
    };
  }

  function isDouyinMediaResourceUrl(url) {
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

  function readPublishedPlayerUrls() {
    try {
      const raw = document.getElementById("svc-player-urls")?.textContent || "";
      if (!raw) return [];
      const list = JSON.parse(raw);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function videoInActiveFeed() {
    const active = document.querySelector('[data-e2e="feed-active-video"]');
    if (active) {
      const v = active.querySelector("video");
      if (v) return v;
    }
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

  function collectMediaCandidatesFromDom() {
    const out = [];
    const seen = new Set();
    const add = (url, kind = "video") => {
      let href = String(url || "").trim();
      if (!href) return;
      if (href.startsWith("//")) href = `https:${href}`;
      href = href.replace(/^http:\/\//i, "https://");
      if (!isDouyinMediaResourceUrl(href) || seen.has(href)) return;
      if (/\.m3u8(?:[?#]|$)/i.test(href)) return;
      seen.add(href);
      const lower = href.toLowerCase();
      let format = "mp4";
      if (lower.includes(".mp3")) format = "mp3";
      else if (lower.includes(".m4a")) format = "m4a";
      else if (kind === "music") format = "mp3";
      out.push({ url: href, kind, format });
    };

    for (const url of readPublishedPlayerUrls()) add(url, "video");

    const videos = [...document.querySelectorAll("video")];
    const focused = videoInActiveFeed();
    const ordered = focused ? [focused, ...videos.filter((v) => v !== focused)] : videos;
    for (const el of ordered) {
      const sources = [
        el.currentSrc,
        el.getAttribute("src"),
        el.src,
        ...[...el.querySelectorAll("source")].map(
          (s) => s.getAttribute("src") || s.src
        ),
      ];
      for (const source of sources) add(source, "video");
    }

    try {
      for (const entry of performance.getEntriesByType("resource")) {
        add(entry?.name, "video");
      }
    } catch {
      /* ignore */
    }
    return out;
  }

  function mergeMediaCandidateLists(...lists) {
    const out = [];
    const seen = new Set();
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const url = item?.url;
        if (!url || seen.has(url)) continue;
        seen.add(url);
        out.push(item);
      }
    }
    return out;
  }

  /** 播放器直链放前面。接口里的地址有时是分片，不能把正在播的整段 MP4 丢掉。 */
  function mergeDouyinMediaLists(aweme, domList) {
    const api = collectMediaCandidates(aweme);
    return mergeMediaCandidateLists(domList || [], api);
  }

  async function fetchAwemeDetailFromWebApi(awemeId) {
    const id = String(awemeId || "").trim();
    if (!id) return null;
    const params = new URLSearchParams({
      device_platform: "webapp",
      aid: "6383",
      channel: "channel_pc_web",
      pc_client_type: "1",
      aweme_id: id,
    });
    const path = `/aweme/v1/web/aweme/detail/?${params.toString()}`;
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
      if (!res.ok) return null;
      const data = await res.json();
      if (data?.status_code != null && data.status_code !== 0) return null;
      const detail =
        data?.aweme_detail ||
        data?.awemeDetail ||
        (Array.isArray(data?.aweme_list) ? data.aweme_list[0] : null) ||
        (Array.isArray(data?.awemeList) ? data.awemeList[0] : null);
      return detail && typeof detail === "object" ? detail : null;
    } catch {
      return null;
    }
  }

  function sanitizeDouyinPlayUrl(url) {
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

  function buildDouyinPlayUrlsFromUri(uri) {
    const id = String(uri || "").trim();
    if (!id) return [];
    const origins = [
      "https://www.douyin.com",
      "https://aweme.snssdk.com",
      "https://www.iesdouyin.com",
    ];
    const ratios = ["1080p", "720p", ""];
    const out = [];
    const seen = new Set();
    for (const origin of origins) {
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

  function rankDouyinMediaUrl(url) {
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

  function decodeDouyinPackedUrl(value) {
    const raw = String(value || "").replace(/\s+/g, "");
    if (!raw) return "";
    if (/^https?:\/\//i.test(raw) || raw.startsWith("//")) return raw;
    if (!/^[A-Za-z0-9+/_=-]+$/.test(raw) || raw.length < 16) return "";
    try {
      const pad = raw.length % 4 === 0 ? "" : "=".repeat(4 - (raw.length % 4));
      const norm = raw.replace(/-/g, "+").replace(/_/g, "/") + pad;
      const binary = atob(norm);
      const text = new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))).trim();
      if (/^https?:\/\//i.test(text) || text.startsWith("//")) return text;
    } catch {
      return "";
    }
    return "";
  }

  function collectMediaCandidates(detail) {
    if (!detail) return [];
    const audioOnes = [];
    const videoOnes = [];
    const musicOnes = [];
    const seenA = new Set();
    const seenV = new Set();
    const seenM = new Set();

    const push = (arr, seen, url, kind) => {
      if (typeof url !== "string") return;
      let u = sanitizeDouyinPlayUrl(url.trim());
      if (u.startsWith("//")) u = `https:${u}`;
      if (!/^https?:\/\//i.test(u) || seen.has(u)) return;
      if (/\.m3u8(?:[?#]|$)/i.test(u)) return;
      seen.add(u);
      const lower = u.toLowerCase();
      let format = "mp4";
      if (lower.includes(".mp3")) format = "mp3";
      else if (lower.includes(".m4a")) format = "m4a";
      else if (lower.includes(".wav")) format = "wav";
      else if (kind === "music") format = "mp3";
      else if (kind === "audio") format = "m4a";
      arr.push({ url: u, kind, format });
    };
    const pushList = (arr, seen, list, kind) => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (typeof item === "string") push(arr, seen, item, kind);
        else if (item?.src) push(arr, seen, item.src, kind);
      }
    };
    const pushVideo = (url) => push(videoOnes, seenV, url, "video");
    const pushAudioValue = (value) => {
      const decoded = decodeDouyinPackedUrl(value);
      if (decoded) push(audioOnes, seenA, decoded, "audio");
    };
    const pushAudioList = (urlList) => {
      if (!urlList) return;
      if (typeof urlList === "string") {
        pushAudioValue(urlList);
        return;
      }
      if (Array.isArray(urlList)) {
        for (const item of urlList) {
          if (typeof item === "string") pushAudioValue(item);
          else if (item?.src) pushAudioValue(item.src);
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
        pushAudioValue(urlList[key]);
      }
    };

    const video = detail.video || {};
    const audioGroups = [video.bit_rate_audio, video.bitRateAudio, video.audio_bit_rate, video.audioBitRate].filter(
      Array.isArray
    );
    const audioMetas = [];
    for (const group of audioGroups) {
      for (const item of group) {
        const meta = item?.audio_meta || item?.audioMeta || item;
        if (meta && typeof meta === "object") audioMetas.push(meta);
      }
    }
    audioMetas.sort(
      (a, b) =>
        Number(b.bitrate || b.bit_rate || b.bitRate || 0) - Number(a.bitrate || a.bit_rate || a.bitRate || 0)
    );
    for (const meta of audioMetas) pushAudioList(meta.url_list || meta.urlList);
    const audioPlay = video.audio?.play_addr || video.audio?.playAddr || video.audioPlayAddr;
    if (audioPlay) pushAudioList(audioPlay.url_list || audioPlay.urlList || audioPlay);
    if (audioOnes.length > 4) audioOnes.length = 4;
    const playAddr = video.play_addr || video.playAddr || {};
    const urlLists = [
      playAddr.url_list || playAddr.urlList,
      video.download_addr?.url_list || video.downloadAddr?.urlList,
      video.play_addr_lowbr?.url_list || video.playAddrLowbr?.urlList,
    ];
    for (const list of urlLists) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const raw = typeof item === "string" ? item : item?.src || "";
        pushVideo(raw);
      }
    }

    const bitRates = video.bit_rate || video.bitRate || [];
    for (const br of bitRates) {
      const brAddr = br?.play_addr || br?.playAddr || {};
      pushList(videoOnes, seenV, brAddr.url_list || brAddr.urlList, "video");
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

    pushList(musicOnes, seenM, detail.music?.play_url?.url_list, "music");
    pushList(musicOnes, seenM, detail.music?.playUrl?.urlList, "music");

    audioOnes.sort((a, b) => rankDouyinMediaUrl(a.url) - rankDouyinMediaUrl(b.url));
    videoOnes.sort((a, b) => rankDouyinMediaUrl(a.url) - rankDouyinMediaUrl(b.url));
    return [...audioOnes, ...videoOnes, ...musicOnes];
  }

  async function ensureSeparatedAudio(aweme, awemeId) {
    if (!aweme || !awemeId) return aweme;
    const video = aweme.video || {};
    const hasAudio =
      (Array.isArray(video.bit_rate_audio) && video.bit_rate_audio.length) ||
      (Array.isArray(video.bitRateAudio) && video.bitRateAudio.length) ||
      video.audio?.play_addr ||
      video.audio?.playAddr;
    if (hasAudio) return aweme;
    const fresh = await fetchAwemeDetailFromWebApi(awemeId);
    const freshVideo = fresh?.video;
    if (!freshVideo) return aweme;
    return {
      ...aweme,
      video: {
        ...video,
        bit_rate_audio: freshVideo.bit_rate_audio || video.bit_rate_audio,
        bitRateAudio: freshVideo.bitRateAudio || video.bitRateAudio,
        audio: freshVideo.audio || video.audio,
      },
    };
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

  function mapApiCommentRow(c) {
    const replyTotal =
      Number(
        c?.reply_comment_total ??
          c?.replyCommentTotal ??
          c?.reply_total ??
          c?.replyTotal ??
          0
      ) || 0;
    let replies =
      c?.reply_comments ||
      c?.replyComments ||
      c?.reply_comment?.comments ||
      c?.replyComment?.comments ||
      c?.replies ||
      [];
    if (!Array.isArray(replies)) {
      const single = c?.reply_comment || c?.replyComment;
      replies =
        single && typeof single === "object" && (single.text || single.content)
          ? [single]
          : [];
    }
    return {
      id: c?.cid || c?.comment_id || c?.id,
      text: c?.text || c?.content || "",
      likes: c?.digg_count ?? c?.diggCount ?? c?.like_count,
      replies,
      replyTotal,
    };
  }

  async function fetchCommentRepliesFromWebApi(awemeId, commentId, limit = 12) {
    const aweme = String(awemeId || "").trim();
    const cid = String(commentId || "").trim();
    if (!aweme || !cid) return [];
    const params = new URLSearchParams({
      device_platform: "webapp",
      aid: "6383",
      channel: "channel_pc_web",
      pc_client_type: "1",
      item_id: aweme,
      comment_id: cid,
      cursor: "0",
      count: String(Math.min(20, Math.max(limit, 6))),
      item_type: "0",
    });
    const path = `/aweme/v1/web/comment/list/reply/?${params.toString()}`;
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
      return (data?.comments || [])
        .map((c) => mapApiCommentRow(c))
        .filter((c) => c.text);
    } catch {
      return [];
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
      let comments = (data?.comments || []).map((c) => mapApiCommentRow(c)).filter((c) => c.text);
      const withReplies = [];
      for (const c of comments) {
        let replies = Array.isArray(c.replies) ? c.replies : [];
        const replyTotal = Number(c.replyTotal) || 0;
        const loaded = replies.filter((r) => r && (r.text || r.content)).length;
        if (replyTotal > loaded && c.id) {
          const fromApi = await fetchCommentRepliesFromWebApi(awemeId, c.id, 20);
          if (fromApi.length) replies = fromApi;
        }
        withReplies.push({ ...c, replies, replyTotal: Math.max(replyTotal, loaded, replies.length) });
      }
      comments = withReplies;
      return (
        X.mergeCommentTrees?.([comments], limit) ||
        X.normalizeCommentTree?.(comments, limit) ||
        X.normalizeHotComments?.(comments.map((c) => c.text), limit) ||
        []
      );
    } catch {
      return [];
    }
  }

  async function mergeHotComments(sources, limit = 10) {
    const lists = (sources || []).filter((list) => Array.isArray(list) && list.length);
    return (
      X.mergeCommentTrees?.(lists, limit) ||
      X.normalizeCommentTree?.(lists.flat(), limit) ||
      X.normalizeHotComments?.(lists.flat(), limit) ||
      []
    );
  }

  async function buildDouyinHotComments(hotComments, aweme, awemeId, limit = 10) {
    const sources = [];
    if (awemeId) {
      const fromApi = await fetchHotCommentsFromWebApi(awemeId, limit);
      if (fromApi.length) sources.push(fromApi);
    }
    if (Array.isArray(hotComments) && hotComments.length) sources.push(hotComments);
    const needJson = (X.countCommentTree?.(hotComments) ?? hotComments.length) < 3;
    if (needJson && aweme) {
      const fromJson = X.collectCommentsFromJson?.(aweme, limit) || [];
      if (fromJson.length) sources.push(fromJson);
    }
    return mergeHotComments(sources, limit);
  }

  function commentsLookInvalid(tree) {
    const list = (tree || []).filter((node) => node?.text);
    if (!list.length) return false;
    const numeric = list.filter((node) =>
      /^[\d\s.,+万wWkK赞点]+$/.test(String(node.text || "").trim())
    ).length;
    return numeric >= Math.max(1, Math.ceil(list.length * 0.6));
  }

  async function extractDouyinPage() {
    const domAwemeId = parseAwemeIdFromDom();
    const urlAwemeId = parseAwemeIdFromUrl(location.href);
    const preferId = urlAwemeId || domAwemeId;
    let aweme = readEmbeddedAweme(preferId);
    const awemeId = preferId || getAwemeId(aweme);
    if (aweme && awemeId && getAwemeId(aweme) !== String(awemeId)) {
      aweme = null;
    }
    if (!aweme && awemeId) {
      aweme = await fetchAwemeDetailFromWebApi(awemeId);
    }
    let hotComments = await X.collectComments(10);
    // DOM 选择器可能把点赞数误当正文；出现大面积纯数字时用评论接口兜底。
    if (commentsLookInvalid(hotComments)) {
      if (awemeId) {
        const fromApi = await fetchHotCommentsFromWebApi(awemeId, 10);
        if (fromApi.length) hotComments = fromApi;
      }
      if (commentsLookInvalid(hotComments)) {
        // 接口也失败时，宁可少展示，也不要把点赞数当评论正文。
        hotComments = hotComments.filter(
          (node) =>
            !/^[\d\s.,+万wWkK赞点]+$/.test(
              String(node.text || "").trim()
            )
        );
      }
    }
    if (aweme) {
      aweme = await ensureSeparatedAudio(aweme, awemeId);
      const { desc, nickname, title } = captionFromAweme(aweme);
      const sub = await fetchSubtitleScript(aweme);
      let merged = await buildDouyinHotComments(hotComments, aweme, awemeId, 10);
      const mediaCandidates = mergeDouyinMediaLists(aweme, collectMediaCandidatesFromDom());
      const first = mediaCandidates[0];
      const author = resolveAuthor(aweme) || nickname;
      return X.buildPageContent({
        platform: "douyin",
        title: title || buildDouyinCaption(desc).title,
        description: desc,
        // 有平台字幕才填口播；没有则留空，避免把作品简介误当成口播
        scriptText: sub.text,
        hotComments: merged,
        author,
        scriptSource: sub.source,
        contentId: awemeId || "",
        mediaUrl: first?.url || "",
        mediaFormat: first?.format || "",
        mediaCandidates,
      });
    }

    const dom = extractFromDom();
    hotComments = await buildDouyinHotComments(hotComments, aweme, awemeId, 10);
    let scriptText = "";
    let scriptSource = "none";
    let mediaCandidates = collectMediaCandidatesFromDom();
    if (awemeId && !aweme) {
      aweme = await fetchAwemeDetailFromWebApi(awemeId);
    }
    if (aweme) {
      aweme = await ensureSeparatedAudio(aweme, awemeId);
      const sub = await fetchSubtitleScript(aweme);
      scriptText = sub.text;
      scriptSource = sub.source;
      mediaCandidates = mergeDouyinMediaLists(aweme, mediaCandidates);
    }
    const first = mediaCandidates[0];
    const author = resolveAuthor(aweme) || dom.author;
    const caption = aweme ? captionFromAweme(aweme) : null;
    return X.buildPageContent({
      platform: "douyin",
      title: caption?.title || dom.title,
      description: caption?.desc || dom.description,
      scriptText,
      hotComments,
      author,
      scriptSource,
      contentId: awemeId || "",
      mediaUrl: first?.url || "",
      mediaFormat: first?.format || "",
      mediaCandidates,
    });
  }

  function peekDouyinContentId() {
    const preferId = parseAwemeIdFromUrl(location.href) || parseAwemeIdFromDom();
    const aweme = readEmbeddedAweme(preferId);
    return preferId || getAwemeId(aweme) || "";
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "GET_DOUYIN_CONTENT_ID") {
      sendResponse({ ok: true, contentId: peekDouyinContentId() });
      // 这里已经同步回复。return true 会让 Chrome 继续等异步 sendResponse，
      // 通道随即关闭，控制台就会报 message channel closed。
      return false;
    }
    if (msg?.type !== "EXTRACT_PAGE") return;
    extractDouyinPage()
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  });
})();
