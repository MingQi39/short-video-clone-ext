import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  addOwnEntry,
  buildOwnNoteSummaryPrompt,
  createDraftEntry,
  saveDraft,
  confirmEntry,
  confirmAnalysisEntry,
  buildPlaybookSummary,
  listEntries,
  parseOwnNoteSummary,
  pickGenerationEntry,
  generationFromEntry,
  sortPlaybookEntriesByTime,
  summarizeOwnNote,
  summarizeOwnNoteWithModel,
} from "../shared/playbook.js";

function memStorage() {
  const bag = {};
  return {
    async get(keys) {
      if (Array.isArray(keys)) {
        const o = {};
        for (const k of keys) o[k] = bag[k];
        return o;
      }
      if (typeof keys === "object" && keys !== null) {
        const o = {};
        for (const k of Object.keys(keys)) o[k] = bag[k] ?? keys[k];
        return o;
      }
      return { [keys]: bag[keys] };
    },
    async set(obj) {
      Object.assign(bag, obj);
    },
  };
}

describe("playbook", () => {
  let storage;
  beforeEach(() => {
    storage = memStorage();
  });

  it("draft does not appear in summary until confirmed", async () => {
    const draft = createDraftEntry({
      niche: "饮品",
      source: { platform: "douyin", url: "u", title: "t" },
      analysisSummary: "反差钩子强",
      patterns: ["开头反差"],
      rawAnalysis: "raw",
    });
    await saveDraft(draft, storage);
    assert.deepEqual(draft.scripts, []);
    let summary = buildPlaybookSummary(await listEntries(storage), { niche: "饮品" });
    assert.equal(summary, "暂无沉淀经验");
    await confirmEntry(draft.id, storage);
    summary = buildPlaybookSummary(await listEntries(storage), { niche: "饮品" });
    assert.match(summary, /反差钩子强/);
  });

  it("adopts the on-screen analysis when the saved draft is gone", async () => {
    const entry = await confirmAnalysisEntry(
      {
        draftId: "missing",
        niche: "饮品",
        source: { platform: "douyin", url: "u", title: "熬夜追剧" },
        analysis: "### 案例事实\n开头用熬夜追剧的具体场景把人留住。",
        scripts: [{ index: 1, title: "一条" }],
      },
      storage
    );
    assert.equal(entry.status, "confirmed");
    const saved = await listEntries(storage);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, entry.id);
    assert.equal(saved[0].status, "confirmed");
    assert.equal(saved[0].niche, "饮品");
    assert.equal(saved[0].scripts[0].title, "一条");
    assert.match(saved[0].analysisSummary, /熬夜追剧|具体场景/);
  });

  it("confirms an existing draft instead of creating another", async () => {
    const draft = createDraftEntry({
      niche: "饮品",
      source: { platform: "douyin", url: "u", title: "t" },
      analysisSummary: "已有草稿",
      patterns: [],
      rawAnalysis: "raw",
    });
    await saveDraft(draft, storage);
    const entry = await confirmAnalysisEntry(
      { draftId: draft.id, analysis: "另一段拆解" },
      storage
    );
    assert.equal(entry.id, draft.id);
    assert.equal(entry.status, "confirmed");
    assert.equal((await listEntries(storage)).length, 1);
  });

  it("does not treat a raw transcript as a reusable note", () => {
    const dumped = summarizeOwnNote(
      "标题：新手做自媒体，保姆级教学。我今天一个字儿一个字儿的教会你们选题。做口播主要包括两部分。"
    );
    assert.deepEqual(dumped, { summary: "", patterns: [] });

    const explicit = summarizeOwnNote(`结论：先报身份再给数量
套路：
开头用身份限定
中段自我降维`);
    assert.equal(explicit.summary, "先报身份再给数量");
    assert.deepEqual(explicit.patterns, ["开头用身份限定", "中段自我降维"]);
  });

  it("parses a model summary and drops copied transcript lines", () => {
    const prompt = buildOwnNoteSummaryPrompt({
      niche: "口播",
      note: "标题：新手做自媒体，保姆级教学",
    });
    assert.match(prompt, /不要复述原文/);
    assert.match(prompt, /保姆级教学/);

    const parsed = parseOwnNoteSummary(`结论：口播先把选题收成四步，写完文案再谈拍摄
套路：
适用条件：新手口播，还没有固定栏目
钩子模板：先否定常见做法，再给一个验证过的投入
结构：选题、抄开头、列观点、填内容
这是我亲身验证时效比最高的投入，没有之一。我今天一个字儿一个字儿的教会你们，至少教会你们选题
失效边界：已有稳定栏目的账号不必从零讲步骤`);
    assert.equal(parsed.summary, "口播先把选题收成四步，写完文案再谈拍摄");
    assert.equal(parsed.patterns.length, 4);
    assert.ok(parsed.patterns.every((line) => line.length <= 48));
    assert.ok(!parsed.patterns.some((line) => line.includes("一个字儿")));
  });

  it("asks again when the model only repeats the opening", async () => {
    const note = "标题：新手做自媒体，保姆级教学，从选题到内容创作，一站式讲解";
    await assert.rejects(
      () =>
        summarizeOwnNoteWithModel({
          note,
          complete: async () =>
            `结论：新手做自媒体，保姆级教学，从选题到内容创作
套路：
适用条件：新手口播
结构：先选题再写文案`,
        }),
      /复述原文/
    );

    const useful = await summarizeOwnNoteWithModel({
      niche: "口播",
      note,
      complete: async (prompt) => {
        assert.match(prompt, /口播/);
        return `结论：口播先写完可套用的步骤，再谈拍摄
套路：
适用条件：新手口播，还没有固定栏目
结构：选题、抄开头、列观点、填内容
动作：文案分成口播稿和镜头表现，先写口播稿
失效边界：已有稳定栏目就不必从零讲步骤`;
      },
    });
    assert.equal(useful.summary, "口播先写完可套用的步骤，再谈拍摄");
    assert.equal(useful.patterns.length, 4);
  });

  it("saves an own entry ahead of breakdowns in the same niche", async () => {
    await addOwnEntry(
      {
        niche: "口播",
        title: "我的开口",
        note: "结论：先报身份\n套路：\n开头用身份限定",
      },
      storage
    );
    const draft = createDraftEntry({
      niche: "口播",
      source: { platform: "douyin", url: "u", title: "别人的视频" },
      analysisSummary: "对标钩子",
      patterns: ["反差"],
    });
    await saveDraft(draft, storage);
    await confirmEntry(draft.id, storage);
    const entries = await listEntries(storage);
    const own = entries.find((entry) => entry.origin === "own");
    assert.equal(own.status, "confirmed");
    assert.equal(own.source.platform, "mine");
    assert.equal(own.source.title, "我的开口");
    assert.equal(own.analysisSummary, "先报身份");
    const summary = buildPlaybookSummary(entries, { niche: "口播" });
    assert.match(summary, /^1\. \[口播\]【我的】 先报身份/);
    assert.match(summary, /2\. \[口播\] 对标钩子/);
    const modeled = await addOwnEntry(
      {
        niche: "口播",
        title: "四步文案",
        note: "标题：新手做自媒体，后面是很长的口播原文",
        analysisSummary: "口播先写完可套用的步骤，再谈拍摄",
        patterns: ["适用条件：新手口播", "结构：选题、抄开头、列观点、填内容"],
      },
      storage
    );
    assert.equal(modeled.analysisSummary, "口播先写完可套用的步骤，再谈拍摄");
    assert.equal(modeled.patterns.length, 2);
    assert.doesNotMatch(modeled.analysisSummary, /保姆|很长的口播/);
  });

  it("refuses an empty personal note", async () => {
    await assert.rejects(() => addOwnEntry({ note: "  " }, storage), /先写一点你自己的做法/);
  });

  it("sorts confirmed entries newest first", () => {
    const entries = [
      { id: "old", status: "confirmed", createdAt: "2026-12-11T10:00:00.000Z" },
      { id: "new", status: "confirmed", createdAt: "2026-12-17T14:36:00.000Z" },
      { id: "mid", status: "confirmed", createdAt: "2026-12-17T14:24:00.000Z" },
    ];
    const sorted = sortPlaybookEntriesByTime(entries);
    assert.deepEqual(
      sorted.map((e) => e.id),
      ["new", "mid", "old"]
    );
  });

  it("picks this note's generated scripts even when the page cache lost them", () => {
    const url =
      "https://www.xiaohongshu.com/explore/6af6806c000000002501fc8f?xsec_token=abc&xsec_source=pc_search";
    const older = {
      id: "old",
      status: "draft",
      createdAt: "2026-12-11T09:56:56.366Z",
      analysisSummary: "只有拆解",
      rawAnalysis: "拆解正文",
      source: { platform: "xhs", url, title: "旧" },
    };
    const newer = {
      id: "new",
      status: "draft",
      createdAt: "2026-12-11T10:10:19.691Z",
      analysisSummary: "拆解摘要",
      rawAnalysis: "拆解正文全文",
      scripts: [{ index: 1, subtitleScript: "改写口播" }],
      source: { platform: "xhs", url, title: "新" },
    };
    const other = {
      id: "other",
      status: "draft",
      createdAt: "2026-12-11T10:12:00.000Z",
      analysisSummary: "另一条",
      rawAnalysis: "别的作品",
      scripts: [{ index: 1, subtitleScript: "不该出现" }],
      source: {
        platform: "xhs",
        url: "https://www.xiaohongshu.com/explore/ffffffffffffffffffffffff",
      },
    };
    const picked = pickGenerationEntry([older, other, newer], { url });
    assert.equal(picked.id, "new");
    const fields = generationFromEntry(picked);
    assert.equal(fields.analysisText, "拆解正文全文");
    assert.equal(fields.generateResult.scripts[0].subtitleScript, "改写口播");
    assert.equal(fields.draftId, "new");
    assert.equal(pickGenerationEntry([other], { url }), null);
  });
});
