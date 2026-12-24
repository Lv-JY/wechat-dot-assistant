#!/bin/bash
# Build two self-contained macOS ZIPs from the same checkout. No user configuration is read.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo 'macOS is required.' >&2; exit 1; }
version="$(node -p 'require("./package.json").version')"
grep -Fxq "version='$version'" install.sh
node_version='24.24.0'
# https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
node_arm64='a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14'
node_x64='584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272'
cache="${WXD_NODE_CACHE:-$PWD/.build/node}"
release="$PWD/dist/v$version"
prefix="wechat-dot-assistant-$version"
mkdir -p "$cache" "$release" .build
work="$(mktemp -d "$PWD/.build/package.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
for cpu in arm64 x64; do
  arch=arm64
  expected="$node_arm64"
  if [[ "$cpu" == x64 ]]; then arch=x86_64; expected="$node_x64"; fi
  node_dir="node-v$node_version-darwin-$cpu"
  file="$node_dir.tar.gz"
  if [[ ! -f "$cache/$file" ]]; then
    curl --fail --silent --show-error --location --connect-timeout 20 --max-time 600 --retry 3 \
      --proto '=https' --proto-redir '=https' "https://nodejs.org/dist/v$node_version/$file" -o "$work/$file"
    [[ "$(shasum -a 256 < "$work/$file" | awk '{print $1}')" == "$expected" ]]
    mv "$work/$file" "$cache/$file"
  fi
  (cd "$cache" && printf '%s  %s\n' "$expected" "$file" | shasum -a 256 -c -)
  tar -xzf "$cache/$file" -C "$work" "$node_dir/bin/node" "$node_dir/LICENSE" "$node_dir/README.md"
  [[ "$(lipo -archs "$work/$node_dir/bin/node")" == "$arch" ]]
  root="$work/$cpu/$prefix"
  app="$root/微信待办助手.app"
  mkdir -p "$root"
  bash scripts/build.sh "$arch" "$work/build-$cpu"
  bash scripts/bundle.sh "$app" "$work/build-$cpu" "$work/$node_dir"
  [[ "$(lipo -archs "$app/Contents/MacOS/WechatDotPanel")" == "$arch" ]]
  install -m 700 install.sh "$root/Install.command"
  install -m 600 docs/start.txt "$root/README.txt"
  install -m 600 LICENSE "$root/LICENSE"
  # Avoid storing the build machine's Finder metadata or the user's home directory.
  asset="$prefix-macos-$cpu.zip"
  ditto -c -k --keepParent --norsrc --noextattr "$root" "$work/$asset"
  mv "$work/$asset" "$release/$asset"
done
cd "$release"
arm_hash="$(shasum -a 256 "$prefix-macos-arm64.zip" | awk '{print $1}')"
x64_hash="$(shasum -a 256 "$prefix-macos-x64.zip" | awk '{print $1}')"
sed -e "s/^sha_arm64=''$/sha_arm64='$arm_hash'/" -e "s/^sha_x64=''$/sha_x64='$x64_hash'/" \
  ../../install.sh > "$work/install.sh"
grep -Fq "$arm_hash" "$work/install.sh"
grep -Fq "$x64_hash" "$work/install.sh"
install -m 700 "$work/install.sh" install.sh
shasum -a 256 install.sh "$prefix-macos-arm64.zip" "$prefix-macos-x64.zip" > SHA256SUMS
shasum -a 256 -c SHA256SUMS
