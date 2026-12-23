import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildVoiceStyleMessages,
  buildVoiceStyleMergeMessages,
  chunkStyleEntries,
  cleanCaptionBatch,
  libraryFingerprint,
  mergeExemplars,
  updateExemplarPublishMeta,
  parseVoiceStyle,
  libraryImitationText,
  pickLibraryScript,
  voiceStyleBlock,
  voiceStylePlan,
} from "../shared/exemplars.js";

describe("cleanCaptionBatch", () => {
  it("keeps the spoken lines from a subtitle file", () => {
    const { items, skipped } = cleanCaptionBatch([
      {
        name: "苹果汁.srt",
        text: "1\n00:00:00,000 --> 00:00:02,000\n这一口清爽！\n\n2\n00:00:02,000 --> 00:00:04,000\n我还会再买～\n",
      },
      { name: "空.txt", text: "1\n00:00:01,000 --> 00:00:02,000\n" },
    ]);
    assert.equal(items.length, 1);
    assert.equal(items[0].title, "苹果汁");
    assert.match(items[0].script, /这一口清爽/);
    assert.doesNotMatch(items[0].script, /-->/);
    assert.deepEqual(skipped, ["空"]);
  });
});

describe("mergeExemplars", () => {
  it("keeps every uploaded script, including past fifty", () => {
    const existing = Array.from({ length: 49 }, (_, index) => ({
      id: `old-${index}`,
      category: "零食",
      title: `旧${index}`,
      script: `旧脚本内容要够长${index}啊`,
      createdAt: "2026-01-01T00:00:00.000Z",
    }));
    const next = mergeExemplars(existing, [
      { title: "新一", script: "新的这一条口播足够长一" },
      { title: "新二", script: "新的这一条口播足够长二" },
    ], { category: "饮品" });
    assert.equal(next.length, 51);
    assert.equal(next[0].category, "饮品");
    assert.equal(next[1].title, "新二");
    assert.equal(next.at(-1).id, "old-48");
  });

  it("keeps the same spoken line when it belongs to the other category", () => {
    const next = mergeExemplars(
      [{ id: "snack", category: "零食", title: "零食", script: "这一口清爽我还会再买", createdAt: "2026-01-01T00:00:00.000Z" }],
      [{ title: "饮品", script: "这一口清爽我还会再买" }],
      { category: "饮品" }
    );
    assert.equal(next.length, 2);
    assert.deepEqual(new Set(next.map((item) => item.category)), new Set(["零食", "饮品"]));
  });

  it("keeps one copy when the same spoken line arrives twice in one upload", () => {
    const next = mergeExemplars([], [
      { title: "先到", script: "这一口清爽我还会再买" },
      { title: "后到", script: "这一口清爽我还会再买" },
    ], { category: "饮品" });
    assert.equal(next.length, 1);
    assert.equal(next[0].title, "先到");
  });

  it("keeps one copy when the same spoken line is uploaded again", () => {
    const next = mergeExemplars(
      [{ id: "a", category: "零食", title: "旧", script: "一口就酥到掉渣了", createdAt: "2026-01-01T00:00:00.000Z" }],
      [{ title: "新", script: "一口就酥到掉渣了" }],
      { category: "零食" }
    );
    assert.equal(next.length, 1);
    assert.equal(next[0].title, "新");
  });
});

describe("voice style", () => {
  it("asks for several openings instead of one script", () => {
    const messages = buildVoiceStyleMessages({
      category: "饮品",
      scripts: ["天，这一口太清爽了，我还会回购。"],
    });
    const text = messages.map((item) => item.content).join("\n");
    assert.match(text, /4 种不同的起法/);
    assert.match(text, /不要摘抄整句/);
    assert.match(text, /不要写成唯一模板/);
  });

  it("rejects a style note that has no structure", () => {
    assert.throws(() => parseVoiceStyle("很好看。"), /没收成写法/);
  });

  it("re-summarizes only after the library changes", () => {
    const library = [{ id: "a", category: "饮品", title: "甲", script: "这一口清爽，我还会再买一罐", createdAt: "2026-01-01T00:00:00.000Z" }];
    const fingerprint = libraryFingerprint(library, "饮品");
    const styles = { 饮品: { text: "骨架：先说这一口。\n开头：先讲味道。\n收尾：叫人试。", fingerprint } };
    assert.equal(voiceStylePlan({ form: "voice", category: "饮品", exemplars: library, voiceStyles: styles }).action, "keep");
    assert.equal(libraryFingerprint([...library].reverse(), "饮品"), fingerprint);
    const added = mergeExemplars(library, [{ title: "乙", script: "配料就苹果，入口是本身的甜" }], { category: "饮品" });
    assert.equal(voiceStylePlan({ form: "voice", category: "饮品", exemplars: added, voiceStyles: styles }).action, "distill");
    assert.equal(voiceStylePlan({ form: "show", category: "饮品", exemplars: added, voiceStyles: styles }).action, "distill");
    assert.equal(voiceStylePlan({ form: "voice", category: "饮品", exemplars: [], voiceStyles: styles }).action, "clear");
  });

  it("attaches the style for spoken and silent videos", () => {
    const styles = { 饮品: { text: "骨架：先说这一口。\n开头：先讲味道。\n收尾：叫人试。" } };
    const spoken = voiceStyleBlock({ styles, category: "饮品", form: "voice" });
    assert.match(spoken, /优秀口播写法/);
    assert.match(spoken, /换着用/);
    assert.match(voiceStyleBlock({ styles, category: "饮品", form: "show" }), /优秀口播写法/);
    assert.equal(voiceStyleBlock({ styles, category: "零食", form: "show" }), "");
    assert.equal(voiceStyleBlock({ styles, category: "零食", form: "voice" }), "");
  });
});


describe("exemplar publish meta", () => {
  it("keeps optional title, brief and topics when merging", () => {
    const merged = mergeExemplars([], [{
      title: "口播截取",
      script: "这一口清爽得不像话我还会再买～",
      postTitle: "阿克苏苹果汁",
      brief: "自己回购的果汁",
      topics: "果汁 桌拍",
    }], { category: "饮品" });
    assert.equal(merged[0].postTitle, "阿克苏苹果汁");
    assert.equal(merged[0].brief, "自己回购的果汁");
    assert.equal(merged[0].topics, "果汁 桌拍");
    const updated = updateExemplarPublishMeta(merged, merged[0].id, { brief: "改过的简介", topics: "" });
    assert.equal(updated.found, true);
    assert.equal(updated.list[0].brief, "改过的简介");
    assert.equal("topics" in updated.list[0], false);
  });

  it("includes every script when distilling the writing style", () => {
    const entries = Array.from({ length: 52 }, (_, index) => ({
      script: `这一条口播足够长，编号是${index}还会再买`,
    }));
    const messages = buildVoiceStyleMessages({ category: "零食", entries });
    assert.match(messages[1].content, /共 52 条/);
    assert.match(messages[1].content, /编号是51/);
  });

  it("includes publish meta in voice style messages when present", () => {
    const messages = buildVoiceStyleMessages({
      category: "零食",
      entries: [{ script: "酥到掉渣这一口我记住了还会买～", postTitle: "酥饼干", brief: "断面好看", topics: "饼干" }],
    });
    assert.match(messages[1].content, /标题：酥饼干/);
    assert.match(messages[1].content, /简介：断面好看/);
    assert.match(messages[1].content, /发布：/);
  });
});

describe("library imitation pick", () => {
  it("picks one script from the same category", () => {
    const library = [
      { id: "drink-a", category: "饮品", title: "甲", script: "这一口清爽得不像话我还会再买" },
      { id: "snack-a", category: "零食", title: "乙", script: "一掰开就掉渣咬一口还是酥的" },
      { id: "drink-b", category: "饮品", title: "丙", script: "拆开才发现量这么足晚上冰一下" },
    ];
    assert.equal(pickLibraryScript({ exemplars: library, category: "饮品", random: () => 0 }).id, "drink-a");
    assert.equal(pickLibraryScript({ exemplars: library, category: "饮品", random: () => 0.9 }).id, "drink-b");
    assert.equal(pickLibraryScript({ exemplars: library, category: "零食", random: () => 0 }).id, "snack-a");
    assert.equal(pickLibraryScript({ exemplars: [], category: "饮品" }), null);
  });

  it("asks the model to imitate the picked script without copying facts", () => {
    const text = libraryImitationText({
      script: "这一口清爽得不像话，我还会再买一罐～",
      postTitle: "苹果汁",
    }, { form: "voice" });
    assert.match(text, /这次模仿的脚本/);
    assert.match(text, /原句不要照抄/);
    assert.match(text, /材料里没有就不要写进来/);
    assert.match(text, /标题：苹果汁/);
  });
});

describe("style batches", () => {
  it("splits a long library into batches and keeps every script", () => {
    const entries = Array.from({ length: 40 }, (_, index) => ({ script: `这一条口播足够长，编号是${index}还会再买` }));
    const chunks = chunkStyleEntries(entries);
    assert.equal(chunks.length, 3);
    assert.equal(chunks.flat().length, 40);
    assert.equal(chunks[0].length, 16);
    const merged = buildVoiceStyleMergeMessages({
      category: "零食",
      summaries: ["骨架：先说这一口。\n开头：先讲味道。\n收尾：叫人试。", "骨架：先说回购。\n开头：先说发现得晚。\n收尾：留下一句。"],
    });
    assert.match(merged[1].content, /第 2 批/);
    assert.match(merged[1].content, /不要只留其中一批/);
  });
});
