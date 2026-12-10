import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from './env';

/**
 * Security headers on every Worker response (REV-11).
 *
 * The app's pages are normally served by the assets layer, which does not run the Worker
 * (`run_worker_first` is only `/api/*`); the same policy for those belongs in `app/static/_headers`.
 * Pages that do pass through the Worker get the app policy
 * below, with a hash for each inline script (SvelteKit's bootstrap), so no 'unsafe-inline' for scripts.
 */

/** Hosts GitHub serves avatars and pasted images from (issue and comment bodies). */
export const IMG_HOSTS = [
	'https://avatars.githubusercontent.com',
	'https://private-user-images.githubusercontent.com',
	'https://user-images.githubusercontent.com',
	'https://*.githubusercontent.com',
	'https://github.com'
];

export function appCsp(scriptHashes: string[] = []): string {
	return [
		"default-src 'self'",
		`script-src 'self'${scriptHashes.map((h) => ` '${h}'`).join('')}`,
		"style-src 'self' 'unsafe-inline'",
		`img-src 'self' data: blob: ${IMG_HOSTS.join(' ')}`,
		"media-src 'self' blob:",
		"font-src 'self'",
		"connect-src 'self'",
		"worker-src 'self'",
		"manifest-src 'self'",
		"frame-ancestors 'none'",
		"frame-src 'none'",
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'self' https://github.com"
	].join('; ');
}

/** JSON and redirects never need to load anything. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export const COMMON_HEADERS: Record<string, string> = {
	'x-content-type-options': 'nosniff',
	'x-frame-options': 'DENY',
	'referrer-policy': 'no-referrer',
	'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
	'cross-origin-opener-policy': 'same-origin'
};

async function sha256B64(text: string): Promise<string> {
	const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
	return 'sha256-' + btoa(String.fromCharCode(...d));
}

/** Hashes of inline `<script>` bodies (scripts with `src` are covered by 'self'). */
export async function inlineScriptHashes(html: string): Promise<string[]> {
	const out: string[] = [];
	for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) if (m[1]!.trim()) out.push(await sha256B64(m[1]!));
	return out;
}

export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
	await next();
	const res = c.res;
	// WebSocket handshakes keep their response untouched.
	if (res.status === 101 || (res as Response & { webSocket?: unknown }).webSocket) return;
	const url = new URL(c.req.url);
	const isApi = url.pathname.startsWith('/api/');
	let out: Response;
	if (!isApi && (res.headers.get('content-type') ?? '').includes('text/html')) {
		const html = await res.text();
		out = new Response(html, res);
		out.headers.set('content-security-policy', appCsp(await inlineScriptHashes(html)));
	} else {
		out = new Response(res.body, res);
		// A 304 has no body to hash: a policy on it would replace the cached page's (with its script hash) and block
		// the page's own inline script. The cached policy stays.
		if (isApi || res.status !== 304) out.headers.set('content-security-policy', isApi ? API_CSP : appCsp());
	}
	for (const [k, v] of Object.entries(COMMON_HEADERS)) out.headers.set(k, v);
	if (url.protocol === 'https:') out.headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
	c.res = undefined as unknown as Response;
	c.res = out;
};
