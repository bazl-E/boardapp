import { describe, expect, it } from 'vitest';
import { formatKey, itemKey, parseKey, resolveKey } from '../src/keys';

const repos = [
	{ id: 'R1', name: 'web' },
	{ id: 'R2', name: 'mobile-app' }
];

describe('keys', () => {
	it('formats single and multi-repo keys', () => {
		expect(formatKey('APP', 123)).toBe('APP-123');
		expect(formatKey('APP', 123, 'web', true)).toBe('APP-web-123');
		expect(itemKey('APP', [repos[0]!], 'R1', 7)).toBe('APP-7');
		expect(itemKey('APP', repos, 'R2', 7)).toBe('APP-mobile-app-7');
	});

	it('parses keys', () => {
		expect(parseKey('APP-123')).toEqual({ spaceKey: 'APP', repoName: null, number: 123 });
		expect(parseKey(' app-web-9 ')).toEqual({ spaceKey: 'APP', repoName: 'web', number: 9 });
		expect(parseKey('APP-mobile-app-7')).toEqual({ spaceKey: 'APP', repoName: 'mobile-app', number: 7 });
		expect(parseKey('APP')).toBeNull();
		expect(parseKey('APP-0')).toBeNull();
		expect(parseKey('1APP-3')).toBeNull();
	});

	it('resolves to a repo', () => {
		const space = { key: 'APP', repos, defaultRepo: 'R1' };
		expect(resolveKey(parseKey('APP-mobile-app-7')!, space)).toEqual({ repoId: 'R2', number: 7 });
		expect(resolveKey(parseKey('APP-7')!, space)).toEqual({ repoId: 'R1', number: 7 });
		expect(resolveKey(parseKey('OPS-7')!, space)).toBeNull();
		expect(resolveKey(parseKey('APP-nope-7')!, space)).toBeNull();
	});
});
