import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDurationSec,
  validateSettingsForGenerate,
  validateAsrSettings,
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
  it("chat validation does not require ASR key", () => {
    const r = validateSettingsForGenerate({
      ...DEFAULT_SETTINGS,
      providerId: "deepseek",
      apiKey: "sk-chat",
      asrApiKey: "",
      model: "deepseek-chat",
      defaultNiche: "饮品制作",
      defaultDurationSec: 30,
    });
    assert.equal(r.ok, true);
  });
});

describe("validateAsrSettings", () => {
  it("requires asrApiKey", () => {
    const r = validateAsrSettings({ ...DEFAULT_SETTINGS, asrApiKey: "" });
    assert.equal(r.ok, false);
  });
  it("passes with asr key and default resource", () => {
    const r = validateAsrSettings({ ...DEFAULT_SETTINGS, asrApiKey: "asr-key" });
    assert.equal(r.ok, true);
    assert.equal(r.apiKey, "asr-key");
    assert.equal(r.resourceId, "volc.seedasr.auc");
  });
});
