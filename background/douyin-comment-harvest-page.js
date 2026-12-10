/**
 * 在抖音页面 MAIN world 执行（chrome.scripting.executeScript func）。
 * 必须自包含，不可依赖闭包或 import。
 */
export function harvestDouyinCommentsInPage(awemeId, limit = 10) {
  const cap = Math.max(1, Math.min(Number(limit) || 10, 20));

  const textOf = (el) => (el?.innerText || el?.textContent || "").trim();

  const isVisible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 24 && r.height > 12 && r.bottom > 0 && r.top < window.innerHeight;
  };

  const getCommentRoot = () => {
    const active = document.querySelector('[data-e2e="feed-active-video"]');
    if (active) {
      const list = active.querySelector('[data-e2e="comment-list"]');
      if (list && isVisible(list)) return list;
    }
    const lists = [...document.querySelectorAll('[data-e2e="comment-list"]')];
    const visibleList = lists.find(isVisible);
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
  };

  const domTexts = [];
  const root = getCommentRoot();
  const items = root.querySelectorAll(
    '[data-e2e="comment-item"]:not([data-e2e="comment-item"] [data-e2e="comment-item"])'
  );
  items.forEach((item) => {
    const content =
      item.querySelector('[data-e2e="comment-content"]') ||
      item.querySelector('[class*="CommentContent"]') ||
      item.querySelector('[class*="comment-content"]') ||
      item;
    const t = textOf(content);
    if (t) domTexts.push(t);
  });

  const apiTexts = [];
  const id = String(awemeId || "").trim();
  if (id) {
    try {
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
      let path = `/aweme/v1/web/comment/list/?${params.toString()}`;
      const signer =
        globalThis.byted_acrawler?.frontierSign || globalThis.byted_acrawler?.sign;
      if (typeof signer === "function") {
        const qs = path.split("?")[1] || "";
        const bogus = signer({ url: qs });
        if (bogus) path += `&a_bogus=${encodeURIComponent(bogus)}`;
      }
      const url = path.startsWith("http") ? path : `${location.origin}${path}`;
      const xhr = new XMLHttpRequest();
      xhr.open("GET", url, false);
      xhr.withCredentials = true;
      xhr.setRequestHeader("accept", "application/json, text/plain, */*");
      xhr.send(null);
      if (xhr.status >= 200 && xhr.status < 300 && xhr.responseText) {
        const data = JSON.parse(xhr.responseText);
        if (data?.status_code == null || data.status_code === 0) {
          for (const c of data.comments || []) {
            const t = c?.text || c?.content || "";
            if (t) apiTexts.push(String(t));
          }
        }
      }
    } catch {
      /* ignore */
    }
  }

  const merged = [...domTexts, ...apiTexts];
  const uniq = [];
  const seen = new Set();
  for (const t of merged) {
    const key = t.replace(/\s+/g, " ").trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    uniq.push(key);
    if (uniq.length >= cap * 3) break;
  }
  return uniq;
}