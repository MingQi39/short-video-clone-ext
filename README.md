# 零食饮品桌拍

给零食和饮品做桌拍。按「找品 → 选品 → 申样 → 拍摄 → 测两天 → 复盘三选一 → 同品再拍」转一圈。选品打分，生成脚本和封面。笔记在知识库里，生成时按话题引用。脚本按脚本库里随机抽到的那条模仿改写。现行流程见 [knowledge/notes/closed-loop.md](knowledge/notes/closed-loop.md)。

只展示时一条文案全程贴着。口播时人在说感受，画面负责证明。生成脚本时同时出封面：大字写购买理由，画面让食物占满，包装只做背书。

## 本地运行

```bash
cd server
cp .env.example .env
docker compose up -d --build
```

浏览器打开 `http://127.0.0.1:8787/`，登录后到「设置」填写对话模型的 API Key。选品需要能看图的模型。

前端开发：

```bash
npm install --prefix web
npm run dev --prefix web
```

## 线上使用

手机打开 `https://hot.houmq.cn/`，用同一个账号登录，可以看今日待办、选品、生成脚本和封面、做发布后分析、改设置。

部署：`./server/deploy-remote.sh`

已整理的桌拍规则在 [knowledge/INDEX.md](knowledge/INDEX.md)。
