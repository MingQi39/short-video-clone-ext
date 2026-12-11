import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizePageCacheKey,
  loadCachedPage,
  loadBestCachedPage,
  saveCachedPage,
  removeCachedPage,
  mergeWorkspaceKeepGeneration,
} from "../shared/page-cache.js";

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    async get(key) {
      if (typeof key === "string") {
        return data.has(key) ? { [key]: data.get(key) } : {};
      }
      return {};
    },
    async set(patch) {
      for (const [k, v] of Object.entries(patch)) data.set(k, v);
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) data.delete(k);
    },
  };
}

describe("normalizePageCacheKey", () => {
  it("strips tracking query, hash, www and trailing slash", () => {
    assert.equal(
      normalizePageCacheKey(
        "https://www.douyin.com/video/123/?previous_page=web_code_link#top"
      ),
      "douyin.com/video/123"
    );
    assert.equal(
      normalizePageCacheKey(
        "https://www.xiaohongshu.com/explore/abc?xsec_token=xyz&xsec_source=pc_feed"
      ),
      "xiaohongshu.com/explore/abc"
    );
  });

  it("maps feed-like douyin urls to aweme cache keys", () => {
    assert.equal(
      normalizePageCacheKey("https://www.douyin.com/?recommend=1", "7350000000000000001"),
      "douyin.com/video/7350000000000000001"
    );
  });

  it("keeps content id query params such as modal_id", () => {
    assert.equal(
      normalizePageCacheKey(
        "https://www.douyin.com/user/abc?modal_id=7350000000000000000&from=profile"
      ),
      "douyin.com/video/7350000000000000000"
    );
  });

  it("rejects unsupported protocols", () => {
    assert.equal(normalizePageCacheKey("chrome://extensions"), "");
    assert.equal(normalizePageCacheKey("not a url"), "");
  });
});

describe("page cache", () => {
  it("saves and loads workspace by normalized url", async () => {
    const storage = fakeStorage();
    await saveCachedPage(
      "https://www.douyin.com/video/1?from=feed",
      { title: "作品 A" },
      storage
    );
    const hit = await loadCachedPage(
      "https://douyin.com/video/1/",
      storage
    );
    assert.equal(hit.workspace.title, "作品 A");
  });

  it("does not return entry for another content url", async () => {
    const storage = fakeStorage();
    await saveCachedPage("https://www.douyin.com/video/1", { title: "A" }, storage);
    assert.equal(
      await loadCachedPage("https://www.douyin.com/video/2", storage),
      null
    );
  });

  it("removes cached entry", async () => {
    const storage = fakeStorage();
    const url = "https://www.douyin.com/video/1";
    await saveCachedPage(url, { title: "A" }, storage);
    await removeCachedPage(url, storage);
    assert.equal(await loadCachedPage(url, storage), null);
  });

  it("keeps generated scripts when a later read has no analysis yet", () => {
    const previous = {
      title: "旧标题",
      draftId: "d1",
      analysisText: "开头用反差",
      generateResult: {
        analysis: "开头用反差",
        scripts: [{ index: 1, subtitleScript: "口播" }],
      },
    };
    const next = { title: "新标题", contentId: "7350000000000000001", draftId: "d1" };
    const merged = mergeWorkspaceKeepGeneration(previous, next);
    assert.equal(merged.title, "新标题");
    assert.equal(merged.generateResult.scripts[0].subtitleScript, "口播");
    assert.equal(merged.analysisText, "开头用反差");
  });

  it("finds a feed video's generated scripts from the aweme cache", async () => {
    const storage = fakeStorage();
    const contentId = "7350000000000000001";
    await saveCachedPage(
      "https://www.douyin.com/user/abc?modal_id=" + contentId,
      {
        contentId,
        title: "作品",
        analysisText: "拆解正文",
        generateResult: {
          analysis: "拆解正文",
          scripts: [{ index: 1, subtitleScript: "口播" }],
        },
      },
      storage
    );
    const hit = await loadBestCachedPage(
      "https://www.douyin.com/jingxuan",
      storage,
      contentId
    );
    assert.equal(hit.workspace.generateResult.scripts[0].subtitleScript, "口播");
    assert.equal(
      await loadBestCachedPage("https://www.douyin.com/jingxuan", storage, "9988776655443322110"),
      null
    );
  });
});
