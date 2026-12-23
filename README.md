# 零食饮品桌拍

给零食和饮品做桌拍。选品打分，生成脚本和封面。笔记在知识库里，生成时按话题引用。脚本按脚本库里随机抽到的那条模仿改写。

只展示时一条文案全程贴着。口播时人在说感受，画面负责证明。封面写产品的短名称。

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

手机打开 `https://hot.houmq.cn/`，用同一个账号登录，可以选品、生成脚本和封面、看知识库、改设置。

部署：`./server/deploy-remote.sh`

已整理的桌拍规则在 [knowledge/INDEX.md](knowledge/INDEX.md)。
