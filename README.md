# 短视频爆款工坊

Chrome Manifest V3 侧边栏插件：读取抖音 / 小红书页文案，拆解爆款原因，按赛道与自选时长改写可拍文案，并沉淀经验库。

## 本地加载

1. 打开 Chrome → `chrome://extensions`
2. 打开「开发者模式」
3. 「加载已解压的扩展程序」
4. 选择**本仓库根目录**（含 `manifest.json` 的目录；若用 worktree 开发则选对应 worktree 根）
5. 点击工具栏图标，应打开侧栏并看到「短视频爆款工坊」
6. 先到「设置」分别填写：**对话 API Key**（分析/改写）与 **ASR API Key**（豆包语音转口播），以及模型 / 默认赛道 / 默认时长

## 云同步（可选 · 自建服务器）

扩展仍本地加载；设置（含 Key）、经验库、侧栏状态可同步到你自己的 Docker 服务。

```bash
cd server
cp .env.example .env   # 填写 SYNC_TOKEN、ENCRYPTION_KEY
docker compose up -d --build
```

然后在扩展「设置 → 云同步」填写服务地址与 Token。详见 [server/README.md](server/README.md)。

## 测试

```bash
npm test
cd server && npm test
```

## 验收

1. 加载扩展，侧栏可打开
2. 设置：对话 Key + ASR Key（可分开）/ 赛道 / 默认时长 / Prompt
3. 打开抖音或小红书视频/笔记页 → 读取本页；无字幕时可点「语音转口播」
4. 选择时长 → 分析并生成 → 见拆解 + 5 条
5. 在「爆款拆解」下采纳经验 → 经验库正式列表可见并参与后续生成
6. 再次生成时正式经验会注入 Prompt（可在经验库确认后验证）
7. `npm test` 全绿

## 文档

- 实现计划：`docs/superpowers/plans/2026-12-10-short-video-clone-ext.md`
- 设计规格：`docs/superpowers/specs/2026-12-10-short-video-clone-ext-design.md`
