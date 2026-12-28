#!/usr/bin/env bash
# Production deploy for boardapp (Cloudflare Worker + Static Assets + D1 + Durable Object).
# Guide: site/help/self-hosting.html. Stops at the first failure. Never prints secret values: it only reads
# secret NAMES from `wrangler secret list`.
#
# Usage (from anywhere):  scripts/deploy.sh
set -euo pipefail

step() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }

cd "$(dirname "$0")/.."
ENV=production
WRANGLER=(npx --no-install wrangler)

# Runs wrangler, and runs it again when the connection to Cloudflare was cut ("fetch failed"), up to 5 times. Any
# other error stops at once. Repeating is safe: applied migrations are recorded in the database and skipped, and a
# deploy uploads the same build. Only stderr goes through a file, so wrangler still sees the terminal and can ask.
wr() {
	local err try rc
	err=$(mktemp)
	for try in 1 2 3 4 5; do
		rc=0
		"${WRANGLER[@]}" "$@" 2>"$err" || rc=$?
		cat "$err" >&2
		if [ "$rc" -eq 0 ] || [ "$try" -eq 5 ] || ! grep -q 'fetch failed' "$err"; then break; fi
		printf 'connection to Cloudflare was cut, trying again (%s of 5)\n' "$((try + 1))" >&2
		sleep "${BOARDAPP_RETRY_WAIT:-3}"
	done
	rm -f "$err"
	return "$rc"
}

# Production ids can come from the environment instead of being written into wrangler.jsonc (the deploy workflow
# and anyone who keeps the repo's placeholders do this): BOARDAPP_D1_ID, BOARDAPP_KV_ID and BOARDAPP_APP_URL fill
# REPLACE-WITH-PRODUCTION-D1-ID, REPLACE-WITH-PRODUCTION-KV-ID and the env.production APP_URL in a temporary copy
# next to wrangler.jsonc (so its relative paths still work), which is removed when the script ends.
# BOARDAPP_DOMAIN (for example app.example.com, a zone on the same Cloudflare account) serves the app on that
# custom domain: Cloudflare creates the DNS record and certificate, APP_URL defaults to https://<domain>, and the
# workers.dev address is turned off.
# BOARDAPP_MAIL_PROVIDER (resend or brevo) and BOARDAPP_MAIL_FROM ("Name <address>") choose the email provider and
# sender; the provider's API key stays a Worker secret (RESEND_API_KEY or BREVO_API_KEY).
CONFIG=wrangler.jsonc
DOMAIN_ARGS=()
if [ -n "${BOARDAPP_DOMAIN:-}" ]; then
	[[ "$BOARDAPP_DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || fail "BOARDAPP_DOMAIN must be a host name such as app.example.com."
	BOARDAPP_APP_URL=${BOARDAPP_APP_URL:-https://$BOARDAPP_DOMAIN}
	export BOARDAPP_APP_URL
	DOMAIN_ARGS=(--domain "$BOARDAPP_DOMAIN")
fi
if [ -n "${BOARDAPP_D1_ID:-}${BOARDAPP_KV_ID:-}${BOARDAPP_APP_URL:-}${BOARDAPP_MAIL_PROVIDER:-}${BOARDAPP_MAIL_FROM:-}" ]; then
	CONFIG=.wrangler.production.jsonc
	trap 'rm -f .wrangler.production.jsonc' EXIT
	node -e '
		let t = require("fs").readFileSync("wrangler.jsonc", "utf8");
		const { BOARDAPP_D1_ID: d1 = "", BOARDAPP_KV_ID: kv = "", BOARDAPP_APP_URL: url = "" } = process.env;
		if (d1 && !/^[0-9a-f-]{36}$/.test(d1)) throw new Error("BOARDAPP_D1_ID is not a D1 database id");
		if (kv && !/^[0-9a-f]{32}$/.test(kv)) throw new Error("BOARDAPP_KV_ID is not a KV namespace id");
		if (url && !/^https:\/\/[a-z0-9.-]+$/i.test(url)) throw new Error("BOARDAPP_APP_URL must be https://host with no path or trailing slash");
		if (d1) t = t.replace("REPLACE-WITH-PRODUCTION-D1-ID", d1);
		if (kv) t = t.replace("REPLACE-WITH-PRODUCTION-KV-ID", kv);
		if (url) t = t.replace("https://boardapp.REPLACE-SUBDOMAIN.workers.dev", url);
		if (process.env.BOARDAPP_DOMAIN) t = t.replace(/("production"[\s\S]*?)"workers_dev":\s*true/, "$1\"workers_dev\": false");
		const mp = (process.env.BOARDAPP_MAIL_PROVIDER || "").trim().toLowerCase(), mf = (process.env.BOARDAPP_MAIL_FROM || "").trim();
		if (mp && !["resend", "brevo"].includes(mp)) throw new Error("BOARDAPP_MAIL_PROVIDER must be resend or brevo");
		if (mf && !/^([^"\\<>]*<[^\s"\\<>]+@[^\s"\\<>]+>|[^\s"\\<>]+@[^\s"\\<>]+)$/.test(mf)) throw new Error("BOARDAPP_MAIL_FROM must look like Name <address@example.com>");
		if (mp) t = t.replace(/("production"[\s\S]*?"MAIL_PROVIDER":\s*)"[^"]*"/, `$1"${mp}"`);
		if (mf) t = t.replace(/("production"[\s\S]*?"MAIL_PROVIDER":\s*"[^"]*")/, `$1, "MAIL_FROM": "${mf}"`);
		require("fs").writeFileSync(".wrangler.production.jsonc", t);
	' || fail "could not fill in the production settings from the BOARDAPP_* variables (see the message above)."
	echo "using production ids from the environment"
fi


step "1/8 Config placeholders"
# Every placeholder in env.production, named with its line: REPLACE-* values anywhere outside comments,
# and all-zero ids (the local dev D1 and KV ids) that would point production at nothing.
PLACEHOLDERS=$(node -e '
	const lines = require("fs").readFileSync(process.argv[1], "utf8").split("\n");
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
' "$CONFIG") || fail "could not read $CONFIG."
if [ -n "$PLACEHOLDERS" ]; then
	printf '%s\n' "$PLACEHOLDERS" >&2
	HINT=""
	grep -q 'REPLACE-WITH-PRODUCTION-D1-ID' <<<"$PLACEHOLDERS" && HINT+=" D1: 'npx wrangler d1 create boardapp' (self-hosting guide, "D1 database and migrations")."
	grep -q 'REPLACE-SUBDOMAIN' <<<"$PLACEHOLDERS" && HINT+=" APP_URL: your workers.dev URL (step 2)."
	grep -q 'REPLACE-WITH-PRODUCTION-KV-ID' <<<"$PLACEHOLDERS" && HINT+=" KV: 'npx wrangler kv namespace create OAUTH_KV' (step 2b)."
	fail "$CONFIG env.production still has the placeholders listed above (or set BOARDAPP_D1_ID, BOARDAPP_KV_ID and BOARDAPP_APP_URL).$HINT"
fi
APP_URL=$(grep -o '"APP_URL": "https://[^"]*"' "$CONFIG" | head -1 | sed 's/.*"\(https:[^"]*\)"/\1/')
[ -n "$APP_URL" ] || fail "no https APP_URL found in env.production of wrangler.jsonc."
if node -e '
	const t = require("fs").readFileSync(process.argv[1], "utf8");
	const prod = t.slice(t.indexOf("\"production\""));
	process.exit(/"DEV_MODE"\s*:/.test(prod) ? 0 : 1);' "$CONFIG"; then
	fail "DEV_MODE appears in env.production. Remove it: production must never run in dev mode."
fi
echo "APP_URL: $APP_URL"

step "2/8 Cloudflare sign-in"
WHO=$(wr whoami 2>&1) || fail "'wrangler whoami' failed. Run 'npx wrangler login' first."
if grep -qi 'not authenticated\|not logged in' <<<"$WHO"; then
	fail "not signed in to Cloudflare. Run 'npx wrangler login' first."
fi
echo "signed in to Cloudflare"

step "3/8 Secrets present (names only)"
SECRETS=$(wr secret list --config "$CONFIG" --env "$ENV" --format json 2>&1) || fail "'wrangler secret list --env $ENV' failed. Set the secrets first (self-hosting guide, "Secrets and variables")."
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
# Link previews need the share image's full address (app/src/app.html has /og.png).
node -e '
	const fs = require("fs"); const f = "app/build/index.html";
	const t = fs.readFileSync(f, "utf8"), u = t.replace("property=\"og:image\" content=\"/og.png\"", `property="og:image" content="${process.argv[1]}/og.png"`);
	if (u === t) process.exit(1);
	fs.writeFileSync(f, u);' "$APP_URL" || fail "could not set the full address of the share image in app/build/index.html."
grep -qi 'http-equiv="content-security-policy"' app/build/index.html || fail "app/build/index.html has no CSP meta tag (csp option of sveltekit() in app/vite.config.ts)."
DRY=$(mktemp -d)
wr deploy --dry-run --config "$CONFIG" --env "$ENV" --outdir "$DRY" >/dev/null
rm -rf "$DRY"

step "7/8 Remote D1 migrations (production database)"
wr d1 migrations apply boardapp --remote --config "$CONFIG" --env "$ENV"

step "8/8 Deploy"
wr deploy --config "$CONFIG" --env "$ENV" ${DOMAIN_ARGS[@]+"${DOMAIN_ARGS[@]}"}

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
