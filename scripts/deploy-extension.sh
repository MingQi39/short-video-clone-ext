#!/usr/bin/env bash
# 打包扩展为 CRX，生成自托管更新清单，并上传到 ops.houmq.cn。
#
# 用法：
#   ./scripts/deploy-extension.sh              # 打包 + 上传
#   ./scripts/deploy-extension.sh --no-upload  # 只在本地产出 dist/
#
# 可选环境变量：
#   SSH_HOST=ubuntu@43.143.251.51
#   SSH_KEY=~/.ssh/id_ed25519_personal
#   REMOTE_DIR=/var/www/short-video-clone-ext
#   PUBLIC_BASE_URL=https://ops.houmq.cn/ext
#   SIGN_KEY=~/.config/short-video-clone-ext/short-video-clone-ext.pem
#   CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SSH_HOST="${SSH_HOST:-ubuntu@43.143.251.51}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519_personal}"
REMOTE_DIR="${REMOTE_DIR:-/var/www/short-video-clone-ext}"
PUBLIC_BASE_URL="${PUBLIC_BASE_URL:-https://ops.houmq.cn/ext}"
SIGN_KEY="${SIGN_KEY:-$HOME/.config/short-video-clone-ext/short-video-clone-ext.pem}"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"

UPLOAD=1
if [ "${1:-}" = "--no-upload" ]; then
  UPLOAD=0
fi

# ---------- Chrome 路径 ----------
if [ ! -x "$CHROME" ]; then
  for candidate in google-chrome google-chrome-stable chromium chromium-browser; do
    if command -v "$candidate" >/dev/null 2>&1; then
      CHROME="$(command -v "$candidate")"
      break
    fi
  done
fi
if [ ! -x "$CHROME" ]; then
  echo "找不到 Chrome。请通过 CHROME=/path/to/chrome 指定。" >&2
  exit 1
fi

# ---------- 版本号 ----------
VERSION="$(node -e 'const fs=require("fs");console.log(JSON.parse(fs.readFileSync(process.argv[1],"utf8")).version)' "$ROOT/manifest.json")"
if [ -z "$VERSION" ]; then
  echo "读取 manifest.json version 失败" >&2
  exit 1
fi

# ---------- 签名密钥（只生成一次，务必备份） ----------
if [ ! -f "$SIGN_KEY" ]; then
  mkdir -p "$(dirname "$SIGN_KEY")"
  openssl genrsa -out "$SIGN_KEY" 2048
  chmod 600 "$SIGN_KEY"
  echo "==> 已生成签名密钥：$SIGN_KEY"
  echo "    请备份！丢失后老用户无法升级，只能卸载重装。"
fi

# ---------- 计算扩展 ID ----------
PUB_DER="$(mktemp)"
trap 'rm -f "$PUB_DER"' EXIT
openssl rsa -in "$SIGN_KEY" -pubout -outform DER -out "$PUB_DER" 2>/dev/null
PUB_B64="$(base64 < "$PUB_DER" | tr -d '\n')"
EXT_ID="$(node -e '
const crypto = require("crypto");
const fs = require("fs");
const hash = crypto.createHash("sha256").update(fs.readFileSync(process.argv[1])).digest();
let id = "";
for (let i = 0; i < 16; i++) id += String.fromCharCode(97 + (hash[i] >> 4), 97 + (hash[i] & 15));
console.log(id);
' "$PUB_DER")"

# ---------- 准备打包目录 ----------
DIST="$ROOT/dist"
STAGE="$DIST/extension"
rm -rf "$DIST"
mkdir -p "$STAGE"
cp "$ROOT/manifest.json" "$STAGE/"

# 只在分发包里注入 update_url 和 key，源码 manifest 保持干净（方便以后上架商店）。
# key 让「加载已解压」的 ZIP 也使用与 CRX 相同的扩展 ID。
node -e '
const fs = require("fs");
const file = process.argv[1];
const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
manifest.update_url = process.argv[2];
manifest.key = process.argv[3];
fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n");
' "$STAGE/manifest.json" "$PUBLIC_BASE_URL/updates.xml" "$PUB_B64"

cp -R "$ROOT/background" "$ROOT/content" "$ROOT/sidepanel" "$STAGE/"
mkdir -p "$STAGE/shared"
cp "$ROOT"/shared/*.js "$STAGE/shared/"

# 公开分发的 CRX 绝不携带本机真实 API Key。
rm -f "$STAGE/shared/local-defaults.js"
cp "$ROOT/shared/local-defaults.example.js" "$STAGE/shared/local-defaults.js"

# ---------- 打包 CRX ----------
echo "==> 打包 v$VERSION (id: $EXT_ID)"
"$CHROME" --pack-extension="$STAGE" --pack-extension-key="$SIGN_KEY" --no-message-box >/dev/null 2>&1 || true
if [ ! -f "$DIST/extension.crx" ]; then
  echo "CRX 打包失败。可手动执行：" >&2
  echo "  \"$CHROME\" --pack-extension=\"$STAGE\" --pack-extension-key=\"$SIGN_KEY\"" >&2
  exit 1
fi

CRX_NAME="short-video-clone-ext-${VERSION}.crx"
mv "$DIST/extension.crx" "$DIST/$CRX_NAME"
rm -f "$DIST/extension.pem"

# 同时产出一份 zip，方便 macOS/Windows 手动「加载已解压」。
ZIP_NAME="short-video-clone-ext-${VERSION}.zip"
( cd "$STAGE" && zip -qr "$DIST/$ZIP_NAME" . )
cp "$DIST/$ZIP_NAME" "$DIST/latest.zip"

# ---------- 更新清单 ----------
cat >"$DIST/updates.xml" <<EOF
<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='${EXT_ID}'>
    <updatecheck codebase='${PUBLIC_BASE_URL}/${CRX_NAME}' version='${VERSION}' />
  </app>
</gupdate>
EOF

echo "==> 本地产物："
echo "    $DIST/$CRX_NAME"
echo "    $DIST/$ZIP_NAME"
echo "    $DIST/updates.xml"

# ---------- 上传 ----------
if [ "$UPLOAD" = "1" ]; then
  SSH=(ssh -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20 "$SSH_HOST")
  SCP=(scp -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20)

  echo "==> 准备远端目录 $REMOTE_DIR"
  "${SSH[@]}" "sudo mkdir -p '$REMOTE_DIR' && sudo chown \$(id -u):\$(id -g) '$REMOTE_DIR' && chmod 755 '$REMOTE_DIR'"

  echo "==> 上传 CRX、ZIP 与 updates.xml"
  "${SCP[@]}" "$DIST/$CRX_NAME" "$DIST/$ZIP_NAME" "$DIST/latest.zip" "$DIST/updates.xml" "$SSH_HOST:$REMOTE_DIR/"
  "${SSH[@]}" "chmod 644 '$REMOTE_DIR/$CRX_NAME' '$REMOTE_DIR/$ZIP_NAME' '$REMOTE_DIR/latest.zip' '$REMOTE_DIR/updates.xml'"

  echo "==> 校验公网地址"
  curl -fsS "$PUBLIC_BASE_URL/updates.xml" >/dev/null
  echo "    $PUBLIC_BASE_URL/updates.xml"
  echo "    $PUBLIC_BASE_URL/$CRX_NAME"
  echo "    $PUBLIC_BASE_URL/latest.zip"
fi

echo
echo "完成。注意："
echo "  1. 已经通过 CRX 安装过的用户，Chrome 会在几小时内自动检查更新。"
echo "  2. 当前这种「加载已解压」安装不会自动更新，需先手动安装一次："
echo "     $DIST/$CRX_NAME"
echo "  3. macOS/Windows 可解压 dist/$ZIP_NAME 后「加载已解压」，再用 scripts/update-local.sh 拉取最新版。"
echo "  4. 首次安装后登录云同步，或到设置里填 Key（包内不包含本机 Key）。"
