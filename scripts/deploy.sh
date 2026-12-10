#!/usr/bin/env bash
# Production deploy for boardapp (Cloudflare Worker + Static Assets + D1 + Durable Object).
# Guide: site/help/self-hosting.html. Stops at the first failure. Never prints secret values: it only reads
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
# Every placeholder in env.production, named with its line: REPLACE-* values anywhere outside comments,
# and all-zero ids (the local dev D1 and KV ids) that would point production at nothing.
PLACEHOLDERS=$(node -e '
	const lines = require("fs").readFileSync("wrangler.jsonc", "utf8").split("\n");
	const start = lines.findIndex((l) => /"production"\s*:/.test(l));
	const out = [];
	lines.forEach((l, i) => {
		const code = l.replace(/^\s*\/\/.*$/, "");
		for (const m of code.matchAll(/REPLACE-[A-Z0-9-]+/g)) out.push(`line ${i + 1}: ${m[0]}`);
		if (start >= 0 && i > start) {
			const z = code.match(/"(database_id|id|preview_id|namespace_id)"\s*:\s*"(0+(?:-0+)*)"/);
			if (z) out.push(`line ${i + 1}: ${z[1]} "${z[2]}" (the local dev id)`);
		}
	});
	if (start < 0) out.push("env.production is missing");
	console.log(out.join("\n"));
') || fail "could not read wrangler.jsonc."
if [ -n "$PLACEHOLDERS" ]; then
	printf '%s\n' "$PLACEHOLDERS" >&2
	HINT=""
	grep -q 'REPLACE-WITH-PRODUCTION-D1-ID' <<<"$PLACEHOLDERS" && HINT+=" D1: 'npx wrangler d1 create boardapp' (self-hosting guide, "D1 database and migrations")."
	grep -q 'REPLACE-SUBDOMAIN' <<<"$PLACEHOLDERS" && HINT+=" APP_URL: your workers.dev URL (step 2)."
	grep -q 'REPLACE-WITH-PRODUCTION-KV-ID' <<<"$PLACEHOLDERS" && HINT+=" KV: 'npx wrangler kv namespace create OAUTH_KV' (step 2b)."
	fail "wrangler.jsonc env.production still has the placeholders listed above.$HINT"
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
SECRETS=$("${WRANGLER[@]}" secret list --env "$ENV" --format json 2>&1) || fail "'wrangler secret list --env $ENV' failed. Set the secrets first (self-hosting guide, "Secrets and variables")."
MISSING=()
for name in GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET SESSION_KEY WEBHOOK_SECRET VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT; do
	grep -q "\"$name\"" <<<"$SECRETS" || MISSING+=("$name")
done
[ ${#MISSING[@]} -eq 0 ] || fail "missing secrets: ${MISSING[*]} (self-hosting guide, "Secrets and variables")."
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
grep -qi 'http-equiv="content-security-policy"' app/build/index.html || fail "app/build/index.html has no CSP meta tag (csp option of sveltekit() in app/vite.config.ts)."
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
