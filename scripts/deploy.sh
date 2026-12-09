#!/usr/bin/env bash
# Production deploy for boardapp (Cloudflare Worker + Static Assets + D1 + Durable Object).
# Runbook: replica/deploy.md. Stops at the first failure. Never prints secret values: it only reads
# secret NAMES from `wrangler secret list`.
#
# Usage (from anywhere):  scripts/deploy.sh
set -euo pipefail

cd "$(dirname "$0")/.."
ENV=production
WRANGLER=(npx --no-install wrangler)

step() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }

step "1/8 Config placeholders"
if grep -q 'REPLACE-WITH-PRODUCTION-D1-ID' wrangler.jsonc; then
	fail "env.production D1 database_id is still the placeholder. Run 'npx wrangler d1 create boardapp' and paste the id (replica/deploy.md, step 2)."
fi
if grep -q 'REPLACE-SUBDOMAIN' wrangler.jsonc; then
	fail "env.production APP_URL still has REPLACE-SUBDOMAIN. Put your workers.dev URL in wrangler.jsonc (replica/deploy.md, step 2)."
fi
APP_URL=$(grep -o '"APP_URL": "https://[^"]*"' wrangler.jsonc | head -1 | sed 's/.*"\(https:[^"]*\)"/\1/')
[ -n "$APP_URL" ] || fail "no https APP_URL found in env.production of wrangler.jsonc."
if node -e '
	const t = require("fs").readFileSync("wrangler.jsonc", "utf8");
	const prod = t.slice(t.indexOf("\"production\""));
	process.exit(/"DEV_MODE"\s*:/.test(prod) ? 0 : 1);'; then
	fail "DEV_MODE appears in env.production. Remove it: production must never run in dev mode."
fi
echo "APP_URL: $APP_URL"

step "2/8 Cloudflare sign-in"
WHO=$("${WRANGLER[@]}" whoami 2>&1) || fail "'wrangler whoami' failed. Run 'npx wrangler login' first."
if grep -qi 'not authenticated\|not logged in' <<<"$WHO"; then
	fail "not signed in to Cloudflare. Run 'npx wrangler login' first."
fi
echo "signed in to Cloudflare"

step "3/8 Secrets present (names only)"
SECRETS=$("${WRANGLER[@]}" secret list --env "$ENV" --format json 2>&1) || fail "'wrangler secret list --env $ENV' failed. Set the secrets first (replica/deploy.md, step 4)."
MISSING=()
for name in GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET SESSION_KEY WEBHOOK_SECRET VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT; do
	grep -q "\"$name\"" <<<"$SECRETS" || MISSING+=("$name")
done
[ ${#MISSING[@]} -eq 0 ] || fail "missing secrets: ${MISSING[*]} (replica/deploy.md, step 4)."
grep -q '"DEV_MODE"' <<<"$SECRETS" && fail "DEV_MODE is set as a production secret. Remove it: npx wrangler secret delete DEV_MODE --env $ENV"
echo "all 7 secrets are set; DEV_MODE is not"

step "4/8 Typecheck"
pnpm -r typecheck

step "5/8 Unit tests"
pnpm -r test

step "6/8 Production build"
pnpm build
[ -f app/build/index.html ] || fail "app/build/index.html is missing after the build."
[ -f app/build/_headers ] || fail "app/build/_headers is missing: static pages would ship without security headers."
grep -qi 'http-equiv="content-security-policy"' app/build/index.html || fail "app/build/index.html has no CSP meta tag (svelte.config.js kit.csp)."
DRY=$(mktemp -d)
"${WRANGLER[@]}" deploy --dry-run --env "$ENV" --outdir "$DRY" >/dev/null
rm -rf "$DRY"

step "7/8 Remote D1 migrations (production database)"
"${WRANGLER[@]}" d1 migrations apply boardapp --remote --env "$ENV"

step "8/8 Deploy"
"${WRANGLER[@]}" deploy --env "$ENV"

step "Health check: $APP_URL/api/health"
ok=""
for i in 1 2 3 4 5 6; do
	BODY=$(curl -fsS --max-time 10 "$APP_URL/api/health" 2>/dev/null) && { ok=1; break; }
	sleep 5
done
[ -n "$ok" ] || fail "$APP_URL/api/health did not answer. Check 'npx wrangler tail --env $ENV'; roll back with 'npx wrangler rollback --env $ENV'."
echo "$BODY"
grep -q '"ok":true' <<<"$BODY" || fail "health did not return ok:true."
grep -q '"dev":true' <<<"$BODY" && fail "health reports dev:true in production. Roll back: npx wrangler rollback --env $ENV"
HDRS=$(curl -fsSI --max-time 10 "$APP_URL/")
grep -qi '^x-frame-options: DENY' <<<"$HDRS" || fail "the home page has no X-Frame-Options header (_headers not applied)."

printf '\nDeployed: %s\n' "$APP_URL"
