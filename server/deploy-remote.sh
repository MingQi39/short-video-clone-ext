#!/usr/bin/env bash
# 在本机执行：把 sync 服务部署到腾讯云
# 用法：
#   ./server/deploy-remote.sh
#   SSH_HOST=ubuntu@43.143.251.51 SSH_KEY=~/.ssh/id_ed25519_personal ./server/deploy-remote.sh

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SSH_HOST="${SSH_HOST:-ubuntu@43.143.251.51}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519_personal}"
REMOTE_DIR="${REMOTE_DIR:-/home/ubuntu/short-video-clone-sync}"
SYNC_PORT="${SYNC_PORT:-8787}"

SSH=(ssh -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20 "$SSH_HOST")
SCP=(scp -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20)

echo "==> 构建网页前端"
if [[ ! -d "$ROOT/web/node_modules" ]]; then
  npm install --prefix "$ROOT/web"
fi
npm run build --prefix "$ROOT/web"

echo "==> 检查 SSH: $SSH_HOST"
"${SSH[@]}" 'echo ok; uname -a'

echo "==> 准备远端目录 $REMOTE_DIR"
"${SSH[@]}" "mkdir -p '$REMOTE_DIR'"

echo "==> 上传 server 代码"
STAGE="$(mktemp -d)"
ENV_LOCAL="$(mktemp)"
cleanup() { rm -rf "$STAGE"; rm -f "$ENV_LOCAL"; }
trap cleanup EXIT

mkdir -p "$STAGE/server" "$STAGE/shared" "$STAGE/knowledge"
cp -R "$ROOT/knowledge/." "$STAGE/knowledge/"
cp "$ROOT/server/Dockerfile" "$ROOT/server/package.json" "$ROOT/server/.env.example" "$ROOT/server/README.md" "$STAGE/server/"
cp -R "$ROOT/server/src" "$ROOT/server/web" "$STAGE/server/"
# 服务端会按需加载 shared。用示例文件占位，不要把本机 local-defaults.js 打进镜像。
for f in "$ROOT"/shared/*.js; do
  base="$(basename "$f")"
  if [ "$base" = "local-defaults.js" ]; then
    continue
  fi
  cp "$f" "$STAGE/shared/$base"
done
cp "$ROOT/shared/local-defaults.example.js" "$STAGE/shared/local-defaults.js"
cat >"$STAGE/docker-compose.yml" <<'YAML'
services:
  sync:
    build:
      context: .
      dockerfile: server/Dockerfile
    container_name: short-video-clone-sync
    ports:
      - "${SYNC_PORT:-8787}:8787"
    environment:
      PORT: "8787"
      DATA_DIR: /data
      ENCRYPTION_KEY: ${ENCRYPTION_KEY}
      JWT_SECRET: ${JWT_SECRET:-}
      DEFAULT_USERNAME: ${DEFAULT_USERNAME:-hmq}
      DEFAULT_PASSWORD: ${DEFAULT_PASSWORD:-qwer.123}
      SYNC_TOKEN: ${SYNC_TOKEN:-}
    volumes:
      - sync-data:/data
    restart: unless-stopped

volumes:
  sync-data:
YAML
COPYFILE_DISABLE=1 tar -C "$STAGE" -czf - . | "${SSH[@]}" "tar -C '$REMOTE_DIR' -xzf -"

if "${SSH[@]}" "test -f '$REMOTE_DIR/.env'"; then
  echo "==> 远端已有 .env，保留不覆盖"
else
  TOKEN="$(openssl rand -hex 24)"
  ENC="$(openssl rand -hex 24)"
  cat >"$ENV_LOCAL" <<EOF
SYNC_PORT=$SYNC_PORT
ENCRYPTION_KEY=$ENC
JWT_SECRET=$ENC
DEFAULT_USERNAME=hmq
DEFAULT_PASSWORD=qwer.123
SYNC_TOKEN=$TOKEN
EOF
  "${SCP[@]}" "$ENV_LOCAL" "$SSH_HOST:$REMOTE_DIR/.env"
  echo "==> 已写入新 .env（请保存下面的 Token）"
  echo "SYNC_TOKEN=$TOKEN"
  echo "ENCRYPTION_KEY=$ENC"
fi

echo "==> 安装 Docker（若缺失）并启动"
"${SSH[@]}" env REMOTE_DIR="$REMOTE_DIR" SYNC_PORT="$SYNC_PORT" bash -s <<'EOF'
set -eo pipefail
cd "$REMOTE_DIR"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "docker compose 不可用，请检查 Docker 安装"
  exit 1
fi
docker compose up -d --build
if command -v ufw >/dev/null 2>&1; then
  ufw allow "${SYNC_PORT}/tcp" || true
fi
if command -v firewall-cmd >/dev/null 2>&1; then
  firewall-cmd --permanent --add-port="${SYNC_PORT}/tcp" || true
  firewall-cmd --reload || true
fi
docker compose ps
curl -fsS "http://127.0.0.1:${SYNC_PORT}/health" || true
echo
grep -E '^(SYNC_PORT|SYNC_TOKEN|DEFAULT_USERNAME)=' .env 2>/dev/null | sed 's/^/CONFIG /' || true
EOF

echo
echo "部署完成。零食饮品桌拍："
echo "  同步服务地址: https://ops.houmq.cn/sv-sync"
echo "  手机网页: https://ops.houmq.cn/sv-sync/app"
echo "  直连 IP: http://43.143.251.51:${SYNC_PORT}"
echo "  账号登录: hmq / qwer.123"
