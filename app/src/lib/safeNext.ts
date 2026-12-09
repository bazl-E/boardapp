/**
 * Where to go after sign-in: a path on this site only (REV-06, the same rule as the Worker's `safeNext`).
 * Refuses control characters and backslashes, resolves against the origin and keeps the result only when it
 * stays on the same origin and does not start with `//`.
 */
export function safeNext(next: string | null | undefined, origin: string, fallback = '/spaces'): string {
	if (!next || !next.startsWith('/') || next.startsWith('//') || /[\u0000-\u001f\u007f\\]/.test(next)) return fallback;
	let u: URL;
	try {
		u = new URL(next, origin);
	} catch {
		return fallback;
	}
	if (u.origin !== origin) return fallback;
	return u.pathname + u.search + u.hash;
}

/** The message for `/?error=<code>` after the GitHub callback (REV-33), or null. */
export function signInError(code: string | null): string | null {
	if (!code) return null;
	return code === 'access_denied' ? 'Sign-in was cancelled on GitHub. Try again when you are ready.' : 'Sign-in did not finish. Try again.';
}
