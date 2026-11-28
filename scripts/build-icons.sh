#!/usr/bin/env bash
# 拡張機能アイコンのPNGを生成します（ImageMagick 7が必要: brew install imagemagick）。
# デザインの原本は assets/icon/icon.svg（48px以上）と icon-small.svg（16px）です。
# 図形を変更したら、SVGとこのスクリプトの座標を両方更新してください。
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=public/icons
mkdir -p "$OUT"
TMP=$(mktemp -d "${TMPDIR:-/tmp}/wai-icons.XXXXXX")
trap 'rm -rf "$TMP"' EXIT

# 1024pxの原寸で描画してから縮小し、アンチエイリアスを効かせます（座標はSVGの8倍）。
magick -size 1024x1024 -define gradient:direction=SouthEast gradient:'#2970ff-#0b3fb3' "$TMP/grad.png"
magick -size 1024x1024 xc:none -fill white -draw 'roundrectangle 32,32 991,991 224,224' "$TMP/mask.png"
magick "$TMP/grad.png" "$TMP/mask.png" -compose CopyOpacity -composite \
  -fill none -stroke white -strokewidth 80 -draw 'circle 440,440 688,440' \
  -strokewidth 120 -draw 'stroke-linecap round line 664,664 816,816' \
  -strokewidth 44 -draw 'stroke-linecap round line 320,400 560,400' \
  -draw 'stroke-linecap round stroke-linejoin round polyline 380,576 440,488 500,576' \
  -draw 'stroke-linecap round line 440,400 440,488' \
  -stroke none -fill white -draw 'circle 440,316 484,316' \
  "$TMP/large.png"

# 16px用は線を太くした簡略版（座標はSVGの64倍）。
magick -size 1024x1024 xc:none -fill '#155eef' -draw 'roundrectangle 0,0 1023,1023 224,224' \
  -fill none -stroke white -strokewidth 102 -draw 'circle 432,432 704,432' \
  -strokewidth 141 -draw 'stroke-linecap round line 640,640 864,864' \
  -strokewidth 77 -draw 'stroke-linecap round line 294,403 570,403' \
  -draw 'stroke-linecap round line 432,403 432,550' \
  -stroke none -fill white -draw 'circle 432,282 493,282' \
  "$TMP/small.png"

for size in 32 48 128; do
  magick "$TMP/large.png" -filter Lanczos -resize "${size}x${size}" -strip -depth 8 "$OUT/icon-$size.png"
done
magick "$TMP/small.png" -filter Lanczos -resize 16x16 -strip -depth 8 "$OUT/icon-16.png"
magick "$TMP/large.png" -filter Lanczos -resize 512x512 -strip -depth 8 assets/icon/icon-512.png
echo "生成しました: $OUT/icon-{16,32,48,128}.png, assets/icon/icon-512.png"
