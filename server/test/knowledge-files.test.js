import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadKnowledgeCards, loadKnowledgeFiles } from "../src/knowledge-files.js";
import { selectKnowledgeCards } from "../../shared/knowledge.js";

describe("knowledge files", () => {
  it("loads the desk cards and keeps drinks off a snack brief", async () => {
    const cards = await loadKnowledgeCards();
    assert.ok(cards.some((card) => card.title === "画面脚本和封面"));
    const snack = selectKnowledgeCards(cards, { category: "零食" }).map((card) => card.title);
    assert.ok(snack.includes("零食桌拍"));
    assert.equal(snack.includes("饮品桌拍"), false);
    const asked = selectKnowledgeCards(cards, { category: "零食", query: "挂车一天几条" }).map((card) => card.title);
    assert.ok(asked.includes("挂车节奏"));
    assert.equal(asked.includes("申样和登记"), false);
    const sound = selectKnowledgeCards(cards, { category: "零食", query: "音效怎么卡在动作上" }).map((card) => card.title);
    assert.ok(sound.includes("音效卡在动作上"));
    assert.equal(sound.includes("洗出一条能用的脚本"), false);
    const washed = selectKnowledgeCards(cards, { category: "饮品", query: "脚本 洗稿开头" }).map((card) => card.title);
    assert.ok(washed.includes("洗出一条能用的脚本"));
    assert.ok(asked.includes("画面脚本和封面"));
    const files = await loadKnowledgeFiles();
    assert.ok(files.some((item) => item.file === "INDEX.md" && item.raw.includes("检索目录")));
    assert.ok(files.some((item) => item.file === "structures/snack-desk.md"));
  });
});
