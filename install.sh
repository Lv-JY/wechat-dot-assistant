#!/bin/bash
# The release copy has the two exact archive checksums baked in by scripts/package.sh.
# This script never requests sudo or changes macOS security settings.
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
version='1.2.1'
sha_arm64=''
sha_x64=''
repo='Lv-JY/wechat-dot-assistant'
base="https://github.com/$repo/releases/download/v$version"
name="拾事.app"
identifier="org.wechatdot.local.panel"
launch=yes
source_app=''
archive=''
stage=''
download=''
die() { printf '%s\n' "$*" >&2; exit 1; }
fetch() {
  # The destination is always inside our own mktemp directory. Keep any
  # received bytes for retries in this invocation, including a changed CDN URL.
  local primary="$1" dest="$2" alternate="${3:-}" url attempt result display='--silent'
  local high_water=0 stalled=0 bytes=0 limit=12
  if [[ -f "$dest" ]]; then high_water="$(/usr/bin/wc -c < "$dest")" || return 23; fi
  if [[ -t 2 ]]; then display='--progress-bar'; fi
  for ((attempt=1; attempt<=limit; attempt++)); do
    url="$primary"
    if [[ -n "$alternate" && $((attempt % 2)) -eq 0 ]]; then url="$alternate"; fi
    if curl --proto '=https' --proto-redir '=https' --tlsv1.2 --connect-timeout 25 \
      --max-time 5400 --speed-limit 256 --speed-time 180 --continue-at - \
      --fail --show-error --location "$display" --header 'Accept: application/octet-stream' \
      "$url" --output "$dest"; then
      return 0
    else
      result=$?
    fi
    # A server that refuses byte ranges requires a fresh file. Never truncate
    # a user-provided --archive or move a partial download to Applications.
    case "$result" in
      33|36) : > "$dest" ;;
      5|6|7|16|18|22|28|35|52|55|56|92) ;;
      *) return "$result" ;;
    esac
    # A slow link may drop repeatedly despite delivering more of the ZIP.
    # Count only new bytes past the previous maximum, even after a range reset.
    bytes=0
    if [[ -f "$dest" ]]; then bytes="$(/usr/bin/wc -c < "$dest")" || return 23; fi
    if (( bytes > high_water )); then
      high_water=$bytes
      stalled=0
    else
      stalled=$((stalled+1))
    fi
    if (( stalled >= 5 || attempt == limit )); then break; fi
    printf '下载中断，正在重试 / Retrying download (%s/%s, %s bytes)\n' \
      "$((attempt+1))" "$limit" "$((bytes+0))" >&2
    sleep "$((stalled+1))"
  done
  return "$result"
}
read_field() { plutil -extract "$2" raw -o - "$1/Contents/Info.plist" 2>/dev/null; }
cleanup() {
  if [[ -n "$stage" && -d "$stage" ]]; then
    if [[ -d "$stage/old.app" ]]; then
      if [[ ! -e "$previous" && ! -L "$previous" ]]; then
        mv "$stage/old.app" "$previous" || true
      fi
      if [[ -d "$stage/old.app" ]]; then
        echo "Previous app retained at $stage/old.app" >&2
      fi
    fi
    if [[ ! -e "$stage/old.app" ]]; then rm -rf -- "$stage"; fi
  fi
  if [[ -n "$download" && -d "$download" ]]; then rm -rf -- "$download"; fi
}
check_app() {
  local app="$1"
  [[ -d "$app" && ! -L "$app" && "$(read_field "$app" CFBundleIdentifier)" == "$identifier" ]] ||
    die '无法识别此应用。Unexpected app identifier.'
  [[ "$(read_field "$app" CFBundleShortVersionString)" == "$version" ]] ||
    die '安装包版本不一致。Version mismatch.'
  [[ "$(read_field "$app" CFBundleDisplayName).app" == "$name" ]] ||
    die '应用名称不一致。Unexpected app name.'
  [[ "$(read_field "$app" WeChatDotArchitecture)" == "$arch" ]] ||
    die '请下载适合这台 Mac 的版本。Wrong CPU architecture.'
  [[ -x "$app/Contents/MacOS/WechatDotPanel" && -x "$app/Contents/Resources/service/wxd" ]] ||
    die '安装包不完整。Incomplete app.'
  codesign --verify --deep --strict "$app" || die '应用签名校验失败。App verification failed.'
}
get_archive() {
  download="$(mktemp -d "${TMPDIR:-/tmp}/wxd-download.XXXXXXXX")"
  local file="wechat-dot-assistant-$version-macos-$cpu.zip"
  local asset='' alternate=''
  # Public release metadata. The packager supplies its own SHA for
  # freshly built local archives. New releases never inherit these pins.
  if [[ -z "$expected" ]]; then
    case "$version/$cpu" in
      1.2.1/arm64)
        asset=969917760
        expected='94508cb1a2274e524b7c569cd6ac6a3b3429841d98d9e37867b5591cc249d79c' ;;
      1.2.1/x64)
        asset=969917758
        expected='45b8098e40f0c9262a2c306bdddaa0cb38fe82273f97b6b46ff8098d083757df' ;;
      1.2.0/arm64)
        asset=969627231
        expected='5f4978b3cf9a984b1a274bea5c5d6ed153c6670bf8b587e23cfd6db89c9850db' ;;
      1.2.0/x64)
        asset=969627224
        expected='81b9ec90738caee5520e383dec411772f6eb945769df6970d3cef0249af651bc' ;;
      1.1.0/arm64)
        asset=934104995
        expected='8f491ba1c63580ff8497c3db70fe3f28349b0d79e37e1328fd24c7b26bb266fb' ;;
      1.1.0/x64)
        asset=934105003
        expected='d2fd847aceb44a1cbd5845ab92e2cdeeb11ef20b5e9b0a5a6d2920902ed1ceac' ;;
    esac
  fi
  if [[ -n "$asset" ]]; then alternate="https://api.github.com/repos/$repo/releases/assets/$asset"; fi
  if [[ -z "$expected" ]]; then
    fetch "$base/SHA256SUMS" "$download/SHA256SUMS"
    expected="$(awk -v file="$file" '$2==file{print $1}' "$download/SHA256SUMS")"
  fi
  [[ "$expected" =~ ^[a-f0-9]{64}$ ]] || die '缺少校验信息。Missing checksum.'
  if [[ -z "$archive" ]]; then
    archive="$download/$file"
    printf '下载中 / Downloading %s\n' "$file"
    fetch "$base/$file" "$archive" "$alternate"
  fi
  [[ -f "$archive" && ! -L "$archive" ]] || die '没有找到安装包。Archive not found.'
  local actual
  actual="$(shasum -a 256 < "$archive" | awk '{print $1}')"
  [[ "$actual" == "$expected" ]] || die '校验失败，已取消安装。SHA-256 mismatch.'
  ditto -x -k "$archive" "$download/unpacked"
  source_app="$download/unpacked/wechat-dot-assistant-$version/$name"
}
main() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --no-open) launch=no ;;
      --archive) archive="${2:?expected a release ZIP}"; shift ;;
      --bundle) source_app="${2:?expected a built app}"; shift ;;
      -h|--help) echo 'Usage: bash install.sh [--no-open] [--archive ZIP | --bundle APP]'; return ;;
      *) die "Unknown option: $1" ;;
    esac
    shift
  done
  if [[ "${0##*/}" == Install.command ]]; then
    source_app="$(cd "$(dirname "$0")" && pwd)/$name"
  fi
  [[ -z "$archive" || -z "$source_app" ]] || die 'Choose one installation source.'
  [[ "$(uname -s)" == Darwin ]] || die '需要 macOS。This installer requires macOS.'
  [[ $EUID -ne 0 && "${HOME:-}" == /* && "$HOME" != / && -d "$HOME" ]] ||
    die '请以普通用户身份安装。Run as your normal user, without sudo.'
  [[ -z "${WECHAT_DOT_HOME:-}" ]] || die 'Unset WECHAT_DOT_HOME before installation.'
  local os major minor
  os="$(sw_vers -productVersion)"
  major="${os%%.*}"
  minor="${os#*.}"
  minor="${minor%%.*}"
  (( major > 13 || (major == 13 && minor >= 5) )) || die '需要 macOS 13.5 或更新版本。Requires macOS 13.5 or later.'
  arch="$(uname -m)"
  if [[ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" == 1 ]]; then arch=arm64; fi
  case "$arch" in
    arm64) cpu=arm64; expected="$sha_arm64" ;;
    x86_64) cpu=x64; expected="$sha_x64" ;;
    *) die 'Unsupported Mac architecture.' ;;
  esac
  dest="$HOME/Applications/$name"
  if [[ -L "$dest" || ( -e "$dest" && "$(read_field "$dest" CFBundleIdentifier)" != "$identifier" ) ]]; then
    die '同名应用已存在，未覆盖。Another app already uses this filename.'
  fi
  # Only migrate our own legacy bundle at its default path. Never follow an
  # alias or touch a second copy if Shishi is already installed.
  local legacy="$HOME/Applications/微信待办助手.app"
  previous="$dest"
  if [[ ! -e "$dest" && -d "$legacy" && ! -L "$legacy" &&
    "$(read_field "$legacy" CFBundleIdentifier)" == "$identifier" &&
    "$(read_field "$legacy" CFBundleExecutable)" == WechatDotPanel &&
    -x "$legacy/Contents/MacOS/WechatDotPanel" &&
    -x "$legacy/Contents/Resources/service/wxd" ]]; then
    previous="$legacy"
  fi
  trap cleanup EXIT
  trap 'exit 130' INT TERM HUP
  if [[ -z "$source_app" ]]; then get_archive; fi
  check_app "$source_app"
  mkdir -p "$HOME/Applications"
  stage="$(mktemp -d "$HOME/Applications/.wechat-dot.XXXXXXXX")"
  ditto "$source_app" "$stage/$name"
  check_app "$stage/$name"
  if [[ -e "$previous" ]]; then mv "$previous" "$stage/old.app"; fi
  mv "$stage/$name" "$dest"
  if [[ -d "$stage/old.app" ]]; then rm -rf -- "$stage/old.app"; fi
  echo "拾事 Shishi 已安装 / Installed v$version ($cpu) → ~/Applications/$name"
  echo '请在面板启动服务。升级后请重启服务。Start or restart the service in the panel.'
  if [[ "$launch" == yes ]]; then open "$dest"; fi
}
main "$@"
