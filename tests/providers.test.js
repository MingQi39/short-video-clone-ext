import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  resolveApiBaseUrl,
  getProvider,
  inferProviderId,
} from "../shared/providers.js";

describe("providers", () => {
  it("resolves deepseek base url without manual input", () => {
    assert.equal(
      resolveApiBaseUrl({ providerId: "deepseek", apiBaseUrl: "" }),
      "https://api.deepseek.com/v1"
    );
  });

  it("requires custom base url for custom provider", () => {
    assert.equal(resolveApiBaseUrl({ providerId: "custom", apiBaseUrl: "" }), "");
    assert.equal(
      resolveApiBaseUrl({ providerId: "custom", apiBaseUrl: "https://x.com/v1" }),
      "https://x.com/v1"
    );
  });

  it("lists models for openai", () => {
    assert.ok(getProvider("openai").models.length >= 2);
  });

  it("infers provider from url", () => {
    assert.equal(inferProviderId("https://api.deepseek.com/v1"), "deepseek");
    assert.equal(inferProviderId("https://api.quickrouter.ai/v1"), "quickrouter");
  });

  it("resolves quickrouter base url and gemini 4 neon", () => {
    assert.equal(
      resolveApiBaseUrl({ providerId: "quickrouter", apiBaseUrl: "" }),
      "https://api.quickrouter.ai/v1"
    );
    assert.equal(getProvider("quickrouter").models[0].id, "gemini-4-neon");
  });
});
