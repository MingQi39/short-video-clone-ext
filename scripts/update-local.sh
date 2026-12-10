#!/usr/bin/env bash
# macOS/Windows 的「加载已解压」更新器：
# 从服务器下载 latest.zip，解压到固定目录。之后到 chrome://extensions 点刷新即可。
#
# 首次使用后，在 chrome://extensions 里「加载已解压的扩展程序」选择该目录。
#
# 用法：
#   ./scripts/update-local.sh
#
# 可选环境变量：
#   DEST=~/Library/Application\ Support/short-video-clone-ext
#   URL=https://ops.houmq.cn/ext/latest.zip

set -euo pipefail

URL="${URL:-https://ops.houmq.cn/ext/latest.zip}"
DEST="${DEST:-$HOME/Library/Application Support/short-video-clone-ext}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "==> 下载 $URL"
curl -fsSL "$URL" -o "$TMP/latest.zip"

echo "==> 解压到 $DEST"
rm -rf "$DEST"
mkdir -p "$DEST"
unzip -q "$TMP/latest.zip" -d "$DEST"

echo
echo "完成。打开 chrome://extensions，找到「短视频爆款工坊」并点击刷新。"
echo "如果还没加载过，选择「加载已解压的扩展程序」→ $DEST"
echo "包内已带固定 key，后续版本扩展 ID 不变，设置会保留。"
echo "如果从旧的无 key 版本切换过来，首次仍需重新登录云同步或填 Key。"
