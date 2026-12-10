/**
 * 从抖音网页内嵌 JSON 中定位 aweme 详情（字段结构会变，做宽容匹配）。
 */
export function findAwemeDetail(node, depth = 0) {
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

export function captionFromAweme(detail) {
  if (!detail) return { desc: "", nickname: "", title: "" };
  const desc = String(detail.desc || detail.caption || "").trim();
  const nickname = String(
    detail.author?.nickname ||
      detail.authorInfo?.nickname ||
      detail.author?.nick_name ||
      ""
  ).trim();
  // 抖音作品通常无独立标题：用文案首行/前 40 字作为标题，绝不回退成作者昵称
  const firstLine = desc.split(/\n/)[0]?.trim() || "";
  const title = firstLine.slice(0, 60) || desc.slice(0, 60);
  return { desc, nickname, title };
}

export function parseRenderDataText(raw) {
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
