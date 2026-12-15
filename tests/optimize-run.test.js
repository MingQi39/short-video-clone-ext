import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeOptimizeScript,
  rewriteOptimizedScripts,
  runScriptOptimizeLoop,
} from "../shared/optimize-run.js";

function draft(score, text = "原来的口播") {
  return {
    index: 1,
    viralScore: score,
    viralReason: "开头不够具体",
    subtitleScript: text,
    hook: "原来的钩子",
    douyinTitle: "原来的标题",
  };
}

describe("runScriptOptimizeLoop", () => {
  it("stops once the rewrite clears the line", async () => {
    const rounds = [];
    const result = await runScriptOptimizeLoop({
      items: [{ script: draft(40) }],
      minViralScore: 60,
      followNote: true,
      rewrite: async (_items, round) => {
        rounds.push(round);
        return [{ ...draft(0, `第${round}稿口播`), viralScore: undefined, viralReason: "" }];
      },
      score: async (scripts) =>
        scripts.map((script) => ({
          ...script,
          viralScore: rounds.length === 1 ? 82 : 50,
          viralReason: "开头有具体结果",
        })),
    });
    assert.deepEqual(rounds, [1]);
    assert.equal(result.scripts[0].viralScore, 82);
    assert.equal(result.scripts[0].subtitleScript, "第1稿口播");
    assert.equal(result.optimization.results[0].kept, false);
    assert.equal(result.optimization.results[0].before, 40);
    assert.equal(result.optimization.results[0].after, 82);
  });

  it("keeps the higher later round when the first pass still misses", async () => {
    let round = 0;
    const result = await runScriptOptimizeLoop({
      items: [{ script: draft(40, "原稿口播") }],
      minViralScore: 90,
      followNote: false,
      rewrite: async () => {
        round += 1;
        return [{ ...draft(0, `第${round}稿口播`), viralScore: undefined }];
      },
      score: async (scripts) =>
        scripts.map((script) => ({
          ...script,
          viralScore: round === 1 ? 30 : round === 2 ? 70 : 55,
          viralReason: "还差一口",
        })),
    });
    assert.equal(round, 3);
    assert.equal(result.scripts[0].subtitleScript, "第2稿口播");
    assert.equal(result.scripts[0].viralScore, 70);
    assert.equal(result.optimization.results[0].candidate, 70);
  });

  it("accepts a lower score on the first round when the user wrote a note", async () => {
    const result = await runScriptOptimizeLoop({
      items: [{ script: draft(80, "原稿口播") }],
      minViralScore: 60,
      followNote: true,
      rewrite: async () => [{ ...draft(0, "按要求改过的口播"), viralScore: undefined }],
      score: async (scripts) =>
        scripts.map((script) => ({ ...script, viralScore: 62, viralReason: "按要求改了" })),
    });
    assert.equal(result.scripts[0].subtitleScript, "按要求改过的口播");
    assert.equal(result.scripts[0].viralScore, 62);
    assert.equal(result.optimization.attempts, 1);
  });

  it("keeps the original when a note is empty and the new score is not higher", async () => {
    const result = await runScriptOptimizeLoop({
      items: [{ script: draft(80, "原稿口播") }],
      minViralScore: 60,
      followNote: false,
      rewrite: async () => [{ ...draft(0, "更差的口播"), viralScore: undefined }],
      score: async (scripts) =>
        scripts.map((script) => ({ ...script, viralScore: 62, viralReason: "没超过" })),
    });
    assert.equal(result.scripts[0].subtitleScript, "原稿口播");
    assert.equal(result.optimization.results[0].kept, true);
  });

  it("reports the first rewrite failure and keeps a later one", async () => {
    await assert.rejects(
      () =>
        runScriptOptimizeLoop({
          items: [{ script: draft(40) }],
          minViralScore: 90,
          rewrite: async () => {
            throw new Error("模型没按格式输出");
          },
          score: async (scripts) => scripts,
        }),
      /模型没按格式输出/
    );

    let round = 0;
    const result = await runScriptOptimizeLoop({
      items: [{ script: draft(40, "原稿口播") }],
      minViralScore: 90,
      rewrite: async () => {
        round += 1;
        if (round === 2) throw new Error("第二轮失败");
        return [{ ...draft(0, "第一稿口播"), viralScore: undefined }];
      },
      score: async (scripts) =>
        scripts.map((script) => ({ ...script, viralScore: 70, viralReason: "有进步" })),
    });
    assert.equal(result.scripts[0].subtitleScript, "第一稿口播");
    assert.equal(result.optimization.attempts, 2);
  });
});

describe("rewriteOptimizedScripts", () => {
  it("puts the user's note into the rewrite prompt", async () => {
    let prompt = "";
    const scripts = await rewriteOptimizedScripts({
      complete: async ({ messages, temperature }) => {
        const text = messages.map((message) => message.content).join("\n");
        if (text.includes("破工整")) {
          assert.equal(temperature, 0.3);
          return `## 文案 1
字幕文案：晚饭只做两道菜，第三天就不想再点外卖
反差钩子：少做一道，反而吃完了
抖音标题：晚饭只做两道菜`;
        }
        prompt = text;
        assert.equal(temperature, 0.7);
        return `## 文案 1
字幕文案：晚饭只做两道菜，第三天就不想再点外卖
反差钩子：少做一道，反而吃完了
抖音标题：晚饭只做两道菜`;
      },
      platform: "xhs",
      niche: "口播",
      durationSec: 30,
      minViralScore: 60,
      optimizeNote: "别提价格",
      settings: {},
      items: [
        {
          script: normalizeOptimizeScript(draft(40, "原来会提价格")),
          previousScore: 40,
          previousReason: "没有收藏点",
        },
      ],
      round: 1,
    });
    assert.match(prompt, /别提价格/);
    assert.equal(scripts[0].subtitleScript, "晚饭只做两道菜，第三天就不想再点外卖");
    assert.equal(scripts[0].index, 1);
  });

  it("uses 1 when a saved script has no index", () => {
    assert.equal(normalizeOptimizeScript({ subtitleScript: "口播" }).index, 1);
    assert.equal(normalizeOptimizeScript({ index: 3, subtitleScript: "口播" }).index, 3);
    assert.equal(normalizeOptimizeScript({ index: 9, subtitleScript: "口播" }).index, 1);
  });
});
