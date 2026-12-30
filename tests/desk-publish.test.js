import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDeskPublish } from "../shared/desk-plan.js";

const existing = {
  category: "零食",
  name: "饼干",
  sellingPoint: "掉渣",
  visibleFacts: "独立小包装",
  durationSec: 15,
  form: "show",
  beats: [
    { time: "0–5秒", visual: "打开包装" },
    { time: "5–15秒", visual: "咬一口" },
  ],
  cover: {
    line: "这包饼干一掰开就掉渣，咬一口还是酥的。",
    hook: "追剧就啃这一口",
    shot: "手掰开饼干近景，断面掉渣占满画面，包装只在边上。",
  },
  postTitle: "酥到掉渣",
  brief: "自己回购的小饼干。追剧的时候正好拿来慢慢吃。",
  topics: "饼干 零食 追剧",
};

describe("发布信息可以按要求重新生成", () => {
  it("重新生成时带上当前标题简介话题和用户要求，不改脚本和封面", async () => {
    const calls = [];
    const next = await createDeskPublish({
      plan: existing,
      extraPrompt: "标题不要写掉渣，改成追剧场景",
      complete: async (messages) => {
        calls.push(messages);
        return `## 发布
标题：追剧就啃它！
简介：这包饼干一掰开就掉渣。追剧的时候正好拿来慢慢吃。
话题：饼干 零食 追剧零食 办公室零食`;
      },
    });
    const prompt = calls[0].map((item) => item.content).join("\n");
    assert.match(prompt, /酥到掉渣/);
    assert.match(prompt, /自己回购的小饼干/);
    assert.match(prompt, /标题不要写掉渣，改成追剧场景/);
    assert.match(prompt, /只改发布|不要改分镜|不要改.*封面/);
    assert.equal(next.postTitle, "追剧就啃它");
    assert.match(next.brief, /一掰开就掉渣/);
    assert.match(next.topics, /追剧零食/);
    assert.equal(next.cover.hook, existing.cover.hook);
    assert.equal(next.cover.line, existing.cover.line);
    assert.equal(next.beats.length, 2);
  });

  it("产品名改过之后，按最新产品名写，不把删掉的旧叫法写回去", async () => {
    const calls = [];
    await createDeskPublish({
      plan: {
        ...existing,
        name: "亚玲佤味鸡脚",
        postTitle: "牛皮杂烩",
        brief: "鸡脚加牛皮杂烩。",
        voice: { text: "这一罐是鸡脚加牛皮杂烩。" },
      },
      complete: async (messages) => {
        calls.push(messages);
        return `## 发布
标题：佤味鸡脚
简介：这是亚玲佤味鸡脚。
话题：鸡脚 零食`;
      },
    });
    const prompt = calls[0].map((item) => item.content).join("\n");
    assert.match(prompt, /当前产品名是用户确认的最新标题：亚玲佤味鸡脚/);
    assert.match(prompt, /都按这个最新产品名来写/);
    assert.match(prompt, /旧叫法，不要再写回去/);
  });

  it("没有写要求时也可以重写发布信息，不沿用上一版标题", async () => {
    const calls = [];
    await createDeskPublish({
      plan: existing,
      complete: async (messages) => {
        calls.push(messages);
        return `## 发布
标题：追剧就啃它
简介：这包饼干一掰开就掉渣。追剧正好。
话题：饼干 零食 追剧`;
      },
    });
    const prompt = calls[0].map((item) => item.content).join("\n");
    assert.match(prompt, /重新写发布|换一种|不要沿用/);
    assert.match(prompt, /酥到掉渣/);
  });

  it("标题超过10个字或带标点时会收成可用标题", async () => {
    const next = await createDeskPublish({
      plan: existing,
      complete: async () => `## 发布
标题：追剧啃到停不下来！
简介：这包饼干一掰开就掉渣。追剧正好。
话题：饼干 零食`,
    });
    assert.equal(next.postTitle, "追剧啃到停不下来");
    assert.ok(next.postTitle.length <= 10);
  });

  it("发布信息不完整就不保存", async () => {
    await assert.rejects(
      () => createDeskPublish({
        plan: existing,
        complete: async () => `## 发布
标题：
简介：
话题：`,
      }),
      /发布.*这次没有保存/,
    );
  });
});
