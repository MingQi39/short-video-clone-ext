(function () {
  const NODE_ID = "svc-player-urls";

  function push(out, seen, value) {
    const href = String(value || "").trim();
    if (!/^https?:\/\//i.test(href) || seen.has(href)) return;
    seen.add(href);
    out.push(href);
  }

  function collect() {
    const out = [];
    const seen = new Set();
    const lists = [];
    const config = globalThis.player?.config;
    if (Array.isArray(config?.url)) lists.push(config.url);
    const defs = config?.definition?.list;
    if (Array.isArray(defs)) {
      for (const def of defs) {
        if (Array.isArray(def?.url)) lists.push(def.url);
      }
    }
    for (const list of lists) {
      for (const item of list) push(out, seen, item?.src || item);
    }
    const videos = document.querySelectorAll ? document.querySelectorAll("video") : [];
    for (const video of videos) push(out, seen, video.currentSrc || video.src);
    return out;
  }

  function publish() {
    const root = document.documentElement || document.head;
    if (!root) return;
    const urls = collect();
    if (!urls.length) return;
    let node = document.getElementById(NODE_ID);
    if (!node) {
      node = document.createElement("script");
      node.id = NODE_ID;
      node.type = "application/json";
      root.appendChild(node);
    }
    const next = JSON.stringify(urls);
    if (node.textContent !== next) node.textContent = next;
  }

  publish();
  setInterval(publish, 1000);
  document.addEventListener("play", publish, true);
})();
