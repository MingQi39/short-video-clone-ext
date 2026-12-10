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

/** 与 shared/comments.js 保持同步（content script 非 module） */
function isUsefulCommentText(raw) {
  const t = String(raw || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return false;
  if (t.length < 2 || t.length > 180) return false;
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
  ];
  for (const re of patterns) {
    if (re.test(t)) return false;
  }
  if (/^[\d\s·•\-_|/\\.~`!@#$%^&*()（）【】\[\]{}]+$/.test(t)) return false;
  return true;
}

function normalizeHotComments(list, limit = 10) {
  const out = [];
  const seen = new Set();
  for (const item of list || []) {
    const t = String(item || "")
      .replace(/\s+/g, " ")
      .trim();
    if (!isUsefulCommentText(t) || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}

function collectComments(limit = 8) {
  // 优先评论正文节点，避免扫到时间/地点/展开回复等附属 span
  const preferred = [
    '[data-e2e="comment-item"] [data-e2e="comment-content"]',
    '[data-e2e="comment-content"]',
    '[data-e2e="comment-level-1"] [class*="content"]',
    '[class*="CommentContent"]',
    '[class*="comment-content"]',
    '[class*="CommentText"]',
    '[class*="comment-text"]',
  ];
  const fallback = [
    '[data-e2e="comment-item"] p',
    "[class*='comment-item'] p",
    "[class*='CommentItem'] p",
  ];

  const raw = [];
  const pushFrom = (sels) => {
    for (const sel of sels) {
      try {
        document.querySelectorAll(sel).forEach((el) => {
          const t = textOf(el);
          if (t) raw.push(t);
        });
      } catch {
        /* ignore */
      }
    }
  };

  pushFrom(preferred);
  let out = normalizeHotComments(raw, limit);
  if (out.length < Math.min(3, limit)) {
    pushFrom(fallback);
    out = normalizeHotComments(raw, limit);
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
  buildPageContent,
  textOf,
  isUsefulCommentText,
  normalizeHotComments,
};
