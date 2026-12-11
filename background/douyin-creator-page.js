/**
 * 在创作者中心页面执行（chrome.scripting.executeScript func）。
 * 必须自包含，不可依赖闭包或 import。
 */
export function collectCreatorStatsInPage(root) {
  const ROW_SELECTOR =
    "tr, li, article, [class*='card'], [class*='item'], [class*='row'], [class*='video']";
  const CHROME = new Set([
    "首页",
    "总览",
    "流量",
    "粉丝",
    "流量分析",
    "观众分析",
    "评论热词",
    "评论管理",
    "作品诊断",
    "作品管理",
    "作品详情",
    "内容管理",
    "数据中心",
    "数据详情",
    "创作者中心",
    "抖音创作者中心",
    "导出",
    "新增",
    "累计",
    "每小时",
    "每天",
    "AI分身",
    "随变",
    "世界书",
    "造世界",
    "AI工坊",
  ]);

  const textOf = (el) =>
    String(el?.innerText || "")
      .replace(/\u00a0/g, " ")
      .trim();

  const looksLikeStats = (text) =>
    /完播|曝光|观看|播放量|阅读/.test(text) &&
    /涨粉|新增粉丝|净增粉丝|吸粉|粉丝变化|收藏|评论/.test(text);

  const isWorkTitle = (line) => {
    const text = String(line || "").trim().split("\n")[0].trim();
    if (text.length < 2 || text.length > 80) return false;
    if (CHROME.has(text)) return false;
    if (/完播|涨粉|播放量|点赞|评论|收藏|分享|曝光|跳出|较往期|数据表现/.test(text)) return false;
    return true;
  };

  const childHasMetrics = (el) =>
    [...(el?.children || [])].some((child) => {
      const text = textOf(child);
      return text.length >= 12 && text.length <= 700 && looksLikeStats(text);
    });

  const deepText = (node, depth) => {
    if (!node || depth > 30) return "";
    if (node.nodeType === 3) return String(node.textContent || "");
    if (node.nodeType !== 1 && node.nodeType !== 11) return "";
    const kids = [];
    if (node.shadowRoot) kids.push(node.shadowRoot);
    if (node.childNodes) kids.push(...node.childNodes);
    let out = "";
    for (const kid of kids) out += deepText(kid, depth + 1);
    const tag = node.tagName || "";
    if (/^(DIV|P|LI|TR|H1|H2|H3|H4|SECTION|ARTICLE|HEADER|UL|OL|TABLE|BR)$/.test(tag)) {
      out += "\n";
    }
    return out;
  };

  const scope = root && typeof root.querySelectorAll === "function" ? root : document;
  const blocks = [];
  const seen = new Set();
  const visit = (node) => {
    if (!node?.querySelectorAll || blocks.length >= 40) return;
    let rows = [];
    try {
      rows = [...node.querySelectorAll(ROW_SELECTOR)];
    } catch {
      rows = [];
    }
    for (const el of rows) {
      if (blocks.length >= 40) return;
      const text = textOf(el);
      if (text.length < 12 || text.length > 700) continue;
      if (!looksLikeStats(text)) continue;
      if (childHasMetrics(el)) continue;
      const key = text.slice(0, 240);
      if (!seen.has(key)) {
        seen.add(key);
        const titleEl = el.querySelector?.("h1, h2, h3, h4, a, [class*='title'], [class*='Title']");
        const title = titleEl ? textOf(titleEl).split("\n")[0].trim() : "";
        blocks.push({ title, text });
      }
      if (el.shadowRoot) visit(el.shadowRoot);
    }
    try {
      for (const el of node.querySelectorAll("*")) {
        if (el.shadowRoot) visit(el.shadowRoot);
      }
    } catch {
      /* 页面结构异常时仍返回已经读到的块 */
    }
  };
  visit(scope);
  try {
    const frames = scope.querySelectorAll ? [...scope.querySelectorAll("iframe")] : [];
    for (const frame of frames) {
      if (frame.contentDocument) visit(frame.contentDocument);
    }
  } catch {
    /* 跨域框架读不到时，改走创作者中心接口 */
  }

  const host = scope.body || scope;
  const plain = textOf(host);
  const deep = deepText(host, 0)
    .replace(/\u00a0/g, " ")
    .trim();
  const plainHas = /完播|涨粉|播放量/.test(plain);
  const deepHas = /完播|涨粉|播放量/.test(deep);
  const chosen = deepHas && !plainHas ? deep : plain.length >= deep.length ? plain : deep;
  const plainText = chosen.slice(0, 20000);

  let titleHint = "";
  const takeTitle = (value) => {
    const line = String(value || "").trim().split("\n")[0].trim();
    if (!titleHint && isWorkTitle(line)) titleHint = line;
  };
  const scanTitles = (node) => {
    if (!node?.querySelectorAll || titleHint) return;
    let nodes = [];
    try {
      nodes = [
        ...node.querySelectorAll("h1, h2, h3, [class*='title'], [class*='Title'], [class*='desc']"),
      ];
    } catch {
      nodes = [];
    }
    for (const el of nodes) takeTitle(textOf(el));
    try {
      for (const el of node.querySelectorAll("*")) {
        if (el.shadowRoot) scanTitles(el.shadowRoot);
      }
    } catch {
      /* ignore */
    }
  };
  scanTitles(scope);
  if (!titleHint && typeof document !== "undefined") {
    takeTitle(String(document.title || "").split(/[-_|｜]/)[0]);
  }
  return { blocks, plainText, titleHint };
}
