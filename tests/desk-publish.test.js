import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildDeskPlanMessages, createDeskCover, createDeskPlan, createDeskPublish, publishOverlapMiss } from "../shared/desk-plan.js";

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
标题：独立小包装饼干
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

describe("发布信息和封面大字错开", () => {
  const desk = { category: "饮品", name: "维纳斯黄金苹果汁", sellingPoint: "清爽，甜中带酸", durationSec: 15, form: "show" };
  const hook = "甜里带酸，解腻刚刚好";
  const shot = "手倒出果汁近景，果汁占满画面，包装只在边上。";
  const dupTitle = "这口苹果汁甜里带酸";
  const dupBrief = "维纳斯黄金苹果汁，到手8盒，一盒210毫升。入口柔和顺滑，清甜不齁，还带一点蜂蜜香。甜里透着酸，解腻刚刚好。";
  const freshTitle = "配料只有水和苹果汁";
  const freshBrief = "山东来的维纳斯黄金苹果做的，一盒210毫升，放包里不占地方。";
  const publish = (title, brief) => `## 发布\n标题：${title}\n简介：${brief}\n话题：苹果汁 果汁 饮品`;
  const copy = "这盒苹果汁入口柔和顺滑，还带一点蜂蜜香，配料简单，放在包里正好拿来慢慢喝，越喝越想再喝。谁懂啊！";
  const full = (title, brief) => `## 画面\n- 0–5秒 | 打开包装\n- 5–15秒 | 倒出果汁\n\n## 全程文案\n文案：${copy}\n为什么：描述这盒果汁。\n\n## 封面\n画面：${shot}\n大字：${hook}\n为什么：点出口味。\n\n${publish(title, brief)}\n\n## 合规\n- 包装上的字够用`;
  const saved = { ...desk, beats: [{ time: "0–15秒", visual: "倒出果汁" }], cover: { line: copy, hook, shot }, postTitle: dupTitle, brief: dupBrief, topics: "苹果汁 果汁" };
  const check = (postTitle, brief, name = desk.name, text = hook) => publishOverlapMiss({ name }, { cover: { hook: text }, postTitle, brief });

  it("生成提示词要求发布信息和封面大字换角度", () => {
    for (const form of ["show", "voice"]) {
      const prompt = buildDeskPlanMessages({ ...desk, form }).map((item) => item.content).join("\n");
      assert.match(prompt, /和封面大字错开/);
    }
  });

  it("能认出照搬或只改几个字的标题和简介", () => {
    assert.match(check(dupTitle, freshBrief), /标题/);
    assert.match(check(freshTitle, dupBrief), /简介/);
    assert.match(check(freshTitle, "甜里透着酸，喝着舒服。"), /简介/);
    assert.match(check("追剧就啃它", freshBrief, "饼干", "追剧就啃这一口"), /标题/);
    assert.match(check("刚刚好的酸甜", freshBrief, desk.name, "酸甜刚刚好"), /标题/);
    assert.equal(check(freshTitle, freshBrief), "");
  });

  it("只共用产品名不算重复", () => {
    assert.equal(check("苹果汁配料很干净", "这款苹果汁一盒210毫升。", desk.name, "秋冬必喝苹果汁"), "");
    assert.equal(check("酥到掉渣", "自己回购的小饼干。追剧的时候正好拿来慢慢吃。", "饼干", "追剧就啃这一口"), "");
  });

  it("生成后发现重复，只重写标题和简介", async () => {
    const calls = [];
    const plan = await createDeskPlan({
      ...desk,
      complete: async (messages) => {
        calls.push(messages);
        return calls.length === 1 ? full(dupTitle, dupBrief) : publish(freshTitle, freshBrief).replace("苹果汁 果汁 饮品", "别的话题");
      },
    });
    assert.equal(calls.length, 2);
    assert.match(calls[1][1].content, /甜里带酸，解腻刚刚好/);
    assert.equal(plan.postTitle, freshTitle);
    assert.equal(plan.brief, freshBrief);
    assert.equal(plan.topics, "苹果汁 果汁 饮品");
    assert.equal(plan.cover.hook, hook);
    assert.equal(plan.cover.line, copy);
  });

  it("重写后仍重复或碰到红线时，照常保存这条脚本", async () => {
    let n = 0;
    const plan = await createDeskPlan({
      ...desk,
      complete: async () => (++n === 1 ? full(dupTitle, dupBrief) : publish("全网最低价苹果汁", "想便宜的加微信私下交易。")),
    });
    assert.ok(n > 1 && n <= 3);
    assert.equal(plan.postTitle, dupTitle);
    assert.equal(plan.brief, dupBrief);
  });

  it("单独重新生成发布信息时避开封面大字", async () => {
    const calls = [];
    const next = await createDeskPublish({
      plan: saved,
      complete: async (messages) => {
        calls.push(messages);
        return calls.length === 1 ? publish(dupTitle, dupBrief) : publish(freshTitle, freshBrief);
      },
    });
    assert.equal(calls.length, 2);
    assert.match(calls[0][1].content, /和封面大字错开/);
    assert.match(calls[1][1].content, /重复/);
    assert.equal(next.postTitle, freshTitle);
  });

  it("单独重新生成封面时避开已有的发布信息", async () => {
    const calls = [];
    const next = await createDeskCover({
      plan: saved,
      complete: async (messages) => {
        calls.push(messages);
        return `## 封面\n画面：${shot}\n大字：${calls.length === 1 ? hook : "火锅局上我只开这盒"}\n为什么：给场景。`;
      },
    });
    assert.equal(calls.length, 2);
    assert.match(calls[0][1].content, new RegExp(dupTitle));
    assert.equal(next.cover.hook, "火锅局上我只开这盒");
    assert.equal(next.postTitle, dupTitle);
  });

  it("单独重写一直重复时，仍保存可用的结果", async () => {
    const next = await createDeskPublish({ plan: saved, complete: async () => publish(dupTitle, dupBrief) });
    assert.equal(next.postTitle, dupTitle);
  });
});
