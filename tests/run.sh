#!/bin/sh
# Тесты логики на встроенном в macOS JavaScript, node не нужен.
cd "$(dirname "$0")/.." && T=$(mktemp -d) && trap 'rm -rf "$T"' EXIT
get(){ curl -sfS -m 25 "https://router.project-osrm.org/route/v1/driving/$1?overview=full&geometries=geojson" -o "$T/$2.json"; }
A=24.7536,59.437; B=26.7251,58.378; P=24.4971,58.3859
get "$A;$B" a && get "$B;$A" b && get "$A;$P" c || exit 1
{ echo 'var module={exports:{}};'; cat core.js; echo 'var C=module.exports;'; cat tests/core.test.js
  printf 'var D='; cat cameras.json; echo ';'
  printf "var DR="; cat tests/drives.json; echo ";"
  for x in a b c; do printf 'var %s=' $x; cat "$T/$x.json"; echo ';'; done
  echo 'runTests(C,D,[["Таллинн-Тарту",a],["Тарту-Таллинн",b],["Таллинн-Пярну",c]],DR);'; } > "$T/t.js"
osascript -l JavaScript "$T/t.js" | tee "$T/out"; grep -q 'ВСЁ ПРОШЛО' "$T/out"
