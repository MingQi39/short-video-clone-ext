# 女性成长口播 · 交给 Codex / Astra 的 Prompt

---

## 从 raw 口播一键剪（推荐配 video-skills 仓库）

仓库路径（已克隆）：
`docs/astra-editing-pack/repos/video-skills`

```text
请按 skill「female-growth-talking-head-astra」和仓库内 reel-edit 规则剪辑。

Source: [/path/to/growth-talk-raw.mp4]
模板：product-breakdown（或 founder-story）
主题：[例：为什么不回消息的人反而更耗能]
目标：55 秒竖屏，闺蜜语气，简体字幕

要求：
1. 本地转写，删长停顿与重复起句；问句后保留半拍，禁止整段 0.9x 匀速。
2. 每 4–6 秒有字卡或轻推镜；字幕 2–4 字高亮，不挡脸。
3. 先 540p draft，我确认后再 1080p 母版。
4. 交付：成片、源片 cut-list、纯口播稿、srt。

若本机有 python 虚拟环境，用 repos/video-skills 的 reelkit 渲染；否则 FFmpeg 等价流程。
```

---

## 只有主题、要先出稿（extension 写脚本 + Astra 剪）

```text
主题：[例如：30 岁后要学会拒绝廉价寒暄]
受众：25–38 岁职场女性
禁忌：不编具体人设故事、不说「最」「一定治愈」

请先用 shorts-hook-retention-script 结构写中文稿：
- 3 个钩子备选（各≤14 字）
- beat 表（时间 | 画面 | 口播 | 字幕高亮）
- 纯口播正文 220–280 字

我确认稿子后再拍；拍完后用 female-growth-talking-head-astra 剪成片。
```

---

## 返工

```text
成片 outputs/growth_v1.mp4（输出时间码）：
- 00:00–00:03：删掉寒暄，从「你是不是也…」起。
- 00:25：「边界」二字字幕加大，位置下移 8%。
- 00:40–00:55：只加快选项列举句，问句结尾加 0.4s 停顿，不要整段慢放。

旁白轨不动，只改画面/字幕则注明；若改口播只重录受影响句并 re-stitch。
```