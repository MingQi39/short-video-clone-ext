import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_FAVORITES,
  favoriteTitle,
  isScriptFavorited,
  listFavorites,
  removeFavorite,
  scriptFingerprint,
  toggleFavorite,
} from "../shared/favorites.js";
import { scriptDetailMarkdown } from "../shared/script-text.js";

function memStorage(initial = {}) {
  const data = { ...initial };
  return {
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const key of list) if (key in data) out[key] = data[key];
      return out;
    },
    async set(partial) {
      Object.assign(data, partial);
    },
    _data: data,
  };
}

function script(title, extra = {}) {
  return {
    douyinTitle: title,
    subtitleScript: `${title}的口播`,
    hook: "钩子",
    ...extra,
  };
}

describe("favorite scripts", () => {
  it("saves a snapshot and treats the same wording as one item", async () => {
    const storage = memStorage();
    assert.equal(scriptFingerprint({ douyinTitle: "  ", hook: "" }), "");
    await assert.rejects(() => toggleFavorite({ douyinTitle: " " }, {}, storage), /可收藏/);

    const first = await toggleFavorite(script("下班后两件事", { viralScore: 82, index: 2 }), {
      niche: "饮品",
      platform: "douyin",
      sourceTitle: "原视频",
    }, storage);
    assert.equal(first.favorited, true);
    assert.equal(first.item.script.viralScore, 82);
    assert.equal(first.item.niche, "饮品");

    const listed = await listFavorites(storage);
    assert.equal(listed.length, 1);
    assert.equal(isScriptFavorited(listed, script("下班后两件事")), true);
    assert.equal(isScriptFavorited(listed, script("另一条")), false);
    assert.equal(favoriteTitle(listed[0]), "下班后两件事");
    assert.match(scriptDetailMarkdown(listed[0].script), /下班后两件事/);
    assert.match(scriptDetailMarkdown(listed[0].script), /82%/);
    const compact = scriptDetailMarkdown(listed[0].script, { omitEmpty: true });
    assert.match(compact, /下班后两件事/);
    assert.doesNotMatch(compact, /（空）/);

    const again = await toggleFavorite(script("下班后两件事"), {}, storage);
    assert.equal(again.favorited, false);
    assert.equal((await listFavorites(storage)).length, 0);
    assert.deepEqual(storage._data.removedFavoriteIds, [again.item.id]);
  });

  it("keeps the newest 200 and can remove one by id", async () => {
    const storage = memStorage();
    let lastId = "";
    for (let i = 0; i < MAX_FAVORITES + 1; i += 1) {
      const saved = await toggleFavorite(script(`标题${i}`), {}, storage);
      lastId = saved.item.id;
    }
    const listed = await listFavorites(storage);
    assert.equal(listed.length, MAX_FAVORITES);
    assert.equal(listed[0].id, lastId);
    assert.equal(listed.some((item) => item.script.douyinTitle === "标题0"), false);

    await removeFavorite(lastId, storage);
    assert.equal((await listFavorites(storage)).length, MAX_FAVORITES - 1);
    assert.ok(storage._data.removedFavoriteIds.includes(lastId));
    await assert.rejects(() => removeFavorite(lastId, storage), /找不到/);
  });
});
