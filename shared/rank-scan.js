/**
 * 从榜单或对标截图里抄出候选品。看不清就空着，不编数字。
 */

const IMAGE_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i;
const MAX_IMAGES = 6;
const MAX_PRODUCTS = 12;

function failInput(message) {
  const error = new Error(message);
  error.code = "BAD_INPUT";
  throw error;
}

function clip(text, max) {
  const value = String(text || "").trim();
  if (value.length <= max) return value;
  return value.slice(0, max);
}

export function normalizeRankImages(images) {
  const list = (Array.isArray(images) ? images : []).map((item) => String(item || "").trim()).filter(Boolean);
  if (!list.length) failInput("请上传至少一张截图");
  if (list.length > MAX_IMAGES) failInput(`一次最多 ${MAX_IMAGES} 张图`);
  for (const url of list) {
    if (!IMAGE_RE.test(url)) failInput("图片格式需要是 jpg、png 或 webp");
    if (url.length > 4_000_000) failInput("有一张图太大了，请换一张清晰但小一点的截图");
  }
  return list;
}

function visionUser(text, images) {
  const content = [{ type: "text", text }];
  for (const url of images) content.push({ type: "image_url", image_url: { url } });
  return { role: "user", content };
}

export function buildRankScanMessages({ images, kind, niche } = {}) {
  const urls = normalizeRankImages(images);
  const peer = String(kind || "").trim() === "peer";
  const track = String(niche || "").trim() || "零食或饮品";
  const task = peer
    ? "这些是对标账号的主页、作品或橱窗截图。找出反复出现、正在带的零食或饮品。"
    : "这些是带货榜、商品榜或热销截图。按图上的顺序抄出零食或饮品。";
  return [
    {
      role: "system",
      content: "你只负责从截图里抄商品。看不清的字段填空字符串，禁止估算，禁止编造没出现的品。视频榜单先认关联商品图里卖的货；短视频标题只能在和图对得上时用来确认品名。只输出 JSON。",
    },
    visionUser(
      `${task}
赛道：${track}
只输出 JSON：
{
  "products": [
    { "name": "", "salesText": "", "creator": "", "hook": "", "note": "" }
  ]
}
说明：
- name 商品短名称，没有就空
- salesText 图上写着的销量或热度原文，没有就空
- creator 达人或店铺名，没有就空
- hook 作品标题或开头动作，没有就空
- note 其他看得见、对找品有用的一句，没有就空
最多 ${MAX_PRODUCTS} 个。不是零食或饮品的不要。
${peer ? "" : `榜单先看表头：
- 有「关联商品」和「短视频」两列时，候选品是这一行的关联商品，按排名顺序一行一个。
- 先看关联商品的图和包装，认出正在卖的货。包装上有字就抄包装上的品名。
- 短视频标题只放进 hook。标题里的话题、口播、标签不能单独当成商品名。
- 标题写了品名，并且关联商品图对得上这个货时，可以用这个品名，因为卖的就是这件货。
- 标题在讲别的东西、关联商品图对不上时，不要用标题里的词当商品名。
- 关联商品图也认不出是什么货时，这一行不要输出。
- 标题里没有品名、但关联商品能认出是什么货时，仍要输出这一行。
- 没有关联商品列、整行就是商品时，name 抄这一行的商品名。
- salesText 只抄这一行写着的成交金额或销量原文。`}`,
      urls
    ),
  ];
}

export function parseRankScan(raw) {
  const text = String(raw || "").trim();
  if (!text) return [];
  let data = null;
  try {
    const match = text.match(/\{[\s\S]*\}/);
    data = JSON.parse(match ? match[0] : text);
  } catch {
    return [];
  }
  const list = Array.isArray(data?.products) ? data.products : Array.isArray(data) ? data : [];
  const out = [];
  const seen = new Set();
  for (const row of list) {
    const name = clip(row?.name, 40);
    const key = name.toLowerCase().replace(/\s+/g, "");
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      salesText: clip(row?.salesText, 40),
      creator: clip(row?.creator, 40),
      hook: clip(row?.hook, 80),
      note: clip(row?.note, 80),
    });
    if (out.length >= MAX_PRODUCTS) break;
  }
  return out;
}

export async function scanRankShots({ images, kind, niche, complete }) {
  const products = parseRankScan(await complete(buildRankScanMessages({ images, kind, niche })));
  if (!products.length) throw new Error("没认出关联商品，请换更清楚的截图");
  return { kind: String(kind || "").trim() === "peer" ? "peer" : "rank", products };
}
