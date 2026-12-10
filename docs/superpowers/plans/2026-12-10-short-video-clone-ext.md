# 短视频爆款分析改写插件 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付可加载的 Chrome MV3 侧边栏插件：读取抖音/小红书页文案，拆解爆款原因，按用户赛道与自选时长生成 5 条可拍改写，并支持经验草稿→确认沉淀后注入后续生成。

**Architecture:** 原生 MV3：Side Panel 主 UI + Content Scripts 抽 DOM + Background Service Worker 编排 LLM（OpenAI 兼容）与 `chrome.storage.local`。纯逻辑放在 `shared/`，用 Node 内置测试跑通后再挂到扩展页面。

**Tech Stack:** Chrome Extension Manifest V3、Vanilla JS（ES modules where supported; background/content 按 MV3 习惯）、`chrome.storage` / `sidePanel` / messaging、Node.js `node:test` + `node:assert` 测 shared 模块。

## Global Constraints

- 仅 Chrome MV3；主 UI 必须是 Side Panel
- 自动抓取域名：`douyin.com`、`xiaohongshu.com`；失败必须可粘贴降级
- 不做 ASR、不做自建后端、不做自动发布
- API：用户自填 Base URL / Key / 模型；OpenAI 兼容 `POST {base}/chat/completions`（若 base 已含 `/v1` 则不再重复）
- 赛道必填；时长为正整数秒，默认 30，上限 300
- 经验库：生成后自动 `draft`；仅 `confirmed` 注入 `{{经验库摘要}}`
- Prompt：内置默认可恢复；用户可保存自定义默认；支持变量 `{{赛道}}` `{{时长}}` `{{原文标题}}` `{{原文简介}}` `{{字幕文案}}` `{{热评}}` `{{平台}}` `{{经验库摘要}}`
- 每次生成：拆解报告 + 5 条改写（钩子/悬念字位/冲突句位/引导评论 + 抖音标题/描述/话题）
- 提交说明用简体中文 Conventional Commits（type 英文）
- 规格来源：`docs/superpowers/specs/2026-12-10-short-video-clone-ext-design.md`

## File Structure

```
short-video-clone-ext/
  package.json                 # test 脚本 only，无打包依赖
  manifest.json
  background/service-worker.js
  content/douyin.js
  content/xhs.js
  content/extract.js           # 纯函数抽取辅助，可单测
  sidepanel/index.html
  sidepanel/panel.css
  sidepanel/panel.js
  sidepanel/playbook.html
  sidepanel/playbook.js
  sidepanel/settings.html
  sidepanel/settings.js
  shared/settings.js
  shared/prompt.js
  shared/playbook.js
  shared/llm.js
  shared/parse.js
  shared/messages.js
  shared/builtin-prompt.js
  tests/settings.test.js
  tests/prompt.test.js
  tests/playbook.test.js
  tests/parse.test.js
  tests/extract.test.js
  README.md
```

---

### Task 1: 脚手架 + 可加载空侧栏

**Files:**
- Create: `package.json`
- Create: `manifest.json`
- Create: `background/service-worker.js`
- Create: `sidepanel/index.html`
- Create: `sidepanel/panel.css`
- Create: `sidepanel/panel.js`
- Create: `README.md`

**Interfaces:**
- Produces: 可在 `chrome://extensions` 加载的扩展；点击图标打开侧栏显示「短视频爆款工坊」标题

- [ ] **Step 1: 写 `package.json`**

```json
{
  "name": "short-video-clone-ext",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test tests/*.test.js"
  }
}
```

- [ ] **Step 2: 写 `manifest.json`**

```json
{
  "manifest_version": 3,
  "name": "短视频爆款工坊",
  "version": "0.1.0",
  "description": "读取抖音/小红书页文案，拆解爆款并按赛道与时长改写",
  "permissions": ["storage", "sidePanel", "activeTab", "scripting"],
  "host_permissions": [
    "https://*.douyin.com/*",
    "https://www.douyin.com/*",
    "https://*.xiaohongshu.com/*",
    "https://www.xiaohongshu.com/*",
    "https://*/*"
  ],
  "background": {
    "service_worker": "background/service-worker.js",
    "type": "module"
  },
  "side_panel": {
    "default_path": "sidepanel/index.html"
  },
  "action": {
    "default_title": "短视频爆款工坊"
  },
  "content_scripts": [
    {
      "matches": ["*://*.douyin.com/*", "*://www.douyin.com/*"],
      "js": ["content/extract.js", "content/douyin.js"],
      "run_at": "document_idle"
    },
    {
      "matches": ["*://*.xiaohongshu.com/*", "*://www.xiaohongshu.com/*"],
      "js": ["content/extract.js", "content/xhs.js"],
      "run_at": "document_idle"
    }
  ]
}
```

说明：`https://*/*` 用于用户配置的任意 LLM Base URL；若后续收紧权限，改为可选 host 或 declarativeNetRequest 之外的用户确认方案。首版为可用优先。

- [ ] **Step 3: 写最小 background：点击图标打开侧栏**

```js
// background/service-worker.js
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});
```

- [ ] **Step 4: 写空侧栏**

`sidepanel/index.html`：

```html
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>短视频爆款工坊</title>
  <link rel="stylesheet" href="panel.css" />
</head>
<body>
  <header>
    <h1>短视频爆款工坊</h1>
    <nav>
      <a href="settings.html">设置</a>
      <a href="playbook.html">经验库</a>
    </nav>
  </header>
  <main id="app">
    <p>脚手架已就绪。后续任务接入读页与生成。</p>
  </main>
  <script type="module" src="panel.js"></script>
</body>
</html>
```

`sidepanel/panel.css`：基础排版（字号、间距、按钮），深浅自定，避免依赖外部 CDN。

`sidepanel/panel.js`：`console.log("panel ready");`

`README.md`：说明用 Chrome「加载已解压的扩展程序」指向本仓库根目录；如何跑 `npm test`。

- [ ] **Step 5: 手动验证加载**

在 Chrome 打开 `chrome://extensions` → 开发者模式 → 加载已解压 → 选仓库根。点工具栏图标应打开侧栏并看到标题。

- [ ] **Step 6: Commit**

```bash
git add package.json manifest.json background/service-worker.js sidepanel README.md
git commit -m "$(cat <<'EOF'
chore: 搭建 Chrome MV3 侧栏插件脚手架

便于本地加载验证扩展入口，后续任务接入业务逻辑。
EOF
)"
```

---

### Task 2: Settings 模块（含时长校验）

**Files:**
- Create: `shared/settings.js`
- Create: `tests/settings.test.js`
- Create: `sidepanel/settings.html`
- Create: `sidepanel/settings.js`

**Interfaces:**
- Produces:
  - `DEFAULT_SETTINGS` 对象
  - `normalizeDurationSec(value) => { ok: boolean, value?: number, error?: string }`
  - `validateSettingsForGenerate(settings) => { ok: boolean, errors: string[] }`
  - `getSettings() / saveSettings(partial)`（基于 `chrome.storage.local`；测试里用可注入 storage）

- [ ] **Step 1: 写失败测试**

```js
// tests/settings.test.js
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDurationSec,
  validateSettingsForGenerate,
  DEFAULT_SETTINGS,
} from "../shared/settings.js";

describe("normalizeDurationSec", () => {
  it("defaults-ish accepts 30", () => {
    assert.deepEqual(normalizeDurationSec(30), { ok: true, value: 30 });
  });
  it("rejects empty", () => {
    assert.equal(normalizeDurationSec("").ok, false);
  });
  it("rejects 0 and negative", () => {
    assert.equal(normalizeDurationSec(0).ok, false);
    assert.equal(normalizeDurationSec(-1).ok, false);
  });
  it("rejects over 300", () => {
    assert.equal(normalizeDurationSec(301).ok, false);
  });
  it("parses string integers", () => {
    assert.deepEqual(normalizeDurationSec("45"), { ok: true, value: 45 });
  });
});

describe("validateSettingsForGenerate", () => {
  it("requires api + niche + duration", () => {
    const r = validateSettingsForGenerate({
      ...DEFAULT_SETTINGS,
      apiBaseUrl: "",
      apiKey: "",
      model: "",
      defaultNiche: "",
    });
    assert.equal(r.ok, false);
    assert.ok(r.errors.length >= 3);
  });
  it("passes when filled", () => {
    const r = validateSettingsForGenerate({
      ...DEFAULT_SETTINGS,
      apiBaseUrl: "https://api.example.com/v1",
      apiKey: "sk-test",
      model: "gpt-test",
      defaultNiche: "饮品制作",
      defaultDurationSec: 30,
    });
    assert.equal(r.ok, true);
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

Run: `npm test -- tests/settings.test.js`  
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `shared/settings.js`**

```js
export const DEFAULT_SETTINGS = {
  apiBaseUrl: "",
  apiKey: "",
  model: "",
  defaultNiche: "",
  defaultDurationSec: 30,
  customPrompt: "",
  useBuiltinPrompt: true,
};

export function normalizeDurationSec(value) {
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < 1 || n > 300) {
    return { ok: false, error: "时长须为 1–300 的正整数秒" };
  }
  return { ok: true, value: n };
}

export function validateSettingsForGenerate(settings, overrides = {}) {
  const s = { ...settings, ...overrides };
  const errors = [];
  if (!String(s.apiBaseUrl || "").trim()) errors.push("请填写 API Base URL");
  if (!String(s.apiKey || "").trim()) errors.push("请填写 API Key");
  if (!String(s.model || "").trim()) errors.push("请填写模型名");
  if (!String(s.defaultNiche || s.niche || "").trim()) errors.push("请填写赛道");
  const dur = normalizeDurationSec(s.durationSec ?? s.defaultDurationSec);
  if (!dur.ok) errors.push(dur.error);
  return { ok: errors.length === 0, errors, durationSec: dur.ok ? dur.value : undefined };
}

/** @param {{ get: Function, set: Function }} storage chrome.storage.local-like */
export async function getSettings(storage = globalThis.chrome?.storage?.local) {
  const data = await storage.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...data };
}

export async function saveSettings(partial, storage = globalThis.chrome?.storage?.local) {
  const next = { ...partial };
  if ("defaultDurationSec" in next) {
    const d = normalizeDurationSec(next.defaultDurationSec);
    if (!d.ok) throw new Error(d.error);
    next.defaultDurationSec = d.value;
  }
  await storage.set(next);
  return getSettings(storage);
}
```

Node 测试环境下没有 `chrome`：get/save 的单测可另加内存 storage；本 Task 至少覆盖 normalize + validate。

- [ ] **Step 4: Run test — expect PASS**

Run: `npm test -- tests/settings.test.js`  
Expected: PASS

- [ ] **Step 5: 设置页 UI**

`settings.html` / `settings.js`：表单字段对应 `DEFAULT_SETTINGS` 全部键；时长数字输入 + 快捷按钮 15/30/45/60；保存调用 `saveSettings`；提供「清除 API Key」。首版 settings 可用动态 `import` 或把 shared 以非 module script 重复挂载——**推荐**：sidepanel 用 `type="module"`，`shared/*.js` 用相对路径 `../shared/settings.js`。注意：Chrome 扩展页面允许扩展内 ES module。

- [ ] **Step 6: Commit**

```bash
git add shared/settings.js tests/settings.test.js sidepanel/settings.html sidepanel/settings.js
git commit -m "$(cat <<'EOF'
feat: 增加设置模块与时长校验

支持 API/赛道/默认时长本地存储，生成前可拦截无效配置。
EOF
)"
```

---

### Task 3: Prompt 引擎 + 内置默认 Prompt

**Files:**
- Create: `shared/builtin-prompt.js`
- Create: `shared/prompt.js`
- Create: `tests/prompt.test.js`

**Interfaces:**
- Produces:
  - `BUILTIN_PROMPT: string`（含全部 `{{...}}` 变量）
  - `resolvePromptTemplate(settings) => string`
  - `fillPrompt(template, vars) => string`
  - `buildGenerationPrompt({ settings, page, niche, durationSec, playbookSummary, promptOverride? }) => string`

- [ ] **Step 1: 写失败测试**

```js
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fillPrompt, resolvePromptTemplate, buildGenerationPrompt } from "../shared/prompt.js";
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
});
```

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: 实现 builtin + prompt**

`shared/builtin-prompt.js` 内容要点（完整写入文件，勿省略要求）：

- 角色：短视频爆款分析与同赛道改写助手
- 输入会通过变量注入
- 先输出「爆款拆解」：为什么火、钩子、悬念、冲突、节奏、评论诱饵、可迁移经验
- 再输出 5 条约 `{{时长}}` 秒字幕文案，每条含：反差钩子、第几字悬念、第几句情绪冲突、结尾引导评论、可拍字幕、抖音标题/描述/话题
- 贴合 `{{赛道}}`；参考经验库 `{{经验库摘要}}`
- 要求输出格式用明确中文标题，便于解析，例如：

```
## 爆款拆解
...
## 文案1
字幕文案：
反差钩子：
悬念落点：
情绪冲突：
结尾引导评论：
抖音标题：
抖音描述：
抖音话题：
...
## 文案5
...
```

`shared/prompt.js`：

```js
import { BUILTIN_PROMPT } from "./builtin-prompt.js";

export function resolvePromptTemplate(settings) {
  if (settings.useBuiltinPrompt !== false) return BUILTIN_PROMPT;
  const custom = String(settings.customPrompt || "").trim();
  return custom || BUILTIN_PROMPT;
}

export function fillPrompt(template, vars) {
  return template.replace(/\{\{([^}]+)\}\}/g, (m, key) => {
    const k = key.trim();
    return Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k] ?? "") : m;
  });
}

export function buildGenerationPrompt({
  settings,
  page,
  niche,
  durationSec,
  playbookSummary,
  promptOverride,
}) {
  const template = promptOverride?.trim()
    ? promptOverride
    : resolvePromptTemplate(settings);
  const comments = Array.isArray(page.hotComments)
    ? page.hotComments.join("\n")
    : String(page.hotComments || "");
  return fillPrompt(template, {
    赛道: niche,
    时长: String(durationSec),
    原文标题: page.title || "",
    原文简介: page.description || "",
    字幕文案: page.scriptText || "",
    热评: comments,
    平台: page.platform || "unknown",
    经验库摘要: playbookSummary || "暂无沉淀经验",
  });
}
```

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit**

```bash
git add shared/builtin-prompt.js shared/prompt.js tests/prompt.test.js
git commit -m "$(cat <<'EOF'
feat: 实现 Prompt 模板引擎与内置爆款改写提示词

支持赛道、时长与经验库等变量注入，便于侧栏生成前组装请求。
EOF
)"
```

---

### Task 4: 经验库 Playbook

**Files:**
- Create: `shared/playbook.js`
- Create: `tests/playbook.test.js`
- Create: `sidepanel/playbook.html`
- Create: `sidepanel/playbook.js`

**Interfaces:**
- Produces:
  - `createDraftEntry({ niche, source, analysisSummary, patterns, rawAnalysis })`
  - `listEntries(storage) / saveDraft(...) / confirmEntry(id) / updateEntry(id, patch) / deleteEntry(id)`
  - `buildPlaybookSummary(entries, { niche, maxChars = 3000 })` — 仅 `confirmed`；同赛道优先

Storage key: `playbookEntries` → `PlaybookEntry[]`

- [ ] **Step 1: 写测试（内存 storage）**

```js
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  createDraftEntry,
  saveDraft,
  confirmEntry,
  buildPlaybookSummary,
  listEntries,
} from "../shared/playbook.js";

function memStorage() {
  const bag = {};
  return {
    async get(keys) {
      if (Array.isArray(keys)) {
        const o = {};
        for (const k of keys) o[k] = bag[k];
        return o;
      }
      return { [keys]: bag[keys] };
    },
    async set(obj) {
      Object.assign(bag, obj);
    },
  };
}

describe("playbook", () => {
  let storage;
  beforeEach(() => {
    storage = memStorage();
  });

  it("draft does not appear in summary until confirmed", async () => {
    const draft = createDraftEntry({
      niche: "饮品",
      source: { platform: "douyin", url: "u", title: "t" },
      analysisSummary: "反差钩子强",
      patterns: ["开头反差"],
      rawAnalysis: "raw",
    });
    await saveDraft(draft, storage);
    let summary = await buildPlaybookSummary(await listEntries(storage), { niche: "饮品" });
    assert.equal(summary, "暂无沉淀经验");
    await confirmEntry(draft.id, storage);
    summary = await buildPlaybookSummary(await listEntries(storage), { niche: "饮品" });
    assert.match(summary, /反差钩子强/);
  });
});
```

- [ ] **Step 2: FAIL → 实现 → PASS**

实现要点：`id` 用 `crypto.randomUUID()`（Node 18+ / 扩展环境可用）；`confirmEntry` 设 `status: "confirmed"` 与 `confirmedAt`；`buildPlaybookSummary` 无正式条目时返回字面量 `暂无沉淀经验`。

- [ ] **Step 3: playbook 页面**

列表分「草稿 / 正式」；按钮：确认沉淀、编辑摘要、删除；赛道筛选输入框。

- [ ] **Step 4: Commit**

```bash
git add shared/playbook.js tests/playbook.test.js sidepanel/playbook.html sidepanel/playbook.js
git commit -m "$(cat <<'EOF'
feat: 实现本地经验库草稿与确认沉淀

仅正式条目参与生成摘要，形成可复用的爆款经验闭环。
EOF
)"
```

---

### Task 5: LLM 客户端 + 输出解析

**Files:**
- Create: `shared/llm.js`
- Create: `shared/parse.js`
- Create: `tests/parse.test.js`

**Interfaces:**
- Produces:
  - `buildChatCompletionsUrl(apiBaseUrl) => string`
  - `chatCompletions({ apiBaseUrl, apiKey, model, messages, signal }) => Promise<string>`（返回 assistant content 文本）
  - `parseGenerationOutput(raw: string) => GenerationResult`

- [ ] **Step 1: parse 测试用夹具**

```js
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseGenerationOutput } from "../shared/parse.js";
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
    assert.equal(r.rawModelOutput, SAMPLE);
  });

  it("falls back when unstructured", () => {
    const r = parseGenerationOutput("随便一段");
    assert.equal(r.scripts.length, 0);
    assert.equal(r.rawModelOutput, "随便一段");
    assert.ok(r.analysis.length >= 0);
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
```

- [ ] **Step 2: 实现 parse + llm**

`parse.js`：按 `## 爆款拆解` / `## 文案N` 分块；块内用行首标签解析；不足 5 条不编造。

`llm.js`：

```js
export function buildChatCompletionsUrl(apiBaseUrl) {
  const base = apiBaseUrl.replace(/\/+$/, "");
  if (base.endsWith("/chat/completions")) return base;
  return `${base}/chat/completions`;
}

export async function chatCompletions({ apiBaseUrl, apiKey, model, messages, signal }) {
  const url = buildChatCompletionsUrl(apiBaseUrl);
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, messages, temperature: 0.8 }),
    signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`API ${res.status}: ${text.slice(0, 400)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error("API 返回缺少 choices[0].message.content");
  return content;
}
```

- [ ] **Step 3: PASS + Commit**

```bash
git add shared/llm.js shared/parse.js tests/parse.test.js
git commit -m "$(cat <<'EOF'
feat: 接入 OpenAI 兼容调用与生成结果解析

统一 chat completions URL，并按约定标题切分拆解与五条文案。
EOF
)"
```

---

### Task 6: 页面抽取（抖音 / 小红书）

**Files:**
- Create: `content/extract.js`
- Create: `content/douyin.js`
- Create: `content/xhs.js`
- Create: `shared/messages.js`
- Create: `tests/extract.test.js`

**Interfaces:**
- Produces:
  - `detectPlatform(hostname) => "douyin"|"xhs"|"unknown"`
  - `pickText(selectors: string[], root=document) => string`（测试可注入 JSDOM 或纯字符串 helper）
  - Content script 监听 `EXTRACT_PAGE`，回复 `{ type:"PAGE_CONTENT", payload: PageContent }`
  - `MSG` 常量：`EXTRACT_PAGE` `PAGE_CONTENT` `GENERATE` `GENERATE_RESULT` `ERROR`

因真实 DOM 易变：抽取策略为 **多选择器兜底 + meta/og + 正文可见文本截断**；单测只测 `detectPlatform` 与纯函数拼接。

- [ ] **Step 1: 测试 detectPlatform**

```js
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectPlatform } from "../content/extract.js";

describe("detectPlatform", () => {
  it("detects douyin and xhs", () => {
    assert.equal(detectPlatform("www.douyin.com"), "douyin");
    assert.equal(detectPlatform("www.xiaohongshu.com"), "xhs");
    assert.equal(detectPlatform("example.com"), "unknown");
  });
});
```

注意：`content/extract.js` 若在浏览器以经典脚本加载，勿用 `export`；为同时可测，采用：

```js
// content/extract.js
function detectPlatform(hostname) { /* ... */ }
function buildPageContent(partial) { /* defaults + ISO capturedAt */ }

if (typeof globalThis.window === "undefined") {
  // Node test
  module.exports = { detectPlatform, buildPageContent };
} else {
  globalThis.SVCExtract = { detectPlatform, buildPageContent };
}
```

更干净做法：**把纯函数放到 `shared/platform.js`，content 与 tests 都引用 shared**。推荐改为：

- Create: `shared/platform.js`（export detectPlatform, emptyPageContent）
- content 脚本用 `importScripts` 不可跨 module —— MV3 content_scripts 默认非 module。

**最终约定（本计划锁定）：**

1. 纯函数放 `shared/platform.js`（ESM，给 tests + sidepanel + background）
2. `content/extract.js` **复制**同名最小函数（或构建前同步）；首版允许 content 内联 `detectPlatform` 副本，并在测试文件直接测 `shared/platform.js`
3. `tests/extract.test.js` 改为测 `shared/platform.js`

修正测试 import：`from "../shared/platform.js"`。

- [ ] **Step 2: 实现 shared/platform.js + content 脚本**

`douyin.js` / `xhs.js`：

```js
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "EXTRACT_PAGE") return;
  try {
    const payload = extractDouyinPage(); // or extractXhsPage
    sendResponse({ ok: true, payload });
  } catch (e) {
    sendResponse({ ok: false, error: String(e?.message || e) });
  }
  return true;
});
```

抽取字段尽量填满；拿不到则空字符串。`scriptText` 可从页面描述、标题、可见笔记正文拼接。

- [ ] **Step 3: messages.js**

```js
export const MSG = {
  EXTRACT_PAGE: "EXTRACT_PAGE",
  GENERATE: "GENERATE",
  CONFIRM_PLAYBOOK: "CONFIRM_PLAYBOOK",
};
```

- [ ] **Step 4: Commit**

```bash
git add shared/platform.js shared/messages.js content tests/extract.test.js
git commit -m "$(cat <<'EOF'
feat: 增加抖音与小红书页面文案抽取

为侧栏读页提供结构化 PageContent，抽取失败可走粘贴降级。
EOF
)"
```

---

### Task 7: Background 编排生成全流程

**Files:**
- Modify: `background/service-worker.js`
- Modify: `manifest.json`（如需）

**Interfaces:**
- Consumes: settings, prompt, playbook, llm, parse, MSG
- Produces: 处理 `GENERATE`：读 settings → 校验 → 组 prompt → chat → parse → saveDraft → 回传结果

- [ ] **Step 1: 实现消息处理伪码落地为真码**

```js
import { getSettings, validateSettingsForGenerate } from "../shared/settings.js";
import { buildGenerationPrompt } from "../shared/prompt.js";
import { listEntries, buildPlaybookSummary, saveDraft, createDraftEntry } from "../shared/playbook.js";
import { chatCompletions } from "../shared/llm.js";
import { parseGenerationOutput } from "../shared/parse.js";
import { MSG } from "../shared/messages.js";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === MSG.GENERATE) {
    handleGenerate(msg.payload)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }
});

async function handleGenerate(payload) {
  const settings = await getSettings();
  const niche = (payload.niche || settings.defaultNiche || "").trim();
  const check = validateSettingsForGenerate(settings, {
    niche,
    durationSec: payload.durationSec,
  });
  if (!check.ok) throw new Error(check.errors.join("；"));

  const entries = await listEntries();
  const playbookSummary = buildPlaybookSummary(entries, { niche });
  const prompt = buildGenerationPrompt({
    settings,
    page: payload.page,
    niche,
    durationSec: check.durationSec,
    playbookSummary,
    promptOverride: payload.promptOverride,
  });

  const raw = await chatCompletions({
    apiBaseUrl: settings.apiBaseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    messages: [
      { role: "system", content: "你是短视频爆款分析与文案改写助手，严格按用户要求的中文结构输出。" },
      { role: "user", content: prompt },
    ],
  });

  const parsed = parseGenerationOutput(raw);
  const draft = createDraftEntry({
    niche,
    source: {
      platform: payload.page.platform,
      url: payload.page.url,
      title: payload.page.title,
    },
    analysisSummary: parsed.analysis.slice(0, 500),
    patterns: [],
    rawAnalysis: parsed.analysis || raw,
  });
  await saveDraft(draft);

  return { ...parsed, draftId: draft.id, durationSec: check.durationSec, niche };
}
```

同时提供给 sidepanel 调用的 `EXTRACT`：background 用 `chrome.tabs.sendMessage(tabId, { type: MSG.EXTRACT_PAGE })`；若失败，返回明确错误让 UI 走粘贴。

- [ ] **Step 2: 手动冒烟（可先 mock）** — 用无效 Key 应返回可读错误；逻辑不崩。

- [ ] **Step 3: Commit**

```bash
git add background/service-worker.js
git commit -m "$(cat <<'EOF'
feat: 在后台编排读配置、调模型与经验草稿写入

打通生成主路径，为侧栏一键分析改写提供统一入口。
EOF
)"
```

---

### Task 8: Side Panel 主流程 UI

**Files:**
- Modify: `sidepanel/index.html`
- Modify: `sidepanel/panel.js`
- Modify: `sidepanel/panel.css`

**Interfaces:**
- UI 区块：本页素材、赛道、时长（快捷 15/30/45/60 + 自定义）、可选本次 Prompt 微调、读取本页、粘贴、分析并生成、拆解报告、5 条文案卡片（分项复制）、确认沉淀

- [ ] **Step 1: 布局 HTML 控件 id 固定如下，便于脚本绑定**

- `#btn-extract` `#btn-generate` `#btn-confirm-playbook`
- `#field-niche` `#field-duration` `#duration-presets`（按钮）
- `#field-title` `#field-description` `#field-script` `#field-comments`
- `#field-prompt-override`（可折叠）
- `#status` `#analysis` `#scripts`
- `#chk-save-niche` `#chk-save-duration`

- [ ] **Step 2: panel.js 逻辑**

1. onLoad：`getSettings` 填入赛道/时长默认值  
2. extract：`chrome.runtime.sendMessage` 或直接 `chrome.tabs.query` + `sendMessage`；失败提示粘贴  
3. generate：组装 `page`，带 `niche` `durationSec` `promptOverride`，发 `MSG.GENERATE`  
4. 渲染 analysis + scripts；复制用 `navigator.clipboard.writeText`  
5. confirm：对返回的 `draftId` 调 playbook `confirmEntry`（可在 panel 直接 import playbook，或经 background）

打开侧栏时若无赛道，status 提示先去设置或当场填写。

- [ ] **Step 3: 手动走通一次**（真实 API Key 由你本地填）

- [ ] **Step 4: Commit**

```bash
git add sidepanel/index.html sidepanel/panel.js sidepanel/panel.css
git commit -m "$(cat <<'EOF'
feat: 完成侧栏读页、时长选择与生成展示流程

支持拆解/五条文案复制及确认沉淀，覆盖日常创作主路径。
EOF
)"
```

---

### Task 9: 设置页补齐 Prompt 编辑 + README 验收清单

**Files:**
- Modify: `sidepanel/settings.html`
- Modify: `sidepanel/settings.js`
- Modify: `README.md`

- [ ] **Step 1: 设置页增加**

- 大文本框编辑 `customPrompt`
- 复选框 `useBuiltinPrompt`（勾选则忽略自定义，用内置）
- 按钮「恢复内置默认」：写入展示内置文本并可选保存到 custom（同时可设 useBuiltinPrompt=true）
- 展示可用变量列表（只读说明）

- [ ] **Step 2: README 验收清单**

```markdown
## 验收
1. 加载扩展，侧栏可打开
2. 设置 API / 赛道 / 默认时长 / Prompt
3. 打开抖音或小红书视频/笔记页 → 读取本页
4. 选择时长 → 分析并生成 → 见拆解 + 5 条
5. 确认沉淀 → 经验库正式列表可见
6. 再次生成时 Prompt 含经验（可在覆盖 Prompt 预览或临时 log）
7. npm test 全绿
```

- [ ] **Step 3: 跑全量测试**

Run: `npm test`  
Expected: 全部 PASS

- [ ] **Step 4: Commit**

```bash
git add sidepanel/settings.html sidepanel/settings.js README.md
git commit -m "$(cat <<'EOF'
feat: 设置页支持自定义默认 Prompt 并完善验收说明

方便用户按赛道迭代提示词，并按清单自测插件主路径。
EOF
)"
```

---

## Spec Coverage Self-Check

| Spec 项 | Task |
|---------|------|
| Side Panel MV3 | 1, 8 |
| 抖音/小红书文案抓取 + 粘贴降级 | 6, 8 |
| 用户 API Key | 2, 5, 7 |
| 赛道预设/必填 | 2, 8 |
| 时长可选/默认可存/1–300 | 2, 8 |
| 自定义 Prompt + 内置恢复 | 3, 9 |
| 拆解 + 5 条改写 + 抖音物料 | 3, 5, 8 |
| 经验草稿→确认→注入 | 4, 7, 8 |
| 错误处理 | 2, 5, 7, 8 |
| 不做 ASR/后端/发布 | 全任务不引入 |

## Placeholder Scan

无 TBD/TODO；content DOM 选择器实现时按页面实况填写具体 CSS，若改版以多选择器兜底。

## Type Consistency

- `PageContent` / `Settings.defaultDurationSec` / `PlaybookEntry.status` 与规格一致
- 消息类型统一走 `shared/messages.js` 的 `MSG`
- 生成返回含 `draftId` 供确认沉淀
