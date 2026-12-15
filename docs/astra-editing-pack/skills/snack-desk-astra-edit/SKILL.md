---
name: snack-desk-astra-edit
description: 桌拍短视频零食带货：用 GPT-6.3 Astra/Codex + FFmpeg 从 raw 桌拍素材剪出 15–35 秒竖屏成片。去废片、保留开箱/掰开/咀嚼 ASMR、卖点字幕与合规声明。配合 astra-video-rough-cut-budget-guard、ugc-product-ad-director、shorts-safezone-ass-caption-engine。
language: zh-CN
---

# 桌拍零食带货 · Astra 剪辑 Skill

## 适用素材

- 手机俯拍或 45° 桌拍：包装、开箱、摆盘、掰开/撕开、近景纹理、入口咀嚼
- 可选：极简口播一句钩子（同轨或单独收音）
- 禁止编造配料、功效、比价；包装上可见信息为准

## 开始前（与用户确认一次）

1. `ffmpeg` / `ffprobe` 在 PATH
2. 目标平台：抖音 / 视频号 / 小红书（默认 9:16，1080×1920）
3. 成片时长：15s 引流 / 25–35s 转化（默认 28s）
4. 长 raw（>3 分钟）先走 `astra-video-rough-cut-budget-guard` 分 chunk，勿一次丢 4K 全长

## 工作流

### 1. 探针与代理

对每条母带：

```bash
ffprobe -v error -show_entries format=duration -show_entries stream=width,height,r_frame_rate -of json SOURCE.mp4
```

超过 12 分钟按 budget-guard 生成 `astra_work/proxies/chunk_*.mp4`（720p、600s 分段）。

### 2. 选材原则（桌拍）

优先保留：

- **0–2s 钩子**：撕开声、掉渣、拉丝、冒气、倒袋等「可听/可见」瞬间
- **质感证明**：断面、厚度、颗粒、色泽（每个镜头 1.2–2.5s）
- **吃法演示**：一口大小、是否掉渣（避免手部出画被裁）
- **收尾**：手持包装 + 价格/机制字幕区（底部 24% 留抖音 UI 安全区）

删除：调焦扑街、手挡光、重复试吃、对焦 hunt、超过 0.6s 无动作静止（除非刻意 ASMR 停格）。

### 3. 向 Astra 要 EDL（JSON）

要求输出 `astra_work/edl_snack.json`，时间码一律 **母带 master timecode**：

```json
{
  "clip_id": "bite_01",
  "master_start": "00:01:12.400",
  "master_end": "00:01:15.900",
  "hook_line": "撕开包装清脆声",
  "visual_cue": "断面近景",
  "on_screen_caption": "酥到掉渣",
  "compliance": "仅展示包装背面配料表可见文字"
}
```

### 4. 本地成片顺序

1. 按 EDL 从 **母带** `ffmpeg -n` 裁切（勿用 proxy 作最终源）
2. `faster-whisper-karaoke-silence-cutter`：仅删 >0.35s 死气（保留咀嚼声）
3. `ffmpeg-bgm-auto-duck-loop`：轻 BGM，人声/包装声优先
4. `ffmpeg-lufs-voiceover-mastering`：整轨约 **-14 LUFS**，真峰 ≤ **-1 dBTP**
5. `shorts-safezone-ass-caption-engine`：关键词 2–4 字卡拉 OK，避开底部 24% / 右侧 17%

### 5. 交付物

- `outputs/snack_v1_1080x1920.mp4`
- `cut-list.md`（源 in/out + 用途）
- `captions.srt` 与烧录版
- `compliance-notes.md`（夸张词、需后置声明的句子）

### 6. 返工话术模板

反馈必须带 **成片时间码**：

```text
按 outputs/snack_v1.mp4 修改（输出时间码）：
- 00:00–00:02：钩子改用源片 01:08–01:10 的撕开声，画面同步。
- 00:12–00:18：换成断面特写，删除手部阴影段。
- 字幕「0蔗糖」改为包装可见原文「无添加蔗糖」，无依据形容词删掉。
更新 cut-list 并导出 v2。
```

## 脚本前置（可选）

若尚无口播/分镜，先调 `ugc-product-ad-director` 生成 3 个 30s 桌拍角度（痛点撕开 / 前后对比摆盘 / 怀疑者试吃），再按选定方案的 shot list 选条。

## 关联 Skill

- `astra-video-rough-cut-budget-guard`
- `ugc-product-ad-director`
- `astra-rendered-draft-av-review`（出 draft 后听看 QC）
- 本仓库文档：`docs/astra-editing-pack/prompts/snack-desk-astra.md`