---
name: female-growth-talking-head-astra
description: 女性成长赛道口播竖屏：写稿、剪停顿、卡片节奏、字幕与导出。适配 GPT-6.3 Astra/Codex；配合 shorts-hook-retention-script、reel-edit、short-video-script-skill。
language: zh-CN
---

# 女性成长口播 · Astra 剪辑 Skill

## 内容气质

- 主题例：情绪边界、副业、亲密关系、职场气场、存钱、自我对话
- 语气：像闺蜜直说，不 lecturing，不「姐妹们今天给大家分享」
- 禁止编造经历；若用户未提供故事，用通用观察 + 「你可能会…」

## 规格默认

| 项 | 默认 |
|---|---|
| 画幅 | 9:16，1080×1920 |
| 时长 | 45–65s（口播约 220–320 汉字） |
| 节奏 | 每 4–6s 一次画面变化（切镜/字卡/轻推镜头） |
| 字幕 | 2–4 字关键词高亮，不挡脸；整句可在副字幕 |

## 流程

### A. 无稿 → 先写再剪

1. 优先 `short-video-script-skill` 或 `shorts-hook-retention-script`（中文输出）
2. 钩子 3 选 1：**反常识 / 具体结果 / 踩坑**
3. 交付 beat 表后再进剪辑

### B. 有 raw 口播 → 直接剪

1. 本地转写（词级时间戳）；**不用纯静音检测删句**
2. 删：长停顿、重复起句、清嗓子；**保留** intentional 停顿（问句后 0.3–0.5s）
3. `keep_ranges` 用 **源片时间**；字卡 `stage_starts` 用 **剪后时间**（与 `reel-edit` 一致）
4. 口播节奏：**分段变速**，禁止整段 0.9x 匀速（问句后留半拍）

有 `video-skills` 仓库时，按 `reel-edit` + `docs/editing-rules.md` 走 `reelkit` 渲染；否则 FFmpeg 粗剪 + 字幕烧录。

### C. 音画 QC

- `astra-rendered-draft-av-review`：旁白提到的人/事/数字是否与画面一致
- 成片自看一遍：嘴型与音频、黑帧、字幕错字

## 向 Astra 的首条 Prompt（粘贴并改路径）

见 `docs/astra-editing-pack/prompts/female-growth-talking-head.md`。

## 返工（输出时间码）

```text
成片 outputs/growth_v1.mp4（输出时间码）：
- 00:00–00:04：开头删掉「今天聊聊」，从「你是不是也…」那句起剪。
- 00:22：口播在「边界」处加 2–4 字字幕高亮，字卡下移避开下巴。
- 00:38–00:45：语速略快处不要整段减速，只在问句结尾延长 0.4s。
不要改 00:10–00:20 已确认段落。更新源片 cut-list。
```

## 关联 Skill

- `shorts-hook-retention-script`
- `gpt-6.3-vertical-video-script`（英文模板可译中）
- `reel-edit` + 仓库 `docs/astra-editing-pack/repos/video-skills`
- `faster-whisper-karaoke-silence-cutter`
- `ffmpeg-lufs-voiceover-mastering`
- 用户已有：`short-video-script-skill`