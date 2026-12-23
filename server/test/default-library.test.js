import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mergeExemplars, mergeLibraryCards, ownKnowledgeFiles } from "../src/default-library.js";

describe("default library", () => {
  it("hides the default knowledge from another account and keeps that account's own note", () => {
    const defaults = [{ file: "notes/sound-fx.md", raw: "默认音效" }];
    const own = [
      { file: "notes/sound-fx.md", raw: "默认音效" },
      { file: "notes/learned-1.md", raw: "自己的收获" },
    ];
    assert.deepEqual(
      ownKnowledgeFiles(own, defaults).map((item) => item.file),
      ["notes/learned-1.md"]
    );
    assert.equal(ownKnowledgeFiles(own, defaults, { viewerIsDefault: true }).length, 2);
  });

  it("uses the default scripts first and does not repeat the same script", () => {
    const merged = mergeExemplars(
      [{ id: "q1", script: "这杯是手打的柠檬茶，喝一口就停不下来" }],
      [{ id: "u1", script: "这杯是手打的柠檬茶，喝一口就停不下来" }, { id: "u2", script: "切开以后全是汁，甜的" }]
    );
    assert.deepEqual(merged.map((item) => item.id), ["q1", "u2"]);
  });

  it("keeps a default card and adds a card only this account has", () => {
    const cards = mergeLibraryCards(
      [{ file: "notes/sound-fx.md", title: "音效卡在动作上" }],
      [{ file: "notes/learned-1.md", title: "先给断面" }]
    );
    assert.deepEqual(cards.map((card) => card.title), ["音效卡在动作上", "先给断面"]);
  });

  it("keeps one card when the same file title changed", () => {
    const cards = mergeLibraryCards(
      [{ file: "principles/on-screen-words.md", title: "画面脚本和展示文案" }],
      [{ file: "principles/on-screen-words.md", title: "画面脚本和封面" }]
    );
    assert.deepEqual(cards.map((card) => card.title), ["画面脚本和展示文案"]);
  });
});
