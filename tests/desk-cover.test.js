import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyDeskPartRegeneration,
  applyDeskPlanRegeneration,
  buildDeskPlanMessages,
  coverMiss,
  createDeskCover,
  createDeskPlan,
  parseDeskPlan,
  planNeedsCover,
  renderDeskPlanText,
  reviseDeskPlanCover,
} from "../shared/desk-plan.js";

const COVER = `## 封面
画面：手掰开饼干近景，断面掉渣占满画面，包装只在边上。追剧桌面虚化，主体偏暖偏亮。
大字：追剧就啃这一口
为什么：大字给追剧场景，画面先给掉渣。`;

const SHOW = `## 画面
- 0–5秒 | 打开包装
- 5–15秒 | 咬一口

## 全程文案
文案：这包饼干一掰开就掉渣，咬一口还是酥的，咸香刚好，追剧的时候正好拿来慢慢吃，越嚼越想再吃。谁懂啊！
为什么：描述这包饼干。

${COVER}

## 发布
标题：酥到掉渣
简介：自己回购的小饼干。
话题：饼干 零食

## 合规
- 包装上的字够用
`;

const VOICE = `## 画面
- 0–2秒 | 撕开包装 | 你听这声！
- 2–15秒 | 手持包装 | 就这一包～

## 配音
全文：你听这声！是一层一层的，就这一包～

${COVER}

## 发布
标题：酥到掉渣
简介：自己回购的小饼干。
话题：饼干 零食
`;

describe("封面规则写进生成提示词", () => {
  it("只展示生成时同时要封面大字和封面画面", () => {
    const text = buildDeskPlanMessages({
      category: "零食",
      name: "卷卷土豆罐",
      sellingPoint: "又酥又脆",
      durationSec: 15,
      form: "show",
    }).map((item) => item.content).join("\n");
    assert.match(text, /## 封面/);
    assert.match(text, /大字/);
    assert.match(text, /食物本身占满画面/);
    assert.match(text, /包装只做背书/);
    assert.match(text, /购买理由/);
    assert.match(text, /人手/);
    assert.match(text, /明确场景/);
    assert.match(text, /偏暖/);
    assert.match(text, /不要写成商品名|不要写品牌名|不是品牌名/);
    assert.match(text, /不要写成这一个卖点|不要只写卖点/);
    assert.match(text, /不要只拍包装正面|包装正面朝镜头/);
    assert.match(text, /这不是封面/);
  });

  it("口播生成时也要封面，而且封面不是配音", () => {
    const text = buildDeskPlanMessages({
      category: "饮品",
      name: "阿克苏苹果汁",
      sellingPoint: "配料只有苹果",
      durationSec: 15,
      form: "voice",
    }).map((item) => item.content).join("\n");
    assert.match(text, /## 封面/);
    assert.match(text, /大字/);
    assert.match(text, /食物本身占满画面/);
    assert.match(text, /购买理由/);
    assert.doesNotMatch(text, /封面写产品的短名称|封面只写一句，写这个产品的短名称/);
  });
});

describe("解析封面", () => {
  it("只展示同时读出全程文案和封面", () => {
    const plan = parseDeskPlan(SHOW, "show");
    assert.match(plan.cover.line, /一掰开就掉渣/);
    assert.equal(plan.cover.hook, "追剧就啃这一口");
    assert.match(plan.cover.shot, /手掰开饼干近景/);
    assert.match(plan.cover.hookReason, /追剧场景/);
  });

  it("口播读出封面，不把封面当成配音", () => {
    const plan = parseDeskPlan(VOICE, "voice");
    assert.equal(plan.cover.hook, "追剧就啃这一口");
    assert.match(plan.cover.shot, /断面掉渣/);
    assert.match(plan.voice.text, /你听这声/);
  });

  it("旧稿只有封面主文案时，仍把它当成只展示的全程文案", () => {
    const plan = parseDeskPlan(`## 画面
- 0–5秒 | 掰开土豆卷
- 5–15秒 | 咬一口

## 封面
主文案：先别划走
又脆又香，越嚼越有味
为什么：按贴来的展示文案改写。

## 合规
- 包装上的字够用
`, "show");
    assert.match(plan.cover.line, /先别划走/);
    assert.equal(plan.cover.hook || "", "");
  });
});

describe("封面不合格要重写", () => {
  it("大字写成商品名就不算封面写完", () => {
    const miss = coverMiss(
      { name: "阿克苏苹果汁" },
      { cover: { hook: "阿克苏苹果汁", shot: "手拿着倒出来，果汁占满画面。" } },
    );
    assert.match(miss, /商品名|品牌|购买理由/);
  });

  it("缺画面或缺大字就不算封面写完", () => {
    assert.match(coverMiss({ name: "饼干" }, { cover: { hook: "追剧就啃这一口", shot: "" } }), /画面/);
    assert.match(coverMiss({ name: "饼干" }, { cover: { hook: "", shot: "手掰开近景" } }), /大字/);
  });

  it("大字写成这一个卖点就不算封面写完", () => {
    const miss = coverMiss(
      { name: "魔芋爽", sellingPoint: "香辣Q弹" },
      { cover: { hook: "香辣Q弹", shot: "手指捏起一根魔芋近景，油亮占满画面。" } },
    );
    assert.match(miss, /卖点|购买理由/);
  });

  it("画面只拍包装正面就不算封面写完", () => {
    const miss = coverMiss(
      { name: "魔芋爽", sellingPoint: "香辣Q弹" },
      { cover: { hook: "追剧解馋就拆它", shot: "手持独立小包装正面朝镜头，背景桌面虚化压暗。" } },
    );
    assert.match(miss, /包装|食物|占满/);
  });

  it("食物近景加人手可以通过", () => {
    assert.equal(
      coverMiss(
        { name: "魔芋爽", sellingPoint: "香辣Q弹" },
        { cover: { hook: "追剧解馋就拆它", shot: "手指捏起一根油亮魔芋近景，包装只在边上虚化。" } },
      ),
      "",
    );
  });

  it("生成结果缺封面时再要一次，补上才保存", async () => {
    const missing = SHOW.replace(COVER, "");
    const calls = [];
    const plan = await createDeskPlan({
      category: "零食",
      name: "饼干",
      sellingPoint: "掉渣",
      durationSec: 15,
      form: "show",
      complete: async (messages) => {
        calls.push(messages);
        return calls.length === 1 ? missing : SHOW;
      },
    });
    assert.equal(calls.length, 2);
    assert.match(calls[1][1].content, /封面/);
    assert.equal(plan.cover.hook, "追剧就啃这一口");
    assert.match(plan.cover.line, /掉渣/);
  });

  it("画面一直只拍包装正面就不保存", async () => {
    const packed = SHOW.replace(
      "画面：手掰开饼干近景，断面掉渣占满画面，包装只在边上。追剧桌面虚化，主体偏暖偏亮。",
      "画面：手持包装正面朝镜头，背景桌面虚化。",
    );
    await assert.rejects(
      () => createDeskPlan({
        category: "零食",
        name: "饼干",
        sellingPoint: "掉渣",
        durationSec: 15,
        form: "show",
        complete: async () => packed,
      }),
      /封面.*这次没有保存/,
    );
  });

  it("封面一直写成商品名就不保存", async () => {
    const named = SHOW.replace("追剧就啃这一口", "饼干");
    await assert.rejects(
      () => createDeskPlan({
        category: "零食",
        name: "饼干",
        sellingPoint: "掉渣",
        durationSec: 15,
        form: "show",
        complete: async () => named,
      }),
      /封面.*这次没有保存/,
    );
  });
});

describe("存量脚本补封面", () => {
  const existing = {
    category: "饮品",
    name: "百乐洋凤梨汁苹果汁芭乐油柑汁100%果汁含量250ML盒装配料干净",
    sellingPoint: "100%果汁含量",
    visibleFacts: "250ML盒装",
    durationSec: 20,
    form: "voice",
    beats: [
      { time: "0–2秒", visual: "撕开倒出", spoken: "你听这声！" },
      { time: "2–20秒", visual: "手持这一盒", spoken: "就这一盒～" },
    ],
    voice: { text: "你听这声！就这一盒～" },
    cover: { line: "", hook: "", shot: "" },
    postTitle: "倒出来就能喝",
  };

  it("没有大字或画面时判定要补封面", () => {
    assert.equal(planNeedsCover(existing), true);
    assert.equal(planNeedsCover({ ...existing, cover: { hook: "追剧就倒这一盒", shot: "手拿着倒出果汁近景，果汁占满画面。" } }), false);
  });

  it("只补封面，不改原来的配音和产品名", async () => {
    const calls = [];
    const next = await createDeskCover({
      plan: existing,
      complete: async (messages) => {
        calls.push(messages);
        return COVER.replace("手掰开饼干近景，断面掉渣占满画面，包装只在边上。追剧桌面虚化，主体偏暖偏亮。", "手拿着倒出果汁近景，果汁占满画面，包装只在边上。");
      },
    });
    assert.equal(calls.length, 1);
    assert.match(calls[0].map((item) => item.content).join("\n"), /只补封面|不要改/);
    assert.equal(next.cover.hook, "追剧就啃这一口");
    assert.match(next.cover.shot, /倒出果汁近景/);
    assert.equal(next.voice.text, existing.voice.text);
    assert.equal(next.name, existing.name);
    assert.equal(next.beats.length, 2);
  });

  it("补出来的封面不合格会再要一次", async () => {
    const calls = [];
    const next = await createDeskCover({
      plan: existing,
      complete: async () => {
        calls.push(1);
        if (calls.length === 1) {
          return `## 封面
画面：手持包装正面朝镜头
大字：${existing.name}
为什么：写成了商品名。`;
        }
        return COVER.replace("手掰开饼干近景，断面掉渣占满画面，包装只在边上。追剧桌面虚化，主体偏暖偏亮。", "手拿着倒出果汁近景，果汁占满画面，包装只在边上。");
      },
    });
    assert.equal(calls.length, 2);
    assert.equal(next.cover.hook, "追剧就啃这一口");
  });
});

describe("已有封面可以按要求重新生成", () => {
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
      reason: "描述这包饼干。",
      hook: "追剧就啃这一口",
      shot: "手掰开饼干近景，断面掉渣占满画面，包装只在边上。",
      hookReason: "给追剧场景",
    },
    postTitle: "酥到掉渣",
    brief: "自己回购的小饼干。",
    topics: "饼干 零食",
  };

  it("重新生成封面时带上当前大字画面和用户要求，不改脚本和发布信息", async () => {
    const calls = [];
    const next = await createDeskCover({
      plan: existing,
      extraPrompt: "大字改成办公室解馋，不要写追剧",
      complete: async (messages) => {
        calls.push(messages);
        return `## 封面
画面：手指捏起饼干近景，断面掉渣占满画面，包装只在边上。办公室桌面虚化，主体偏暖偏亮。
大字：工位饿了就拆这包
为什么：给办公室解馋场景。`;
      },
    });
    const prompt = calls[0].map((item) => item.content).join("\n");
    assert.match(prompt, /追剧就啃这一口/);
    assert.match(prompt, /手掰开饼干近景/);
    assert.match(prompt, /大字改成办公室解馋，不要写追剧/);
    assert.match(prompt, /只改封面|不要改分镜|不要改.*发布/);
    assert.equal(next.cover.hook, "工位饿了就拆这包");
    assert.match(next.cover.shot, /办公室/);
    assert.equal(next.cover.line, existing.cover.line);
    assert.equal(next.postTitle, existing.postTitle);
    assert.equal(next.brief, existing.brief);
    assert.equal(next.topics, existing.topics);
    assert.equal(next.beats.length, 2);
  });

  it("没有写要求时也可以重写封面，不沿用上一版大字", async () => {
    const calls = [];
    await createDeskCover({
      plan: existing,
      complete: async (messages) => {
        calls.push(messages);
        return COVER;
      },
    });
    const prompt = calls[0].map((item) => item.content).join("\n");
    assert.match(prompt, /重新写封面|换一种|不要沿用/);
    assert.match(prompt, /追剧就啃这一口/);
  });

  it("手改封面大字和画面，不另存一版", () => {
    const plan = {
      ...existing,
      savedAt: "2026-12-30T00:00:00.000Z",
      versions: [{ id: "old", cover: { hook: "旧大字", shot: "旧画面" }, savedAt: "2026-12-29T00:00:00.000Z" }],
    };
    const current = reviseDeskPlanCover(plan, "", { hook: "追剧就啃这一口", shot: "手掰开饼干近景，断面掉渣占满画面。" });
    assert.equal(current.found, true);
    assert.equal(current.plan.cover.hook, "追剧就啃这一口");
    assert.match(current.plan.cover.shot, /手掰开饼干近景/);
    assert.equal(current.plan.cover.line, existing.cover.line);
    assert.equal(current.plan.versions.length, 1);
    assert.equal(current.plan.savedAt, plan.savedAt);
    const history = reviseDeskPlanCover(plan, "old", { hook: "旧版改大字", shot: "手拿着饼干近景，食物占满画面。" });
    assert.equal(history.plan.cover.hook, existing.cover.hook);
    assert.equal(history.plan.versions[0].cover.hook, "旧版改大字");
    assert.equal(reviseDeskPlanCover(plan, "", { hook: "", shot: "手掰开近景" }).found, false);
  });

  describe("重新生成封面或发布信息不另存一版", () => {
    const plan = {
      ...existing,
      id: "p1",
      savedAt: "2026-12-30T00:00:00.000Z",
      published: true,
      publishedAt: "2026-12-30T01:00:00.000Z",
      versions: [{ ...existing, id: "old", savedAt: "2026-12-29T00:00:00.000Z", published: true }],
    };
    const cover = { ...existing.cover, line: "过时的全程文案", hook: "工位饿了就拆这包", shot: "手捏起饼干近景。", hookReason: "给办公室场景" };
    const publish = { postTitle: "独立小包装", brief: "一包一包拆着吃。", topics: "办公室零食" };

    it("封面写回当前版，版本数、时间和已发布标记不变", () => {
      const { plan: next, found } = applyDeskPartRegeneration(plan, { savedAt: plan.savedAt, kind: "cover", result: { cover } });
      assert.equal(found, true);
      assert.deepEqual(next, { ...plan, cover: { ...cover, line: existing.cover.line } });
    });

    it("发布信息写回正在看的历史版本，当前版不动", () => {
      const { plan: next, found } = applyDeskPartRegeneration(plan, { versionId: "old", kind: "publish", result: publish });
      assert.equal(found, true);
      assert.deepEqual(next, { ...plan, versions: [{ ...plan.versions[0], ...publish }] });
    });

    it("生成期间当前版被挤进历史时，写到原来那一版", () => {
      const moved = applyDeskPlanRegeneration(plan, { postTitle: "更新的一版" }, "2026-12-31T00:00:00.000Z");
      const { plan: next } = applyDeskPartRegeneration(moved, { savedAt: plan.savedAt, kind: "publish", result: publish });
      assert.equal(next.postTitle, "更新的一版");
      assert.equal(next.versions[0].postTitle, publish.postTitle);
      assert.equal(next.versions.length, 2);
    });

    it("结果不全或那一版已删除时不保存", () => {
      assert.equal(applyDeskPartRegeneration(plan, { kind: "cover", result: {} }).found, false);
      assert.equal(applyDeskPartRegeneration(plan, { kind: "publish", result: {} }).found, false);
      assert.equal(applyDeskPartRegeneration(plan, { versionId: "gone", kind: "publish", result: publish }).found, false);
    });
  });
});

describe("封面出现在方案文本里", () => {
  it("复制文本带上封面大字和画面", () => {
    const text = renderDeskPlanText({
      form: "voice",
      beats: [{ time: "0–15秒", visual: "手持", spoken: "就这一包" }],
      voice: { text: "就这一包" },
      cover: { hook: "追剧就啃这一口", shot: "手掰开近景", hookReason: "给场景" },
    });
    assert.match(text, /封面/);
    assert.match(text, /追剧就啃这一口/);
    assert.match(text, /手掰开近景/);
  });
});

describe("配音颜色标记", () => {
  const spoken = "维纳斯黄金苹果汁，这口蜂蜜香我先尝了！到手8盒，一盒210毫升，解腻刚刚好～山东来的维纳斯黄金苹果，不是随便哪颗都行。配料就水和苹果汁，干净得没多余话！入口柔和顺滑，清甜不齁，还带一点蜂蜜香～甜里透着酸，清爽得很，喝一口就懂！小朋友孕妈妈都能放心喝，这点我挺在意。新品尝鲜价，到手8盒，没试过的真该尝尝～";
  const colored = spoken
    .replace("到手8盒", "到手{黄}8盒{/黄}")
    .replace("一盒210毫升", "一盒{黄}210毫升{/黄}")
    .replace("不是随便哪颗都行", "{红}不是随便哪颗都行{/红}")
    .replace("干净得没多余话", "{红}干净得没多余话{/红}")
    .replace("清爽得很", "{黄}清爽{/黄}得很")
    .replace("这点我挺在意", "{红}这点我挺在意{/红}")
    .replace("新品尝鲜价，到手8盒", "新品尝鲜价，{黄}到手8盒{/黄}");
  const beats = (voice) => `## 画面
- 0–2秒 | 手抽出一盒倒出果汁 | ${voice.slice(0, 18)}
- 2–23秒 | 手持整箱 | ${voice.slice(18)}`;
  const badCover = `## 封面
画面：手扶一盒果汁停在桌面上，旁边是倒好的一杯。
大字：甜里带酸，解腻刚刚好
为什么：点出口味和饮用场景。`;
  const goodCover = `## 封面
画面：手掰开一盒果汁，果汁倒进杯中近景，果汁和杯子占满画面，包装只在桌角做背书。
大字：甜里带酸，解腻刚刚好
为什么：食物近景占满画面。`;
  const publish = `## 发布
标题：配料只有水和苹果汁
简介：入口柔和顺滑，清甜不齁。
话题：苹果汁 维纳斯黄金苹果`;
  const desk = {
    category: "饮品",
    name: "维纳斯黄金苹果汁",
    sellingPoint: "清爽，甜中带酸",
    durationSec: 23,
    form: "voice",
  };

  it("封面重写把颜色标记丢掉时，保存的配音仍要有黄字和红字", async () => {
    const first = [beats(colored), "", "## 配音", "全文：" + colored, "", badCover, "", publish].join("\n");
    const second = [beats(spoken), "", "## 配音", "全文：" + spoken, "", goodCover, "", publish].join("\n");
    const calls = [];
    const plan = await createDeskPlan({
      ...desk,
      complete: async (messages) => {
        calls.push(messages);
        return calls.length === 1 ? first : second;
      },
    });
    assert.ok(calls.length >= 2);
    assert.match(plan.voice.text, /\{黄\}/);
    assert.match(plan.voice.text, /\{红\}/);
    assert.equal(plan.voice.text.replace(/\{\/?[黄红]\}/g, ""), spoken);
  });

  it("模型没写颜色标记时，保存前也要补上黄字和红字", async () => {
    const plain = [beats(spoken), "", "## 配音", "全文：" + spoken, "", goodCover, "", publish].join("\n");
    const plan = await createDeskPlan({
      ...desk,
      complete: async () => plain,
    });
    assert.match(plan.voice.text, /\{黄\}/);
    assert.match(plan.voice.text, /\{红\}/);
    assert.equal(plan.voice.text.replace(/\{\/?[黄红]\}/g, ""), spoken);
  });
});
