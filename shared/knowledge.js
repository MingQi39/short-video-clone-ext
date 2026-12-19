/**
 * 知识库卡片：生成脚本时按话题带上。
 * 用到哪一条，输出里写「来自知识库：标题」。
 */

const LAYER_RANK = { principle: 0, structure: 1, note: 2 };

function parseFrontmatter(block) {
  const meta = {};
  for (const line of String(block || "").split("\n")) {
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (match) meta[match[1]] = match[2].trim();
  }
  return meta;
}

function parseNiche(value) {
  return String(value || "")
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parseKnowledgeCard(markdown, file = "") {
  const text = String(markdown || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  let meta = {};
  let body = text;
  const fenced = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (fenced) {
    meta = parseFrontmatter(fenced[1]);
    body = fenced[2].trim();
  }
  const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim() || String(meta.id || "").trim() || file || "未命名";
  return {
    id: String(meta.id || file || title).trim(),
    title,
    layer: String(meta.layer || "").trim(),
    niche: parseNiche(meta.niche),
    topics: parseNiche(meta.topics),
    status: String(meta.status || "").trim(),
    file: String(file || "").trim(),
    body,
  };
}

function usable(card) {
  const status = card?.status || "confirmed";
  return status === "confirmed" || status === "note";
}

export function knowledgeQuery(input = {}) {
  return ["脚本", input.name, input.sellingPoint, input.visibleFacts, input.form, input.category]
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .join(" ");
}

function byLayer(a, b) {
  return (LAYER_RANK[a.layer] ?? 9) - (LAYER_RANK[b.layer] ?? 9) || a.title.localeCompare(b.title, "zh");
}

function noteScore(card, query) {
  const text = String(query || "").toLowerCase();
  if (!text) return 0;
  let score = 0;
  for (const topic of card.topics || []) {
    const word = String(topic || "").trim().toLowerCase();
    if (word && text.includes(word)) score += word.length > 1 ? 3 : 1;
  }
  const title = String(card.title || "").trim().toLowerCase();
  if (title && text.includes(title)) score += 2;
  return score;
}

export function selectKnowledgeCards(cards, { category = "", query = "" } = {}) {
  const track = String(category || "").trim();
  const pool = (Array.isArray(cards) ? cards : [])
    .filter((card) => card && card.title && card.body && usable(card))
    .filter((card) => !track || !card.niche?.length || card.niche.includes(track));
  const asked = String(query || "").trim();
  if (!asked) return pool.sort(byLayer);
  const core = pool
    .filter((card) => card.layer === "principle" || card.layer === "structure")
    .sort(byLayer)
    .slice(0, 6);
  const notes = pool
    .filter((card) => card.layer !== "principle" && card.layer !== "structure")
    .map((card) => ({ card, score: noteScore(card, asked) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.card.title.localeCompare(b.card.title, "zh"))
    .slice(0, 4)
    .map((item) => item.card);
  return core.concat(notes);
}

function cardBlock(card) {
  const body = String(card.body || "")
    .replace(/^#\s+.+\n+/, "")
    .trim();
  return `### ${card.title}\n${body}`;
}

function takeBlocks(cards, budget) {
  const blocks = [];
  let used = 0;
  for (const card of cards) {
    const block = cardBlock(card);
    const next = used + block.length + (blocks.length ? 2 : 0);
    if (blocks.length && next > budget) continue;
    if (!blocks.length && block.length > budget) {
      blocks.push(block.slice(0, budget));
      used = budget;
      continue;
    }
    blocks.push(block);
    used = next;
  }
  return blocks;
}

/** 原则和结构先占位，但给对得上的笔记留出一段，避免知识变多后笔记被挤掉。 */
export function buildKnowledgeBrief(cards, { maxChars = 3600 } = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const core = list.filter((card) => card?.layer === "principle" || card?.layer === "structure");
  const notes = list.filter((card) => card?.layer !== "principle" && card?.layer !== "structure");
  const noteReserve = notes.length ? Math.min(1400, Math.floor(maxChars * 0.4)) : 0;
  const coreBlocks = takeBlocks(core, Math.max(0, maxChars - noteReserve));
  const coreText = coreBlocks.join("\n\n");
  const noteBudget = Math.max(0, maxChars - coreText.length - (coreText && notes.length ? 2 : 0));
  const noteBlocks = takeBlocks(notes, noteBudget);
  return [...coreBlocks, ...noteBlocks].join("\n\n").trim();
}

export function parseCitations(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n");
  const block = text.match(/(?:^|\n)##\s*引用\s*\n([\s\S]*?)(?=\n##\s|$)/)?.[1] || "";
  const citations = [];
  for (const line of block.split("\n")) {
    const match = line.match(/来自(知识库|经验库)\s*[:：]\s*(.+)/);
    if (!match) continue;
    const title = match[2]
      .replace(/^[-*•]\s*/, "")
      .replace(/[。．.]+$/g, "")
      .replace(/^[*_「」"'「]+|[*_「」"'」]+$/g, "")
      .trim();
    if (!title || title === "无" || title === "没有" || title === "标题") continue;
    citations.push({
      source: match[1] === "知识库" ? "knowledge" : "experience",
      title,
    });
  }
  return citations;
}

export function citationLabel(item) {
  const name = item?.source === "knowledge" ? "来自知识库" : "来自经验库";
  return `${name}：${item?.title || ""}`;
}

/** 知识页分组。视频分析的收获和手写笔记分开。 */
export function knowledgeSection(file) {
  const name = String(file || "");
  if (name.startsWith("notes/learned-")) return "learned";
  if (name.startsWith("notes/")) return "notes";
  if (name.startsWith("principles/")) return "principles";
  if (name.startsWith("structures/")) return "structures";
  return "";
}
