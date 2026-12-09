/**
 * Token scrubbing, shared by the app API error paths and the MCP tool results.
 *
 * GitHub's error text can echo request data (including, in theory, the Authorization header), and some
 * handlers pass that text on. Everything that leaves the Worker as an error message or detail goes through
 * `redactText` / `redactValue`; MCP tool results go through the same patterns.
 */

export const REDACTED = '[redacted]';

/** GitHub token prefixes, bearer and token headers, and our OAuth provider's `user:grant:secret` tokens. */
export const TOKEN_PATTERNS: readonly RegExp[] = [
	/\bgh[opusr]_[A-Za-z0-9_]{4,}/g,
	/\bgithub_pat_[A-Za-z0-9_]{10,}/g,
	/\b(?:bearer|token|basic)\s+[A-Za-z0-9._:~+/=-]{8,}/gi,
	/\b[\w-]{8,}:[\w-]{8,}:[A-Za-z0-9_-]{16,}\b/g
];

/** Long runs that look like secrets: 32+ hex digits, or 40+ base64 characters mixing upper, lower and digits. */
const LONG_RUN = /[A-Za-z0-9+/_=-]{32,}/g;

function looksSecret(run: string): boolean {
	if (/^[0-9a-fA-F]{32,}$/.test(run)) return true;
	if (run.length < 40) return false;
	// Paths and slugs (owner/repo/contents/..., feature-app-12-long-branch-name) are not secrets.
	if ((run.match(/[/-]/g)?.length ?? 0) > 2) return false;
	return /[A-Z]/.test(run) && /[a-z]/.test(run) && /[0-9]/.test(run);
}

export interface RedactOptions {
	/** Also scrub long hex and base64 runs. Right for error text; too eager for data (cursors, node ids). */
	strict?: boolean;
}

/** Scrubs exact secrets (for example the session's GitHub token) and token-shaped text from a string. */
export function redactText(s: string, secrets: readonly (string | null | undefined)[] = [], opts: RedactOptions = {}): string {
	let out = s;
	for (const x of secrets) if (x && x.length >= 4) out = out.split(x).join(REDACTED);
	for (const re of TOKEN_PATTERNS) out = out.replace(re, REDACTED);
	if (opts.strict) out = out.replace(LONG_RUN, (m) => (looksSecret(m) ? REDACTED : m));
	return out;
}

/** `redactText` over every string (keys included) of a JSON-like value. Returns a copy; non-JSON values pass through. */
export function redactValue<T>(v: T, secrets: readonly (string | null | undefined)[] = [], opts: RedactOptions = {}, depth = 0): T {
	if (typeof v === 'string') return redactText(v, secrets, opts) as T;
	if (depth > 20 || v === null || typeof v !== 'object') return v;
	if (Array.isArray(v)) return v.map((x) => redactValue(x, secrets, opts, depth + 1)) as T;
	const proto = Object.getPrototypeOf(v);
	if (proto !== Object.prototype && proto !== null) return v;
	const out: Record<string, unknown> = {};
	for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[redactText(k, secrets, opts)] = redactValue(x, secrets, opts, depth + 1);
	return out as T;
}
