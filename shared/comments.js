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
];

export function isUsefulCommentText(raw) {
  const t = String(raw || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return false;
  if (t.length < 2 || t.length > 180) return false;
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
