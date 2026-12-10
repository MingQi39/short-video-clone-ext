import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDurationSec,
  validateSettingsForGenerate,
  DEFAULT_SETTINGS,
} from "../shared/settings.js";

describe("normalizeDurationSec", () => {
  it("defaults-ish accepts 30", () => {
    assert.deepEqual(normalizeDurationSec(30), { ok: true, value: 30 });
  });
  it("rejects empty", () => {
    assert.equal(normalizeDurationSec("").ok, false);
  });
  it("rejects 0 and negative", () => {
    assert.equal(normalizeDurationSec(0).ok, false);
    assert.equal(normalizeDurationSec(-1).ok, false);
  });
  it("rejects over 300", () => {
    assert.equal(normalizeDurationSec(301).ok, false);
  });
  it("parses string integers", () => {
    assert.deepEqual(normalizeDurationSec("45"), { ok: true, value: 45 });
  });
});

describe("validateSettingsForGenerate", () => {
  it("requires api + niche + duration", () => {
    const r = validateSettingsForGenerate({
      ...DEFAULT_SETTINGS,
      providerId: "custom",
      apiBaseUrl: "",
      apiKey: "",
      model: "",
      defaultNiche: "",
    });
    assert.equal(r.ok, false);
    assert.ok(r.errors.length >= 3);
  });
  it("passes when filled with preset provider", () => {
    const r = validateSettingsForGenerate({
      ...DEFAULT_SETTINGS,
      providerId: "deepseek",
      apiKey: "sk-test",
      model: "deepseek-chat",
      defaultNiche: "饮品制作",
      defaultDurationSec: 30,
    });
    assert.equal(r.ok, true);
    assert.match(r.apiBaseUrl, /deepseek/);
  });
});
