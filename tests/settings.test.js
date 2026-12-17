import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDurationSec,
  validateSettingsForGenerate,
  validateAsrSettings,
  DEFAULT_SETTINGS,
  applyPendingChatDefaults,
  getSettings,
  saveSettings,
  LOCAL_DEFAULTS,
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

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(keys) {
      const out = {};
      const list = Array.isArray(keys) ? keys : Object.keys(keys || {});
      for (const key of list) {
        if (key in data) out[key] = data[key];
      }
      return out;
    },
    async set(patch) {
      Object.assign(data, patch);
    },
  };
}

describe("applyPendingChatDefaults", () => {
  it("replaces a saved chat model until chat settings are saved again", async () => {
    if (!LOCAL_DEFAULTS.chatDefaultsRevision) return;
    const storage = memoryStorage({
      providerId: "openai",
      apiKey: "sk-old",
      model: "gpt-4o-mini",
      apiBaseUrl: "https://api.openai.com/v1",
    });
    const patch = await applyPendingChatDefaults(storage);
    assert.equal(patch.providerId, LOCAL_DEFAULTS.providerId);
    assert.equal(patch.model, LOCAL_DEFAULTS.model);
    assert.equal(patch.apiBaseUrl, "https://api.deepseek.com/v1");
    assert.notEqual(storage.data.apiKey, "sk-old");

    await saveSettings({ model: "gpt-4o-mini", providerId: "openai" }, storage);
    storage.data.model = "gpt-4o-mini";
    storage.data.providerId = "openai";
    const again = await applyPendingChatDefaults(storage);
    assert.equal(again, null);
    assert.equal(storage.data.model, "gpt-4o-mini");
  });

  it("getSettings uses the pending chat model over a stored one", async () => {
    if (!LOCAL_DEFAULTS.chatDefaultsRevision) return;
    const storage = memoryStorage({
      providerId: "quickrouter",
      apiKey: "sk-old",
      model: "gemini-4-neon",
      defaultNiche: "饮品",
    });
    const settings = await getSettings(storage);
    assert.equal(settings.providerId, LOCAL_DEFAULTS.providerId);
    assert.equal(settings.model, LOCAL_DEFAULTS.model);
    assert.equal(settings.apiBaseUrl, "https://api.deepseek.com/v1");
    assert.equal(settings.defaultNiche, "饮品");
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
