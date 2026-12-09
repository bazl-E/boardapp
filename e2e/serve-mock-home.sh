#!/bin/sh
# Like serve-mock.sh, for the home and query worker's specs (playwright.home.config.ts): its own snapshot
# folder and port 4184, so it can run next to the main e2e run on 4174. Never builds into app/build.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SNAP="$ROOT/e2e/artifacts/app-home"
mkdir -p "$SNAP"
rsync -a --delete --exclude node_modules --exclude .svelte-kit --exclude build "$ROOT/app/" "$SNAP/"
ln -sfn "$ROOT/app/node_modules" "$SNAP/node_modules"
cd "$SNAP"
VITE_MOCK=1 ./node_modules/.bin/vite build --logLevel warn
exec ./node_modules/.bin/vite preview --port 4184 --strictPort
