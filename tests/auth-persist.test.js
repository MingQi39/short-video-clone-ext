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

  it("clears sync auth on logout patch but keeps the last username", async () => {
    const sync = memStorage({
      authRefreshToken: "rt_old",
      authUserName: "hmq",
      authUsernameRemember: "old-name",
    });
    await mirrorAuthToSync(
      { authRefreshToken: "", authUsernameRemember: "hmq" },
      sync
    );
    assert.equal(await readPersistedAuth(sync), null);
    assert.equal(sync._data.authRefreshToken, undefined);
    assert.equal(sync._data.authUserName, undefined);
    assert.equal(sync._data.authUsernameRemember, "hmq");
    assert.equal(AUTH_PERSIST_KEYS.length >= 6, true);
  });

  it("keeps the last username in sync when there is no session", async () => {
    const sync = memStorage();
    await mirrorAuthToSync({ authUsernameRemember: "hmq" }, sync);
    assert.equal(sync._data.authUsernameRemember, "hmq");
    assert.equal(sync._data.authRefreshToken, undefined);
  });

  it("restores the last username when the session is already logged out", async () => {
    const local = memStorage();
    const sync = memStorage({ authUsernameRemember: "hmq" });
    const ok = await restoreAuthToLocal(local, sync);
    assert.equal(ok, false);
    assert.equal(local._data.authUsernameRemember, "hmq");
    assert.equal(local._data.authRefreshToken, undefined);
  });
});
