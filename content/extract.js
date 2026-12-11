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

/** 解析 WebVTT / SRT / JSON utterances 为纯文本字幕 */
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
  const out = [];
  for (const line of text.split(/\r?\n/)) {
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

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** 与 shared/comments.js 保持同步（content script 非 module） */
function stripLeadingCommentEllipsis(raw) {
  return String(raw || "")
    .replace(/^(\.{3}|…)+\s*/, "")
    .replace(/\s+(\.{3}|…)+\s*$/u, "")
    .trim();
}

function commentTextLooksTruncated(raw) {
  const t = String(raw || "").replace(/\s+/g, " ").trim();
  if (!t) return false;
  return /^(\.{3}|…)/.test(t) || /(\.{3}|…)$/.test(t);
}

function commentsLikelySame(a, b) {
  const left = stripLeadingCommentEllipsis(a);
  const right = stripLeadingCommentEllipsis(b);
  if (!left || !right) return false;
  if (left === right) return true;
  const short = left.length <= right.length ? left : right;
  const long = left.length <= right.length ? right : left;
  if (short.length < 8) return false;
  if (long.startsWith(short) || short.startsWith(long)) return true;
  return short.length >= 12 && long.includes(short.slice(0, Math.min(24, short.length)));
}

function pickBetterCommentText(a, b) {
  const left = stripLeadingCommentEllipsis(a);
  const right = stripLeadingCommentEllipsis(b);
  if (!left) return right;
  if (!right) return left;
  if (left === right) return left;
  if (left.includes(right) && left.length > right.length) return left;
  if (right.includes(left) && right.length > left.length) return right;
  if (commentTextLooksTruncated(left) && !commentTextLooksTruncated(right)) return right;
  if (commentTextLooksTruncated(right) && !commentTextLooksTruncated(left)) return left;
  return left.length >= right.length ? left : right;
}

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
function cleanCommentBody(raw, options = {}) {
  const peelName = options.peelName !== false;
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
  const cleanedLines = lines
    .map((line) => (peelName ? peelNickname(stripUiTail(line)) : stripUiTail(line)))
    .filter(Boolean);
  if (cleanedLines.length > 1) {
    const useful = cleanedLines.filter(isUsefulCommentText);
    if (useful.length) return clipCommentText(useful.sort((a, b) => b.length - a.length)[0], 200);
  }
  let one = stripUiTail(lines.join(" ") || t);
  if (peelName) one = peelNickname(one);
  if (String(location.hostname || "").toLowerCase().includes("douyin.com")) {
    one = stripLeadingCommentEllipsis(one);
  }
  return clipCommentText(one, 200);
}

function mergeCommentTrees(sources, limit = 10) {
  const bucket = new Map();
  const order = [];

  const remember = (key) => {
    if (!bucket.has(key)) order.push(key);
    return key;
  };

  const findSimilarTextKey = (text) => {
    for (const key of order) {
      if (!String(key).startsWith("text:")) continue;
      const node = bucket.get(key);
      if (node && commentsLikelySame(node.text, text)) return key;
    }
    return "";
  };

  const promoteKey = (fromKey, toKey) => {
    if (fromKey === toKey || !bucket.has(fromKey)) return toKey;
    const node = bucket.get(fromKey);
    bucket.delete(fromKey);
    const idx = order.indexOf(fromKey);
    if (idx >= 0) order.splice(idx, 1);
    if (!bucket.has(toKey)) {
      bucket.set(toKey, node);
      remember(toKey);
    } else {
      const prev = bucket.get(toKey);
      prev.text = pickBetterCommentText(prev.text, node.text);
      prev.likes = Math.max(prev.likes || 0, node.likes || 0);
      prev.collects = Math.max(prev.collects || 0, node.collects || 0);
      prev._replyItems = [...(prev._replyItems || []), ...(node._replyItems || [])];
    }
    return toKey;
  };

  const ingestNode = (item, depth = 0) => {
    if (depth > 3) return;
    if (typeof item === "string") {
      const text = cleanCommentBody(item);
      if (!text) return;
      const similar = findSimilarTextKey(text);
      const key = similar || remember(`text:${text.slice(0, 48)}:${text.length}`);
      const prev = bucket.get(key);
      if (!prev) bucket.set(key, { text, likes: 0, collects: 0, replies: [], _replyItems: [] });
      else prev.text = pickBetterCommentText(prev.text, text);
      return;
    }
    if (!item || typeof item !== "object") return;

    const text = cleanCommentBody(
      item.text ?? item.content ?? item.body ?? item.comment_text ?? "",
      { peelName: false }
    );
    if (!text) return;
    const id = item.id ?? item.cid ?? item.commentId ?? item.comment_id;
    let key = id != null ? `id:${id}` : findSimilarTextKey(text) || `text:${text.slice(0, 48)}:${text.length}`;
    if (id != null) {
      const similar = findSimilarTextKey(text);
      if (similar && similar !== key) key = promoteKey(similar, remember(key));
      else remember(key);
    } else {
      key = remember(key);
    }

    const replySource =
      item.replies ||
      item.children ||
      item.subComments ||
      item.sub_comments ||
      item.reply_comment?.comments ||
      item.replyComment?.comments ||
      item.reply_comment ||
      item.replyComment ||
      [];
    const replyList = Array.isArray(replySource)
      ? replySource
      : replySource
        ? [replySource]
        : [];

    const replyTotal = normalizeCommentCount(
      item.replyTotal ??
        item.reply_comment_total ??
        item.replyCommentTotal ??
        item.reply_total
    );
    const prev = bucket.get(key);
    if (!prev) {
      bucket.set(key, {
        text,
        likes: normalizeCommentCount(
          item.likes ??
            item.likeCount ??
            item.like_count ??
            item.digg_count ??
            item.diggCount
        ),
        collects: normalizeCommentCount(
          item.collects ??
            item.collectCount ??
            item.collect_count ??
            item.collectedCount
        ),
        replyTotal,
        replies: [],
        _replyItems: [],
      });
    } else {
      prev.text = pickBetterCommentText(prev.text, text);
      prev.likes = Math.max(
        prev.likes || 0,
        normalizeCommentCount(item.digg_count ?? item.likes ?? item.like_count)
      );
      prev.replyTotal = Math.max(prev.replyTotal || 0, replyTotal);
    }
    const slot = bucket.get(key);
    slot._replyItems.push(...replyList);
  };

  for (const source of sources || []) {
    if (!Array.isArray(source)) continue;
    for (const item of source) ingestNode(item, 0);
  }

  const merged = [];
  for (const key of order) {
    if (merged.length >= limit) break;
    const node = bucket.get(key);
    if (!node) continue;
    const replies = mergeCommentTrees([node._replyItems || []], Math.max(limit, 20));
    const { _replyItems, ...rest } = node;
    merged.push({ ...rest, replies });
  }
  return normalizeCommentTree(merged, limit);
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

const COMMENT_NUMERIC_RE = /^[\d\s.,+万wWkK赞点]+$/;

function commentTextFromItem(el) {
  if (!el) return "";
  const host = String(location.hostname || "").toLowerCase();
  const isDouyin = host.includes("douyin.com");
  const isXhs = host.includes("xiaohongshu.com");

  const douyinSelectors = [
    '[data-e2e="comment-content"]',
    '[data-e2e="comment-level-1"]',
    '[class*="CommentContent"]',
    '[class*="comment-content"]',
    '[class*="CommentText"]',
    '[class*="comment-text"]',
    "p",
  ];
  const xhsSelectors = [
    ".comment-item .content",
    ".comment-item .note-text",
    ".comment-content .note-text",
    ".comment-content",
    '[class*="comment-content"] .note-text',
    '[class*="comment-content"]',
    '[class*="CommentContent"] .note-text',
    '[class*="CommentContent"]',
    '[class*="comment-item"] [class*="note-text"]',
    '[class*="CommentItem"] [class*="note-text"]',
    '[class*="comment-item"] [class*="content"]',
    '[class*="CommentItem"] [class*="Content"]',
    '[class*="note-text"]',
    '[class*="CommentText"]',
    '[class*="comment-text"]',
    "p",
  ];
  const selectors = isDouyin
    ? douyinSelectors
    : isXhs
      ? xhsSelectors
      : [...douyinSelectors, ...xhsSelectors];

  let preferredText = "";
  if (isDouyin) {
    for (const sel of selectors) {
      const node = el.querySelector?.(sel);
      if (!node) continue;
      const t = textOf(node);
      if (!t) continue;
      if (COMMENT_NUMERIC_RE.test(t)) continue;
      if (/^(\.{3}|…)$/u.test(t)) continue;
      preferredText = t;
      break;
    }
  } else {
    const preferred = el.querySelector?.(selectors.join(","));
    preferredText = preferred ? textOf(preferred) : "";
  }
  const numericOnly = isDouyin && COMMENT_NUMERIC_RE.test(preferredText);
  if (preferredText && !numericOnly) return preferredText;

  const clone = el.cloneNode(true);
  clone
    .querySelectorAll(
      [
        "button",
        "svg",
        "img",
        'a[href*="/user/"]',
        '[data-e2e*="like"]',
        '[data-e2e*="reply"]',
        '[class*="Reply"]',
        '[class*="reply"]',
        '[class*="Like"]',
        '[class*="like"]',
        '[class*="Time"]',
        '[class*="time"]',
        '[class*="Date"]',
        '[class*="date"]',
        '[class*="Action"]',
        '[class*="action"]',
        '[class*="Avatar"]',
        '[class*="avatar"]',
        '[class*="Author"]',
        '[class*="author"]',
        '[class*="Nickname"]',
        '[class*="nickname"]',
        '[class*="UserName"]',
        '[class*="user-name"]',
        '[class*="userName"]',
        '[class*="username"]',
        '[class*="user-info"]',
        '[class*="userInfo"]',
        '[class*="UserInfo"]',
        '[class*="userinfo"]',
        '[class*="Header"]',
        '[class*="header"]',
        '[class*="Footer"]',
        '[class*="footer"]',
        '[class*="Location"]',
        '[class*="location"]',
        '[class*="Follow"]',
        '[class*="follow"]',
        '[class*="Count"]',
        '[class*="count"]',
      ].join(",")
    )
    .forEach((n) => n.remove());
  const cloneText = textOf(clone);
  // 抖音改版后某些节点会把点赞数误当正文：有非数字文本时改用整条评论去噪。
  if (cloneText && !COMMENT_NUMERIC_RE.test(cloneText)) return cloneText;
  if (isDouyin && numericOnly) return "";
  return preferredText || cloneText;
}

function normalizeCommentCount(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }
  const text = String(value || "").trim().replace(/,/g, "");
  const match = text.match(/([\d.]+)\s*(万|w|k|千)?/i);
  if (!match) return 0;
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return 0;
  const unit = String(match[2] || "").toLowerCase();
  const multiplier = unit === "万" || unit === "w" ? 10000 : unit === "千" || unit === "k" ? 1000 : 1;
  return Math.max(0, Math.round(n * multiplier));
}

function normalizeCommentTree(list, limit = 10) {
  const normalizeNodes = (nodes, depth = 0) => {
    if (!Array.isArray(nodes) || depth > 3) return [];
    const out = [];
    const seen = new Set();
    for (const item of nodes) {
      if (out.length >= limit) break;
      let node = null;
      if (typeof item === "string") {
        const text = cleanCommentBody(item);
        if (!text || seen.has(text)) continue;
        seen.add(text);
        node = { text, likes: 0, collects: 0, replies: [] };
      } else if (item && typeof item === "object") {
        const text = cleanCommentBody(
          item.text ?? item.content ?? item.body ?? item.comment_text ?? "",
          { peelName: false }
        );
        if (!text) continue;
        const id = item.id ?? item.cid ?? item.commentId ?? item.comment_id;
        const key = id != null ? `id:${id}` : `text:${text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const replySource =
          item.replies ||
          item.children ||
          item.subComments ||
          item.sub_comments ||
          item.reply_comment?.comments ||
          item.replyComment?.comments ||
          item.reply_comment ||
          item.replyComment ||
          [];
        const replies = Array.isArray(replySource)
          ? replySource
          : replySource
            ? [replySource]
            : [];
        node = {
          text,
          likes: normalizeCommentCount(
            item.likes ??
              item.likeCount ??
              item.like_count ??
              item.digg_count ??
              item.diggCount
          ),
          collects: normalizeCommentCount(
            item.collects ??
              item.collectCount ??
              item.collect_count ??
              item.collectedCount
          ),
          replyTotal: normalizeCommentCount(
            item.replyTotal ??
              item.reply_comment_total ??
              item.replyCommentTotal ??
              item.reply_total
          ),
          replies: normalizeNodes(replies, depth + 1),
        };
      }
      if (node) out.push(node);
    }
    return out;
  };
  return normalizeNodes(list, 0);
}

/** 只找属于当前评论自己的节点，避免把回复里的点赞算到父评论 */
function findOwnDescendant(el, selector, itemSelector) {
  if (!el || !selector) return null;
  for (const node of el.querySelectorAll(selector)) {
    let parent = node.parentElement;
    while (parent && parent !== el) {
      if (parent.matches?.(itemSelector)) break;
      parent = parent.parentElement;
    }
    if (parent === el) return node;
  }
  return null;
}

function directNestedCommentItems(el, itemSelector) {
  return [...el.querySelectorAll(itemSelector)].filter((child) => {
    let parent = child.parentElement;
    while (parent && parent !== el) {
      if (parent.matches?.(itemSelector)) return false;
      parent = parent.parentElement;
    }
    return parent === el;
  });
}

function isNestedCommentItem(el, itemSelector) {
  let parent = el?.parentElement;
  while (parent) {
    if (parent.matches?.(itemSelector)) return true;
    parent = parent.parentElement;
  }
  return false;
}

const COMMENT_LIKE_SELECTORS = [
  '[data-e2e="comment-like-count"]',
  '[data-e2e*="like-count"]',
  '[class*="like-count"]',
  '[class*="LikeCount"]',
  '[class*="like-wrapper"]',
  '[class*="LikeWrapper"]',
  '[class*="digg"]',
  '[class*="Digg"]',
];

const COMMENT_COLLECT_SELECTORS = [
  '[data-e2e*="collect"]',
  '[class*="collect-count"]',
  '[class*="CollectCount"]',
  '[class*="collect-wrapper"]',
  '[class*="CollectWrapper"]',
];

function commentNodeFromItem(el, itemSelector, depth = 0) {
  if (!el || depth > 3) return null;
  const text = cleanCommentBody(commentTextFromItem(el), { peelName: false });
  if (!text) return null;

  let likes = 0;
  for (const selector of COMMENT_LIKE_SELECTORS) {
    const node = findOwnDescendant(el, selector, itemSelector);
    if (!node) continue;
    likes = normalizeCommentCount(textOf(node));
    if (likes) break;
  }

  let collects = 0;
  for (const selector of COMMENT_COLLECT_SELECTORS) {
    const node = findOwnDescendant(el, selector, itemSelector);
    if (!node) continue;
    collects = normalizeCommentCount(textOf(node));
    if (collects) break;
  }

  let replies = directNestedCommentItems(el, itemSelector)
    .map((child) => commentNodeFromItem(child, itemSelector, depth + 1))
    .filter(Boolean);

  const host = String(location.hostname || "").toLowerCase();
  if (host.includes("douyin.com") && !replies.length) {
    const replyContainer = douyinNextReplyContainer(el);
    if (replyContainer) {
      replies = douyinDirectReplyItems(replyContainer, itemSelector)
        .map((child) => commentNodeFromItem(child, itemSelector, depth + 1))
        .filter(Boolean);
    }
  }

  return { text, likes, collects, replies };
}

function countCommentTree(tree, depth = 0) {
  if (!Array.isArray(tree) || depth > 3) return 0;
  return tree.reduce(
    (sum, node) =>
      sum +
      1 +
      (Array.isArray(node?.replies)
        ? countCommentTree(node.replies, depth + 1)
        : 0),
    0
  );
}

/** 抖音子回复常在兄弟容器里，未展开时 DOM 里只有「展开 N 条回复」 */
function douyinNextReplyContainer(el) {
  let sibling = el?.nextElementSibling;
  while (sibling) {
    if (
      sibling.matches?.(
        '[data-e2e="comment-reply-list"], [class*="replyContainer"], [class*="ReplyContainer"], [class*="reply-container"], [class*="subComment"], [class*="SubComment"]'
      )
    ) {
      return sibling;
    }
    if (sibling.querySelector?.('[data-e2e="comment-item"]')) return sibling;
    if (sibling.matches?.('[data-e2e="comment-item"]')) break;
    sibling = sibling.nextElementSibling;
  }
  return null;
}

function douyinDirectReplyItems(container, itemSelector) {
  return [...container.querySelectorAll(itemSelector)].filter((item) => {
    let parent = item.parentElement;
    while (parent && parent !== container) {
      if (parent.matches?.(itemSelector)) return false;
      parent = parent.parentElement;
    }
    return parent === container;
  });
}

/** 小红书回复容器是父评论 .comment-item 的兄弟节点，而不是子节点 */
function xhsNextReplyContainer(el) {
  let sibling = el?.nextElementSibling;
  if (sibling?.classList?.contains("reply-container")) return sibling;
  const parent = el?.parentElement;
  if (!parent) return null;
  const children = [...parent.children];
  const index = children.indexOf(el);
  for (let i = index + 1; i < children.length; i += 1) {
    const child = children[i];
    if (child.classList?.contains("reply-container")) return child;
    if (child.classList?.contains("comment-item")) break;
  }
  return null;
}

/** 只取当前回复容器这一层的评论，排除更深层回复 */
function xhsDirectReplyItems(container) {
  return [...container.querySelectorAll(".comment-item")].filter((item) => {
    let parent = item.parentElement;
    while (parent && parent !== container) {
      if (parent.classList?.contains("reply-container")) return false;
      parent = parent.parentElement;
    }
    return parent === container;
  });
}

function commentNodeFromXhsItem(el, depth = 0) {
  const node = commentNodeFromItem(el, ".comment-item", depth);
  if (!node) return null;
  if (depth > 3) return node;
  const replyContainer = xhsNextReplyContainer(el);
  node.replies = replyContainer
    ? xhsDirectReplyItems(replyContainer)
        .map((child) => commentNodeFromXhsItem(child, depth + 1))
        .filter(Boolean)
    : [];
  return node;
}

function usefulCommentCountFromDom(minUseful = 1, limit = 10) {
  return countCommentTree(collectCommentsFromDom(limit)) >= minUseful;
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
  const host = String(location.hostname || "").toLowerCase();
  const itemSelectors = host.includes("xiaohongshu.com")
    ? [".comment-item", '[class*="CommentItem"]', '[class*="comment-item"]']
    : [
        '[data-e2e="comment-item"]',
        '[class*="CommentItem"]',
        '[class*="comment-item"]',
        'li[class*="comment"]',
      ];

  if (host.includes("xiaohongshu.com")) {
    let all = [];
    try {
      all = [...root.querySelectorAll(".comment-item")];
    } catch {
      all = [];
    }
    const topLevel = all.filter(
      (el) =>
        !el.closest?.(".reply-container") &&
        !isNestedCommentItem(el, ".comment-item")
    );
    const tree = [];
    for (const el of topLevel) {
      const node = commentNodeFromXhsItem(el);
      if (node) tree.push(node);
      if (tree.length >= limit) break;
    }
    if (tree.length) return normalizeCommentTree(tree, limit);
  }

  for (const itemSelector of itemSelectors) {
    let items = [];
    try {
      items = [...root.querySelectorAll(itemSelector)];
    } catch {
      continue;
    }
    if (!items.length) continue;
    const topLevel = items.filter((el) => !isNestedCommentItem(el, itemSelector));
    const tree = [];
    for (const el of topLevel) {
      const node = commentNodeFromItem(el, itemSelector);
      if (node) tree.push(node);
      if (tree.length >= limit) break;
    }
    if (tree.length) return normalizeCommentTree(tree, limit);
  }

  // 找不到结构化评论节点时，退回纯文本采集，但保留去噪逻辑。
  const raw = [];
  const loose = [
    '[data-e2e="comment-content"]',
    '[class*="CommentContent"]',
    '[class*="comment-content"]',
    '[class*="CommentText"]',
    ".comment-item .content",
  ];
  for (const selector of loose) {
    try {
      root.querySelectorAll(selector).forEach((el) => {
        const text = textOf(el);
        if (text) raw.push(text);
      });
    } catch {
      /* ignore */
    }
  }
  return normalizeCommentTree(raw, limit);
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
          if (looksComment) {
            found.push({
              id: item.cid || item.comment_id || item.id || item.commentId,
              text: String(t),
              likes:
                item.digg_count ??
                item.diggCount ??
                item.like_count ??
                item.likeCount,
              replies:
                item.reply_comment?.comments ||
                item.replyComment?.comments ||
                item.replies ||
                [],
            });
          }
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
  return normalizeCommentTree(found, limit);
}

async function collectComments(limit = 10) {
  await ensureCommentPanelOpen();
  let out = collectCommentsFromDom(limit);
  // 评论区常先出「加载中」占位：过滤后为空时多等几轮再采
  for (let i = 0; i < 8 && countCommentTree(out) < Math.min(3, limit); i++) {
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
    hotComments: normalizeCommentTree(
      Array.isArray(partial.hotComments) ? partial.hotComments : [],
      10
    ),
    contentId: String(partial.contentId || "").trim(),
    capturedAt: new Date().toISOString(),
  };
}

globalThis.SVCExtract = {
  detectPlatform,
  firstText,
  metaContent,
  parseSubtitleText,
  collectComments,
  collectCommentsFromDom,
  collectCommentsFromJson,
  normalizeCommentTree,
  normalizeCommentCount,
  countCommentTree,
  buildPageContent,
  textOf,
  isUsefulCommentText,
  normalizeHotComments,
  mergeCommentTrees,
};
