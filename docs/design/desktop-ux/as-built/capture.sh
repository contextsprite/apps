#!/bin/sh
# Draws and checks every screen of desktop/ui with the invented content of host.js.
#   sh docs/design/desktop-ux/as-built/capture.sh <report folder>
# Pictures go beside this file as <state>-<theme>-<width>.png, reports to the folder given.
cd "$(dirname "$0")/../../../.." || exit 1
UX=docs/design/desktop-ux
OUT=${1:?report folder}
mkdir -p "$OUT"

if [ "$2" = one ]; then
  state=$3 theme=$4 size=$5
  name=$(echo "$state" | tr + -)-$theme-${size%x*}
  page=desktop/ui/index.html
  [ "$state" = capture ] && page=desktop/ui/capture.html
  node $UX/align-check.mjs --init-script $UX/as-built/host.js --theme "$theme" --size "$size" --json \
    --screenshot "$UX/as-built/$name.png" "$page#$state" > "$OUT/$name.json" 2> "$OUT/$name.err"
  exit 0
fi

for theme in light dark; do
  echo capture $theme 520x230
  [ $theme = light ] && for state in dashboard chat notes memory workflows machine sources settings; do
    echo $state+grid light 1280x800
  done
  # 1024x640 is what a 1280x800 window shows at the app's own scale of 1.25.
  for size in 1280x800 1024x640 900x600; do
    for state in dashboard page chat chat-ask notes memory memory-edit workflows machine sources settings \
      join claim ask empty-dashboard empty-chat empty-notes empty-memory empty-sources empty-workflows; do
      echo $state $theme $size
    done
  done
done | xargs -P 8 -L 1 sh "$UX/as-built/capture.sh" "$OUT" one
