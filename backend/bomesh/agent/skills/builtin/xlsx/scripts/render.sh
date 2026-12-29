#!/usr/bin/env bash
# Render an office file (xlsx, docx, pptx, odt, csv, …) or a PDF to PNG pages.
#
#   bash render.sh [-r DPI] [-f FIRST] [-l LAST] FILE
#
# Pages go to ~/work/render/<stem>/page-N.png (the folder is replaced each run);
# the PNG paths are printed, one per line. Look at them with read_resource.
# Defaults: 80 dpi, pages 1-20. Exit codes: 0 ok, 1 conversion failed, 2 bad usage.
set -euo pipefail

usage() { echo "usage: render.sh [-r DPI] [-f FIRST] [-l LAST] FILE" >&2; exit 2; }

dpi=80
first=1
last=""
while getopts "r:f:l:h" option; do
  case "$option" in
    r) dpi=$OPTARG ;;
    f) first=$OPTARG ;;
    l) last=$OPTARG ;;
    *) usage ;;
  esac
done
shift $((OPTIND - 1))
[ $# -eq 1 ] || usage
for number in "$dpi" "$first" ${last:+"$last"}; do
  [[ "$number" =~ ^[1-9][0-9]*$ ]] || usage
done

src=$1
[ -f "$src" ] || { echo "render: no such file: $src" >&2; exit 2; }
name=$(basename -- "$src")
stem=${name%.*}
out="$HOME/work/render/$stem"
rm -rf -- "$out"
mkdir -p -- "$out"

# A private LibreOffice profile that recalculates formulas on load, so the
# rendered numbers are the ones a spreadsheet application would show.
profile="$HOME/.cache/bomesh-libreoffice"
if [ ! -f "$profile/user/registrymodifications.xcu" ]; then
  mkdir -p -- "$profile/user"
  cat > "$profile/user/registrymodifications.xcu" <<'XCU'
<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="OOXMLRecalcMode" oor:op="fuse"><value>0</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="ODFRecalcMode" oor:op="fuse"><value>0</value></prop></item>
</oor:items>
XCU
fi

shopt -s nocasematch
if [[ "$name" == *.pdf ]]; then
  pdf=$src
else
  if ! soffice "-env:UserInstallation=file://$profile" --headless --convert-to pdf \
      --outdir "$out" "$src" >"$out/.soffice.log" 2>&1; then
    echo "render: LibreOffice could not convert $src:" >&2
    tail -n 5 "$out/.soffice.log" >&2
    exit 1
  fi
  pdf="$out/$stem.pdf"
fi
shopt -u nocasematch
[ -f "$pdf" ] || { echo "render: LibreOffice produced no PDF for $src" >&2; tail -n 5 "$out/.soffice.log" >&2; exit 1; }

pages=$(pdfinfo "$pdf" 2>/dev/null | awk '/^Pages:/ {print $2}')
pages=${pages:-0}
[ "$pages" -gt 0 ] || { echo "render: $pdf has no pages" >&2; exit 1; }
[ -n "$last" ] || last=$((first + 19))
[ "$last" -le "$pages" ] || last=$pages
[ "$first" -le "$last" ] || { echo "render: page $first is past the end ($pages pages)" >&2; exit 2; }

pdftoppm -r "$dpi" -png -f "$first" -l "$last" "$pdf" "$out/page"
ls -1 "$out"/page*.png
if [ "$first" -gt 1 ] || [ "$last" -lt "$pages" ]; then
  echo "(rendered pages $first-$last of $pages; use -f/-l for others)"
fi
