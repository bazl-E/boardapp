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
	if (code === 'access_denied') return 'Sign-in was cancelled on GitHub. Try again when you are ready.';
	if (code === 'state_expired') return 'Sign-in took too long or was started in another tab. Try again.';
	if (code === 'exchange_failed') return 'GitHub did not accept the sign-in. Try again in a moment; if it keeps happening, the app\'s GitHub settings need checking.';
	if (code === 'app_unavailable') return 'Signing in with chosen repositories is not set up on this copy of boardapp.';
	return 'Sign-in did not finish. Try again.';
}
