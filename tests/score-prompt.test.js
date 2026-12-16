import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildViralScorePrompt,
  buildRegenerateScriptPrompt,
  buildBatchOptimizeScriptsPrompt,
  optimizeAngleBlock,
  optimizeAngleLabel,
} from "../shared/score-prompt.js";

const script = {
  index: 1,
  subtitleScript: "原字幕",
  hook: "原钩子",
  suspenseAt: "原悬念",
  emotionalConflictAt: "原冲突",
  commentCta: "原引导",
  douyinTitle: "原标题",
  douyinDescription: "原描述",
  douyinTopics: "#原话题",
  viralScore: 52,
  viralReason: "前 3 秒不够具体",
};

describe("buildViralScorePrompt", () => {
  it("caps director-speak and same-template batches under 50", () => {
    const p = buildViralScorePrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 15,
      scripts: [script],
    });
    assert.match(p, /不要超过 45/);
    assert.match(p, /60到75个汉字/);
    assert.match(p, /不到下限的八成/);
    assert.match(p, /先问能不能念/);
    assert.match(p, /视觉钩子/);
    assert.doesNotMatch(p, /不要因措辞风格偏好/);
  });
});

describe("buildRegenerateScriptPrompt niche practice", () => {
  it("puts stored niche practice before the draft being optimized", () => {
    const p = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "不露脸饮品制作",
      durationSec: 30,
      script,
      previousScore: 40,
      previousReason: "标题太空",
      nichePractice: "标题先写口味结果",
    });
    const practiceAt = p.indexOf("标题先写口味结果");
    const draftAt = p.indexOf("待优化原文");
    assert.ok(practiceAt !== -1);
    assert.ok(draftAt !== -1);
    assert.ok(practiceAt < draftAt);
  });
});

describe("buildRegenerateScriptPrompt", () => {
  it("includes score rubric and previous deduction", () => {
    const p = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
    });
    assert.match(p, /前段留存/);
    assert.match(p, /前 3 秒不够具体/);
    assert.match(p, /只增不减/);
    assert.match(p, /能直接念的人话/);
    assert.match(p, /同一个句式/);
    assert.match(p, /45 秒/);
    assert.match(p, /180到225个汉字/);
    assert.match(p, /短于下限时/);
    assert.doesNotMatch(p, /不要靠注水拉长/);
    assert.match(p, /生图提示词/);
    assert.match(p, /横版生图提示词都用「我」写/);
    assert.match(p, /16:9/);
    assert.match(p, /不要写像素/);
    assert.doesNotMatch(p, /\{\{评分口径\}\}/);
    assert.doesNotMatch(p, /本次实际拍摄/);
  });

  it("puts the user prompt before the output format", () => {
    const shoot = "现在拍的是：挑战100自制饮品第11天";
    const p = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
      promptOverride: shoot,
    });
    const shootAt = p.indexOf(shoot);
    const formatAt = p.indexOf("## 输出格式");
    assert.ok(shootAt !== -1 && formatAt !== -1 && shootAt < formatAt);
    assert.match(p, /不算换题/);
    assert.match(p, /前 3 秒不够具体/);
  });

  it("keeps the long-term creator note while rewriting", () => {
    const note = "我希望能吸引女性粉丝，做女性成长博主";
    const p = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "女性成长",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
      settings: { promptMode: "append", customPrompt: note },
    });
    const noteAt = p.indexOf(note);
    const formatAt = p.indexOf("## 输出格式");
    assert.ok(noteAt !== -1 && formatAt !== -1 && noteAt < formatAt);
    assert.match(p, /创作者补充要求/);
  });

  it("combines the optimize note with the score reason", () => {
    const note = "开头改成第11天打卡，不要提价格";
    const p = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
      optimizeNote: note,
    });
    const noteAt = p.indexOf(note);
    const sourceAt = p.indexOf("## 待优化原文");
    const formatAt = p.indexOf("## 输出格式");
    assert.ok(noteAt !== -1 && sourceAt !== -1 && noteAt < sourceAt);
    assert.ok(p.lastIndexOf(note) > sourceAt && p.lastIndexOf(note) < formatAt);
    assert.match(p, /压过「不换题」/);
    assert.match(p, /不能再出现/);
    assert.match(p, /前 3 秒不够具体/);
    assert.match(p, /只增不减/);
  });

  it("omits the optimize note section when the user left it empty", () => {
    const p = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
      optimizeNote: "   ",
    });
    assert.doesNotMatch(p, /硬约束，压过「不换题」/);
    assert.doesNotMatch(p, /开头改成第11天/);
  });

  it("does not put a person back when the niche is faceless", () => {
    const p = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "不露脸饮品制作",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
    });
    assert.match(p, /画面里没有人/);
    assert.match(p, /不要写「有人」/);
    assert.doesNotMatch(p, /都用「我」写/);
    assert.doesNotMatch(p, /保持我的脸/);
    assert.doesNotMatch(p, /我怎么出镜/);
    assert.doesNotMatch(p, /生活 vlog 的口气/);
  });

  it("uses the life-vlog openings only when the niche is a day-in-the-life vlog", () => {
    const vlog = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "日常vlog",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
    });
    const drink = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
    });
    assert.match(vlog, /本来只是普通出门/);
    assert.doesNotMatch(drink, /本来只是普通出门/);
    assert.doesNotMatch(drink, /带货讲品的框架/);
  });

  it("uses the one-selling-point frame only when rewriting a product video", () => {
    const pitch = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "带货",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "卖点太散",
      minViralScore: 60,
    });
    assert.match(pitch, /一条只讲一个/);
    assert.match(pitch, /少去圈人群/);
    assert.doesNotMatch(pitch, /生活 vlog 的口气/);
  });

  it("asks a passing script to beat its current score", () => {
    const p = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 45,
      script,
      previousScore: 80,
      previousReason: "结尾问题还可以更具体",
      minViralScore: 76,
    });
    assert.match(p, /已经达到合格线/);
    assert.match(p, /已达合格线 76，请超过当前分数/);
    assert.match(p, /不要原样交回/);
    assert.doesNotMatch(p, /爆款评审\*\*未达标\*\*/);
    assert.doesNotMatch(p, /未达 76/);
  });

  it("keeps the first retry on the original deduction", () => {
    const p = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
      angleRound: 1,
    });
    assert.equal(optimizeAngleBlock(1), "");
    assert.equal(optimizeAngleLabel(1), "按扣分原因重写");
    assert.doesNotMatch(p, /换开口/);
    assert.match(p, /前 3 秒不够具体/);
  });

  it("changes the opening on the second retry and names the old first line", () => {
    const p = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
      angleRound: 2,
    });
    const angleAt = p.indexOf("换开口，不是换题");
    const draftAt = p.indexOf("## 待优化原文");
    assert.equal(optimizeAngleLabel(2), "换开口再写");
    assert.ok(angleAt !== -1 && draftAt !== -1 && angleAt < draftAt);
    assert.match(p, /不要再沿用这个开头：「原字幕」/);
    assert.match(p, /事实和用户写明的要求仍然不能改/);
  });

  it("changes the title and ending on the third retry", () => {
    const p = buildRegenerateScriptPrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 45,
      script,
      previousScore: 52,
      previousReason: "前 3 秒不够具体",
      minViralScore: 60,
      angleRound: 3,
    });
    assert.equal(optimizeAngleLabel(3), "换标题和收束再写");
    assert.match(p, /换标题和收束，不是换题/);
    assert.match(p, /谁懂啊/);
    assert.match(p, /后悔没早点/);
    assert.match(p, /劝你别/);
    assert.match(p, /点名转给谁/);
    assert.match(p, /不要再沿用这个开头：「原字幕」/);
    assert.doesNotMatch(p, /换开口，不是换题/);
  });
});

describe("buildBatchOptimizeScriptsPrompt", () => {
  it("includes rubric and every selected index", () => {
    const p = buildBatchOptimizeScriptsPrompt({
      platform: "xhs",
      niche: "穿搭",
      durationSec: 30,
      items: [
        { script, previousScore: 52, previousReason: "前 3 秒弱" },
        { script: { ...script, index: 3, viralScore: 40 }, previousScore: 40, previousReason: "无收藏点" },
      ],
      minViralScore: 60,
    });
    assert.match(p, /搜索意图匹配/);
    assert.match(p, /文案 1/);
    assert.match(p, /文案 3/);
    assert.match(p, /1、3/);
    assert.doesNotMatch(p, /\{\{评分口径\}\}/);
  });

  it("puts the user prompt before the output sample", () => {
    const shoot = "现在拍的是：挑战100自制饮品第11天";
    const p = buildBatchOptimizeScriptsPrompt({
      platform: "xhs",
      niche: "穿搭",
      durationSec: 30,
      items: [
        { script, previousScore: 52, previousReason: "前 3 秒弱" },
        { script: { ...script, index: 3, viralScore: 40 }, previousScore: 40, previousReason: "无收藏点" },
      ],
      minViralScore: 60,
      promptOverride: shoot,
    });
    const shootAt = p.indexOf(shoot);
    const formatAt = p.indexOf("## 输出格式");
    assert.ok(shootAt !== -1 && formatAt !== -1 && shootAt < formatAt);
    assert.match(p, /文案 1/);
    assert.match(p, /文案 3/);
  });

  it("puts the optimize note before every selected script", () => {
    const note = "开头改成第11天打卡，不要提价格";
    const p = buildBatchOptimizeScriptsPrompt({
      platform: "xhs",
      niche: "穿搭",
      durationSec: 30,
      items: [
        { script, previousScore: 52, previousReason: "前 3 秒弱" },
        { script: { ...script, index: 3, viralScore: 40 }, previousScore: 40, previousReason: "无收藏点" },
      ],
      minViralScore: 60,
      optimizeNote: note,
    });
    const noteAt = p.indexOf(note);
    const listAt = p.indexOf("## 待优化列表");
    const formatAt = p.indexOf("## 输出格式");
    assert.ok(noteAt !== -1 && listAt !== -1 && noteAt < listAt);
    assert.ok(p.lastIndexOf(note) > listAt && p.lastIndexOf(note) < formatAt);
    assert.match(p, /压过「不换题」/);
    assert.match(p, /前 3 秒弱/);
    assert.match(p, /无收藏点/);
    assert.match(p, /文案 3/);
  });

  it("asks every still-failing script to drop its opening on a later round", () => {
    const p = buildBatchOptimizeScriptsPrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 30,
      items: [
        { script, previousScore: 52, previousReason: "前 3 秒弱" },
        {
          script: { ...script, index: 3, subtitleScript: "另一条开头" },
          previousScore: 40,
          previousReason: "无收藏点",
        },
      ],
      minViralScore: 60,
      angleRound: 2,
    });
    const angleAt = p.indexOf("换开口，不是换题");
    const listAt = p.indexOf("## 待优化列表");
    assert.ok(angleAt !== -1 && listAt !== -1 && angleAt < listAt);
    assert.match(p, /不要沿用开头：「原字幕」/);
    assert.match(p, /不要沿用开头：「另一条开头」/);
  });

  it("tells a passing script in the batch to beat its score", () => {
    const p = buildBatchOptimizeScriptsPrompt({
      platform: "douyin",
      niche: "饮品制作",
      durationSec: 30,
      items: [
        { script, previousScore: 80, previousReason: "结尾还可以更具体" },
        {
          script: { ...script, index: 3 },
          previousScore: 70,
          previousReason: "前 3 秒弱",
        },
      ],
      minViralScore: 76,
    });
    assert.match(p, /已达标的保留选题/);
    assert.match(p, /已达合格线 76，请超过当前分数/);
    assert.match(p, /合格线 76/);
    assert.match(p, /前 3 秒弱/);
    assert.doesNotMatch(p, /爆款评审\*\*未达合格线\*\*/);
  });
});
