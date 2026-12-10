(function () {
  const X = globalThis.SVCExtract;
  if (!X) return;

  function findAwemeDetail(node, depth) {
    if (!node || depth > 14) return null;
    if (typeof node !== "object") return null;
    if (node.aweme?.detail && typeof node.aweme.detail.desc === "string") {
      return node.aweme.detail;
    }
    if (node.awemeDetail && typeof node.awemeDetail.desc === "string") {
      return node.awemeDetail;
    }
    if (
      typeof node.desc === "string" &&
      node.desc.length > 0 &&
      (node.author || node.authorInfo) &&
      (node.video || node.statistics || node.aweme_id || node.awemeId)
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

  function readEmbeddedAweme() {
    const ids = ["RENDER_DATA", "__UNIVERSAL_DATA_FOR_REHYDRATION__", "SIGI_STATE"];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el?.textContent) continue;
      const json = parseRenderDataText(el.textContent);
      const detail = findAwemeDetail(json);
      if (detail) return detail;
    }

    // 部分新版把数据挂在 window
    const candidates = [
      globalThis.SSR_RENDER_DATA,
      globalThis.__NEXT_DATA__,
      globalThis._ROUTER_DATA,
    ];
    for (const c of candidates) {
      const detail = findAwemeDetail(c);
      if (detail) return detail;
    }
    return null;
  }

  function captionFromAweme(detail) {
    const desc = String(detail?.desc || detail?.caption || "").trim();
    const nickname = String(
      detail?.author?.nickname ||
        detail?.authorInfo?.nickname ||
        detail?.author?.nick_name ||
        ""
    ).trim();
    const firstLine = desc.split(/\n/)[0]?.trim() || "";
    const title = firstLine.slice(0, 60) || desc.slice(0, 60);
    return { desc, nickname, title };
  }

  function extractFromDom() {
    // 优先文案区，避免把作者昵称当成标题
    const description =
      X.firstText([
        '[data-e2e="browse-video-desc"]',
        '[data-e2e="video-desc"]',
        '[data-e2e="video-desc-content"]',
        '[class*="video-info-detail"] [class*="desc"]',
        '[class*="VideoInfo"] [class*="desc"]',
        'div[class*="desc"] span',
      ]) || X.metaContent(["og:description", "description"]);

    const author =
      X.firstText([
        '[data-e2e="video-author-name"]',
        '[data-e2e="user-info"] a',
        '[data-e2e="browse-user-avatar"] + *',
        'a[href*="/user/"] span',
      ]) || "";

    // 标题：用文案首行，而不是昵称 / 裸 h1
    const firstLine = (description.split(/\n/)[0] || "").trim();
    const title = firstLine.slice(0, 60) || description.slice(0, 60);

    return {
      title,
      description,
      scriptText: description,
      author,
      hotComments: X.collectComments(10),
    };
  }

  function extractDouyinPage() {
    const aweme = readEmbeddedAweme();
    if (aweme) {
      const { desc, nickname, title } = captionFromAweme(aweme);
      const commentsFromDom = X.collectComments(10);
      return X.buildPageContent({
        platform: "douyin",
        title: title || desc.slice(0, 60),
        description: desc,
        // 抖音页面对外「字幕」不可靠时，口播/字幕暂用作品文案；有 ASR 再替换
        scriptText: desc,
        hotComments: commentsFromDom,
        author: nickname,
      });
    }

    const dom = extractFromDom();
    return X.buildPageContent({
      platform: "douyin",
      title: dom.title,
      description: dom.description,
      scriptText: dom.scriptText || dom.description,
      hotComments: dom.hotComments,
      author: dom.author,
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "EXTRACT_PAGE") return;
    try {
      sendResponse({ ok: true, payload: extractDouyinPage() });
    } catch (e) {
      sendResponse({ ok: false, error: String(e?.message || e) });
    }
    return true;
  });
})();
