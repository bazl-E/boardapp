import { describe, expect, it } from 'vitest';
import { safeNext, signInError } from '../src/lib/safeNext';

const o = 'https://board.example';

describe('sign-in page (REV-06, REV-33)', () => {
	it('keeps paths on this site', () => {
		expect(safeNext('/s/APP/board?q=1#x', o)).toBe('/s/APP/board?q=1#x');
		expect(safeNext(null, o)).toBe('/spaces');
	});
	it('refuses other origins, backslashes and control characters', () => {
		for (const bad of ['//evil.example', '/\\evil.example', '/\tevil', 'https://evil.example', 'javascript:alert(1)', '/%0a', '/a\u0000b', '\\\\evil'])
			expect(safeNext(bad, o), bad).toBe(bad === '/%0a' ? '/%0a' : '/spaces');
	});
	it('explains a cancelled or failed sign-in', () => {
		expect(signInError(null)).toBeNull();
		expect(signInError('access_denied')).toMatch(/cancelled on GitHub/);
		expect(signInError('state_mismatch')).toBe('Sign-in did not finish. Try again.');
		expect(signInError('state_expired')).toMatch(/took too long or was started in another tab/);
		expect(signInError('exchange_failed')).toMatch(/GitHub did not accept the sign-in/);
	});
});
