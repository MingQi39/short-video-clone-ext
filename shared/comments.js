/**
 * 过滤抖音/小红书评论区里的时间地点、展开回复等 UI 噪声。
 */
const NOISE_EXACT = new Set([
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
  // 评论区骨架 / 懒加载占位（曾被误当成热评）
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

const NOISE_PATTERNS = [
  /^展开\d+\s*条回复$/,
  /^收起\d*\s*条回复$/,
  /^查看\d+\s*条回复$/,
  /^\d+\s*条回复$/,
  /^回复\s*\d*$/,
  /^赞\s*\d*$/,
  /^\d+\s*赞$/,
  // 5月前·安徽 / 3天前·广东 / 刚刚·上海
  /^(刚刚|昨天|前天|\d+\s*[秒分时天周月年]前)([·•].*)?$/,
  /^IP\s*属地[:：]?/,
  /^来自[·•]/,
  /^[\d.]+万?\s*(赞|回复|评论)?$/,
  /^(正在)?加载(中|评论)?[.…]*$/i,
  /^loading[.…]*$/i,
];

export function clipCommentText(raw, maxLen = 200) {
  const t = String(raw || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return "";
  if (t.length <= maxLen) return t;
  return t.slice(0, maxLen);
}

/** 去掉抖音评论区 DOM 整段文案里混入的昵称、时间属地、赞/回复等 UI */
export function cleanCommentBody(raw, options = {}) {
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
    if (NOISE_EXACT.has(head)) return s;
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
    if (useful.length) {
      return clipCommentText(useful.sort((a, b) => b.length - a.length)[0], 200);
    }
  }

  let one = stripUiTail(lines.join(" ") || t);
  if (peelName) one = peelNickname(one);
  return clipCommentText(one, 200);
}

export function isUsefulCommentText(raw) {
  const t = clipCommentText(raw, 200);
  if (!t) return false;
  if (t.length < 2) return false;
  if (NOISE_EXACT.has(t)) return false;
  if (/^https?:\/\//i.test(t)) return false;
  if (/^[@＠]/.test(t) && t.length < 20) return false;
  for (const re of NOISE_PATTERNS) {
    if (re.test(t)) return false;
  }
  // 纯表情/符号
  if (/^[\d\s·•\-_|/\\.~`!@#$%^&*()（）【】\[\]{}]+$/.test(t)) return false;
  return true;
}

export function normalizeHotComments(list, limit = 10) {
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

export function normalizeCommentCount(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }
  const text = String(value || "").trim().replace(/,/g, "");
  const match = text.match(/([\d.]+)\s*(万|w|k|千)?/i);
  if (!match) return 0;
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return 0;
  const unit = String(match[2] || "").toLowerCase();
  const multiplier =
    unit === "万" || unit === "w" ? 10000 : unit === "千" || unit === "k" ? 1000 : 1;
  return Math.max(0, Math.round(n * multiplier));
}

/**
 * 把字符串或 {text, likes, replies} 统一成树形评论。
 * @returns {Array<{text: string, likes: number, collects: number, replies: Array}>}
 */
export function normalizeCommentTree(list, limit = 10) {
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
          replies: normalizeNodes(replies, depth + 1),
        };
      }
      if (node) out.push(node);
    }
    return out;
  };
  return normalizeNodes(list, 0);
}

export function countCommentTree(tree, depth = 0) {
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

/** 纯文本：用于隐藏字段/编辑文本，不展示点赞数 */
export function commentTreeToText(tree) {
  const lines = [];
  const walk = (nodes, prefix = "") => {
    for (const node of nodes || []) {
      const text = typeof node === "string" ? node : node?.text || "";
      if (!text) continue;
      lines.push(`${prefix}${text}`);
      if (node && typeof node === "object") {
        walk(node.replies || [], `${prefix}  `);
      }
    }
  };
  walk(tree);
  return lines.join("\n");
}

/** 给模型/复制用的文本：带点赞、收藏和回复层级 */
export function formatCommentTreeForPrompt(tree) {
  const lines = [];
  const walk = (nodes, depth = 0) => {
    for (const node of nodes || []) {
      const text = typeof node === "string" ? node : node?.text || "";
      if (!text) continue;
      const stats = [];
      if (node && typeof node === "object") {
        if (node.likes) stats.push(`赞${node.likes}`);
        if (node.collects) stats.push(`收藏${node.collects}`);
      }
      const suffix = stats.length ? `（${stats.join("，")}）` : "";
      lines.push(`${"  ".repeat(depth)}- ${text}${suffix}`);
      if (node && typeof node === "object" && node.replies?.length) {
        walk(node.replies, depth + 1);
      }
    }
  };
  walk(tree);
  return lines.join("\n");
}
