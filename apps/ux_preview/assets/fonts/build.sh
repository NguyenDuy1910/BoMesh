#!/bin/sh
# Hanken Grotesk for the web: google/fonts' variable TTF, cut to Latin, Vietnamese and the interface's symbols, as WOFF2.
# Every OpenType feature is kept. Needs fonttools and brotli (pip install fonttools brotli).
set -e
src=${1:-HankenGrotesk[wght].ttf}; out=${2:-hanken-grotesk.woff2}
[ -f "$src" ] || curl -fsSL -o "$src" 'https://raw.githubusercontent.com/google/fonts/main/ofl/hankengrotesk/HankenGrotesk%5Bwght%5D.ttf'
pyftsubset "$src" --output-file="$out" --flavor=woff2 --layout-features='*' \
  --unicodes='U+0020-007E,U+00A0-017F,U+0192,U+01A0-01A1,U+01AF-01B0,U+0218-021B,U+02C6-02DD,U+0300-0304,U+0306-030C,U+0323,U+031B,U+1EA0-1EF9,U+2010-2015,U+2018-201E,U+2020-2022,U+2026,U+2030,U+2032-2033,U+2039-203A,U+2044,U+2070-2089,U+20AB-20AC,U+2116,U+2122,U+2190-2199,U+2202-2265,U+25CA,U+FEFF'
