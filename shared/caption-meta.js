/**
 * 从发布页截图里读标题、简介、话题。
 * 看不清的留空，不要猜。没有单独的发布标题就留空。
 */

const IMAGE_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i;

function failInput(message) {
  const error = new Error(message);
  error.code = "BAD_INPUT";
  throw error;
}

export function normalizeCaptionImages(images) {
  const list = (Array.isArray(images) ? images : []).map((item) => String(item || "").trim()).filter(Boolean);
  if (!list.length) failInput("请上传一张截图");
  if (list.length > 3) failInput("一次最多 3 张图");
  for (const url of list) {
    if (!IMAGE_RE.test(url)) failInput("图片格式需要是 jpg、png 或 webp");
    if (url.length > 4_000_000) failInput("这张图太大了，请换一张清晰但小一点的截图");
  }
  return list;
}

export function buildCaptionMetaMessages(images) {
  const urls = normalizeCaptionImages(images);
  const content = [
    {
      type: "text",
      text: `从这张抖音发布页截图里读出发布信息。只输出 JSON，不要 markdown。
{
  "postTitle": "",
  "brief": "",
  "topics": ""
}
规则：
- postTitle 是单独的发布标题。截图里没有单独标题时留空，不要用口播开头或简介代替。
- brief 是简介，也就是作品说明文字。不要把话题写进简介。
- topics 是话题。图上有 # 就保留，多个用空格分开。
- 看不清的字段留空字符串，不要猜，不要编。`,
    },
  ];
  for (const url of urls) content.push({ type: "image_url", image_url: { url } });
  return [
    {
      role: "system",
      content: "你只负责从截图里抄发布标题、简介和话题。看不清就留空，禁止猜测。只输出 JSON。",
    },
    { role: "user", content },
  ];
}

function clip(value, max) {
  const text = String(value ?? "").trim();
  if (!text || text === "null") return "";
  return text.slice(0, max);
}

export function parseCaptionMeta(raw) {
  const text = String(raw || "").trim();
  const empty = { postTitle: "", brief: "", topics: "" };
  if (!text) return empty;
  let data = null;
  try {
    const match = text.match(/\{[\s\S]*\}/);
    data = JSON.parse(match ? match[0] : text);
  } catch {
    return empty;
  }
  if (!data || typeof data !== "object") return empty;
  return {
    postTitle: clip(data.postTitle ?? data.title, 80),
    brief: clip(data.brief ?? data.description, 500),
    topics: clip(data.topics ?? data.hashtags, 200),
  };
}

export async function recognizeCaptionMeta({ images, complete }) {
  const messages = buildCaptionMetaMessages(images);
  const raw = await complete(messages);
  return parseCaptionMeta(typeof raw === "string" ? raw : raw?.text || raw?.content || "");
}
