#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p .build
swiftc -O native/Reader.swift -o .build/wechat-ax
swiftc -O native/ProjectStatus.swift -o .build/codex-projects

swiftc -O native/QR.swift -o .build/local-qr
swiftc -parse-as-library -O native/Panel.swift -o .build/WechatDotPanel
mkdir -p .build/Panel.iconset
swift native/Icon.swift .build/Panel.iconset
iconutil -c icns .build/Panel.iconset -o .build/Panel.icns
