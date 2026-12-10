# 短视频爆款工坊

Chrome Manifest V3 侧边栏插件：读取抖音 / 小红书页文案，拆解爆款原因，按赛道与自选时长改写可拍文案，并沉淀经验库。

## 本地加载

1. 打开 Chrome → `chrome://extensions`
2. 打开「开发者模式」
3. 「加载已解压的扩展程序」
4. 选择**本仓库根目录**（含 `manifest.json` 的目录）
5. 点击工具栏图标，应打开侧栏并看到「短视频爆款工坊」

## 测试

```bash
npm test
```

使用 Node 内置测试跑 `tests/*.test.js`（脚手架阶段可能尚无测试文件）。

## 开发说明

- 实现计划：`docs/superpowers/plans/2026-12-10-short-video-clone-ext.md`
- 设计规格：`docs/superpowers/specs/2026-12-10-short-video-clone-ext-design.md`
