/** 默认知识库和脚本库来自 qsm。别人只看自己的，生成时才用这份默认。 */

export const DEFAULT_LIBRARY_USERNAME = String(process.env.DEFAULT_LIBRARY_USERNAME || "qsm").trim() || "qsm";

export function ownKnowledgeFiles(files, defaultFiles, { viewerIsDefault = false } = {}) {
  const list = Array.isArray(files) ? files : [];
  if (viewerIsDefault) return list;
  const defaults = new Map(
    (Array.isArray(defaultFiles) ? defaultFiles : []).map((item) => [String(item?.file || ""), String(item?.raw || "")])
  );
  return list.filter((item) => defaults.get(String(item?.file || "")) !== String(item?.raw || ""));
}

export function mergeLibraryCards(defaultCards, ownCards) {
  const map = new Map();
  for (const card of Array.isArray(defaultCards) ? defaultCards : []) {
    const key = String(card?.logicalId || card?.file || card?.id || card?.title || "");
    if (!card?.title || !key) continue;
    map.set(key, card);
  }
  for (const card of Array.isArray(ownCards) ? ownCards : []) {
    const key = String(card?.logicalId || card?.file || card?.id || card?.title || "");
    if (!card?.title || !key) continue;
    map.set(key, card);
  }
  return [...map.values()];
}

export function mergeExemplars(defaultList, ownList) {
  const out = [];
  const seen = new Set();
  for (const item of [...(Array.isArray(defaultList) ? defaultList : []), ...(Array.isArray(ownList) ? ownList : [])]) {
    const key = String(item?.script || "").replace(/\s+/g, "");
    if (key.length < 8 || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function mergeExperiences(defaultList, ownList, removedIds = []) {
  const removed = new Set((Array.isArray(removedIds) ? removedIds : []).map((item) => String(item)));
  const out = [];
  const seen = new Set();
  for (const item of [...(Array.isArray(ownList) ? ownList : []), ...(Array.isArray(defaultList) ? defaultList : [])]) {
    const id = String(item?.id || "");
    if (!item || (id && removed.has(id)) || (id && seen.has(id))) continue;
    if (id) seen.add(id);
    out.push(item);
  }
  return out;
}
