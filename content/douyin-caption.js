/** Content script 用：与 shared/douyin-caption.js 保持同步 */
(function () {
  function stripHashtags(text) {
    return String(text || "")
      .replace(/#[^\s#]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeClauseKey(text) {
    return String(text || "").replace(/\s+/g, "");
  }

  function collapseAdjacentDuplicatePhrase(s) {
    let prev = "";
    let cur = String(s || "").trim();
    while (cur !== prev) {
      prev = cur;
      cur = cur.replace(/(.{4,48}?)\s*\1+/g, "$1");
      const m = cur.match(/^(.{4,32}?)([，,、\s]+)\1/);
      if (m) {
        const trimmed = cur.slice(m[1].length + m[2].length).trim();
        if (trimmed) cur = trimmed;
      }
    }
    return cur;
  }

  function peelStickerFromFirstClause(parts) {
    if (!Array.isArray(parts) || parts.length < 2) return parts;
    const hook = String(parts[1] || "").trim();
    const hookKey = normalizeClauseKey(hook);
    if (hookKey.length < 6) return parts;
    let first = String(parts[0] || "").trim();
    const idx = first.indexOf(hook);
    if (idx >= 0) {
      const leftover = `${first.slice(0, idx)} ${first.slice(idx + hook.length)}`
        .replace(/\s+/g, " ")
        .trim();
      if (leftover) parts[0] = leftover;
    }
    return parts;
  }

  function dedupeRepeatedClauses(s) {
    let parts = String(s || "")
      .split(/[，,。！？!?；;]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length <= 1) return collapseAdjacentDuplicatePhrase(s);
    parts = peelStickerFromFirstClause(parts);

    const out = [];
    for (const part of parts) {
      const key = normalizeClauseKey(part);
      if (!key) continue;
      const dup = out.some((prev) => {
        const pk = normalizeClauseKey(prev);
        if (pk === key) return true;
        if (key.length >= 6 && pk.includes(key)) return true;
        if (pk.length >= 6 && key.includes(pk)) return true;
        return false;
      });
      if (!dup) out.push(part);
    }
    if (out.length > 1) return out.join("，");
    if (out.length === 1) return out[0];
    return collapseAdjacentDuplicatePhrase(s);
  }

  function collapseDouyinDuplicateText(raw) {
    let s = String(raw || "").replace(/\r\n/g, "\n").trim();
    s = s.replace(/\s+/g, " ").trim();
    if (!s) return "";

    const glued = s.match(/^(.{2,40}?)\s+([\s\S]+)$/);
    if (glued) {
      const head = glued[1].trim();
      const tail = glued[2].trim();
      if (tail.length > head.length && tail.includes(head)) {
        s = tail;
      }
    }

    return dedupeRepeatedClauses(s).trim();
  }

  function cleanDouyinDescription(raw) {
    return collapseDouyinDuplicateText(raw);
  }

  function douyinTitleFromDescription(desc) {
    const cleaned = stripHashtags(collapseDouyinDuplicateText(desc));
    if (!cleaned) return "";

    const clauses = cleaned
      .split(/[，,]/)
      .map((c) => c.trim())
      .filter(Boolean);
    let title = clauses[0] || cleaned;
    if (title.length <= 3 && clauses[1]) title = clauses[1];

    const firstSentence = title.split(/[!！?？。\n]/)[0]?.trim() || title;
    return firstSentence.slice(0, 40);
  }

  function buildDouyinTitleAndDescription(raw) {
    const description = collapseDouyinDuplicateText(raw);
    const title = douyinTitleFromDescription(description);
    return { title, description };
  }

  globalThis.SVCDouyinCaption = {
    stripHashtags,
    cleanDouyinDescription,
    douyinTitleFromDescription,
    buildDouyinTitleAndDescription,
  };
})();