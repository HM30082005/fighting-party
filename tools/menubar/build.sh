#!/bin/bash
# Builds "Party Fighter.app" (the menu bar app) in the project folder.
# Needs only Apple's free command line tools: xcode-select --install
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
project="$(cd "$here/../.." && pwd -P)"
app="$project/Party Fighter.app"
exe="$app/Contents/MacOS/Party Fighter"

command -v swiftc >/dev/null || { echo "swiftc not found. Run: xcode-select --install" >&2; exit 1; }

# Keep the old bash launcher once, in case it's ever needed again.
if [[ -f "$exe" ]] && head -c 2 "$exe" | grep -q '#!' && [[ ! -f "$here/legacy-launcher.sh" ]]; then
  cp "$exe" "$here/legacy-launcher.sh"
  echo "Saved the old launcher script as tools/menubar/legacy-launcher.sh"
fi

tmp="$(mktemp -d)"
swiftc -O -o "$tmp/Party Fighter" "$here/main.swift" -framework AppKit
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$tmp/Party Fighter" "$exe"
cp "$here/server.sh" "$app/Contents/Resources/server.sh"
chmod +x "$exe" "$app/Contents/Resources/server.sh"
cp "$here/Info.plist" "$app/Contents/Info.plist"
codesign --force --sign - "$app" >/dev/null 2>&1 || echo "(ad-hoc signing skipped)"
rm -rf "$tmp"
echo "Built: $app"
