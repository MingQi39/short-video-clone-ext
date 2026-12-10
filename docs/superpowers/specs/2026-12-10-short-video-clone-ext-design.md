# 短视频爆款分析与改写浏览器插件 — 设计规格

**日期：** 2026-12-10  
**项目目录：** `my_own/short-video-clone-ext/`  
**状态：** 已定稿（含可配置时长）；进入实现计划

## 1. 问题与目标

创作者在抖音 / 小红书刷到对标爆款时，需要快速：

1. 读出页面上的文案素材（标题、简介、字幕/口播文字、热评）
2. 拆解「为什么是爆款」
3. 按自己的赛道、自选时长（默认 30 秒，可改）改写出可直接拍摄的文案，并附带抖音发布物料
4. 把拆解经验沉淀下来，让后续生成越用越好

本产品是 **Chrome Manifest V3 侧边栏插件**，用法接近 Gemini / ChatGPT 浏览器插件：打开网页 → 侧栏读页 → 分析 → 改写 → 沉淀。

## 2. 范围

### 2.1 MVP 包含

- Chrome MV3 + Side Panel 主界面
- 平台：抖音网页版（`douyin.com`）、小红书网页版（`xiaohongshu.com`）
- 抓取：页面文案（标题、简介、字幕/文案、热评）；**不做**视频 ASR
- 用户自填 OpenAI 兼容 API（Base URL、API Key、模型）；兼容豆包 / DeepSeek 等
- 赛道：用户预设默认赛道；未填写则生成前强制填写
- 时长：用户可输入/选择目标秒数（默认 30）；可存为默认，生成前可改本次时长
- Prompt：内置默认爆款改写 Prompt；用户可编辑为自己的默认；可恢复内置；生成前可临时微调
- 每次生成产出：
  - **爆款拆解报告**（为什么火）
  - **5 条**同赛道、贴合所选时长的可拍改写（钩子 / 悬念字位 / 情绪冲突句位 / 引导评论 + 抖音标题 / 描述 / 话题）
- 经验库（本地）：
  - 每次分析后拆解结果 **自动进草稿**
  - 用户点「确认沉淀」后进入 **正式经验库**
  - 正式库按赛道组织；生成时自动注入正式库摘要
  - 支持编辑、删除、按赛道筛选
- 抓取失败降级：侧栏粘贴原文后仍可分析 / 生成
- API Key 与数据仅存 `chrome.storage.local`，不上传自建后端

### 2.2 MVP 不做

- 视频口播转写（ASR）
- 代登录、自动发布、爬取私密接口为主路径
- 自建后端 / 云同步经验库
- Firefox / Safari / Edge 专项适配（Chrome 优先）
- 多账号协作、付费订阅

## 3. 架构

```
┌─────────────────────────────────────────────────────────┐
│ Side Panel（主 UI）                                       │
│  本页素材 | 赛道 | 时长 | 生成 | 拆解 | 改写 | 经验库入口     │
└────────────┬──────────────────────────────▲─────────────┘
             │ messages                     │ results
┌────────────▼──────────────────────────────┴─────────────┐
│ Background Service Worker                                 │
│  编排读页 / 调 LLM / 解析结果 / 读写 storage                │
└────────────┬──────────────────────────────▲─────────────┘
             │ executeScript / port         │ page payload
┌────────────▼──────────────────────────────┴─────────────┐
│ Content Scripts（douyin.com / xiaohongshu.com）           │
│  DOM 抽取标题、简介、文案字幕、热评                          │
└─────────────────────────────────────────────────────────┘
             │
             ▼
     OpenAI-compatible Chat Completions API
```

| 模块 | 职责 |
|------|------|
| Side Panel | 唯一主交互面：读页、编辑素材、设赛道、触发生成、展示拆解与 5 条文案、复制、跳转经验库 |
| Content Script | 仅在白名单域名注入；返回结构化 `PageContent` |
| Background SW | 权限边界：持有 Key 发请求；协调 tab ↔ panel；落库草稿 / 正式经验 |
| Settings | Base URL、Key、模型、默认赛道、默认 Prompt、恢复内置 Prompt |
| Prompt 引擎 | 模板变量替换 + 拼接正式经验库摘要 |
| Playbook Store | 草稿 / 正式经验条目的 CRUD |

技术选型：原生 MV3 + 轻量 HTML/CSS/JS 侧栏（首版不引入重框架），便于 `chrome://extensions` 加载调试。

## 4. 数据模型

### 4.1 `PageContent`

```ts
{
  platform: "douyin" | "xhs" | "unknown";
  url: string;
  title: string;
  description: string;
  scriptText: string;      // 字幕 / 口播 / 正文文案
  hotComments: string[];   // 热评摘要，可空
  capturedAt: string;      // ISO time
}
```

### 4.2 `Settings`

```ts
{
  apiBaseUrl: string;
  apiKey: string;
  model: string;
  defaultNiche: string;          // 默认赛道，可空
  defaultDurationSec: number;    // 默认时长秒数，默认 30；允许用户自定义正整数
  customPrompt: string;          // 用户默认 Prompt；空则用内置
  useBuiltinPrompt: boolean;     // true 时强制用内置
}
```

### 4.3 `PlaybookEntry`

```ts
{
  id: string;
  status: "draft" | "confirmed";
  niche: string;
  source: { platform: string; url: string; title: string };
  analysisSummary: string;       // 为什么爆的要点
  patterns: string[];            // 可迁移套路标签/短句
  rawAnalysis: string;           // 完整拆解文本
  createdAt: string;
  confirmedAt?: string;
}
```

### 4.4 `GenerationResult`

```ts
{
  analysis: string;              // 拆解报告全文
  scripts: Array<{
    index: number;               // 1..5
    subtitleScript: string;      // 可拍字幕文案
    hook: string;
    suspenseAt: string;          // 如「第 N 字」
    emotionalConflictAt: string; // 如「第 M 句」
    commentCta: string;
    douyinTitle: string;
    douyinDescription: string;
    douyinTopics: string;        // #话题
  }>;
  rawModelOutput: string;        // 解析失败时仍可展示/复制
}
```

## 5. 用户流程

1. 安装插件 → 打开设置：填 API Base URL / Key / 模型；建议同时填默认赛道与（可选）自定义 Prompt。
2. 打开抖音或小红书对标视频页 → 点击扩展图标打开侧边栏。
3. 点击「读取本页」→ 展示可编辑的 `PageContent`；失败则粘贴原文。
4. 确认赛道（用预设或当场填写；可勾选「存为默认」）。未填赛道不可生成。
5. 确认目标时长（秒）：用默认值或当场输入/选择（提供常用快捷：15 / 30 / 45 / 60，并允许自定义正整数）；可勾选「存为默认」。
6. 点击「分析并生成」：
   - 组装 Prompt（用户默认或内置）+ 页面素材 + 赛道 + **目标时长** + **正式经验库摘要（同赛道优先，可含少量跨赛道通用套路）**
   - 调用 LLM
   - 展示拆解报告 + 5 条改写；拆解自动写入 **草稿** 经验
7. 用户可点「确认沉淀」将当前草稿升为正式库条目。
8. 一键复制整条或分项复制（字幕 / 标题 / 描述 / 话题）。
9. 经验库页管理草稿与正式条目（编辑、删除、筛选）。

非目标站点：提示不支持自动读取，粘贴原文仍可用。

## 6. Prompt 与输出约定

### 6.1 模板变量

- `{{赛道}}`
- `{{时长}}`（目标秒数，如 `30`）
- `{{原文标题}}` / `{{原文简介}}` / `{{字幕文案}}` / `{{热评}}`
- `{{平台}}`
- `{{经验库摘要}}`（由正式库生成；无则「暂无沉淀经验」）

### 6.2 内置默认 Prompt 要求（用户可改）

在贴合 `{{赛道}}` 的前提下，基于对标素材：

1. 先输出「爆款拆解」：钩子、悬念、冲突、节奏、评论诱饵、可迁移经验（供沉淀）
2. 再输出 **5 条**约 `{{时长}}` 秒、可拍字幕文案，每条必须：
   - 开头反差钩子（降跳出）
   - 标明第几个字开始抛悬念
   - 标明第几句话放情绪冲突（降中段滑走）
   - 结尾引导评论话术
   - 可直接拍摄的字幕文案（体量贴合目标时长）
   - 抖音标题、描述、话题

内置文案以用户提供的豆包 Prompt 为起点，并扩展「先拆解再改写 + 注入经验库 + 按时长控制体量」指令。

### 6.3 展示与解析

- 优先按结构化区块解析进卡片 UI
- 解析失败：展示 `rawModelOutput` + 全选复制，不丢结果

## 7. 经验库策略（模式 C）

| 阶段 | 行为 |
|------|------|
| 生成完成 | 拆解自动写入 `status: draft` |
| 用户确认 | `draft` → `confirmed`，写入 `confirmedAt` |
| 参与生成 | **仅 `confirmed`** 条目进入 `{{经验库摘要}}` |
| 摘要组装 | 优先同 `niche`；条数上限（建议正式库取最近 20 条或总字符上限，避免撑爆上下文） |
| 管理 | 草稿/正式分栏；可编辑 `analysisSummary` / `patterns`；可删除 |

## 8. 错误处理

| 情况 | 处理 |
|------|------|
| 缺 API 配置 | 阻止生成，引导设置 |
| 缺赛道 | 阻止生成，弹出赛道输入 |
| 时长无效（空、非正整数、过大如 >300） | 阻止生成，提示修正 |
| 抓取失败 / 非目标站 | 提示 + 粘贴降级 |
| API 错误 / 超时 | 可读错误信息；保留素材；可重试 |
| 输出格式混乱 | 原文展示 + 复制 |
| 存储配额 | 提示清理旧草稿/条目 |

## 9. 权限与安全

- `sidePanel`、`storage`、`activeTab` / host permissions：抖音与小红书域名
- API Key 仅本地存储；UI 提供清除
- 不把页面全文发往除用户配置的 API 以外的第三方
- 合规：仅辅助创作者学习结构与改写，不做账号操控或绕过平台限制

## 10. 测试要点（实现阶段）

- 抖音 / 小红书示例页：抓取字段非空或明确降级
- 未配置 Key / 赛道时硬拦截
- 自定义 Prompt 变量替换正确；恢复内置可用
- 生成后出现草稿；确认后进入正式库；下次生成 Prompt 含摘要
- 复制按钮写入剪贴板
- API 失败路径可恢复

## 11. 项目结构（实现时）

```
short-video-clone-ext/
  manifest.json
  background/
  content/
    douyin.js
    xhs.js
  sidepanel/
  shared/
    prompt.js
    playbook.js
    llm.js
    types.js
  docs/superpowers/specs/
```

## 12. 决策记录

| 决策 | 选择 |
|------|------|
| 平台 | 抖音 + 小红书网页 |
| 素材 | 页面文案 only |
| 赛道 | 用户预设；空则必填 |
| 时长 | 用户可选/可输入秒数；默认 30；可存默认 |
| AI | 用户自填 OpenAI 兼容 API Key |
| UI | Side Panel |
| 架构 | 纯前端 MV3 插件 |
| Prompt | 内置默认 + 用户可改默认 |
| 经验 | 自动草稿 + 确认沉淀（C） |
| 输出 | 拆解 + 5 条改写 + 抖音发布物料 |
