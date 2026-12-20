#!/bin/sh
# macOS / Linux launcher for the Motion Training Lab (double-click in Finder on macOS).
cd "$(dirname "$0")/.." || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found. Install Node.js 22.12 or newer from https://nodejs.org/en/download and run this again."
  exit 1
fi
exec node training-lab/launch.mjs
