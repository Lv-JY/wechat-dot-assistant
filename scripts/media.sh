#!/bin/bash
# Reproduce the public media using only compiled-in sample data.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v ffmpeg >/dev/null
mkdir -p .build/media docs/media
swiftc -D DOCS_CAPTURE -parse-as-library native/Access.swift native/PermissionGuide.swift native/Panel.swift scripts/media/Capture.swift -o .build/media/capture
.build/media/capture docs/media
swiftc -parse-as-library scripts/media/Story.swift -o .build/media/story
.build/media/story docs/media share
for lang in zh en; do
  .build/media/story ".build/media/$lang" "$lang"
  ffmpeg -hide_banner -loglevel error -y -framerate 10 -i ".build/media/$lang/%03d.png" \
    -filter_complex 'split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle' \
    -frames:v 216 -loop 0 "docs/media/demo-$lang.gif"
done
