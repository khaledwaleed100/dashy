#!/usr/bin/env bash
# Builds dashy-windows.zip: node.exe + the agent + production dependencies + a double-click launcher.
# No build step is needed because Node 22 runs the TypeScript sources directly.
# SKIP_NODE=1 leaves node.exe out (for local checks on non-Windows machines).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="$(realpath -m "${1:-dashy-windows.zip}")"
V="$(node -v)"
rm -rf build && mkdir -p build/Dashy/agent
cp agent/package.json agent/package-lock.json build/Dashy/agent/
cp -r agent/src build/Dashy/agent/src
(cd build/Dashy/agent && npm ci --omit=dev --no-audit --no-fund)
cp "agent/windows/Start Dashy.bat" "agent/windows/Diagnose.bat" build/Dashy/
if [ -z "${SKIP_NODE:-}" ]; then
  curl -fsSL "https://nodejs.org/dist/$V/node-$V-win-x64.zip" -o build/node.zip
  unzip -jq build/node.zip '*/node.exe' -d build/Dashy
fi
rm -f "$OUT"
(cd build && zip -qr "$OUT" Dashy)
echo "Built $OUT ($(du -h "$OUT" | cut -f1)) with Node $V"
