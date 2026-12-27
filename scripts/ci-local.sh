#!/usr/bin/env bash
# Runs the required checks of .github/workflows/ci.yml on this machine, for when GitHub Actions is not available.
# It tests a commit, not your working tree: the commit is checked out in a temporary folder with a frozen install,
# as in CI, and the folder is removed at the end. It reports only here; it never sets a status on GitHub.
#
# Usage (from anywhere):  scripts/ci-local.sh [--no-e2e] [commit]     (default: HEAD)
#   E2E_CHROME=/path/to/chrome   use that browser instead of the one Playwright installs
#   E2E_PORT=4190                port of the mock app
#   CI_LOCAL_LOG=/path/file      where the full output goes
#
# Not the same as CI: this machine's operating system, and E2E_CHROME when set. CodeQL (codeql.yml) is not run.
set -euo pipefail

fail() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }

E2E=1
if [ "${1:-}" = "--no-e2e" ]; then E2E=""; shift; fi
cd "$(dirname "$0")/.."
ROOT=$PWD
SHA=$(git rev-parse --verify --quiet "${1:-HEAD}^{commit}") || fail "no commit named ${1:-HEAD}."

# The Node version comes from ci.yml, so the two cannot drift apart.
WANT=$(git show "$SHA:.github/workflows/ci.yml" | sed -n 's/^ *node-version: *\([0-9]*\).*/\1/p' | sort -u)
HAVE=$(node -p 'process.versions.node.split(".")[0]')
[ "$WANT" = "$HAVE" ] || fail "CI uses Node $WANT, this is Node $(node -v). Put Node $WANT first in PATH."
if [ -n "$E2E" ] && [ -n "${E2E_CHROME:-}" ]; then [ -x "$E2E_CHROME" ] || fail "E2E_CHROME is not a program: $E2E_CHROME"; fi

TMP=$(mktemp -d)
LOG=${CI_LOCAL_LOG:-$(mktemp)}
: > "$LOG"
cleanup() { cd "$ROOT"; git worktree remove --force "$TMP/boardapp" >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT
git worktree add -q --detach "$TMP/boardapp" "$SHA"
cd "$TMP/boardapp"

RESULT=0
run() {
	local name=$1 from
	shift
	from=$(($(wc -l < "$LOG") + 1))
	printf '%-34s' "$name"
	if "$@" >> "$LOG" 2>&1; then echo ok; else echo FAILED; RESULT=1; tail -n "+$from" "$LOG" | tail -n 40; fi
	# The totals of vitest and Playwright.
	tail -n "+$from" "$LOG" | sed $'s/\x1b\\[[0-9;]*m//g' | grep -E '^(.* test: )? +(Tests +|[0-9]+ (passed|failed|skipped|flaky))' | sed 's/^ */    /' || true
}

echo "Commit $(git log -1 --format='%h %s')"
echo "Node $(node -v), pnpm $(pnpm -v), $(uname -sm)"
export CI=true
run "Install (frozen lockfile)" pnpm install --frozen-lockfile --prefer-offline
[ "$RESULT" = 0 ] || fail "the install failed. Full output: $LOG"
run "Typecheck" pnpm -r typecheck
run "Unit tests (shared, app, worker)" pnpm -r test
run "Production build" pnpm build
if [ -n "$E2E" ]; then
	[ -n "${E2E_CHROME:-}" ] || run "Install Chromium for Playwright" pnpm exec playwright install chromium
	run "Playwright (mock)" pnpm exec playwright test --reporter=line
else
	echo "Playwright (mock)                 not run (--no-e2e)"
fi
echo "CodeQL                            not run (only on GitHub)"
echo "Full output: $LOG"
[ "$RESULT" = 0 ] && echo "All checks passed." || fail "a check failed."
