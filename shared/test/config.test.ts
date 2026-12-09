import { describe, expect, it } from 'vitest';
import { assertRev, bumpRev, ConfigError, decodeConfig, defaultConfig, encodeConfig, encodeConfigBlock } from '../src/config';

const base = () => defaultConfig({ key: 'APP', name: 'Mobile app', defaultRepo: 'R_1', type: 'scrum' });

describe('config codec', () => {
	it('round-trips through a README', () => {
		const c = base();
		const readme = encodeConfig(null, c);
		expect(readme.startsWith('This project is managed by boardapp.')).toBe(true);
		expect(decodeConfig(readme)).toEqual(c);
	});

	it('escapes -- so the comment cannot close early', () => {
		const c = { ...base(), name: 'evil --> <!-- x ---- y -' };
		const block = encodeConfigBlock(c);
		const inner = block.slice('<!-- boardapp:config'.length, -'-->'.length);
		expect(inner.includes('--')).toBe(false);
		expect(decodeConfig(encodeConfig('', c)).name).toBe(c.name);
	});

	it('handles backslashes before dashes', () => {
		const c = { ...base(), name: 'a\\--b\\\\--c' };
		expect(decodeConfig(encodeConfig('', c)).name).toBe(c.name);
	});

	it('keeps human text outside the block and replaces the block in place', () => {
		const human = '# Team notes\n\nSome text above.';
		const first = encodeConfig(human, base());
		expect(first.startsWith(human)).toBe(true);
		const withTail = first + '\nFooter text.\n';
		const next = encodeConfig(withTail, bumpRev(base()));
		expect(next.startsWith(human)).toBe(true);
		expect(next.endsWith('Footer text.\n')).toBe(true);
		expect(next.match(/boardapp:config/g)?.length).toBe(1);
		expect(decodeConfig(next).rev).toBe(1);
	});

	it('reports missing, bad JSON and bad schema', () => {
		expect(() => decodeConfig('hello')).toThrowError(ConfigError);
		try {
			decodeConfig('<!-- boardapp:config\n{nope\n-->');
		} catch (e) {
			expect((e as ConfigError).code).toBe('invalid_json');
		}
		try {
			decodeConfig('<!-- boardapp:config\n{"v":1}\n-->');
		} catch (e) {
			expect((e as ConfigError).code).toBe('invalid_schema');
		}
	});

	it('bumps and checks rev', () => {
		const c = base();
		expect(bumpRev(c).rev).toBe(1);
		expect(c.rev).toBe(0);
		expect(() => assertRev(c, 0)).not.toThrow();
		expect(() => assertRev(bumpRev(c), 0)).toThrowError(/rev/);
	});
});

describe('REV-30: config size', () => {
	it('keeps metadata of only the newest closed sprints', async () => {
		const { pruneConfig, defaultConfig } = await import('../src/config');
		const cfg = defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'R', type: 'scrum' });
		for (let i = 0; i < 30; i++) cfg.sprints[`it${i}`] = { state: 'closed', goal: `g${i}`, completedAt: new Date(Date.UTC(2026, 0, 1 + i)).toISOString() };
		cfg.sprints['live'] = { state: 'active', goal: null, completedAt: null };
		const out = pruneConfig(cfg, 20);
		expect(Object.keys(out.sprints)).toHaveLength(21);
		expect(out.sprints['it29']).toBeDefined();
		expect(out.sprints['it0']).toBeUndefined();
		expect(out.sprints['live']).toBeDefined();
	});
});
