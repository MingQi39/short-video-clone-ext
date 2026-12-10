function detectPlatform(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (host.includes("douyin.com")) return "douyin";
  if (host.includes("xiaohongshu.com")) return "xhs";
  return "unknown";
}

function textOf(el) {
  return (el?.innerText || el?.textContent || "").trim();
}

function firstText(selectors, root = document) {
  for (const sel of selectors) {
    try {
      const el = root.querySelector(sel);
      const t = textOf(el);
      if (t) return t;
    } catch {
      /* ignore invalid selectors */
    }
  }
  return "";
}

function metaContent(names) {
  for (const name of names) {
    const el =
      document.querySelector(`meta[name="${name}"]`) ||
      document.querySelector(`meta[property="${name}"]`);
    const c = el?.getAttribute("content")?.trim();
    if (c) return c;
  }
  return "";
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** 与 shared/comments.js 保持同步（content script 非 module） */
function clipCommentText(raw, maxLen = 200) {
  const t = String(raw || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return "";
  if (t.length <= maxLen) return t;
  return t.slice(0, maxLen);
}

function isUsefulCommentText(raw) {
  const t = clipCommentText(raw, 200);
  if (!t || t.length < 2) return false;
  const exact = new Set([
    "回复",
    "展开",
    "收起",
    "作者",
    "置顶",
    "赞",
    "喜欢",
    "评论",
    "分享",
    "关注",
    "已关注",
    "查看更多",
    "暂无评论",
    "说说你的看法",
    "留下你的想法",
    "加载中",
    "加载中...",
    "加载中…",
    "正在加载",
    "正在加载...",
    "正在加载…",
    "评论加载中",
    "加载评论中",
    "Loading",
    "loading",
    "没有更多了",
    "暂无更多评论",
    "点击加载更多",
    "下拉加载更多",
  ]);
  if (exact.has(t)) return false;
  if (/^https?:\/\//i.test(t)) return false;
  if (/^[@＠]/.test(t) && t.length < 20) return false;
  const patterns = [
    /^展开\d+\s*条回复$/,
    /^收起\d*\s*条回复$/,
    /^查看\d+\s*条回复$/,
    /^\d+\s*条回复$/,
    /^回复\s*\d*$/,
    /^赞\s*\d*$/,
    /^\d+\s*赞$/,
    /^(刚刚|昨天|前天|\d+\s*[秒分时天周月年]前)([·•].*)?$/,
    /^IP\s*属地[:：]?/,
    /^来自[·•]/,
    /^[\d.]+万?\s*(赞|回复|评论)?$/,
    /^(正在)?加载(中|评论)?[.…]*$/i,
    /^loading[.…]*$/i,
  ];
  for (const re of patterns) {
    if (re.test(t)) return false;
  }
  if (/^[\d\s·•\-_|/\\.~`!@#$%^&*()（）【】\[\]{}]+$/.test(t)) return false;
  return true;
}

/** 与 shared/comments.js cleanCommentBody 保持同步 */
function cleanCommentBody(raw) {
  let t = String(raw || "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (!t) return "";
  const stripUiTail = (s) => {
    let x = String(s || "").replace(/\s+/g, " ").trim();
    x = x.replace(/\s*展开\s*\d+\s*条回复.*$/i, "");
    x = x.replace(/\s*查看\s*\d+\s*条回复.*$/i, "");
    x = x.replace(/\s*收起\s*\d*\s*条回复.*$/i, "");
    x = x.replace(/\s*\d+\s*分享\s*回复.*$/i, "");
    x = x.replace(/\s*分享\s*回复\s*$/i, "");
    x = x.replace(/\s*回复\s*$/i, "");
    x = x.replace(/\s*赞\s*\d+\s*$/i, "");
    x = x.replace(/\s*\d+\s*赞\s*$/i, "");
    x = x.replace(
      /\s*(刚刚|昨天|前天|\d+\s*[秒分时天周月年]前)([·•][^\s]+)?(\s+\d+)?(\s*(分享|回复).*)?$/i,
      ""
    );
    return x.replace(/\s+/g, " ").trim();
  };
  const peelNickname = (s) => {
    const m = s.match(/^([\u4e00-\u9fa5\w·]{1,14})\s+([\s\S]{6,})$/);
    if (!m) return s;
    const head = m[1];
    const rest = stripUiTail(m[2]);
    if (head === "回复" || head === "分享" || head === "展开") return s;
    if (/^\d+$/.test(head)) return s;
    return rest;
  };
  const lines = t
    .split(/\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const cleanedLines = lines.map((line) => peelNickname(stripUiTail(line))).filter(Boolean);
  if (cleanedLines.length > 1) {
    const useful = cleanedLines.filter(isUsefulCommentText);
    if (useful.length) return clipCommentText(useful.sort((a, b) => b.length - a.length)[0], 200);
  }
  return clipCommentText(peelNickname(stripUiTail(lines.join(" ") || t)), 200);
}

function normalizeHotComments(list, limit = 10) {
  const out = [];
  const seen = new Set();
  for (const item of list || []) {
    const cleaned = cleanCommentBody(item);
    const lines = cleaned
      .split(/\r?\n/)
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    let useful = lines.filter(isUsefulCommentText);
    let pick = useful.sort((a, b) => b.length - a.length)[0] || "";
    if (!pick && cleaned.length >= 4 && isUsefulCommentText(cleaned)) pick = cleaned;
    if (!pick) {
      const blob = clipCommentText(cleaned || String(item || ""), 200);
      if (blob.length >= 4 && isUsefulCommentText(blob)) pick = blob;
    }
    if (!pick || seen.has(pick)) continue;
    seen.add(pick);
    out.push(pick);
    if (out.length >= limit) break;
  }
  return out;
}

function commentTextFromItem(el) {
  if (!el) return "";
  const preferred = el.querySelector?.(
    [
      '[data-e2e="comment-content"]',
      '[data-e2e="comment-level-1"]',
      '[class*="CommentContent"]',
      '[class*="comment-content"]',
      '[class*="CommentText"]',
      '[class*="comment-text"]',
      "p",
    ].join(",")
  );
  if (preferred) return textOf(preferred);

  const clone = el.cloneNode(true);
  clone
    .querySelectorAll(
      [
        "button",
        "svg",
        "img",
        '[data-e2e*="like"]',
        '[data-e2e*="reply"]',
        '[class*="Reply"]',
        '[class*="Time"]',
        '[class*="time"]',
        '[class*="Action"]',
        '[class*="action"]',
      ].join(",")
    )
    .forEach((n) => n.remove());
  return textOf(clone);
}

function usefulCommentCountFromDom(minUseful = 1, limit = 10) {
  return collectCommentsFromDom(limit).length >= minUseful;
}

function commentPanelTriggerSelectors() {
  const host = String(location.hostname || "").toLowerCase();
  if (host.includes("xiaohongshu.com")) {
    return [
      '[class*="comment"] [class*="count"]',
      '[class*="comment"][class*="btn"]',
      'span[class*="chat-wrapper"]',
      '[class*="engage-bar"] [class*="comment"]',
      'button[aria-label*="评论"]',
    ];
  }
  return [
    '[data-e2e="feed-comment-icon"]',
    '[data-e2e="browse-comment-icon"]',
    '[data-e2e="comment-icon"]',
    '[data-e2e="video-player-comment"]',
    '[data-e2e="detail-comment-icon"]',
    'div[data-e2e="feed-active-video"] [data-e2e*="comment"]',
    'button[aria-label*="评论"]',
    '[class*="comment"][class*="icon"]',
  ];
}

function isVisibleElement(el) {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 24 && r.height > 12 && r.bottom > 0 && r.top < window.innerHeight;
}

function getCommentScrapeRoot() {
  const active = document.querySelector('[data-e2e="feed-active-video"]');
  if (active) {
    const list = active.querySelector('[data-e2e="comment-list"]');
    if (list && isVisibleElement(list)) return list;
  }
  const lists = [...document.querySelectorAll('[data-e2e="comment-list"]')];
  const visibleList = lists.find(isVisibleElement);
  if (visibleList) return visibleList;
  const header = [...document.querySelectorAll("span, div, p")].find((el) => {
    const t = (el.textContent || "").trim();
    return /^全部评论/.test(t) && t.length < 40;
  });
  if (header) {
    let el = header;
    for (let i = 0; i < 10 && el; i++) {
      if (el.querySelector?.('[data-e2e="comment-item"]')) return el;
      el = el.parentElement;
    }
  }
  return document;
}

async function scrollCommentPanel() {
  const scrollers = [
    '[data-e2e="comment-list"]',
    '[class*="CommentList"]',
    '[class*="comment-list"]',
    '[class*="Comment"] [class*="scroll"]',
    '#noteContainer ~ div [class*="scroll"]',
  ];
  for (const sel of scrollers) {
    try {
      const el = document.querySelector(sel);
      if (!el || el.scrollHeight <= el.clientHeight + 16) continue;
      const prev = el.scrollTop;
      el.scrollTop = Math.min(480, el.scrollHeight);
      await sleep(180);
      el.scrollTop = prev;
      return true;
    } catch {
      /* ignore */
    }
  }
  return false;
}

async function waitForUsefulComments(minUseful = 1, limit = 10, rounds = 10) {
  for (let i = 0; i < rounds; i++) {
    if (usefulCommentCountFromDom(minUseful, limit)) return true;
    await scrollCommentPanel();
    await sleep(i < 3 ? 500 : 650);
  }
  return usefulCommentCountFromDom(minUseful, limit);
}

async function ensureCommentPanelOpen() {
  // 不能只看 comment-item 是否存在：骨架/「加载中」也会被误判为已就绪
  if (usefulCommentCountFromDom(1, 10)) return true;

  const triggers = commentPanelTriggerSelectors();
  for (const sel of triggers) {
    try {
      const btn = document.querySelector(sel);
      if (!btn) continue;
      btn.click();
      await sleep(750);
      if (await waitForUsefulComments(1, 10, 6)) return true;
    } catch {
      /* ignore */
    }
  }
  return waitForUsefulComments(1, 10, 8);
}

function collectCommentsFromDom(limit = 10) {
  const root = getCommentScrapeRoot();
  const raw = [];
  const seenEl = new Set();
  const topLevelSel =
    '[data-e2e="comment-item"]:not([data-e2e="comment-item"] [data-e2e="comment-item"])';

  const pushItem = (el) => {
    if (seenEl.has(el)) return;
    seenEl.add(el);
    const t = commentTextFromItem(el);
    if (t) raw.push(t);
  };

  try {
    root.querySelectorAll(topLevelSel).forEach(pushItem);
  } catch {
    /* ignore */
  }

  if (raw.length < 2) {
    const itemSels = [
      '[data-e2e="comment-item"]',
      '[class*="CommentItem"]',
      '[class*="comment-item"]',
      'li[class*="comment"]',
    ];
    for (const sel of itemSels) {
      try {
        root.querySelectorAll(sel).forEach(pushItem);
      } catch {
        /* ignore */
      }
      if (raw.length >= limit * 2) break;
    }
  }

  if (raw.length < 2) {
    const loose = [
      '[data-e2e="comment-content"]',
      '[class*="CommentContent"]',
      '[class*="comment-content"]',
      '[class*="CommentText"]',
    ];
    for (const sel of loose) {
      try {
        root.querySelectorAll(sel).forEach((el) => {
          const t = textOf(el);
          if (t) raw.push(t);
        });
      } catch {
        /* ignore */
      }
    }
  }
  return normalizeHotComments(raw, limit);
}

/** 从内嵌 JSON 里尽量抠评论正文 */
function collectCommentsFromJson(root, limit = 10) {
  const found = [];
  const walk = (node, depth) => {
    if (!node || depth > 14 || found.length >= limit * 4) return;
    if (Array.isArray(node)) {
      for (const item of node) {
        if (item && typeof item === "object") {
          const t =
            item.text ||
            item.content ||
            item.comment_text ||
            item.commentText ||
            item.desc ||
            item.aweme_comment?.text;
          const looksComment =
            t &&
            (item.digg_count != null ||
              item.diggCount != null ||
              item.create_time != null ||
              item.createTime != null ||
              item.user ||
              item.user_info ||
              item.author ||
              item.cid ||
              item.comment_id);
          if (looksComment) found.push(String(t));
        }
        walk(item, depth + 1);
      }
      return;
    }
    if (typeof node !== "object") return;
    for (const [k, v] of Object.entries(node)) {
      if (/comment/i.test(k)) walk(v, depth + 1);
      else if (v && typeof v === "object") walk(v, depth + 1);
    }
  };
  walk(root, 0);
  return normalizeHotComments(found, limit);
}

async function collectComments(limit = 10) {
  await ensureCommentPanelOpen();
  let out = collectCommentsFromDom(limit);
  // 评论区常先出「加载中」占位：过滤后为空时多等几轮再采
  for (let i = 0; i < 8 && out.length < Math.min(3, limit); i++) {
    await scrollCommentPanel();
    await sleep(500);
    out = collectCommentsFromDom(limit);
  }
  if (out.length) return out;

  // DOM 仍空时再扫一遍常见数据岛
  const ids = ["RENDER_DATA", "__UNIVERSAL_DATA_FOR_REHYDRATION__", "SIGI_STATE"];
  for (const id of ids) {
    const el = document.getElementById(id);
    if (!el?.textContent) continue;
    try {
      let raw = el.textContent;
      try {
        raw = decodeURIComponent(raw);
      } catch {
        /* keep */
      }
      const json = JSON.parse(raw);
      out = collectCommentsFromJson(json, limit);
      if (out.length) return out;
    } catch {
      /* ignore */
    }
  }
  for (const key of ["SSR_RENDER_DATA", "__NEXT_DATA__", "_ROUTER_DATA"]) {
    try {
      out = collectCommentsFromJson(globalThis[key], limit);
      if (out.length) return out;
    } catch {
      /* ignore */
    }
  }
  return out;
}

function buildPageContent(partial) {
  return {
    platform: partial.platform || detectPlatform(location.hostname),
    url: partial.url || location.href,
    title: partial.title || "",
    description: partial.description || "",
    scriptText: partial.scriptText || "",
    author: partial.author || "",
    scriptSource: partial.scriptSource || "",
    mediaUrl: partial.mediaUrl || "",
    mediaFormat: partial.mediaFormat || "",
    mediaCandidates: Array.isArray(partial.mediaCandidates) ? partial.mediaCandidates : [],
    hotComments: normalizeHotComments(
      Array.isArray(partial.hotComments) ? partial.hotComments : [],
      10
    ),
    capturedAt: new Date().toISOString(),
  };
}

globalThis.SVCExtract = {
  detectPlatform,
  firstText,
  metaContent,
  collectComments,
  collectCommentsFromDom,
  collectCommentsFromJson,
  buildPageContent,
  textOf,
  isUsefulCommentText,
  normalizeHotComments,
};
