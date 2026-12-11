/**
 * 在创作者中心页面执行（chrome.scripting.executeScript，MAIN world）。
 * 必须自包含。作品详情在微前端里，页面正文读不到完播和涨粉，改读创作者中心自己的作品列表。
 */
export async function readDouyinWorkListInPage() {
  const endpoint = "https://creator.douyin.com/janus/douyin/creator/pc/work_list";

  const parse = (text) => {
    const safe = String(text || "").replace(
      /"(id|aweme_id|item_id|group_id|user_id|uid)"\s*:\s*(\d{16,})/g,
      '"$1":"$2"'
    );
    return JSON.parse(safe);
  };

  const pageUrl = (cursor) => {
    const url = new URL(endpoint);
    url.searchParams.set("status", "0");
    url.searchParams.set("count", "20");
    url.searchParams.set("max_cursor", String(cursor || 0));
    url.searchParams.set("scene", "star_atlas");
    url.searchParams.set("device_platform", "android");
    url.searchParams.set("aid", "1128");
    return url.toString();
  };

  const wantId = String(location.href || "").match(/work-detail\/(\d{8,})/)?.[1] || "";
  const works = [];
  const seen = new Set();
  let cursor = 0;
  let error = "";

  for (let page = 0; page < 4; page += 1) {
    let response;
    try {
      response = await fetch(pageUrl(cursor), { credentials: "include" });
    } catch (e) {
      error = String(e?.message || e);
      break;
    }
    if (!response.ok) {
      error = `HTTP ${response.status}`;
      break;
    }
    let json;
    try {
      json = parse(await response.text());
    } catch {
      error = "接口不是 JSON";
      break;
    }
    if (json.status_code !== 0) {
      error = json.status_msg || `status_code ${json.status_code}`;
      break;
    }
    const awemes = Array.isArray(json.aweme_list) ? json.aweme_list : [];
    const items = Array.isArray(json.items) ? json.items : [];
    const itemById = new Map(items.map((item) => [String(item?.id || ""), item]));
    let sawWanted = !wantId;
    for (const aweme of awemes) {
      const id = String(aweme?.aweme_id || "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const item = itemById.get(id) || null;
      works.push({
        awemeId: id,
        title: aweme?.item_title || "",
        description: aweme?.desc || item?.description || "",
        metrics: item?.metrics || aweme?.metrics || null,
        statistics: aweme?.statistics || null,
      });
      if (wantId && id === wantId) sawWanted = true;
    }
    for (const item of items) {
      const id = String(item?.id || "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      works.push({
        awemeId: id,
        title: "",
        description: item?.description || "",
        metrics: item?.metrics || null,
        statistics: null,
      });
      if (wantId && id === wantId) sawWanted = true;
    }
    if (sawWanted || !json.has_more) break;
    const next = Number(json.max_cursor || 0);
    if (!next || next === cursor) break;
    cursor = next;
  }

  return { works, error, wantId };
}
