(function () {
  const X = globalThis.SVCExtract;
  if (!X) return;

  function extractXhsPage() {
    const title =
      X.firstText([
        "#detail-title",
        "[id*='title']",
        "h1",
        "[class*='title']",
      ]) ||
      X.metaContent(["og:title"]) ||
      document.title;

    const description =
      X.firstText([
        "#detail-desc",
        "[id*='desc']",
        "[class*='desc']",
        "[class*='note-text']",
        "article",
      ]) || X.metaContent(["og:description", "description"]);

    const scriptText = [title, description].filter(Boolean).join("\n");
    const hotComments = X.collectComments();

    return X.buildPageContent({
      platform: "xhs",
      title,
      description,
      scriptText,
      hotComments,
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "EXTRACT_PAGE") return;
    try {
      sendResponse({ ok: true, payload: extractXhsPage() });
    } catch (e) {
      sendResponse({ ok: false, error: String(e?.message || e) });
    }
    return true;
  });
})();
