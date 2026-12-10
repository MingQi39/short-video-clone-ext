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

function collectComments(limit = 8) {
  const sels = [
    "[class*='comment'] p",
    "[class*='Comment'] span",
    "div[data-e2e*='comment'] span",
  ];
  const out = [];
  const seen = new Set();
  for (const sel of sels) {
    document.querySelectorAll(sel).forEach((el) => {
      const t = textOf(el);
      if (t && t.length > 4 && t.length < 200 && !seen.has(t)) {
        seen.add(t);
        out.push(t);
      }
    });
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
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
    hotComments: Array.isArray(partial.hotComments) ? partial.hotComments : [],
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
};
