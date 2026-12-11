export function detectPlatform(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (host.includes("douyin.com")) return "douyin";
  if (host.includes("xiaohongshu.com")) return "xhs";
  return "unknown";
}

export function emptyPageContent(partial = {}) {
  return {
    platform: partial.platform || "unknown",
    url: partial.url || "",
    contentId: String(partial.contentId || "").trim(),
    title: partial.title || "",
    description: partial.description || "",
    scriptText: partial.scriptText || "",
    author: partial.author || "",
    scriptSource: partial.scriptSource || "",
    mediaUrl: partial.mediaUrl || "",
    mediaFormat: partial.mediaFormat || "",
    mediaCandidates: Array.isArray(partial.mediaCandidates) ? partial.mediaCandidates : [],
    hotComments: Array.isArray(partial.hotComments) ? partial.hotComments : [],
    capturedAt: partial.capturedAt || new Date().toISOString(),
  };
}
