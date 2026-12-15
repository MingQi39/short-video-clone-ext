import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getProvider } from "../../shared/providers.js";
import { applySettingsToPayload, normalizeWebSettings } from "../web/settings-edit.js";

function form(overrides = {}) {
  return {
    providerId: "deepseek",
    apiBaseUrl: "https://evil.example/v1",
    apiKey: " sk-live ",
    model: "deepseek-chat",
    asrApiKey: " asr-1 ",
    asrResourceId: "volc.seedasr.auc",
    asrAutoOnExtract: true,
    defaultNiche: " 不露脸饮品制作 ",
    defaultDurationSec: "120",
    minViralScore: "80",
    customPrompt: "吸引女性粉丝",
    promptMode: "append",
    ...overrides,
  };
}

describe("web settings edit", () => {
  it("keeps preset base url and trims the fields that sync", () => {
    const got = normalizeWebSettings(form(), getProvider);
    assert.equal(got.ok, true);
    assert.equal(got.settings.providerId, "deepseek");
    assert.equal(got.settings.apiBaseUrl, "https://api.deepseek.com/v1");
    assert.equal(got.settings.apiKey, "sk-live");
    assert.equal(got.settings.defaultNiche, "不露脸饮品制作");
    assert.equal(got.settings.defaultDurationSec, 120);
    assert.equal(got.settings.minViralScore, 80);
    assert.equal(got.settings.useBuiltinPrompt, true);
    const own = normalizeWebSettings(form({ promptMode: "replace" }), getProvider);
    assert.equal(own.settings.promptMode, "replace");
    assert.equal(own.settings.useBuiltinPrompt, false);
  });

  it("requires a base url and a model name for custom providers", () => {
    const missingUrl = normalizeWebSettings(
      form({ providerId: "custom", apiBaseUrl: "  ", model: "gpt" }),
      getProvider
    );
    assert.equal(missingUrl.ok, false);
    const custom = normalizeWebSettings(
      form({ providerId: "custom", apiBaseUrl: " https://api.example.com/v1 ", model: "__custom__", customModel: " ep-1 " }),
      getProvider
    );
    assert.equal(custom.ok, true);
    assert.equal(custom.settings.apiBaseUrl, "https://api.example.com/v1");
    assert.equal(custom.settings.model, "ep-1");
    assert.equal(custom.settings.useBuiltinPrompt, true);
  });

  it("rejects a duration or score outside the extension range", () => {
    assert.equal(normalizeWebSettings(form({ defaultDurationSec: "0" }), getProvider).ok, false);
    assert.equal(normalizeWebSettings(form({ defaultDurationSec: "301" }), getProvider).ok, false);
    assert.equal(normalizeWebSettings(form({ minViralScore: "101" }), getProvider).ok, false);
    const blankScore = normalizeWebSettings(form({ minViralScore: "" }), getProvider);
    assert.equal(blankScore.settings.minViralScore, 60);
  });

  it("writes settings onto the snapshot without dropping other lists", () => {
    const favorites = [{ id: "f1", script: { title: "保留" } }];
    const next = applySettingsToPayload(
      { favoriteScripts: favorites, playbookEntries: [{ id: "p1" }], settings: { apiKey: "old", extra: true } },
      normalizeWebSettings(form(), getProvider).settings
    );
    assert.equal(next.favoriteScripts, favorites);
    assert.equal(next.playbookEntries[0].id, "p1");
    assert.equal(next.settings.apiKey, "sk-live");
    assert.equal(next.settings.extra, true);
    assert.equal(next.settings.defaultNiche, "不露脸饮品制作");
  });
});
