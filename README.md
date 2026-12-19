# 零食饮品桌拍

Chrome 侧边栏：给零食和饮品做桌拍。选品打分，生成脚本和封面。笔记在知识库里，生成时按话题引用。

只展示时一条文案全程贴着。口播时人在说感受，画面负责证明。封面只写这一个卖点。

## 本地加载

1. 打开 `chrome://extensions`
2. 打开「开发者模式」
3. 「加载已解压的扩展程序」
4. 选择本仓库根目录
5. 到「设置」填写对话模型的 API Key。选品需要能看图的模型。

## 云同步

```bash
cd server
cp .env.example .env
docker compose up -d --build
```

手机打开 `https://ops.houmq.cn/sv-sync/app`，用同一个账号登录，可以选品、生成脚本和封面、看知识库、改设置。

部署：`./server/deploy-remote.sh`  
扩展打包上传：`./scripts/deploy-extension.sh`

已整理的桌拍规则在 [knowledge/INDEX.md](knowledge/INDEX.md)。
