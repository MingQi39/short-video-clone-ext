import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { needsFormatRepair, parseGenerationOutput } from "../shared/parse.js";
import { buildChatCompletionsUrl } from "../shared/llm.js";

const SAMPLE = `## 爆款拆解
因为开头反差强。

## 文案1
字幕文案：你敢信这杯只要3块
反差钩子：你敢信
悬念落点：第4字
情绪冲突：第2句
结尾引导评论：你会选哪杯？
抖音标题：标题1
抖音描述：描述1
抖音话题：#奶茶 #饮品
封面主文案：下班后两件事
封面副文案：无
生图提示词：
一张9:16竖版抖音封面。

我半身在画面下半，正视镜头，表情认真，右手比出两根手指。

不要水印，不要别的文字。

横版生图提示词：
一张16:9横版封面，使用我的照片，保持我的脸。

我在画面左侧，半身，正视镜头。

不要水印，不要别的文字。

## 文案2
字幕文案：二
反差钩子：二钩
悬念落点：第1字
情绪冲突：第1句
结尾引导评论：评2
抖音标题：t2
抖音描述：d2
抖音话题：#a

## 文案3
字幕文案：三
反差钩子：三钩
悬念落点：第1字
情绪冲突：第1句
结尾引导评论：评3
抖音标题：t3
抖音描述：d3
抖音话题：#a

## 文案4
字幕文案：四
反差钩子：四钩
悬念落点：第1字
情绪冲突：第1句
结尾引导评论：评4
抖音标题：t4
抖音描述：d4
抖音话题：#a

## 文案5
字幕文案：五
反差钩子：五钩
悬念落点：第1字
情绪冲突：第1句
结尾引导评论：评5
抖音标题：t5
抖音描述：d5
抖音话题：#a
`;

describe("parseGenerationOutput", () => {
  it("extracts analysis and 5 scripts", () => {
    const r = parseGenerationOutput(SAMPLE);
    assert.match(r.analysis, /反差/);
    assert.equal(r.scripts.length, 5);
    assert.equal(r.scripts[0].douyinTitle, "标题1");
    assert.equal(r.scripts[0].coverHeadline, "下班后两件事");
    assert.equal(r.scripts[0].coverSubline, "无");
    assert.equal(
      r.scripts[0].coverPrompt,
      "一张9:16竖版抖音封面。\n\n我半身在画面下半，正视镜头，表情认真，右手比出两根手指。\n\n不要水印，不要别的文字。"
    );
    assert.equal(
      r.scripts[0].coverPromptWide,
      "一张16:9横版封面，使用我的照片，保持我的脸。\n\n我在画面左侧，半身，正视镜头。\n\n不要水印，不要别的文字。"
    );
    assert.equal(r.scripts[1].subtitleScript, "二");
    assert.equal(r.rawModelOutput, SAMPLE);
  });

  it("falls back when unstructured", () => {
    const r = parseGenerationOutput("随便一段");
    assert.equal(r.scripts.length, 0);
    assert.equal(r.rawModelOutput, "随便一段");
    assert.ok(r.analysis.length >= 0);
  });

  it("parses spaced heading and bold labels", () => {
    const raw = `## 爆款拆解
火在钩子。

## 文案 1
**字幕文案**：你好世界
**反差钩子**：你好
悬念落点：第2字
情绪冲突：第1句
结尾引导评论：评一下
抖音标题：题
抖音描述：述
抖音话题：#a
`;
    const r = parseGenerationOutput(raw);
    assert.equal(r.scripts.length, 1);
    assert.equal(r.scripts[0].subtitleScript, "你好世界");
    assert.equal(r.scripts[0].hook, "你好");
  });

  it("asks to repair when scripts or cover prompts are missing", () => {
    assert.equal(needsFormatRepair(parseGenerationOutput("# 标题优化\n3选1")), true);
    assert.equal(
      needsFormatRepair(
        parseGenerationOutput("## 文案 1\n字幕文案：只有口播\n抖音标题：题")
      ),
      true
    );
    assert.equal(needsFormatRepair(parseGenerationOutput(SAMPLE)), false);
  });

  it("keeps the old cover headline label", () => {
    const raw = `## 文案 1
封面大字：3块奶茶
`;
    const r = parseGenerationOutput(raw);
    assert.equal(r.scripts[0].coverHeadline, "3块奶茶");
  });
});

describe("buildChatCompletionsUrl", () => {
  it("appends /chat/completions once", () => {
    assert.equal(
      buildChatCompletionsUrl("https://api.example.com/v1"),
      "https://api.example.com/v1/chat/completions"
    );
    assert.equal(
      buildChatCompletionsUrl("https://api.example.com/v1/"),
      "https://api.example.com/v1/chat/completions"
    );
  });
});
