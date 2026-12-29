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
    defaultNiche: " 饮品 ",
    defaultDurationSec: "28",
    ...overrides,
  };
}

describe("web settings edit", () => {
  it("keeps the preset base url and desk defaults", () => {
    const got = normalizeWebSettings(form(), getProvider);
    assert.equal(got.ok, true);
    assert.equal(got.settings.providerId, "deepseek");
    assert.equal(got.settings.apiBaseUrl, "https://api.deepseek.com/v1");
    assert.equal(got.settings.apiKey, "sk-live");
    assert.equal(got.settings.defaultNiche, "饮品");
    assert.equal(got.settings.defaultDurationSec, 28);
    assert.equal(got.settings.asrApiKey, "");
    const withAsr = normalizeWebSettings(form({ asrApiKey: " asr-key " }), getProvider);
    assert.equal(withAsr.settings.asrApiKey, "asr-key");
  });

  it("requires a base url and a model name for custom providers", () => {
    const missingUrl = normalizeWebSettings(
      form({ providerId: "custom", apiBaseUrl: "  ", model: "gpt" }),
      getProvider
    );
    assert.equal(missingUrl.ok, false);
    const custom = normalizeWebSettings(
      form({
        providerId: "custom",
        apiBaseUrl: " https://api.example.com/v1 ",
        model: "__custom__",
        customModel: " ep-1 ",
      }),
      getProvider
    );
    assert.equal(custom.ok, true);
    assert.equal(custom.settings.apiBaseUrl, "https://api.example.com/v1");
    assert.equal(custom.settings.model, "ep-1");
  });

  it("rejects a category or duration outside desk shooting", () => {
    assert.equal(normalizeWebSettings(form({ defaultNiche: "职场" }), getProvider).ok, false);
    assert.equal(normalizeWebSettings(form({ defaultDurationSec: "60" }), getProvider).ok, false);
    assert.equal(normalizeWebSettings(form({ defaultDurationSec: "15" }), getProvider).ok, true);
  });

  it("writes settings and keeps desk plans", () => {
    const plans = [{ id: "p1", name: "饼干" }];
    const next = applySettingsToPayload(
      { deskPlans: plans, playbookEntries: [{ id: "old" }], settings: { apiKey: "old", extra: true } },
      normalizeWebSettings(form(), getProvider).settings
    );
    assert.equal(next.deskPlans, plans);
    assert.equal(next.playbookEntries, undefined);
    assert.deepEqual(next.loopItems, []);
    const kept = applySettingsToPayload(
      { deskPlans: plans, loopItems: [{ id: "lp1", name: "魔芋爽" }], postReviews: [{ id: "rv1" }], exemplars: [{ id: "ex1" }] },
      normalizeWebSettings(form(), getProvider).settings
    );
    assert.equal(kept.loopItems[0].name, "魔芋爽");
    assert.equal(kept.postReviews[0].id, "rv1");
    assert.equal(kept.exemplars[0].id, "ex1");
    assert.equal(next.settings.apiKey, "sk-live");
    assert.equal(next.settings.extra, true);
    assert.equal(next.settings.defaultNiche, "饮品");
  });
});
