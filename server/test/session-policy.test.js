import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isAuthFailure } from "../web/session-policy.js";

describe("web session policy", () => {
  it("treats 401 and 403 as a dead login", () => {
    assert.equal(isAuthFailure(Object.assign(new Error("unauthorized"), { status: 401 })), true);
    assert.equal(isAuthFailure(Object.assign(new Error("forbidden"), { status: 403 })), true);
  });

  it("keeps the stored session when the sync service is unreachable", () => {
    assert.equal(isAuthFailure(Object.assign(new Error("连不上同步服务"), { status: 0 })), false);
    assert.equal(isAuthFailure(new Error("连不上同步服务")), false);
    assert.equal(isAuthFailure(Object.assign(new Error("请求失败（500）"), { status: 500 })), false);
  });
});
