#!/bin/bash
# Internal builder. Both source installs and release archives use the same app layout.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
app="${1:?expected an empty app destination}"
out="${2:?expected a build directory}"
runtime="${3:-}"
if [[ -e "$app" || -L "$app" ]]; then echo "Destination must be new." >&2; exit 1; fi
svc="$app/Contents/Resources/service"
mkdir -p "$app/Contents/MacOS" "$svc"/{src,scripts/qqmail,.build,docs}
install -m 700 "$out/WechatDotPanel" "$app/Contents/MacOS/WechatDotPanel"
install -m 600 "$out/Panel.icns" "$app/Contents/Resources/Panel.icns"
install -m 700 "$out"/{wechat-ax,local-qr,codex-projects,dot-activity} "$svc/.build/"
install -m 600 src/{activity,channel,commands,conversation,events,full-text,home,ilink,mail,main,mcp,network,notices,observer,personal-text,privacy,project-intent,project-progress,project-replies,projects,relay,schedule,service,store,tunnel}.mjs "$svc/src/"
install -m 600 scripts/{chat,configure,control,dot-sync,dot-watch,pair,projects,qqmail,scope,soak,status}.mjs "$svc/scripts/"
install -m 600 scripts/qqmail/{bridge,codex,extract,monitor,scan,time}.mjs "$svc/scripts/qqmail/"
install -m 700 scripts/wxd "$svc/wxd"
install -m 600 docs/{dot-instructions,dot-sync,dot-all,dot-full,dot-chat,mac}.txt "$svc/docs/"
install -m 600 docs/qqmail.md "$svc/docs/"
install -m 600 package.json LICENSE SECURITY.md "$svc/"
plist="$app/Contents/Info.plist"
plutil -create xml1 "$plist"
field() { plutil -insert "$1" -string "$2" "$plist"; }
field CFBundleIdentifier org.wechatdot.local.panel
field CFBundleName 微信待办助手
field CFBundleDisplayName 微信待办助手
field CFBundleExecutable WechatDotPanel
field CFBundleIconFile Panel
field CFBundleShortVersionString "$(node -p 'require("./package.json").version')"
field CFBundleVersion 8
field CFBundlePackageType APPL
field LSMinimumSystemVersion 13.5
field WeChatDotArchitecture "$(lipo -archs "$out/WechatDotPanel")"
field NSAccessibilityUsageDescription '只读微信会话预览和可选的 ChatGPT 界面。请只选所需的 App。ClawBot 私聊无需此权限。'
if [[ -n "$runtime" ]]; then
  mkdir -p "$app/Contents/Helpers" "$app/Contents/Resources/Node"
  install -m 700 "$runtime/bin/node" "$app/Contents/Helpers/node"
  install -m 600 "$runtime"/{LICENSE,README.md} "$app/Contents/Resources/Node/"
  plutil -insert BundledNode -bool YES "$plist"
  codesign --verify --strict "$app/Contents/Helpers/node" || codesign --sign - --force "$app/Contents/Helpers/node"
else
  field LocalNodePath "$(node -p 'process.execPath')"
fi
plutil -lint "$plist" >/dev/null
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
