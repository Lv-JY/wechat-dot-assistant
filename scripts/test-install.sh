#!/bin/bash
# Exercise an extracted release in a throwaway home. No app, listener or connection is started.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
version="$(node -p 'require("./package.json").version')"
prefix="wechat-dot-assistant-$version"
release="${1:-$PWD/dist/v$version}"
release="$(cd "$release" && pwd)"
(cd "$release" && shasum -a 256 -c SHA256SUMS)
work="$(mktemp -d "${TMPDIR:-/tmp}/wxd-smoke.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
unset WECHAT_DOT_HOME
export HOME="$work/test home"
mkdir -p "$HOME"
cpu=x64
if [[ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" == 1 ]]; then cpu=arm64; fi
app="$HOME/Applications/拾事.app"
legacy="$HOME/Applications/微信待办助手.app"
data="$HOME/Library/Application Support/WeChatDot"
archive="$release/$prefix-macos-$cpu.zip"
for kind in arm64 x64; do
  ditto -x -k "$release/$prefix-macos-$kind.zip" "$work/$kind"
  dir="$work/$kind/$prefix"
  bundle="$dir/拾事.app"
  codesign --verify --deep --strict "$bundle"
  test -x "$dir/Install.command"
  test -r "$bundle/Contents/Resources/Node/LICENSE"
  service="$bundle/Contents/Resources/service"
  test -s "$service/src/mail.mjs"
  test -s "$service/docs/qqmail.md"
  test -s "$service/scripts/qqmail.mjs"
  for module in bridge codex extract monitor scan time; do
    test -s "$service/scripts/qqmail/$module.mjs"
  done
  test ! -e "$bundle/Contents/Resources/service/.build/diagnostics"
  test "$(plutil -extract CFBundleShortVersionString raw -o - "$bundle/Contents/Info.plist")" = "$version"
  test "$(plutil -extract CFBundleDisplayName raw -o - "$bundle/Contents/Info.plist")" = 拾事
  test "$(plutil -extract CFBundleName raw -o - "$bundle/Contents/Info.plist")" = 拾事
  test "$(plutil -extract CFBundleIdentifier raw -o - "$bundle/Contents/Info.plist")" = org.wechatdot.local.panel
  arch=arm64
  [[ "$kind" == x64 ]] && arch=x86_64
  for f in "$bundle/Contents/MacOS/WechatDotPanel" "$bundle/Contents/Helpers/node" \
    "$bundle/Contents/Resources/service/.build"/{wechat-ax,codex-projects,local-qr,dot-activity}; do
    [[ "$(lipo -archs "$f")" == "$arch" ]]
  done
  test -z "$(find "$dir" \( -name '*.sqlite*' -o -name '*.enc' -o -name '*.key' -o -name 'status.json' -o -name '.env*' \) -print)"
done
printf 'invalid archive' > "$work/corrupt.zip"
if bash "$release/install.sh" --archive "$work/corrupt.zip" --no-open; then exit 1; fi
test ! -e "$app"
mkdir -p "$HOME/Applications" "$work/unrelated"
ln -s "$work/unrelated" "$app"
if bash "$release/install.sh" --archive "$archive" --no-open; then exit 1; fi
test -L "$app" && unlink "$app"
mkdir -p "$legacy"
touch "$legacy/unrelated"
bash "$release/install.sh" --archive "$archive" --no-open
test -f "$legacy/unrelated"
mv "$legacy" "$work/unrelated.app"
test ! -e "$data"
cli="$app/Contents/Resources/service/wxd"
"$cli" qqmail --help | grep -- '--deliver' >/dev/null
"$cli" qqmail --help | grep -- '--enable' >/dev/null
"$cli" qqmail --help | grep -- '--disable' >/dev/null
if "$cli" qqmail --send 2>/dev/null; then exit 1; fi
test ! -e "$data"
test "$("$app/Contents/Helpers/node" -p 'process.versions.node')" = 24.24.0
"$cli" chat status
"$cli" projects status
"$cli" dot-sync status
"$cli" dot-watch status
"$cli" scope counts-only
test -f "$data/device.key" && test ! -e "$data/run/service.pid"
cp "$data/device.key" "$work/before"
cp "$data/config.enc" "$work/config-before"
mv "$app" "$legacy"
"$work/$cpu/$prefix/Install.command" --no-open
test ! -e "$legacy"
test -d "$app"
cmp "$data/device.key" "$work/before"
cmp "$data/config.enc" "$work/config-before"
ln -s "$app" "$legacy"
"$work/$cpu/$prefix/Install.command" --no-open
test -L "$legacy"
cmp "$data/device.key" "$work/before"
cmp "$data/config.enc" "$work/config-before"
codesign --verify --deep --strict "$app"
echo "Verified both bundles, $cpu install, rename, upgrade, isolation and rejection paths."
