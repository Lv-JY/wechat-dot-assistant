#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
arch="${1:-$(uname -m)}"
out="${2:-.build}"
case "$arch" in arm64|x86_64) ;; *) echo "Unsupported CPU: $arch" >&2; exit 1 ;; esac
mkdir -p "$out/Panel.iconset"
compile() {
  swiftc -target "$arch-apple-macosx13.0" -O "$@"
}
compile -parse-as-library native/Access.swift native/Reader.swift -o "$out/wechat-ax"
compile -parse-as-library native/Access.swift native/ProjectStatus.swift -o "$out/codex-projects"
compile -parse-as-library native/Access.swift native/DotActivity.swift -o "$out/dot-activity"
compile native/QR.swift -o "$out/local-qr"
compile -parse-as-library native/Access.swift native/PermissionGuide.swift native/Panel.swift -o "$out/WechatDotPanel"
swift native/Icon.swift "$out/Panel.iconset"
iconutil -c icns "$out/Panel.iconset" -o "$out/Panel.icns"
