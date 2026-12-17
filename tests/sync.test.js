import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildSyncPayload,
  pickSyncedSettings,
  validateSyncConfig,
  applyRemotePayload,
  SYNC_META_KEYS,
} from "../shared/sync.js";

function memStorage(initial = {}) {
  const data = { ...initial };
  return {
    async get(keys) {
      if (keys == null) return { ...data };
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) if (k in data) out[k] = data[k];
      return out;
    },
    async set(partial) {
      Object.assign(data, partial);
    },
    _data: data,
  };
}

describe("validateSyncConfig", () => {
  it("requires login or legacy token", () => {
    assert.equal(validateSyncConfig({}).ok, false);
    assert.equal(
      validateSyncConfig({
        authAccessToken: "jwt-token",
        syncBaseUrl: "https://sync.example.com",
      }).ok,
      true
    );
    assert.equal(
      validateSyncConfig({
        syncEnabled: true,
        syncBaseUrl: "https://sync.example.com",
        syncToken: "1234567890abcdef",
      }).ok,
      true
    );
  });
});

describe("buildSyncPayload", () => {
  it("picks settings and omits sync meta", () => {
    const payload = buildSyncPayload({
      settings: {
        apiKey: "sk",
        syncToken: "should-not-appear",
        syncBaseUrl: "https://x",
        defaultNiche: "饮品",
      },
      playbookEntries: [{ id: "1" }],
      panelSession: { niche: "饮品" },
    });
    assert.equal(payload.settings.apiKey, "sk");
    assert.equal(payload.settings.defaultNiche, "饮品");
    assert.equal(payload.settings.syncToken, undefined);
    assert.equal(payload.playbookEntries.length, 1);
    assert.deepEqual(payload.publishedWorks, []);
    assert.deepEqual(payload.favoriteScripts, []);
    assert.equal(payload.panelSession.niche, "饮品");
    for (const k of SYNC_META_KEYS) {
      assert.equal(k in (payload.settings || {}), false);
    }
  });
});

describe("applyRemotePayload", () => {
  it("writes settings and playbook", async () => {
    const storage = memStorage({ apiKey: "old", playbookEntries: [] });
    await applyRemotePayload(
      {
        settings: { apiKey: "new", defaultNiche: "A" },
        playbookEntries: [{ id: "p1", status: "confirmed" }],
        panelSession: { foo: 1 },
      },
      storage,
      { revision: 3, updatedAt: "2026-01-01T00:00:00.000Z", pulledAt: 100 }
    );
    assert.equal(storage._data.apiKey, "new");
    assert.equal(storage._data.defaultNiche, "A");
    assert.equal(storage._data.playbookEntries[0].id, "p1");
    assert.equal(storage._data.panelWorkingSession.foo, 1);
    assert.equal(storage._data.syncRevision, 3);
  });
});

describe("niche research sync", () => {
  it("keeps local briefs when an older snapshot has no field", async () => {
    const storage = memStorage({
      nicheResearch: { 饮品: { summary: "本地", updatedAt: "2026-12-11T00:00:00.000Z" } },
    });
    await applyRemotePayload({ settings: {}, playbookEntries: [] }, storage);
    assert.equal(storage._data.nicheResearch.饮品.summary, "本地");
  });

  it("writes briefs when the snapshot includes them", async () => {
    const storage = memStorage({ nicheResearch: { 饮品: { summary: "本地" } } });
    await applyRemotePayload(
      { nicheResearch: { 饮品: { summary: "云端", updatedAt: "2026-12-11T00:00:00.000Z" } } },
      storage
    );
    assert.equal(storage._data.nicheResearch.饮品.summary, "云端");
  });
});

describe("published works sync", () => {
  it("keeps local works when an older snapshot has no field", async () => {
    const storage = memStorage({ publishedWorks: [{ id: "local" }] });
    await applyRemotePayload({ settings: {}, playbookEntries: [] }, storage);
    assert.equal(storage._data.publishedWorks[0].id, "local");
  });

  it("replaces works when the snapshot includes them", async () => {
    const storage = memStorage({ publishedWorks: [{ id: "local" }] });
    await applyRemotePayload({ publishedWorks: [{ id: "remote" }] }, storage);
    assert.equal(storage._data.publishedWorks[0].id, "remote");
  });
});

describe("favorite scripts sync", () => {
  it("keeps local favorites when an older snapshot has no field", async () => {
    const storage = memStorage({ favoriteScripts: [{ id: "local" }] });
    await applyRemotePayload({ settings: {}, playbookEntries: [] }, storage);
    assert.equal(storage._data.favoriteScripts[0].id, "local");
  });

  it("replaces favorites when the snapshot includes them", async () => {
    const storage = memStorage({ favoriteScripts: [{ id: "local" }] });
    await applyRemotePayload({ favoriteScripts: [{ id: "remote" }] }, storage);
    assert.equal(storage._data.favoriteScripts[0].id, "remote");
  });

  it("keeps a phone deletion from coming back on the computer", async () => {
    const storage = memStorage({
      favoriteScripts: [{ id: "fav-1" }, { id: "fav-2" }],
    });
    const applied = await applyRemotePayload(
      {
        favoriteScripts: [{ id: "fav-2" }],
        removedFavoriteIds: ["fav-1"],
      },
      storage
    );
    assert.equal(applied.preserved, false);
    assert.deepEqual(
      storage._data.favoriteScripts.map((item) => item.id),
      ["fav-2"]
    );
    assert.deepEqual(storage._data.removedFavoriteIds, ["fav-1"]);
  });
});

describe("login does not wipe a local prompt", () => {
  it("keeps the custom prompt when the cloud snapshot left it blank", async () => {
    const storage = memStorage({
      customPrompt: "我希望能吸引女性粉丝，做女性成长博主",
      promptMode: "append",
      useBuiltinPrompt: true,
      playbookEntries: [{ id: "local-entry" }],
      favoriteScripts: [{ id: "fav-1" }],
    });
    const applied = await applyRemotePayload(
      {
        settings: { customPrompt: "", useBuiltinPrompt: true, defaultNiche: "云端赛道" },
        playbookEntries: [],
        favoriteScripts: [],
        panelSession: { niche: "云端赛道" },
      },
      storage
    );
    assert.equal(applied.preserved, true);
    assert.equal(storage._data.customPrompt, "我希望能吸引女性粉丝，做女性成长博主");
    assert.equal(storage._data.promptMode, "append");
    assert.equal(storage._data.defaultNiche, "云端赛道");
    assert.equal(storage._data.playbookEntries[0].id, "local-entry");
    assert.equal(storage._data.favoriteScripts[0].id, "fav-1");
  });

  it("still takes a non-empty cloud prompt", async () => {
    const storage = memStorage({ customPrompt: "本地旧的" });
    await applyRemotePayload(
      {
        settings: { customPrompt: "云端新的", promptMode: "replace" },
        playbookEntries: [],
      },
      storage
    );
    assert.equal(storage._data.customPrompt, "云端新的");
    assert.equal(storage._data.promptMode, "replace");
  });

  it("does not turn a confirmed playbook entry back into a cloud draft", async () => {
    const storage = memStorage({
      playbookEntries: [
        {
          id: "p1",
          status: "confirmed",
          confirmedAt: "2026-12-17T00:00:00.000Z",
          analysisSummary: "本地已采纳",
        },
      ],
    });
    await applyRemotePayload(
      {
        playbookEntries: [
          {
            id: "p1",
            status: "draft",
            createdAt: "2026-12-16T00:00:00.000Z",
            analysisSummary: "云端旧草稿",
          },
        ],
      },
      storage
    );
    assert.equal(storage._data.playbookEntries.length, 1);
    assert.equal(storage._data.playbookEntries[0].status, "confirmed");
    assert.equal(storage._data.playbookEntries[0].analysisSummary, "本地已采纳");
  });

  it("keeps local-only list rows that the cloud snapshot does not have", async () => {
    const storage = memStorage({
      publishedWorks: [{ id: "local" }, { id: "shared" }],
    });
    await applyRemotePayload(
      { publishedWorks: [{ id: "shared", title: "云端" }] },
      storage
    );
    const ids = storage._data.publishedWorks.map((item) => item.id);
    assert.deepEqual(ids, ["shared", "local"]);
    assert.equal(storage._data.publishedWorks[0].title, "云端");
  });
});

describe("pickSyncedSettings", () => {
  it("does not include sync credentials", () => {
    const picked = pickSyncedSettings({
      apiKey: "x",
      syncToken: "t",
      syncEnabled: true,
    });
    assert.equal(picked.apiKey, "x");
    assert.equal(picked.syncToken, undefined);
    assert.equal(picked.syncEnabled, undefined);
  });
});
