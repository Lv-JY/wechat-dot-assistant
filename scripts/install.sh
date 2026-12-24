#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
if [[ "$(uname -s)" != Darwin ]]; then echo "This app requires macOS."; exit 1; fi
if [[ -n "${WECHAT_DOT_HOME:-}" ]]; then echo "Install the app from an unmodified macOS home environment.";exit 1;fi
node_path="$(node -p 'process.execPath')"
node -e "const [a,b]=process.versions.node.split('.').map(Number);if(a<24||(a===24&&b<15))process.exit(1)" || { echo 'Node.js 24.15+ required.'; exit 1; }
bash scripts/build.sh
dest="$HOME/Applications/微信待办助手.app"
identifier="org.wechatdot.local.panel"
mkdir -p "$HOME/Applications"
if [[ -e "$dest" || -L "$dest" ]]; then
  if [[ -L "$dest" || "$(plutil -extract CFBundleIdentifier raw -o - "$dest/Contents/Info.plist" 2>/dev/null)" != "$identifier" ]];then
    echo "Another app already uses this filename. Nothing was replaced."
    exit 1
  fi
fi
stage="$(mktemp -d "$HOME/Applications/.wechat-dot.XXXXXXXX")"
trap 'if [[ -d "$stage" && ! -d "$stage/old.app" ]]; then rm -rf "$stage";fi' EXIT
app="$stage/微信待办助手.app"
svc="$app/Contents/Resources/service"
mkdir -p "$app/Contents/MacOS" "$svc"/{src,scripts,.build,docs}
install -m 700 .build/WechatDotPanel "$app/Contents/MacOS/WechatDotPanel"
install -m 600 .build/Panel.icns "$app/Contents/Resources/Panel.icns"
install -m 700 .build/wechat-ax .build/local-qr .build/codex-projects "$svc/.build/"
install -m 600 src/*.mjs "$svc/src/"
install -m 600 scripts/*.mjs "$svc/scripts/"
install -m 600 docs/dot-instructions.txt docs/dot-sync.txt docs/dot-chat.txt docs/mac.txt "$svc/docs/"
install -m 600 package.json "$svc/"
plist="$app/Contents/Info.plist"
plutil -create xml1 "$plist"
plutil -insert CFBundleIdentifier -string "$identifier" "$plist"
plutil -insert CFBundleName -string '微信待办助手' "$plist"
plutil -insert CFBundleDisplayName -string '微信待办助手' "$plist"
plutil -insert CFBundleExecutable -string WechatDotPanel "$plist"
plutil -insert CFBundleIconFile -string Panel "$plist"
plutil -insert CFBundleShortVersionString -string "$(node -p 'require("./package.json").version')" "$plist"
plutil -insert CFBundleVersion -string '1' "$plist"
plutil -insert CFBundlePackageType -string APPL "$plist"
plutil -insert LSMinimumSystemVersion -string '13.0' "$plist"
plutil -insert LocalNodePath -string "$node_path" "$plist"
plutil -insert NSAccessibilityUsageDescription -string '只读微信会话列表的可见预览。可单独启用本人按需查询 Codex 侧栏的活跃项目名。' "$plist"
plutil -lint "$plist" >/dev/null
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
if [[ -e "$dest" ]];then mv "$dest" "$stage/old.app"; fi
if ! mv "$app" "$dest";then
  if [[ -e "$stage/old.app" ]];then mv "$stage/old.app" "$dest";fi
  exit 1
fi
if [[ -d "$stage/old.app" ]]; then rm -rf "$stage/old.app";fi
echo "应用已安装到 ~/Applications/微信待办助手.app。请从面板启动或重启服务。"
