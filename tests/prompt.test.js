import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  fillPrompt,
  resolvePromptTemplate,
  resolvePromptMode,
  buildGenerationPrompt,
  buildFormatRepairPrompt,
  isLifeVlogNiche,
  isProductPitchNiche,
} from "../shared/prompt.js";
import { BUILTIN_PROMPT } from "../shared/builtin-prompt.js";

describe("fillPrompt", () => {
  it("replaces known vars and leaves unknown", () => {
    const out = fillPrompt("赛道={{赛道}};x={{未知}}", { 赛道: "咖啡" });
    assert.equal(out, "赛道=咖啡;x={{未知}}");
  });
});

describe("resolvePromptTemplate", () => {
  it("uses builtin when flag true", () => {
    assert.equal(
      resolvePromptTemplate({ useBuiltinPrompt: true, customPrompt: "自定义" }),
      BUILTIN_PROMPT
    );
  });
  it("uses custom when flag false and custom non-empty", () => {
    assert.equal(
      resolvePromptTemplate({ useBuiltinPrompt: false, customPrompt: "自定义{{时长}}" }),
      "自定义{{时长}}"
    );
  });
  it("keeps an old full-custom setting on replace", () => {
    assert.equal(resolvePromptMode({ useBuiltinPrompt: false, customPrompt: "自己的" }), "replace");
    assert.equal(resolvePromptMode({ promptMode: "append", customPrompt: "补充" }), "append");
  });
});

describe("prompt modes", () => {
  const page = {
    title: "早起做一杯",
    description: "橙子气泡",
    scriptText: "先苦后回甘",
    hotComments: ["想学"],
    platform: "douyin",
  };

  it("adds the typed note on top of the builtin prompt", () => {
    const note = "我希望能吸引女性粉丝，做女性成长博主";
    const p = buildGenerationPrompt({
      settings: { promptMode: "append", useBuiltinPrompt: true, customPrompt: note },
      page,
      niche: "女性成长",
      durationSec: 60,
      playbookSummary: "",
    });
    assert.match(p, /创作者补充要求/);
    assert.match(p, new RegExp(note));
    assert.match(p, /生图提示词/);
    assert.match(p, /女性成长/);
    assert.doesNotMatch(p, /## 按变量拼入/);
  });

  it("keeps the per-shoot note after the long-term supplement", () => {
    const note = "吸引女性粉丝";
    const shoot = "这次讲的是第3天早起";
    const p = buildGenerationPrompt({
      settings: { promptMode: "append", customPrompt: note },
      page,
      niche: "成长",
      durationSec: 30,
      playbookSummary: "",
      promptOverride: shoot,
    });
    const noteAt = p.indexOf(note);
    const shootAt = p.indexOf(shoot);
    const formatAt = p.indexOf("## 输出格式");
    assert.ok(noteAt !== -1 && shootAt > noteAt && formatAt > shootAt);
  });

  it("uses the own prompt and splices variables that were left out", () => {
    const p = buildGenerationPrompt({
      settings: {
        promptMode: "replace",
        useBuiltinPrompt: false,
        customPrompt: "只按{{赛道}}来写，时长{{时长}}秒",
      },
      page,
      niche: "女性成长",
      durationSec: 45,
      playbookSummary: "钩子要具体",
    });
    assert.match(p, /只按女性成长来写，时长45秒/);
    assert.match(p, /## 按变量拼入/);
    assert.match(p, /原文标题：早起做一杯/);
    assert.match(p, /原文简介：橙子气泡/);
    assert.match(p, /字幕文案：先苦后回甘/);
    assert.match(p, /平台：douyin/);
    assert.match(p, /经验库摘要：钩子要具体/);
    assert.doesNotMatch(p, /创作者补充要求/);
    assert.doesNotMatch(p, /赛道：女性成长/);
    assert.doesNotMatch(p, /时长：45/);
  });

  it("does not splice variables the own prompt already contains", () => {
    const p = buildGenerationPrompt({
      settings: {
        promptMode: "replace",
        customPrompt:
          "{{赛道}}{{时长}}{{原文标题}}{{原文简介}}{{字幕文案}}{{热评}}{{平台}}{{经验库摘要}}{{赛道热门做法}}",
      },
      page,
      niche: "成长",
      durationSec: 30,
      playbookSummary: "暂无沉淀经验",
    });
    assert.match(p, /早起做一杯/);
    assert.doesNotMatch(p, /## 按变量拼入/);
  });

  it("does not treat a restored builtin dump as a supplement", () => {
    const p = buildGenerationPrompt({
      settings: { promptMode: "append", customPrompt: BUILTIN_PROMPT },
      page,
      niche: "成长",
      durationSec: 30,
      playbookSummary: "",
    });
    assert.doesNotMatch(p, /创作者补充要求/);
  });
});

describe("buildGenerationPrompt", () => {
  it("injects duration and niche", () => {
    const p = buildGenerationPrompt({
      settings: { useBuiltinPrompt: false, customPrompt: "赛道{{赛道}}时长{{时长}}秒" },
      page: { title: "t", description: "d", scriptText: "s", hotComments: ["c"], platform: "douyin" },
      niche: "饮品制作",
      durationSec: 45,
      playbookSummary: "钩子要反差",
    });
    assert.match(p, /饮品制作/);
    assert.match(p, /45/);
  });

  it("turns 3 minutes into a spoken character budget", () => {
    const p = buildGenerationPrompt({
      settings: { useBuiltinPrompt: true },
      page: { title: "取关", platform: "douyin", scriptText: "原口播" },
      niche: "女性成长",
      durationSec: 180,
      playbookSummary: "",
    });
    const lengthAt = p.indexOf("## 字幕字数（硬约束）");
    const formatAt = p.indexOf("## 爆款拆解");
    assert.ok(lengthAt !== -1 && formatAt !== -1 && lengthAt < formatAt);
    assert.match(p, /720到900个汉字/);
    assert.match(p, /每条「字幕文案」单独写到/);
    assert.doesNotMatch(p, /___SPOKEN_LENGTH_BLOCK___/);
  });
});

describe("buildGenerationPrompt niche practice", () => {
  it("puts learned title and subtitle practice into the builtin prompt", () => {
    const p = buildGenerationPrompt({
      settings: { useBuiltinPrompt: true },
      page: { title: "橙子气泡", platform: "douyin" },
      niche: "不露脸饮品制作",
      durationSec: 30,
      playbookSummary: "",
      nichePractice: "## 标题\n先写口味结果",
    });
    assert.match(p, /先写口味结果/);
    assert.match(p, /赛道热门做法/);
    assert.match(p, /不要写成泛泛口播/);
  });

  it("appends practice when a custom template has no slot", () => {
    const p = buildGenerationPrompt({
      settings: { useBuiltinPrompt: false, customPrompt: "只要赛道{{赛道}}" },
      page: { platform: "douyin" },
      niche: "饮品",
      durationSec: 30,
      playbookSummary: "",
      nichePractice: "标题用结果句",
    });
    assert.match(p, /标题用结果句/);
    assert.match(p, /写标题、字幕和口播时优先对齐/);
  });
});

describe("buildGenerationPrompt measured", () => {
  it("appends real results when a custom template has no slot", () => {
    const p = buildGenerationPrompt({
      settings: { useBuiltinPrompt: false, customPrompt: "只要赛道{{赛道}}" },
      page: { title: "t", platform: "douyin" },
      niche: "饮品",
      durationSec: 30,
      playbookSummary: "对标",
      measuredSummary: "完播 40%",
    });
    assert.match(p, /只要赛道饮品/);
    assert.match(p, /我的实测/);
    assert.match(p, /完播 40%/);
  });

  it("appends weak-data advice when a custom template has no slot", () => {
    const p = buildGenerationPrompt({
      settings: { useBuiltinPrompt: false, customPrompt: "只要赛道{{赛道}}" },
      page: { title: "t", platform: "douyin" },
      niche: "饮品",
      durationSec: 30,
      playbookSummary: "",
      adviceSummary: "完播偏低，第一句给结果",
    });
    assert.match(p, /改进建议/);
    assert.match(p, /第一句给结果/);
  });
});

describe("buildGenerationPrompt comments", () => {
  it("formats structured hot comments with likes and replies", () => {
    const p = buildGenerationPrompt({
      settings: { useBuiltinPrompt: false, customPrompt: "热评：\n{{热评}}" },
      page: {
        title: "t",
        description: "d",
        scriptText: "s",
        platform: "xhs",
        hotComments: [
          {
            text: "主评论",
            likes: 12,
            replies: [{ text: "回复一", likes: 3 }],
          },
        ],
      },
      niche: "饮品",
      durationSec: 30,
      playbookSummary: "",
    });
    assert.match(p, /主评论（赞12）/);
    assert.match(p, /  - 回复一（赞3）/);
  });
});

describe("builtin prompt reusable knowledge", () => {
  it("separates case facts from reusable knowledge", () => {
    assert.match(BUILTIN_PROMPT, /案例事实/);
    assert.match(BUILTIN_PROMPT, /可复用经验/);
    assert.match(BUILTIN_PROMPT, /失效边界/);
    assert.match(BUILTIN_PROMPT, /生图提示词/);
    assert.match(BUILTIN_PROMPT, /即梦/);
    assert.match(BUILTIN_PROMPT, /8 到 16 个字/);
    assert.match(BUILTIN_PROMPT, /数字加痛点/);
    assert.match(BUILTIN_PROMPT, /利益加结果/);
    assert.match(BUILTIN_PROMPT, /场景加人群/);
    assert.match(BUILTIN_PROMPT, /面试官怕你问的三个问题/);
    assert.match(BUILTIN_PROMPT, /不要水印/);
    assert.match(BUILTIN_PROMPT, /使用我的照片，保持我的脸/);
    assert.match(BUILTIN_PROMPT, /不要写背景/);
    assert.match(BUILTIN_PROMPT, /横版生图提示词/);
    assert.match(BUILTIN_PROMPT, /16:9/);
    assert.match(BUILTIN_PROMPT, /我的实测/);
    assert.match(BUILTIN_PROMPT, /优先沿用/);
    assert.match(BUILTIN_PROMPT, /改进建议/);
    assert.match(BUILTIN_PROMPT, /标题优化/);
    assert.match(BUILTIN_PROMPT, /能直接念出来/);
    assert.match(BUILTIN_PROMPT, /第11天开头先给橙片贴壁的成品杯特写/);
    assert.match(BUILTIN_PROMPT, /五种开口/);
    assert.match(BUILTIN_PROMPT, /标题先给情绪/);
    assert.match(BUILTIN_PROMPT, /谁懂啊/);
    assert.match(BUILTIN_PROMPT, /后悔没早点/);
    assert.match(BUILTIN_PROMPT, /不要羞辱观众/);
    assert.match(BUILTIN_PROMPT, /反向标题/);
    assert.match(BUILTIN_PROMPT, /劝你冬天别买这款保温杯/);
    assert.match(BUILTIN_PROMPT, /可以转给总说你房间乱的室友/);
    assert.match(BUILTIN_PROMPT, /不要编架/);
    assert.match(BUILTIN_PROMPT, /不要磨皮/);
    assert.doesNotMatch(BUILTIN_PROMPT, /一位约28岁的中国女性，白衬衫，半身/);
  });
});

describe("prompt tweak and format repair", () => {
  it("puts the user prompt before the output format", () => {
    const shoot = "现在拍的是：挑战100自制饮品第11天";
    const p = buildGenerationPrompt({
      settings: { useBuiltinPrompt: true },
      page: { title: "橙子气泡", platform: "xhs" },
      niche: "饮品",
      durationSec: 30,
      playbookSummary: "",
      promptOverride: shoot,
    });
    const shootAt = p.indexOf(shoot);
    const formatAt = p.indexOf("## 输出格式");
    assert.ok(shootAt !== -1);
    assert.ok(formatAt !== -1);
    assert.ok(shootAt < formatAt);
    assert.match(p, /本次实际拍摄/);
    assert.match(p, /五条字幕文案/);
    assert.match(p, /标题先给情绪/);
    assert.match(p, /生图提示词/);
    assert.match(p, /横版生图提示词/);
    assert.match(p, /橙子气泡/);
    assert.doesNotMatch(p, /___USER_SHOOT_BLOCK___/);
  });

  it("keeps the user prompt when repairing a drifted draft", () => {
    const shoot = "现在拍的是：挑战100自制饮品第11天";
    const p = buildFormatRepairPrompt({
      raw: "## 爆款拆解\n开头很好\n## 一、标题优化（3选1）",
      platform: "xhs",
      niche: "饮品",
      durationSec: 60,
      promptOverride: shoot,
    });
    const materialAt = p.indexOf("材料：");
    const shootAt = p.indexOf("本次实际拍摄");
    const schemaAt = p.lastIndexOf("## 爆款拆解");
    assert.ok(materialAt !== -1);
    assert.ok(shootAt > materialAt);
    assert.ok(schemaAt > shootAt);
    assert.match(p, new RegExp(shoot));
    assert.doesNotMatch(p, /___USER_SHOOT_BLOCK___/);
  });

  it("asks a drifted draft to come back as five scored scripts", () => {
    const p = buildFormatRepairPrompt({
      raw: "# 挑战100天\n## 一、标题优化（3选1）",
      platform: "xhs",
      niche: "饮品",
      durationSec: 60,
    });
    assert.match(p, /文案 1/);
    assert.match(p, /文案 5/);
    assert.match(p, /生图提示词/);
    assert.match(p, /横版生图提示词/);
    assert.match(p, /3:4/);
    assert.match(p, /标题优化/);
    assert.match(p, /能直接念的人话/);
    assert.match(p, /240到300个汉字/);
    assert.match(p, /使用我的照片，保持我的脸/);
    assert.doesNotMatch(p, /___USER_SHOOT_BLOCK___/);
    assert.doesNotMatch(p, /本次实际拍摄/);
  });
});

describe("life vlog voice", () => {
  it("adds the day-in-the-life openings only for a life vlog niche", () => {
    assert.equal(isLifeVlogNiche("日常vlog"), true);
    assert.equal(isLifeVlogNiche("记录生活"), true);
    assert.equal(isLifeVlogNiche("饮品制作"), false);
    assert.equal(isLifeVlogNiche("饮品vlog"), false);
    assert.equal(isLifeVlogNiche("职场干货"), false);

    const vlog = buildGenerationPrompt({
      settings: { useBuiltinPrompt: true },
      page: { title: "普通人的一天", platform: "douyin", scriptText: "出门买菜" },
      niche: "日常vlog",
      durationSec: 30,
      playbookSummary: "",
    });
    assert.match(vlog, /生活 vlog 的口气/);
    assert.match(vlog, /本来只是普通出门/);
    assert.match(vlog, /不要照抄原句/);

    const drink = buildGenerationPrompt({
      settings: { useBuiltinPrompt: true },
      page: { title: "橙子气泡", platform: "douyin", scriptText: "橙片贴在杯壁上" },
      niche: "饮品制作",
      durationSec: 30,
      playbookSummary: "",
    });
    assert.doesNotMatch(drink, /生活 vlog 的口气/);
    assert.doesNotMatch(drink, /普通人的一天/);
    assert.doesNotMatch(drink, /今天这个vlog/);
  });
});

describe("product pitch voice", () => {
  it("adds the one-selling-point frame only for product videos", () => {
    assert.equal(isProductPitchNiche("带货"), true);
    assert.equal(isProductPitchNiche("讲品"), true);
    assert.equal(isProductPitchNiche("饮品制作"), false);
    assert.equal(isProductPitchNiche("日常vlog"), false);
    assert.equal(isLifeVlogNiche("带货"), false);

    const pitch = buildGenerationPrompt({
      settings: { useBuiltinPrompt: true },
      page: { title: "身体粉扑", platform: "douyin", scriptText: "擦得又快又均匀" },
      niche: "带货",
      durationSec: 30,
      playbookSummary: "",
    });
    assert.match(pitch, /带货讲品的框架/);
    assert.match(pitch, /一条只讲一个/);
    assert.match(pitch, /少去圈人群/);
    assert.doesNotMatch(pitch, /生活 vlog 的口气/);

    const drink = buildGenerationPrompt({
      settings: { useBuiltinPrompt: true },
      page: { title: "橙子气泡", platform: "douyin", scriptText: "橙片贴在杯壁上" },
      niche: "饮品制作",
      durationSec: 30,
      playbookSummary: "",
    });
    assert.doesNotMatch(drink, /带货讲品的框架/);
    assert.doesNotMatch(drink, /少去圈人群/);
  });
});

describe("faceless niche", () => {
  it("drops on-camera person rules when the niche says 不露脸", () => {
    const p = buildGenerationPrompt({
      settings: { useBuiltinPrompt: true },
      page: { title: "橙子气泡", platform: "douyin", scriptText: "有人早起做一杯" },
      niche: "不露脸饮品制作",
      durationSec: 30,
      playbookSummary: "",
    });
    assert.match(p, /赛道画面/);
    assert.match(p, /禁止「有人」/);
    assert.match(p, /画面里没有人/);
    assert.match(p, /怕苦的人也能喝完这一杯/);
    assert.match(p, /douyin/);
    assert.doesNotMatch(p, /使用我的照片，保持我的脸/);
    assert.doesNotMatch(p, /我怎么出镜/);
    assert.doesNotMatch(p, /出镜的是创作者本人/);
  });

  it("keeps the face rules for a normal niche", () => {
    const p = buildGenerationPrompt({
      settings: { useBuiltinPrompt: true },
      page: { title: "橙子气泡", platform: "douyin" },
      niche: "饮品制作",
      durationSec: 30,
      playbookSummary: "",
    });
    assert.match(p, /使用我的照片，保持我的脸/);
    assert.doesNotMatch(p, /## 赛道画面/);
  });

  it("repairs a drifted draft without putting a person back", () => {
    const p = buildFormatRepairPrompt({
      raw: "有人把牛奶倒进杯里",
      platform: "douyin",
      niche: "不露脸饮品制作",
      durationSec: 30,
    });
    assert.match(p, /画面里没有人/);
    assert.match(p, /不要写「有人」/);
    assert.doesNotMatch(p, /保持我的脸/);
    assert.doesNotMatch(p, /我怎么出镜/);
  });
});
