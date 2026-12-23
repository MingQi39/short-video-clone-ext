#!/usr/bin/env bash
# 在本机执行：把 sync 服务部署到腾讯云（含 PostgreSQL）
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
cp "$ROOT/package.json" "$STAGE/package.json"
cp -R "$ROOT/knowledge/." "$STAGE/knowledge/"
cp "$ROOT/server/Dockerfile" "$ROOT/server/package.json" "$ROOT/server/.env.example" "$ROOT/server/README.md" "$STAGE/server/"
cp -R "$ROOT/server/src" "$ROOT/server/web" "$STAGE/server/"
# 服务端静态引用 shared。
for f in "$ROOT"/shared/*.js; do
  cp "$f" "$STAGE/shared/$(basename "$f")"
done
cat >"$STAGE/docker-compose.yml" <<'YAML'
services:
  db:
    image: postgres:16-alpine
    container_name: short-video-clone-db
    environment:
      POSTGRES_USER: svsync
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-svsync-change-me}
      POSTGRES_DB: svsync
    volumes:
      - sync-pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U svsync -d svsync"]
      interval: 5s
      timeout: 5s
      retries: 12
    restart: unless-stopped

  sync:
    build:
      context: .
      dockerfile: server/Dockerfile
    container_name: short-video-clone-sync
    depends_on:
      db:
        condition: service_healthy
    ports:
      - "${SYNC_PORT:-8787}:8787"
    environment:
      PORT: "8787"
      DATA_DIR: /data
      DATABASE_URL: postgresql://svsync:${POSTGRES_PASSWORD:-svsync-change-me}@db:5432/svsync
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
  sync-pgdata:
YAML
# 覆盖上传不会删掉远端已经不存在的旧文件，先清掉再解压。
"${SSH[@]}" "rm -rf '$REMOTE_DIR/shared' '$REMOTE_DIR/knowledge' '$REMOTE_DIR/server' '$REMOTE_DIR/src' '$REMOTE_DIR/Dockerfile' '$REMOTE_DIR/package.json' '$REMOTE_DIR/README.md'"
COPYFILE_DISABLE=1 tar -C "$STAGE" -czf - . | "${SSH[@]}" "tar -C '$REMOTE_DIR' -xzf -"

if "${SSH[@]}" "test -f '$REMOTE_DIR/.env'"; then
  echo "==> 远端已有 .env，保留不覆盖；必要时补 POSTGRES_PASSWORD"
  "${SSH[@]}" env REMOTE_DIR="$REMOTE_DIR" bash -s <<'EOF'
set -euo pipefail
cd "$REMOTE_DIR"
if ! grep -q '^POSTGRES_PASSWORD=' .env 2>/dev/null; then
  PW="$(openssl rand -hex 16)"
  printf '\nPOSTGRES_PASSWORD=%s\n' "$PW" >> .env
  echo "已追加 POSTGRES_PASSWORD"
fi
EOF
else
  TOKEN="$(openssl rand -hex 24)"
  ENC="$(openssl rand -hex 24)"
  DBPW="$(openssl rand -hex 16)"
  cat >"$ENV_LOCAL" <<EOF
SYNC_PORT=$SYNC_PORT
ENCRYPTION_KEY=$ENC
JWT_SECRET=$ENC
DEFAULT_USERNAME=hmq
DEFAULT_PASSWORD=qwer.123
SYNC_TOKEN=$TOKEN
POSTGRES_PASSWORD=$DBPW
EOF
  "${SCP[@]}" "$ENV_LOCAL" "$SSH_HOST:$REMOTE_DIR/.env"
  echo "==> 已写入新 .env（请保存下面的 Token）"
  echo "SYNC_TOKEN=$TOKEN"
  echo "ENCRYPTION_KEY=$ENC"
fi

echo "==> 安装 Docker（若缺失）、备份 /data、启动 Postgres + 应用"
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

if docker ps -a --format '{{.Names}}' | grep -qx short-video-clone-sync; then
  STAMP="$(date +%Y%m%d-%H%M%S)"
  BACKUP="/home/ubuntu/sv-sync-data-backup-$STAMP.tgz"
  echo "==> 备份容器 /data 到 $BACKUP"
  docker run --rm --volumes-from short-video-clone-sync -v /home/ubuntu:/backup alpine \
    tar -czf "/backup/sv-sync-data-backup-$STAMP.tgz" -C /data . || true
  ls -lah "$BACKUP" || true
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
sleep 3
curl -fsS "http://127.0.0.1:${SYNC_PORT}/health" || true
echo
docker logs short-video-clone-sync --tail 40 || true
echo
# 确认库里有按用户数据（不打印敏感内容）
docker exec short-video-clone-db psql -U svsync -d svsync -c "SELECT id, username FROM users ORDER BY id;" || true
docker exec short-video-clone-db psql -U svsync -d svsync -c "SELECT user_id, revision FROM user_snapshots ORDER BY user_id;" || true
docker exec short-video-clone-db psql -U svsync -d svsync -c "SELECT user_id, COUNT(*) AS files FROM knowledge_files GROUP BY user_id ORDER BY user_id;" || true
grep -E '^(SYNC_PORT|SYNC_TOKEN|DEFAULT_USERNAME)=' .env 2>/dev/null | sed 's/^/CONFIG /' || true
EOF

echo
echo "部署完成。零食饮品桌拍："
echo "  网页: https://hot.houmq.cn/"
echo "  直连 IP: http://43.143.251.51:${SYNC_PORT}"
echo "  账号登录: hmq / qwer.123"
