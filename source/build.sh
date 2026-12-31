#!/bin/sh
# Builds everything from this folder in one step, so that all versions have the same state:
#   ../addon/kalahari.xpi, user.js               the add-on, for Firefox ESR 153 and for the Developer
#   ../addon/prepare-profile.py                  Edition from 162 on, with a tool that prepares the
#                                                copy of an existing profile
#   ../stylesheet/userChrome.css, icons, user.js the look alone, for every regular Firefox from 162 on
set -e
cd "$(dirname "$0")"
out=$(cd .. && pwd)
mkdir -p "$out/addon" "$out/stylesheet"

cat style.css flat.css > "$out/stylesheet/userChrome.css"
cp settings/stylesheet.js "$out/stylesheet/user.js"
mkdir -p "$out/stylesheet/icons"
for icon in $(sed -n 's|.*url("icons/\(.*\)").*|\1|p' style.css); do cp "script/icons/$icon" "$out/stylesheet/icons/"; done
cp settings/addon.js "$out/addon/user.js"
cp prepare-profile.py "$out/addon/"

work=$(mktemp -d)
cp addon/manifest.json addon/schema.json addon/startup.js "$work/"
cp -r script "$work/chrome"
cp style.css flat.css addon/esr.css "$work/chrome/"
rm -f "$out/addon/kalahari.xpi"
(cd "$work" && find . -type f | sort | zip -q -X -@ "$out/addon/kalahari.xpi")
rm -r "$work"
