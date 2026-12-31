#!/bin/sh
# Builds everything and packs it for a release:
#   ../dist/kalahari-addon-<version>.zip        for Firefox ESR 153 and the Developer Edition
#   ../dist/kalahari-stylesheet-<version>.zip   for every regular Firefox, from 162 on
#   ../dist/checksums.txt                       SHA-256 of both archives
set -e
cd "$(dirname "$0")"
sh build.sh
root=$(cd .. && pwd)
version=$(sed -n 's/.*"version": "\([^"]*\)".*/\1/p' addon/manifest.json)

mkdir -p "$root/dist"
rm -f "$root"/dist/kalahari-addon-*.zip "$root"/dist/kalahari-stylesheet-*.zip
work=$(mktemp -d)
for name in addon stylesheet; do
  folder="kalahari-$name-$version"
  mkdir -p "$work/$folder/docs"
  cp -r "$root/$name" "$root/README.md" "$root/LICENSE" "$work/$folder/"
  cp "$root/docs/flags.md" "$root/docs/manual.md" "$root/docs/release-notes.md" "$work/$folder/docs/"
  cp -r "$root/docs/images" "$work/$folder/docs/"
  (cd "$work" && find "$folder" -type f | sort | zip -q -X -@ "$root/dist/$folder.zip")
done
rm -r "$work"
cd "$root/dist"
if command -v sha256sum > /dev/null; then sha256sum kalahari-*.zip; else shasum -a 256 kalahari-*.zip; fi > checksums.txt
cat checksums.txt
