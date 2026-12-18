# 桌拍云同步

设置、选品和脚本方案加密存在你自己的服务器上。知识库是仓库里的笔记。

```bash
cd server
cp .env.example .env
docker compose up -d --build
```

健康检查：`curl http://127.0.0.1:8787/health`

手机页面：`https://ops.houmq.cn/sv-sync/app`

部署到现有域名：在仓库根目录执行 `./server/deploy-remote.sh`。同一条服务会被新的桌拍页面替换。
