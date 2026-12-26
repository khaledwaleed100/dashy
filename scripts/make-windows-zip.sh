#!/usr/bin/env bash
# Builds rabtix-windows.zip: node.exe + the agent + production dependencies + a double-click launcher.
# No build step is needed because Node 22 runs the TypeScript sources directly.
# SKIP_NODE=1 leaves node.exe out, SKIP_EXE=1 leaves Rabtix.exe out (for local checks on machines without the .NET SDK).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="$(realpath -m "${1:-rabtix-windows.zip}")"
V="$(node -v)"
rm -rf build && mkdir -p build/Rabtix/agent
# Rabtix.exe, the launcher with no console window. Without it the zip must not be made.
if [ -z "${SKIP_EXE:-}" ]; then
  mkdir -p build/exe
  cp agent/windows/Rabtix.cs agent/windows/Rabtix.ico agent/windows/Rabtix.csproj build/exe/
  dotnet build build/exe/Rabtix.csproj -c Release -o build/exe/out --nologo
  cp build/exe/out/Rabtix.exe build/Rabtix/
fi
cp agent/package.json agent/package-lock.json build/Rabtix/agent/
cp -r agent/src build/Rabtix/agent/src
# the release's version, so the laptop can say which one it is (the repository's package.json stays at 0.1.0)
if [[ "${DASHY_VERSION:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]]; then
  node -e 'const fs=require("fs"),f="build/Rabtix/agent/package.json",p=JSON.parse(fs.readFileSync(f));p.version=process.argv[1];fs.writeFileSync(f,JSON.stringify(p,null,2)+"\n")' "$DASHY_VERSION"
fi
(cd build/Rabtix/agent && npm ci --omit=dev --no-audit --no-fund)
cp "agent/windows/Start Rabtix.bat" "agent/windows/Diagnose.bat" build/Rabtix/
if [ -z "${SKIP_NODE:-}" ]; then
  curl -fsSL "https://nodejs.org/dist/$V/node-$V-win-x64.zip" -o build/node.zip
  unzip -jq build/node.zip '*/node.exe' -d build/Rabtix
fi
rm -f "$OUT"
(cd build && zip -qr "$OUT" Rabtix)
echo "Built $OUT ($(du -h "$OUT" | cut -f1)) with Node $V"
