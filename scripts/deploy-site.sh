#!/usr/bin/env bash
# Deploys the public website (site/) as static files on its own Cloudflare Worker, boardapp-site.
# BOARDAPP_SITE_DOMAIN (for example boardapp.example.com, a zone on the same Cloudflare account) serves it on that
# custom domain (Cloudflare creates the DNS record and certificate) and turns the workers.dev address off.
# Set the app's address in the <meta name="boardapp-app-url"> tag of each page first.
#
# Usage (from anywhere):  scripts/deploy-site.sh
set -euo pipefail

cd "$(dirname "$0")/../site"
CONFIG=wrangler.jsonc
ARGS=()
if [ -n "${BOARDAPP_SITE_DOMAIN:-}" ]; then
	[[ "$BOARDAPP_SITE_DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "STOP: BOARDAPP_SITE_DOMAIN must be a host name such as boardapp.example.com." >&2; exit 1; }
	CONFIG=.wrangler.site.jsonc
	trap 'rm -f .wrangler.site.jsonc' EXIT
	sed 's/"workers_dev": true/"workers_dev": false/' wrangler.jsonc > "$CONFIG"
	ARGS=(--domain "$BOARDAPP_SITE_DOMAIN")
fi
if grep -l 'name="boardapp-app-url" content="http://' ./*.html help/*.html >/dev/null 2>&1; then
	echo "STOP: a page still points the app buttons at a local http address (meta boardapp-app-url)." >&2
	exit 1
fi
# Repository links (/owner/repo) forward to the app named in the landing page's meta tag (worker.js).
APP_URL=$(sed -n 's/.*name="boardapp-app-url" content="\([^"]*\)".*/\1/p' index.html | head -1)
[[ "$APP_URL" =~ ^https://[a-z0-9.-]+$ ]] || { echo "STOP: index.html needs <meta name=\"boardapp-app-url\" content=\"https://your-app-domain\">." >&2; exit 1; }
ARGS+=(--var "APP_URL:$APP_URL")
npx --no-install wrangler deploy --config "$CONFIG" ${ARGS[@]+"${ARGS[@]}"}
