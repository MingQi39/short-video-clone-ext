import { chatCompletions } from "../shared/llm.js";
import { fetchNicheFromCloud, putNicheToCloud } from "../shared/niche-cloud.js";
import {
  NICHE_RESEARCH_STORAGE_KEY,
  buildNicheResearchPrompt,
  douyinSearchUrl,
  nicheKey,
  pickNewerBrief,
  resolveNicheBrief,
  xhsSearchUrl,
} from "../shared/niche-research.js";
import { maybePushCloudSync } from "../shared/sync-push.js";
import { collectDouyinHotInPage, collectXhsHotInPage } from "./niche-search-page.js";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function storageOf(storage) {
  return storage || globalThis.chrome?.storage?.local;
}

export async function loadNicheBrief(niche, storage = storageOf()) {
  const key = nicheKey(niche);
  if (!key || !storage) return null;
  const data = await storage.get([NICHE_RESEARCH_STORAGE_KEY]);
  const map = data?.[NICHE_RESEARCH_STORAGE_KEY];
  if (!map || typeof map !== "object") return null;
  const hit = map[key];
  return hit?.summary ? hit : null;
}

export async function saveNicheBrief(brief, storage = storageOf()) {
  const key = nicheKey(brief?.key || brief?.niche);
  if (!key || !storage) return null;
  const data = await storage.get([NICHE_RESEARCH_STORAGE_KEY]);
  const map =
    data?.[NICHE_RESEARCH_STORAGE_KEY] && typeof data[NICHE_RESEARCH_STORAGE_KEY] === "object"
      ? { ...data[NICHE_RESEARCH_STORAGE_KEY] }
      : {};
  map[key] = brief;
  await storage.set({ [NICHE_RESEARCH_STORAGE_KEY]: map });
  return brief;
}

async function readPrior(niche, settings, storage) {
  const local = await loadNicheBrief(niche, storage);
  const remote = await fetchNicheFromCloud(niche, settings);
  const best = pickNewerBrief(local, remote);
  if (best?.summary && best.updatedAt !== local?.updatedAt) {
    await saveNicheBrief(best, storage);
  }
  return best;
}

function waitUntilComplete(tabId, timeoutMs) {
  const tabs = globalThis.chrome?.tabs;
  if (!tabs) return delay(timeoutMs);
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    function onUpdated(id, info) {
      if (id === tabId && info.status === "complete") finish();
    }
    tabs.onUpdated.addListener(onUpdated);
    tabs
      .get(tabId)
      .then((tab) => {
        if (tab?.status === "complete") finish();
      })
      .catch(() => {});
  });
}

async function readSearchTab(tabId, collect, keyword) {
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func: collect,
    args: [keyword],
  });
  return Array.isArray(injected?.result) ? injected.result : [];
}

async function withSearchTab(url, collect, keyword) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await waitUntilComplete(tab.id, 20000);
    await delay(1200);
    let rows = await readSearchTab(tab.id, collect, keyword);
    if (rows.length < 2) {
      await delay(2500);
      const again = await readSearchTab(tab.id, collect, keyword);
      if (again.length > rows.length) rows = again;
    }
    return rows;
  } finally {
    if (tab?.id) chrome.tabs.remove(tab.id).catch(() => {});
  }
}

export async function collectHotSamples(niche) {
  const jobs = [
    ["抖音", douyinSearchUrl(niche), collectDouyinHotInPage],
    ["小红书", xhsSearchUrl(niche), collectXhsHotInPage],
  ];
  const settled = await Promise.allSettled(
    jobs.map(([, url, collect]) => withSearchTab(url, collect, niche))
  );
  const rows = [];
  const errors = [];
  settled.forEach((item, i) => {
    if (item.status === "fulfilled") rows.push(...(item.value || []));
    else errors.push(`${jobs[i][0]}搜索失败：${item.reason?.message || item.reason || ""}`);
  });
  if (!rows.length && errors.length) throw new Error(errors.filter(Boolean).join("；"));
  return rows;
}

const inflight = new Map();

export async function ensureNicheBrief({
  niche,
  settings,
  force = false,
  onStatus,
  storage,
} = {}) {
  const key = nicheKey(niche);
  if (!key) return { brief: null, meta: { used: false, note: "没有赛道" } };
  if (!force && inflight.has(key)) return inflight.get(key);

  const store = storage || storageOf();
  const notify = (text) => {
    try {
      onStatus?.(text);
    } catch {
      /* 侧栏没开着也不影响学习 */
    }
  };

  const job = resolveNicheBrief({
    niche,
    force,
    loadPrior: async () => {
      notify("正在读取这个赛道已存的经验…");
      return readPrior(niche, settings, store);
    },
    searchSamples: async ({ prior }) => {
      notify(
        prior?.summary
          ? "已有这个赛道的经验，正在对照抖音、小红书热门再更新…"
          : "正在看抖音、小红书里这个赛道的热门作品…"
      );
      return collectHotSamples(niche);
    },
    summarize: async ({ niche: name, prior, samples }) => {
      notify("正在把热门做法整理成标题、字幕和口播经验…");
      return chatCompletions({
        apiBaseUrl: settings.apiBaseUrl,
        apiKey: settings.apiKey,
        model: settings.model,
        temperature: 0.4,
        messages: [
          {
            role: "system",
            content: "你只根据给出的热门标题归纳赛道做法，不编造没出现的作品，按用户要求的五段输出。",
          },
          {
            role: "user",
            content: buildNicheResearchPrompt({ niche: name, prior, samples }),
          },
        ],
        maxTokens: 1800,
        cache: { settings },
      });
    },
    save: async (brief) => {
      await saveNicheBrief(brief, store);
      await putNicheToCloud(brief, settings);
      await maybePushCloudSync();
    },
  }).finally(() => {
    if (inflight.get(key) === job) inflight.delete(key);
  });

  inflight.set(key, job);
  return job;
}
