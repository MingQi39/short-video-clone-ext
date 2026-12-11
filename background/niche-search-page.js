/**
 * 在抖音搜索页 MAIN world 执行。必须自包含，不可依赖闭包或 import。
 * 返回 [{ platform, title, likes, url }]。
 */
export async function collectDouyinHotInPage(keyword) {
  const noise =
    /^(登录|扫码登录|综合|视频|用户|直播|筛选|关注|搜索|相关搜索|最多点赞|最新发布|综合排序|首页|推荐)$/;

  function likesOf(raw) {
    if (typeof raw === "number" && Number.isFinite(raw)) return Math.round(raw);
    const s = String(raw ?? "").replace(/,/g, "").trim();
    const wan = s.match(/(\d+(?:\.\d+)?)\s*万/);
    if (wan) return Math.round(Number(wan[1]) * 10000);
    const n = s.match(/(\d+(?:\.\d+)?)/);
    return n ? Math.round(Number(n[1])) : 0;
  }

  function useful(title) {
    const t = String(title || "").replace(/\s+/g, " ").trim();
    if (t.length < 4 || t.length > 160) return false;
    if (noise.test(t)) return false;
    return true;
  }

  const out = [];
  const seen = new Set();
  function push(title, likes, url) {
    const t = String(title || "").replace(/\s+/g, " ").trim().slice(0, 160);
    if (!useful(t) || seen.has(t)) return;
    seen.add(t);
    out.push({
      platform: "douyin",
      title: t,
      likes: likesOf(likes),
      url: String(url || "").trim(),
    });
  }

  function walk(node, depth) {
    if (!node || depth > 7 || out.length >= 24) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node !== "object") return;
    const aweme =
      node.aweme_info ||
      node.awemeInfo ||
      (typeof node.desc === "string" && (node.statistics || node.stats) ? node : null);
    if (aweme && typeof aweme.desc === "string") {
      const stats = aweme.statistics || aweme.stats || {};
      const id = aweme.aweme_id || aweme.awemeId || "";
      push(
        aweme.desc,
        stats.digg_count ?? stats.diggCount ?? 0,
        id ? `https://www.douyin.com/video/${id}` : ""
      );
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === "object") walk(value, depth + 1);
    }
  }

  try {
    const params = new URLSearchParams({
      device_platform: "webapp",
      aid: "6383",
      channel: "channel_pc_web",
      search_channel: "aweme_video_web",
      keyword: String(keyword || "").trim(),
      search_source: "normal_search",
      query_correct_type: "1",
      is_filter_search: "0",
      offset: "0",
      count: "16",
      sort_type: "1",
      publish_time: "0",
      pc_client_type: "1",
    });
    const fromUrl = decodeURIComponent(
      (location.pathname.match(/\/search\/([^/?#]+)/) || [])[1] || ""
    );
    if (!params.get("keyword") && fromUrl) params.set("keyword", fromUrl);
    let path = `/aweme/v1/web/general/search/single/?${params.toString()}`;
    try {
      const signer = globalThis.byted_acrawler?.frontierSign || globalThis.byted_acrawler?.sign;
      if (typeof signer === "function") {
        const bogus = signer({ url: path.split("?")[1] || "" });
        if (bogus) path += `&a_bogus=${encodeURIComponent(bogus)}`;
      }
    } catch {
      /* 没有签名也试一次 */
    }
    const res = await fetch(`${location.origin}${path}`, {
      credentials: "include",
      headers: { accept: "application/json, text/plain, */*" },
    });
    if (res.ok) {
      const data = await res.json();
      if (!(data?.status_code != null && data.status_code !== 0)) walk(data, 0);
    }
  } catch {
    /* 接口失败就靠页面 */
  }

  const links = [...document.querySelectorAll('a[href*="/video/"]')].slice(0, 40);
  for (const link of links) {
    const card = link.closest("li") || link.parentElement || link;
    const lines = String(card.innerText || link.innerText || "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const title = lines.find((s) => useful(s)) || "";
    const blob = lines.join(" ");
    const wan = blob.match(/(\d+(?:\.\d+)?)\s*万/);
    const href = link.href || link.getAttribute("href") || "";
    push(title, wan ? wan[0] : 0, href);
  }

  out.sort((a, b) => b.likes - a.likes);
  return out.slice(0, 12);
}

/**
 * 在小红书搜索页 MAIN world 执行。必须自包含。
 */
export async function collectXhsHotInPage() {
  const noise =
    /^(登录|扫码登录|综合|视频|用户|直播|筛选|关注|搜索|相关搜索|最多点赞|最新发布|综合排序|首页|推荐|笔记|全部)$/;

  function likesOf(raw) {
    if (typeof raw === "number" && Number.isFinite(raw)) return Math.round(raw);
    const s = String(raw ?? "").replace(/,/g, "").trim();
    const wan = s.match(/(\d+(?:\.\d+)?)\s*万/);
    if (wan) return Math.round(Number(wan[1]) * 10000);
    const n = s.match(/(\d+(?:\.\d+)?)/);
    return n ? Math.round(Number(n[1])) : 0;
  }

  function useful(title) {
    const t = String(title || "").replace(/\s+/g, " ").trim();
    if (t.length < 4 || t.length > 160) return false;
    if (noise.test(t)) return false;
    return true;
  }

  const out = [];
  const seen = new Set();
  function push(title, likes, url) {
    const t = String(title || "").replace(/\s+/g, " ").trim().slice(0, 160);
    if (!useful(t) || seen.has(t)) return;
    seen.add(t);
    out.push({
      platform: "xhs",
      title: t,
      likes: likesOf(likes),
      url: String(url || "").trim(),
    });
  }

  function walk(node, depth) {
    if (!node || depth > 8 || out.length >= 24) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node !== "object") return;
    const card = node.noteCard || node.note_card || null;
    const title =
      card?.displayTitle ||
      card?.display_title ||
      card?.title ||
      node.displayTitle ||
      node.title ||
      "";
    const id = card?.noteId || card?.note_id || node.noteId || node.note_id || node.id || "";
    const interact = card?.interactInfo || card?.interact_info || node.interactInfo || {};
    const likes =
      interact.likedCount ??
      interact.liked_count ??
      card?.likedCount ??
      node.likedCount ??
      node.likes ??
      0;
    let headline = String(title || "").replace(/\s+/g, " ").trim();
    const desc = String(card?.desc || "").replace(/\s+/g, " ").trim();
    if (desc && headline && !headline.includes(desc.slice(0, 8))) {
      headline = `${headline} ${desc}`.slice(0, 160);
    }
    if (headline) {
      const noteId = String(id || "").trim();
      push(
        headline,
        likes,
        /^[a-f0-9]{16,}$/i.test(noteId) ? `https://www.xiaohongshu.com/explore/${noteId}` : ""
      );
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === "object") walk(value, depth + 1);
    }
  }

  try {
    if (globalThis.__INITIAL_STATE__) walk(globalThis.__INITIAL_STATE__, 0);
  } catch {
    /* ignore */
  }
  for (const script of document.scripts) {
    const text = script.textContent || "";
    if (!text.includes("displayTitle") && !text.includes("noteCard")) continue;
    const marker = text.indexOf("{");
    if (marker < 0) continue;
    try {
      walk(JSON.parse(text.slice(marker)), 0);
    } catch {
      /* 脚本不是纯 JSON */
    }
    if (out.length >= 8) break;
  }

  const cards = [
    ...document.querySelectorAll("section.note-item, a[href*='/explore/'], a[href*='/search_result/']"),
  ].slice(0, 40);
  for (const el of cards) {
    const titleEl = el.querySelector?.(".title, .footer .title, span.title");
    const alt = el.querySelector?.("img")?.getAttribute?.("alt") || "";
    const lines = String(titleEl?.innerText || el.innerText || alt || "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const title = lines.find((s) => useful(s)) || (useful(alt) ? alt : "");
    const countEl = el.querySelector?.(".like-wrapper .count, .count");
    const href = el.href || el.querySelector?.("a")?.href || "";
    push(title, countEl?.innerText || 0, href);
  }

  out.sort((a, b) => b.likes - a.likes);
  return out.slice(0, 12);
}
