#!/bin/bash
# Install a source checkout using the existing Node executable.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo 'This app requires macOS.' >&2; exit 1; }
node -e "const [a,b]=process.versions.node.split('.').map(Number);if(a<24||(a===24&&b<15))process.exit(1)" ||
  { echo 'Node.js 24.15+ required.' >&2; exit 1; }
arch="$(uname -m)"
if [[ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" == 1 ]]; then arch=arm64; fi
bash scripts/build.sh "$arch"
dir="$(mktemp -d "$PWD/.build/install.XXXXXXXX")"
trap 'rm -rf -- "$dir"' EXIT
bash scripts/bundle.sh "$dir/微信待办助手.app" .build
bash install.sh --bundle "$dir/微信待办助手.app" --no-open
