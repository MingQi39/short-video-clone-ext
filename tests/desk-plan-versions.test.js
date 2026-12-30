import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  archiveCurrentDeskPlanVersion,
  applyDeskPlanRegeneration,
  deskPlanVersionLabel,
  deskPlanVersions,
  restoreDeskPlanVersion,
  removeDeskPlanVersion,
  snapshotDeskPlanVersion,
  trimDeskPlans,
  reviseDeskPlanCopy,
  renameDeskPlan,
  countVoiceChars,
} from "../shared/desk-plan.js";
import { snapshotPayload } from "../shared/experience.js";

const basePlan = {
  id: "plan-1",
  name: "旺仔牛奶糖",
  category: "零食",
  form: "voice",
  durationSec: 18,
  sellingPoint: "软糯",
  visibleFacts: "一颗糖",
  shots: ["特写"],
  extraPrompt: "",
  beats: [{ time: "0-18秒", visual: "手里糖", spoken: "软糯好吃" }],
  cover: { line: "软糯一口", reason: "好记" },
  voice: { text: "软糯好吃真不错啊", chars: 8, fit: "ok" },
  compliance: [],
  citations: [],
  postTitle: "标题A",
  brief: "简介A",
  topics: "话题A",
  savedAt: "2026-12-20T01:00:00.000Z",
};

describe("desk plan generation versions", () => {
  it("treats older plans without versions as empty history", () => {
    assert.deepEqual(deskPlanVersions(undefined), []);
    assert.deepEqual(deskPlanVersions(basePlan), []);
    assert.deepEqual(deskPlanVersions({ ...basePlan, versions: null }), []);
  });

  it("archives current content before applying a regeneration", () => {
    const next = applyDeskPlanRegeneration(
      basePlan,
      {
        extraPrompt: "生成107字的版本",
        beats: [{ time: "0-18秒", visual: "新画面", spoken: "新配音很长很长" }],
        cover: { line: "新封面", reason: "新" },
        voice: { text: "新配音很长很长", chars: 7, fit: "ok" },
        compliance: ["ok"],
        citations: [],
      },
      "2026-12-20T02:00:00.000Z"
    );
    assert.equal(next.id, "plan-1");
    assert.equal(next.savedAt, "2026-12-20T02:00:00.000Z");
    assert.equal(next.cover.line, "新封面");
    assert.equal(next.extraPrompt, "生成107字的版本");
    assert.equal(next.versions.length, 1);
    assert.equal(next.versions[0].cover.line, "软糯一口");
    assert.equal(next.versions[0].voice.chars, 8);
    assert.equal(next.versions[0].savedAt, "2026-12-20T01:00:00.000Z");
    assert.ok(next.versions[0].id);
    // deep copy: mutating current must not change archived version
    next.beats[0].spoken = "改掉";
    assert.equal(next.versions[0].beats[0].spoken, "软糯好吃");
  });

  it("keeps published mark and previous versions across regenerations", () => {
    const published = { ...basePlan, published: true, publishedAt: "2026-12-19T00:00:00.000Z" };
    const once = applyDeskPlanRegeneration(published, {
      beats: [{ time: "0-18秒", visual: "二", spoken: "二" }],
      cover: { line: "二", reason: "" },
      voice: { text: "二", chars: 1, fit: "ok" },
      extraPrompt: "第二次",
    }, "2026-12-20T03:00:00.000Z");
    const twice = applyDeskPlanRegeneration(once, {
      beats: [{ time: "0-18秒", visual: "三", spoken: "三" }],
      cover: { line: "三", reason: "" },
      voice: { text: "三", chars: 1, fit: "ok" },
      extraPrompt: "第三次",
    }, "2026-12-20T04:00:00.000Z");
    assert.equal(twice.published, false);
    assert.equal(twice.cover.line, "三");
    assert.equal(twice.versions.length, 2);
    assert.equal(twice.versions[0].cover.line, "二");
    assert.equal(twice.versions[0].published, undefined);
    assert.equal(twice.versions[1].cover.line, "软糯一口");
    assert.equal(twice.versions[1].published, true);
    assert.equal(twice.versions[1].publishedAt, "2026-12-19T00:00:00.000Z");
  });

  it("restores a historical version as current and archives the previous current", () => {
    const withHistory = applyDeskPlanRegeneration(basePlan, {
      beats: [{ time: "0-18秒", visual: "新", spoken: "新" }],
      cover: { line: "新封面", reason: "" },
      voice: { text: "新", chars: 1, fit: "ok" },
      extraPrompt: "生成107字的版本",
    }, "2026-12-20T02:00:00.000Z");
    const oldId = withHistory.versions[0].id;
    const { plan: restored, found } = restoreDeskPlanVersion(withHistory, oldId, "2026-12-20T05:00:00.000Z");
    assert.equal(found, true);
    assert.equal(restored.cover.line, "软糯一口");
    assert.equal(restored.voice.chars, 8);
    assert.equal(restored.savedAt, "2026-12-20T05:00:00.000Z");
    assert.equal(restored.versions.length, 2);
    assert.equal(restored.versions[0].cover.line, "新封面");
    assert.equal(restored.versions[1].cover.line, "软糯一口");
    assert.equal(restoreDeskPlanVersion(withHistory, "missing").found, false);
  });

  it("can remove one historical version with the rest kept", () => {
    const withHistory = applyDeskPlanRegeneration(basePlan, {
      beats: [{ time: "0-18秒", visual: "新", spoken: "新" }],
      cover: { line: "新封面", reason: "" },
      voice: { text: "新", chars: 1, fit: "ok" },
    }, "2026-12-20T02:00:00.000Z");
    const id = withHistory.versions[0].id;
    const { plan: next, found } = removeDeskPlanVersion(withHistory, id);
    assert.equal(found, true);
    assert.equal(next.cover.line, "新封面");
    assert.equal(next.versions.length, 0);
    assert.equal(removeDeskPlanVersion(withHistory, "nope").found, false);
  });

  it("nested versions survive trimDeskPlans and snapshot rewrite", () => {
    const rich = applyDeskPlanRegeneration(basePlan, {
      beats: [{ time: "0-18秒", visual: "新", spoken: "新" }],
      cover: { line: "新封面", reason: "" },
      voice: { text: "新", chars: 1, fit: "ok" },
    }, "2026-12-20T02:00:00.000Z");
    const plans = [rich, ...Array.from({ length: 35 }, (_, i) => ({ id: "x" + i, name: "占位" }))];
    const kept = trimDeskPlans(plans);
    assert.equal(kept[0].id, "plan-1");
    assert.equal(kept[0].versions.length, 1);
    assert.equal(kept[0].versions[0].cover.line, "软糯一口");
    const saved = JSON.parse(JSON.stringify(snapshotPayload({ deskPlans: kept }, { deskPlans: kept })));
    assert.equal(saved.deskPlans[0].versions[0].cover.line, "软糯一口");
  });

  it("builds a short label for the version list", () => {
    const snap = snapshotDeskPlanVersion(basePlan);
    const label = deskPlanVersionLabel(snap);
    assert.match(label, /口播/);
    assert.match(label, /\d+(\.\d)?秒/);
    assert.doesNotMatch(label, /字/);
    assert.match(label, /软糯一口/);
    assert.equal(deskPlanVersionLabel(null), "");
  });

  it("archive alone only pushes versions", () => {
    const archived = archiveCurrentDeskPlanVersion(basePlan, "2026-12-20T06:00:00.000Z");
    assert.equal(archived.cover.line, "软糯一口");
    assert.equal(archived.versions.length, 1);
    assert.equal(archived.versions[0].name, "旺仔牛奶糖");
  });

  it("saves a manual show copy edit on the viewed version without adding a version", () => {
    const showPlan = {
      ...basePlan,
      form: "show",
      cover: { line: "这包饼干一掰开就掉渣。", reason: "描述商品", chars: 12 },
      versions: [{ id: "old", form: "show", cover: { line: "旧的展示文案。", reason: "旧" }, savedAt: "2026-12-19T00:00:00.000Z" }],
    };
    const current = reviseDeskPlanCopy(showPlan, "", "咬一口还是酥的，追剧正好。");
    assert.equal(current.found, true);
    assert.equal(current.plan.cover.line, "咬一口还是酥的，追剧正好。");
    assert.equal(current.plan.versions.length, 1);
    assert.equal(current.plan.versions[0].cover.line, "旧的展示文案。");
    assert.equal(current.plan.savedAt, showPlan.savedAt);
    const history = reviseDeskPlanCopy(showPlan, "old", "旧版改成这一句。");
    assert.equal(history.plan.cover.line, "这包饼干一掰开就掉渣。");
    assert.equal(history.plan.versions[0].cover.line, "旧版改成这一句。");
    assert.equal(reviseDeskPlanCopy(showPlan, "", "   ").found, false);
  });

  it("saves a manual voice edit and refreshes char count", () => {
    const edited = reviseDeskPlanCopy(basePlan, "", "软糯好吃，真不错。");
    assert.equal(edited.found, true);
    assert.equal(edited.plan.voice.text, "软糯好吃，真不错。");
    assert.equal(edited.plan.voice.chars, countVoiceChars("软糯好吃，真不错。"));
    assert.equal(edited.plan.beats[0].spoken, "软糯好吃");
    assert.equal(edited.plan.versions, undefined);
    assert.equal(basePlan.voice.text, "软糯好吃真不错啊");
  });

  it("manually renames the product title without adding a version", () => {
    const plan = {
      ...basePlan,
      versions: [{ id: "old", name: "旺仔牛奶糖", form: "voice", savedAt: "2026-12-19T00:00:00.000Z" }],
    };
    const renamed = renameDeskPlan([plan, { id: "plan-2", name: "魔芋爽" }], "plan-1", "  佤味鸡脚  ");
    assert.equal(renamed.found, true);
    assert.equal(renamed.plans[0].name, "佤味鸡脚");
    assert.equal(renamed.plans[0].versions[0].name, "佤味鸡脚");
    assert.equal(renamed.plans[0].versions.length, 1);
    assert.equal(renamed.plans[0].voice.text, plan.voice.text);
    assert.equal(renameDeskPlan([plan], "plan-1", "   ").found, false);
    assert.equal(renameDeskPlan([plan, { id: "plan-2", name: "魔芋爽" }], "plan-1", "魔芋爽").found, false);
  });
});
