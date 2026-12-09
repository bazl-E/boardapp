import { describe, expect, it } from 'vitest';
import { branchName } from '../src/branch';

describe('branchName', () => {
	it('joins the key and a lower-case slug of the summary', () => {
		expect(branchName('APP-7', 'Login fails after token refresh!')).toBe('APP-7-login-fails-after-token-refresh');
	});
	it('drops accents and symbols and collapses separators', () => {
		expect(branchName('WEB-12', '  Café   menu / "dark" mode  ')).toBe('WEB-12-cafe-menu-dark-mode');
	});
	it('cuts long summaries at a word boundary within the limit', () => {
		const n = branchName('APP-1', 'Make the backlog much faster when there are thousands of items in it', 40);
		expect(n.length).toBeLessThanOrEqual(40);
		expect(n).toBe('APP-1-make-the-backlog-much-faster-when');
	});
	it('falls back to the key alone when the summary has no letters or digits', () => {
		expect(branchName('APP-3', '!!!')).toBe('APP-3');
	});
});
