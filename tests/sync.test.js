import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyRemotePayload,
  buildSyncPayload,
  pickSyncedSettings,
  SYNC_META_KEYS,
  validateSyncConfig,
  clearUserData,
  ensureUserDataScope,
} from "../shared/sync.js";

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
  });
});

describe("buildSyncPayload", () => {
  it("keeps desk settings and plans, drops login secrets", () => {
    const payload = buildSyncPayload({
      settings: {
        apiKey: "sk",
        syncToken: "should-not-appear",
        defaultNiche: "零食",
      },
      deskPlans: [{ id: "1", name: "饼干" }],
    });
    assert.equal(payload.version, 2);
    assert.equal(payload.settings.apiKey, "sk");
    assert.equal(payload.settings.defaultNiche, "零食");
    assert.equal(payload.settings.syncToken, undefined);
    assert.equal(payload.deskPlans[0].name, "饼干");
    for (const key of SYNC_META_KEYS) {
      assert.equal(key in payload.settings, false);
    }
  });
});

describe("applyRemotePayload", () => {
  it("writes settings and keeps a local plan the cloud does not have", async () => {
    const storage = memStorage({
      apiKey: "old",
      deskPlans: [{ id: "local", name: "气泡水" }],
    });
    await applyRemotePayload(
      {
        settings: { apiKey: "new", defaultNiche: "饮品" },
        deskPlans: [{ id: "remote", name: "饼干" }],
      },
      storage,
      { revision: 3 }
    );
    assert.equal(storage._data.apiKey, "new");
    assert.equal(storage._data.defaultNiche, "饮品");
    assert.equal(storage._data.deskPlans.length, 2);
    assert.equal(storage._data.syncRevision, 3);
  });

  it("keeps the local api key when the cloud copy is blank", () => {
    const merged = pickSyncedSettings({ apiKey: "sk", defaultNiche: "零食", asrApiKey: "gone" });
    assert.equal(merged.apiKey, "sk");
    assert.equal(merged.asrApiKey, undefined);
  });
});


describe("user data scope", () => {
  it("clears previous account data when user id changes", async () => {
    const mem = {
      data: { deskPlans: [{ id: "old" }], dataUserId: "1", exemplars: [{ id: "e1", script: "abcdefghij" }] },
      async get(keys) {
        const out = {};
        for (const key of keys) out[key] = this.data[key];
        return out;
      },
      async set(patch) { Object.assign(this.data, patch); },
      async remove(keys) { for (const key of keys) delete this.data[key]; },
    };
    const switched = await ensureUserDataScope(mem, "2");
    assert.equal(switched.switched, true);
    assert.equal(mem.data.deskPlans, undefined);
    assert.equal(mem.data.dataUserId, "2");
  });
});

describe("account switch keeps api settings apart", () => {
  it("clears api settings of the previous account", async () => {
    const mem = {
      data: { dataUserId: "1", apiKey: "key-of-1", model: "m1", deskPlans: [{ id: "p" }] },
      async get(keys) { const out = {}; for (const key of keys) out[key] = this.data[key]; return out; },
      async set(patch) { Object.assign(this.data, patch); },
      async remove(keys) { for (const key of keys) delete this.data[key]; },
    };
    await ensureUserDataScope(mem, "2");
    assert.equal(mem.data.apiKey, undefined);
    assert.equal(mem.data.model, undefined);
    assert.equal(mem.data.deskPlans, undefined);
  });
});
