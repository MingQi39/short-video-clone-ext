/**
 * 轻量 Markdown → 安全 HTML（覆盖模型常用的标题/加粗/列表/分割线）。
 */
export function escapeHtml(str) {
  return String(str || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function inlineMarkdown(escaped) {
  return escaped
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__(.+?)__/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

export function renderMarkdownLite(src) {
  const text = String(src || "").replace(/\r\n/g, "\n").trim();
  if (!text) return `<p class="md-empty">（空）</p>`;

  const lines = text.split("\n");
  const html = [];
  let i = 0;
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      html.push("</ul>");
      inUl = false;
    }
    if (inOl) {
      html.push("</ol>");
      inOl = false;
    }
  };

  while (i < lines.length) {
    const line = lines[i].trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      closeLists();
      i += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeLists();
      html.push("<hr />");
      i += 1;
      continue;
    }

    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      closeLists();
      const level = heading[1].length;
      html.push(`<h${level}>${inlineMarkdown(escapeHtml(heading[2]))}</h${level}>`);
      i += 1;
      continue;
    }

    // 伪标题：整行 **标题**
    const boldLine = trimmed.match(/^\*\*([^*]+)\*\*$/);
    if (boldLine && boldLine[1].length < 48) {
      closeLists();
      html.push(`<h3>${inlineMarkdown(escapeHtml(boldLine[1]))}</h3>`);
      i += 1;
      continue;
    }

    const ul = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ul) {
      if (inOl) {
        html.push("</ol>");
        inOl = false;
      }
      if (!inUl) {
        html.push("<ul>");
        inUl = true;
      }
      html.push(`<li>${inlineMarkdown(escapeHtml(ul[1]))}</li>`);
      i += 1;
      continue;
    }

    const ol = trimmed.match(/^\d+[.)、]\s*(.+)$/);
    if (ol) {
      if (inUl) {
        html.push("</ul>");
        inUl = false;
      }
      if (!inOl) {
        html.push("<ol>");
        inOl = true;
      }
      html.push(`<li>${inlineMarkdown(escapeHtml(ol[1]))}</li>`);
      i += 1;
      continue;
    }

    closeLists();
    const para = [trimmed];
    while (i + 1 < lines.length) {
      const next = lines[i + 1].trim();
      if (
        !next ||
        /^[-*•]\s+/.test(next) ||
        /^\d+[.)、]\s*/.test(next) ||
        /^#{1,3}\s+/.test(next) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(next) ||
        /^\*\*[^*]+\*\*$/.test(next)
      ) {
        break;
      }
      para.push(next);
      i += 1;
    }
    html.push(`<p>${inlineMarkdown(escapeHtml(para.join(" ")))}</p>`);
    i += 1;
  }

  closeLists();
  return html.join("\n");
}
