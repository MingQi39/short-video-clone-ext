# 云同步服务（自建）

把扩展里的设置（含 API Key）、经验库、侧栏工作状态加密存到你自己的服务器，多台电脑可同步。扩展仍本地加载。

## 快速启动（Docker）

```bash
cd server
cp .env.example .env
# 编辑 .env：填写 ENCRYPTION_KEY（至少 16 字符）
docker compose up -d --build
```

健康检查：

```bash
curl http://127.0.0.1:8787/health
```

## 手机网页

收藏、数据、经验库、设置可以在手机浏览器里看。页面由同步服务一起提供，读的是已登录账号的云端快照。

部署后打开：

- `https://ops.houmq.cn/sv-sync/app`
- 或本机 `http://127.0.0.1:8787/app`

用扩展里同一个用户名和密码登录。手机上可以看已同步的内容，也可以改赛道、模型和密钥，以及上传商品截图做选品打分。保存设置会写回云端，电脑扩展下次同步时用这份设置。生成文案、读取创作者中心仍在电脑扩展里做。

密钥默认打码，点「显示密钥」后可修改。

本地不用 Docker 时，在 `server/` 里 `node src/index.js` 即可，静态页会去读上一级 `shared/`。

Docker 从**仓库根目录**作为构建上下文（`server/docker-compose.yml` 已配置），直接：

```bash
cd server
docker compose up -d --build
```

## 环境变量

| 变量 | 说明 |
|------|------|
| `ENCRYPTION_KEY` | 服务端落盘 AES 加密口令（≥16 字符） |
| `JWT_SECRET` | 登录 access token 签名密钥，默认同 `ENCRYPTION_KEY` |
| `DEFAULT_USERNAME` | 首次启动种子账号用户名，默认 `hmq` |
| `DEFAULT_PASSWORD` | 种子账号密码，默认 `qwer.123` |
| `SYNC_TOKEN` | （可选）旧版单一 Bearer Token，兼容未升级的扩展 |
| `SYNC_PORT` | 宿主机端口，默认 8787 |
| `DATA_DIR` | 容器内数据目录，默认 `/data` |

数据按用户分目录：`users/<userId>/snapshot.json`、`users/<userId>/asr-cache.json`。

若存在旧版根目录 `snapshot.json`，会在启动时迁移到默认种子账号名下。

## 扩展侧配置

1. 重新加载扩展（仓库根目录）
2. 设置 → 「③ 账号与云同步」
3. 地址默认 `https://ops.houmq.cn/sv-sync`（可改）
4. 使用用户名 / 密码登录（默认种子账号 `hmq` / `qwer.123`）
5. 登录后自动与云端对齐；保存设置时会自动推送

## 认证 API

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/v1/auth/login` | `{ username, password }` → `access_token`、`refresh_token` |
| POST | `/v1/auth/refresh` | `{ refresh_token }` |
| POST | `/v1/auth/logout` | `{ refresh_token }`（可选） |
| GET | `/v1/me` | 当前用户（需 Bearer） |

业务接口（快照、ASR）使用 `Authorization: Bearer <access_token>`。

## ASR 云缓存

登录云同步后：

- ASR 成功会写入 `PUT /v1/asr`（按作品/音轨键）
- 「读取本页」/ 自动 ASR 会先 `GET /v1/asr?key=...`
- 全量快照里也会带上 `asrSuccessCache` 作备份合并

## 安全建议

- 公网务必挂 HTTPS（Nginx / Caddy 反代）
- `ENCRYPTION_KEY` / `JWT_SECRET` 用长随机串
- 部署后立即修改默认种子账号密码（改环境变量并删除 `users.json` 重建，或后续加改密接口）
- Key 会进入加密快照：能解密的人等同拿到你的 API Key

## 本地不经 Docker

```bash
cd server
export ENCRYPTION_KEY=... DATA_DIR=./data PORT=8787
node src/index.js
```

```bash
npm test   # 在 server/ 目录
```