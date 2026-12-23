import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyDeskPlanRegeneration,
  buildDeskPlanMessages,
  deskPlanVersionAsPlan,
  normalizeDeskInput,
  publishFieldsAfterRegeneration,
  restoreDeskPlanVersion,
} from "../shared/desk-plan.js";

const current = {
  id: "plan-1",
  name: "旺仔牛奶糖",
  category: "零食",
  form: "voice",
  durationSec: 18,
  sellingPoint: "软糯",
  beats: [{ time: "0-18秒", visual: "当前画面", spoken: "当前配音！" }],
  cover: { line: "当前封面", reason: "" },
  voice: { text: "当前配音！当前结尾～", chars: 9 },
  postTitle: "当前标题",
  brief: "当前简介",
  topics: "当前话题",
  savedAt: "2026-12-20T02:00:00.000Z",
};

const old = {
  form: "voice",
  beats: [
    { time: "0-9秒", visual: "历史画面甲", spoken: "历史配音甲！" },
    { time: "9-18秒", visual: "历史画面乙", spoken: "历史配音乙～" },
  ],
  voice: { text: "历史配音甲！历史配音乙～", chars: 10 },
  cover: { line: "历史封面", reason: "历史理由" },
  postTitle: "历史标题",
  brief: "历史简介",
  topics: "历史话题",
};

const input = {
  category: "零食",
  name: "旺仔牛奶糖",
  sellingPoint: "软糯",
  durationSec: 18,
  form: "voice",
  previousVoice: old.voice.text,
  basedOnVersion: true,
  previousPlan: old,
};

const text = (desk) => buildDeskPlanMessages(desk).map((m) => m.content).join("\n");

describe("基于历史版本重新生成", () => {
  it("把所选历史版本的分镜、配音、封面和发布信息作为底稿写进提示词", () => {
    const t = text({ ...input, extraPrompt: "开头短一点" });
    assert.match(t, /所选历史版本（这次的底稿）/);
    for (const piece of ["历史画面甲", "历史画面乙", "历史配音甲！历史配音乙～", "历史标题", "历史简介", "历史话题"]) {
      assert.ok(t.includes(piece), piece);
    }
    assert.ok(!t.includes("历史封面"));
    assert.ok(!t.includes("历史理由"));
    assert.match(t, /在上面这一版历史版本的基础上/);
    assert.match(t, /只改要求里说到的地方/);
    assert.match(t, /尽量保留这一版原来的写法/);
    assert.doesNotMatch(t, /不要复述上一版的开头/);
    assert.doesNotMatch(t, /当前配音/);
  });

  it("没写修改要求时，仍以所选历史版本为底稿", () => {
    const t = text({ ...input, extraPrompt: "" });
    assert.match(t, /所选历史版本（这次的底稿）/);
    assert.match(t, /底稿必须是上面这一版/);
    assert.ok(t.includes("历史配音甲"));
  });

  it("只展示基于历史版本时也带上底稿", () => {
    const t = text({ ...input, form: "show", previousPlan: { ...old, form: "show" }, extraPrompt: "" });
    assert.match(t, /所选历史版本（这次的底稿）/);
    assert.ok(t.includes("历史画面甲"));
    assert.ok(t.includes("历史封面"));
  });

  it("只展示写了这次要改的时，在当前这一版上改，不整条重写", () => {
    const rewritten = "先别急着划走。这罐又酥又脆，越嚼越香。";
    const t = text({
      category: "零食",
      name: "卷卷土豆罐",
      sellingPoint: "又酥又脆",
      durationSec: 15,
      form: "show",
      extraPrompt: "再简洁点",
      basedOnVersion: true,
      previousPlan: {
        form: "show",
        beats: [{ time: "0-15秒", visual: "打开包装" }],
        cover: { line: rewritten, reason: "改写后的展示文案" },
        postTitle: "卷卷土豆",
        brief: "又酥又脆。",
        topics: "土豆 零食",
      },
    });
    assert.ok(t.includes(rewritten));
    assert.match(t, /再简洁点/);
    assert.match(t, /只改要求里说到的地方/);
    assert.match(t, /在当前这一版上改只展示/);
    assert.doesNotMatch(t, /这次重写/);
    assert.doesNotMatch(t, /要改写的脚本/);
  });

  it("相对加减字数时，上一版配音仍是所选历史版本的，并保留原来的改字数规则", () => {
    const t = text({ ...input, extraPrompt: "现在的基础上再加7个字" });
    assert.match(t, /在上一版配音（10 个字）的基础上加 7 个字/);
    assert.match(t, /所选历史版本（这次的底稿）/);
  });

  it("普通重新生成不带底稿块，仍按原来的换说法规则", () => {
    const t = text({ ...input, basedOnVersion: false, previousVoice: current.voice.text, extraPrompt: "" });
    assert.doesNotMatch(t, /所选历史版本/);
    assert.match(t, /不要复述上一版的开头/);
    const noFlag = normalizeDeskInput({ ...input, basedOnVersion: undefined });
    assert.equal(noFlag.basedOnVersion, false);
    assert.equal(noFlag.previousPlan, null);
  });
});

describe("重新生成后的发布信息", () => {
  it("新结果有标题、简介、话题就用新的", () => {
    assert.deepEqual(
      publishFieldsAfterRegeneration({ postTitle: "新标题", brief: "新简介", topics: "新话题" }, current),
      { postTitle: "新标题", brief: "新简介", topics: "新话题" }
    );
  });

  it("新结果没有时，沿用底稿：普通重新生成是当前版，基于历史版本是所选历史版本", () => {
    assert.deepEqual(publishFieldsAfterRegeneration({}, current), { postTitle: "当前标题", brief: "当前简介", topics: "当前话题" });
    assert.deepEqual(
      publishFieldsAfterRegeneration({ postTitle: "", brief: null }, old),
      { postTitle: "历史标题", brief: "历史简介", topics: "历史话题" }
    );
  });

  it("保存后的当前版带上新发布信息，旧版照样归档", () => {
    const next = applyDeskPlanRegeneration(current, {
      voice: { text: "新" },
      ...publishFieldsAfterRegeneration({ postTitle: "新标题" }, old),
    });
    assert.equal(next.postTitle, "新标题");
    assert.equal(next.brief, "历史简介");
    assert.equal(next.versions[0].postTitle, "当前标题");
  });
});

describe("恢复历史版本", () => {
  it("历史版本里没有的字段不留下当前版的旧值", () => {
    const legacy = { id: "v-old", savedAt: "2026-12-19T00:00:00.000Z", beats: old.beats, cover: old.cover, voice: old.voice };
    const plan = { ...current, versions: [legacy] };
    const { plan: restored, found } = restoreDeskPlanVersion(plan, "v-old");
    assert.equal(found, true);
    assert.equal(restored.cover.line, "历史封面");
    for (const key of ["postTitle", "brief", "topics", "extraPrompt"]) {
      assert.equal(Object.prototype.hasOwnProperty.call(restored, key), false, key);
    }
    assert.equal(restored.versions[0].postTitle, "当前标题");
  });

  it("查看历史版本时不混进当前版的字段", () => {
    const view = deskPlanVersionAsPlan(current, { id: "v", beats: old.beats, cover: old.cover });
    assert.equal(view.id, "plan-1");
    assert.equal(view.postTitle, undefined);
    assert.equal(view.cover.line, "历史封面");
  });
});
