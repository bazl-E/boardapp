#!/bin/sh
# Serves a mock-mode production build of the app for the e2e tests on port 4174.
# The app is copied to e2e/artifacts/app first, so the build neither overwrites app/build
# (which `wrangler dev` serves) nor picks up half-saved edits while the tests run.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SNAP="$ROOT/e2e/artifacts/app${E2E_PORT:+-$E2E_PORT}"
mkdir -p "$SNAP"
rsync -a --delete --exclude node_modules --exclude .svelte-kit --exclude build "$ROOT/app/" "$SNAP/"
ln -sfn "$ROOT/app/node_modules" "$SNAP/node_modules"
cd "$SNAP"
VITE_MOCK=1 ./node_modules/.bin/vite build --logLevel warn
exec ./node_modules/.bin/vite preview --port "${E2E_PORT:-4174}" --strictPort
