# 短视频爆款工坊

Chrome Manifest V3 侧边栏插件：读取抖音 / 小红书页文案，拆解爆款原因，按赛道与自选时长改写可拍文案，并沉淀经验库。

## 本地加载（开发）

> 开发时用「加载已解压」最方便，但这种方式不会自动更新。打包分发见下方「打包与自托管更新」。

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

手机浏览器打开 `https://ops.houmq.cn/sv-sync/app`，用同一个账号登录，可以查看已同步的收藏、数据、经验库，也可以修改设置，以及上传商品截图做选品打分。

## 打包与自托管更新

扩展可以打包成签名 CRX，由你自己的服务器 `ops.houmq.cn` 提供更新清单和下载。

> **平台限制**：Chrome 官方只支持 **Linux** 从非 Chrome Web Store 的 CRX 安装 / 自托管更新。macOS、Windows 要用自动更新，请发布到 Chrome Web Store（可以选 Unlisted）。

### 首次发布

1. 修改 `manifest.json` 的 `version`（每次发版必须递增）
2. 执行：

```bash
./scripts/deploy-extension.sh
```

3. 产物会同时保留在本地 `dist/`，并上传到服务器（`update_url` 只在打包时注入，源码 `manifest.json` 保持干净，方便以后上架商店）：
   - 更新清单：`https://ops.houmq.cn/ext/updates.xml`
   - CRX：`https://ops.houmq.cn/ext/short-video-clone-ext-<version>.crx`
   - ZIP：`https://ops.houmq.cn/ext/latest.zip`
4. 目标机器需要**手动安装一次**该 CRX，之后 Chrome 才会按 `update_url` 自动检查更新。
5. 只在本地产出、不上传：`./scripts/deploy-extension.sh --no-upload`

### macOS / Windows 的降级方案

这两个平台的 Chrome 不允许从非商店 CRX 安装，因此不能自动更新。可以改用「加载已解压」+ 更新脚本：

```bash
# 首次：解压并加载
./scripts/update-local.sh
# 然后在 chrome://extensions 加载：
# ~/Library/Application Support/short-video-clone-ext

# 以后每次更新：
./scripts/update-local.sh
# 再到 chrome://extensions 点一下刷新
```

脚本会从 `https://ops.houmq.cn/ext/latest.zip` 拉取最新版。想真正自动更新，还是建议发布到 Chrome Web Store（Unlisted）。

### 签名密钥

脚本首次运行会生成：

```text
~/.config/short-video-clone-ext/short-video-clone-ext.pem
```

这个文件决定扩展 ID，**务必备份**。丢失后老用户无法升级，只能卸载重装。

### 安全说明

- 打包时会自动用 `shared/local-defaults.example.js` 覆盖 `local-defaults.js`，**CRX 里不会带本机真实 API Key**。
- 首次安装后登录云同步，或到设置里重新填 Key。
- 服务器只暴露 `/ext/` 下的 `updates.xml`、`.crx`、`.zip`，不会暴露源码目录或 `server/.env`。

### 服务器 Nginx

对应配置在 `server/nginx-ext.conf`，已追加到 `ops.houmq.cn` 的 `server` 块中：

```nginx
location /ext/ {
    alias /var/www/short-video-clone-ext/;
    add_header Cache-Control "no-cache";
    types {
        application/x-chrome-extension crx;
        text/xml xml;
    }
}
```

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
