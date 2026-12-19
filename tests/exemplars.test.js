import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  EXEMPLAR_LIMIT,
  buildVoiceStyleMessages,
  cleanCaptionBatch,
  libraryFingerprint,
  mergeExemplars,
  parseVoiceStyle,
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
  it("drops the oldest once the library passes fifty", () => {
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
    assert.equal(next.length, EXEMPLAR_LIMIT);
    assert.equal(next[0].category, "饮品");
    assert.equal(next[1].title, "新二");
    assert.equal(next.at(-1).id, "old-47");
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
    assert.equal(voiceStylePlan({ form: "show", category: "饮品", exemplars: added, voiceStyles: styles }).action, "keep");
    assert.equal(voiceStylePlan({ form: "voice", category: "饮品", exemplars: [], voiceStyles: styles }).action, "clear");
  });

  it("attaches the style only when the video is spoken", () => {
    const styles = { 饮品: { text: "骨架：先说这一口。\n开头：先讲味道。\n收尾：叫人试。" } };
    const spoken = voiceStyleBlock({ styles, category: "饮品", form: "voice" });
    assert.match(spoken, /优秀口播写法/);
    assert.match(spoken, /换着用/);
    assert.equal(voiceStyleBlock({ styles, category: "饮品", form: "show" }), "");
    assert.equal(voiceStyleBlock({ styles, category: "零食", form: "voice" }), "");
  });
});
