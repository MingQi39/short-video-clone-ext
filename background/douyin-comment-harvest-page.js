/**
 * 在抖音页面 MAIN world 执行（chrome.scripting.executeScript func）。
 * 必须自包含，不可依赖闭包或 import。
 */
export function harvestDouyinCommentsInPage(awemeId, limit = 10) {
  const cap = Math.max(1, Math.min(Number(limit) || 10, 20));

  const appendAbogus = (path) => {
    try {
      const signer =
        globalThis.byted_acrawler?.frontierSign || globalThis.byted_acrawler?.sign;
      if (typeof signer !== "function") return path;
      const qs = path.includes("?") ? path.split("?")[1] : "";
      const bogus = signer({ url: qs });
      if (!bogus) return path;
      return `${path}&a_bogus=${encodeURIComponent(bogus)}`;
    } catch {
      return path;
    }
  };

  const requestJson = (path) => {
    try {
      const url = appendAbogus(path.startsWith("http") ? path : `${location.origin}${path}`);
      const xhr = new XMLHttpRequest();
      xhr.open("GET", url, false);
      xhr.withCredentials = true;
      xhr.setRequestHeader("accept", "application/json, text/plain, */*");
      xhr.send(null);
      if (xhr.status < 200 || xhr.status >= 300 || !xhr.responseText) return null;
      const data = JSON.parse(xhr.responseText);
      if (data?.status_code != null && data.status_code !== 0) return null;
      return data;
    } catch {
      return null;
    }
  };

  const mapRow = (c) => {
    const replyTotal =
      Number(c?.reply_comment_total ?? c?.replyCommentTotal ?? c?.reply_total ?? 0) || 0;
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
        single && typeof single === "object" && (single.text || single.content) ? [single] : [];
    }
    return {
      id: c?.cid || c?.comment_id || c?.id,
      text: String(c?.text || c?.content || "").trim(),
      likes: c?.digg_count ?? c?.diggCount ?? c?.like_count ?? 0,
      replyTotal,
      replies: replies
        .map((r) => ({
          id: r?.cid || r?.comment_id || r?.id,
          text: String(r?.text || r?.content || "").trim(),
          likes: r?.digg_count ?? r?.diggCount ?? r?.like_count ?? 0,
        }))
        .filter((r) => r.text),
    };
  };

  const fetchReplies = (aweme, commentId) => {
    const params = new URLSearchParams({
      device_platform: "webapp",
      aid: "6383",
      channel: "channel_pc_web",
      pc_client_type: "1",
      item_id: aweme,
      comment_id: commentId,
      cursor: "0",
      count: "20",
      item_type: "0",
    });
    const data = requestJson(`/aweme/v1/web/comment/list/reply/?${params.toString()}`);
    if (!data) return [];
    return (data.comments || [])
      .map((r) => mapRow(r))
      .filter((r) => r.text);
  };

  const id = String(awemeId || "").trim();
  const structured = [];
  if (id) {
    const params = new URLSearchParams({
      device_platform: "webapp",
      aid: "6383",
      channel: "channel_pc_web",
      pc_client_type: "1",
      aweme_id: id,
      cursor: "0",
      count: String(Math.min(20, cap * 2)),
      item_type: "0",
    });
    const data = requestJson(`/aweme/v1/web/comment/list/?${params.toString()}`);
    for (const c of data?.comments || []) {
      const row = mapRow(c);
      if (!row.text) continue;
      const loaded = row.replies.length;
      if (row.replyTotal > loaded && row.id) {
        const extra = fetchReplies(id, row.id);
        if (extra.length) row.replies = extra;
      }
      structured.push(row);
      if (structured.length >= cap) break;
    }
  }
  return structured;
}