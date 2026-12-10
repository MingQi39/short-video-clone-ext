(function () {
  const X = globalThis.SVCExtract;
  if (!X) return;

  function extractDouyinPage() {
    const title =
      X.firstText([
        "h1",
        "[data-e2e='video-desc']",
        "[class*='title']",
        "[class*='Title']",
      ]) ||
      X.metaContent(["og:title", "twitter:title"]) ||
      document.title;

    const description =
      X.firstText([
        "[data-e2e='video-desc']",
        "[class*='desc']",
        "[class*='Desc']",
        "article",
      ]) || X.metaContent(["og:description", "description"]);

    const scriptText = [title, description].filter(Boolean).join("\n");
    const hotComments = X.collectComments();

    return X.buildPageContent({
      platform: "douyin",
      title,
      description,
      scriptText,
      hotComments,
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "EXTRACT_PAGE") return;
    try {
      sendResponse({ ok: true, payload: extractDouyinPage() });
    } catch (e) {
      sendResponse({ ok: false, error: String(e?.message || e) });
    }
    return true;
  });
})();
