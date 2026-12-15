# Astra 6.3 剪辑资源包（零食桌拍 + 女性成长口播）

本目录是 **项目内备份**；同款 Skill 已安装到 `~/.cursor/skills/`，Cursor Agent 会自动发现。

## 已安装到 `~/.cursor/skills/`

| Skill | 用途 |
|--------|------|
| **snack-desk-astra-edit** | 桌拍零食带货剪辑流程（定制） |
| **female-growth-talking-head-astra** | 女性成长口播剪辑流程（定制） |
| astra-video-rough-cut-budget-guard | 长素材分 chunk、EDL、防 token 超标 |
| astra-video-guard | 上述流程 CLI 封装 |
| ugc-product-ad-director | 30s 带货分镜 / 脚本（拍前） |
| shorts-hook-retention-script | 60s 竖屏 retention 脚本结构 |
| reel-edit | 口播 reel 剪辑规则（配合 video-skills） |
| gpt-6.3-vertical-video-script | 竖屏英文口播稿 + `check.mjs` |
| faster-whisper-karaoke-silence-cutter | 静音裁剪 + 卡拉字幕 |
| ffmpeg-lufs-voiceover-mastering | -14 LUFS 母带 |
| ffmpeg-bgm-auto-duck-loop | BGM 闪避 |
| shorts-safezone-ass-caption-engine | 竖屏字幕安全区 |
| astra-rendered-draft-av-review | 成片草稿视听 QC |
| instagram-reels-45-loop-packaging | Reels 循环/包装（可选） |

快捷符号链接：`~/.cursor/skills/video-skills-reel-repo` → 本目录 `repos/video-skills`。

## 本目录结构

```
astra-editing-pack/
├── README.md
├── prompts/
│   ├── snack-desk-astra.md          # 桌拍：复制到 Codex
│   ├── female-growth-talking-head.md
│   ├── reel-first-edit.md
│   ├── reel-revisions.md
│   └── reel-editing-rules.md
├── skills/                          # 各 SKILL.md 副本
└── repos/
    ├── video-skills/                # reelkit 本地渲染（口播）
    ├── astra-video-guard/           # probe/chunk/cut/qc CLI
    └── gpt-6.3-video-script-skill/  # 脚本 checker
```

## 推荐使用方式

### 零食桌拍

1. 拍前：Codex + `ugc-product-ad-director` 出 3 套分镜 → 选定再拍  
2. 拍后：`prompts/snack-desk-astra.md` 整段粘贴 → 出预览 + 切镜表 → 定稿  
3. 长母带：自动套 `astra-video-rough-cut-budget-guard`  

### 女性成长口播

1. 写稿：`short-video-script-skill`（你已有）或 `shorts-hook-retention-script`  
2. 拍摄后：`prompts/female-growth-talking-head.md` + `repos/video-skills` 的 reelkit  
3. 返工：只改 **成片时间码**，并要源片 cut-list  

### 与浏览器插件的关系

`short-video-clone-ext` 负责 **拆爆款 / 写口播 / 打分**；**出片**在 Codex（Astra）+ FFmpeg / reelkit。两边可串联：插件出稿 → 本 pack 的 prompt 开剪。

## 环境依赖（本机执行前）

```bash
ffmpeg -version && ffprobe -version
# 口播 reelkit（可选）：
cd docs/astra-editing-pack/repos/video-skills && python3 -m venv .venv && source .venv/bin/activate && pip install -e .
```

astra-video-guard：

```bash
node docs/astra-editing-pack/repos/astra-video-guard/bin/astra-video-guard.mjs probe your.mp4 --json
```

## 外部索引

- [ShortsCutAI Skills 全集](https://shortscutai.com/skills/)
- [Meydo 30 案例中文提示词](https://meydo.ai/zh-hans/blogs/news/gpt-6-3-astra-30-examples-prompts)
- [Kingy Astra+Codex 剪辑指南](https://kingy.ai/blog/astra-codex-video-editing-guide/)

安装日期：2026-12-15