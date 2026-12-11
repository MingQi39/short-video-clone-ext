import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  restoreAuthToLocal,
  mirrorAuthToSync,
  readPersistedAuth,
  AUTH_PERSIST_KEYS,
} from "../shared/auth-persist.js";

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
    async remove(keys) {
      for (const k of keys) delete data[k];
    },
    _data: data,
  };
}

describe("auth persist", () => {
  it("restores refresh token from sync when local empty", async () => {
    const local = memStorage();
    const sync = memStorage({
      authRefreshToken: "rt_abc",
      authUserName: "hmq",
      syncEnabled: true,
      syncBaseUrl: "https://ops.example/sv-sync",
    });
    const ok = await restoreAuthToLocal(local, sync);
    assert.equal(ok, true);
    assert.equal(local._data.authRefreshToken, "rt_abc");
    assert.equal(local._data.authUserName, "hmq");
  });

  it("clears sync auth on logout patch", async () => {
    const sync = memStorage({
      authRefreshToken: "rt_old",
      authUserName: "hmq",
    });
    await mirrorAuthToSync({ authRefreshToken: "" }, sync);
    assert.equal(await readPersistedAuth(sync), null);
    assert.equal(sync._data.authRefreshToken, undefined);
    assert.equal(AUTH_PERSIST_KEYS.length >= 6, true);
  });
});