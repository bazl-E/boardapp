import { describe, expect, it } from 'vitest';
import {
	checkFormula,
	checkTree,
	evalFormula,
	formulaInputs,
	formulaRefs,
	FormulaError,
	joinCascade,
	kindHint,
	KindValueError,
	kindStorage,
	parseFormula,
	parseKindValue,
	splitCascade,
	splitList,
	withKind,
	type KindField
} from '../src/fieldKinds';
import { defaultConfig, encodeConfigBlock } from '../src/config';
import { SpaceConfig } from '../src/domain';

const f = (kind: KindField['kind'], extra: Partial<KindField> = {}): KindField => ({ name: 'Field', kind, ...extra });

describe('parseKindValue', () => {
	it('keeps a paragraph and refuses one that is too long', () => {
		expect(parseKindValue(f('paragraph'), '  Two\nlines ')).toBe('Two\nlines');
		expect(() => parseKindValue(f('paragraph'), 'x'.repeat(1001))).toThrow(KindValueError);
	});
	it('reads checkbox values', () => {
		expect(parseKindValue(f('checkbox'), 'true')).toBe('true');
		expect(parseKindValue(f('checkbox'), 'Yes')).toBe('true');
		expect(parseKindValue(f('checkbox'), 'false')).toBeNull();
		expect(parseKindValue(f('checkbox'), '')).toBeNull();
		expect(() => parseKindValue(f('checkbox'), 'maybe')).toThrow(/checkbox/);
	});
	it('accepts only http and https addresses', () => {
		expect(parseKindValue(f('url'), 'https://example.com/a b')).toBe('https://example.com/a%20b');
		expect(() => parseKindValue(f('url'), 'example.com')).toThrow(/web address/);
		expect(() => parseKindValue(f('url'), 'javascript:alert(1)')).toThrow(/http/);
	});
	it('normalizes people to a list of logins', () => {
		expect(parseKindValue(f('people'), '@riya-k, sam, Sam ,')).toBe('riya-k, sam');
		expect(() => parseKindValue(f('people'), 'not a login')).toThrow(/GitHub login/);
		expect(() => parseKindValue(f('people'), Array.from({ length: 21 }, (_, i) => `u${i}`).join(','))).toThrow(/at most 20/);
	});
	it('keeps labels, and only the allowed ones when the field lists them', () => {
		expect(parseKindValue(f('labels'), 'ui, backend, UI')).toBe('ui, backend');
		const limited = f('labels', { choices: ['Frontend', 'Backend'] });
		expect(parseKindValue(limited, 'frontend,backend')).toBe('Frontend, Backend');
		expect(() => parseKindValue(limited, 'Design')).toThrow(/no label "Design"/);
	});
	it('checks a dependent dropdown against its tree', () => {
		const c = f('cascade', { tree: { Web: ['Chrome', 'Safari'], Mobile: ['iOS'] } });
		expect(parseKindValue(c, 'web > safari')).toBe('Web > Safari');
		expect(parseKindValue(c, 'Mobile')).toBe('Mobile');
		expect(() => parseKindValue(c, 'Desktop')).toThrow(/no option "Desktop"/);
		expect(() => parseKindValue(c, 'Mobile > Android')).toThrow(/under "Mobile"/);
	});
	it('stores a time stamp as an ISO time', () => {
		expect(parseKindValue(f('timestamp'), '2026-12-10T09:30:00Z')).toBe('2026-12-10T09:30:00.000Z');
		expect(() => parseKindValue(f('timestamp'), '2026-12-10')).toThrow(/date and time/);
		expect(() => parseKindValue(f('timestamp'), 'soon')).toThrow(KindValueError);
	});
	it('refuses writes to formulas and to plain fields', () => {
		expect(() => parseKindValue(f('formula'), '3')).toThrow(/computed/);
		expect(() => parseKindValue({ name: 'Plain' }, 'x')).toThrow(/not a field of our own kind/);
	});
	it('clears on null', () => {
		expect(parseKindValue(f('url'), null)).toBeNull();
	});
});

describe('lists and cascades', () => {
	it('splits and joins', () => {
		expect(splitList(' a, b ,,a ')).toEqual(['a', 'b']);
		expect(splitList(null)).toEqual([]);
		expect(splitCascade('Web > Chrome')).toEqual({ parent: 'Web', child: 'Chrome' });
		expect(splitCascade('Web')).toEqual({ parent: 'Web', child: null });
		expect(splitCascade('')).toBeNull();
		expect(joinCascade('Web', null)).toBe('Web');
		expect(joinCascade('Web', 'Chrome')).toBe('Web > Chrome');
	});
	it('checks a tree', () => {
		expect(checkTree({ ' Web ': ['Chrome', 'chrome', ''], Mobile: [] })).toEqual({ Web: ['Chrome'], Mobile: [] });
		expect(() => checkTree({})).toThrow(/at least one/);
		expect(() => checkTree({ 'a > b': [] })).toThrow(/cannot contain/);
	});
});

describe('formulas', () => {
	it('parses with precedence, brackets and unary minus', () => {
		const vals = (n: string) => ({ 'story points': 3, effort: 4 })[n.toLowerCase()] ?? null;
		expect(evalFormula(parseFormula('{Story points} * 2 + {Effort}'), vals)).toBe(10);
		expect(evalFormula(parseFormula('({Story points} + 1) * -2'), vals)).toBe(-8);
		expect(evalFormula(parseFormula('10 / 4'), vals)).toBe(2.5);
		expect(evalFormula(parseFormula('1 / 3'), vals)).toBe(0.333333);
	});
	it('gives null for empty inputs and division by zero', () => {
		expect(evalFormula(parseFormula('{Missing} + 1'), () => null)).toBeNull();
		expect(evalFormula(parseFormula('1 / ({A} - {A})'), () => 2)).toBeNull();
	});
	it('reports syntax errors', () => {
		for (const bad of ['', '1 +', '(1', '{A', '{}', '1 2', 'a + 1', '2 ^ 3']) expect(() => parseFormula(bad), bad).toThrow(FormulaError);
	});
	it('lists references once', () => {
		expect(formulaRefs(parseFormula('{A} + {B} * {A}'))).toEqual(['A', 'B']);
	});
	it('checks references against number fields and fixes their spelling', () => {
		expect(checkFormula('{effort} + {story points}', ['Effort'])).toBe('{Effort} + {Story points}');
		expect(() => checkFormula('{Cost}', ['Effort'])).toThrow(/No number field named "Cost"/);
		expect(() => checkFormula('{Total} + 1', ['Total'], 'Total')).toThrow(/own field/);
	});
	it('reads item values for a formula', () => {
		const fields = [
			{ id: 'F1', name: 'Effort', dataType: 'NUMBER' as const },
			{ id: 'F2', name: 'Total', dataType: 'NUMBER' as const, kind: 'formula' as const },
			{ id: 'F3', name: 'Note', dataType: 'TEXT' as const }
		];
		const get = formulaInputs(fields, { points: 5, custom: { F1: 2, F2: 99, F3: 'x' } });
		expect(get('Effort')).toBe(2);
		expect(get('story points')).toBe(5);
		expect(get('Total')).toBeNull();
		expect(get('Note')).toBeNull();
	});
});

describe('config entries', () => {
	it('keeps only the settings a kind uses', () => {
		expect(kindHint('formula', { formula: '{A}', tree: { x: [] } })).toEqual({ k: 'formula', f: '{A}' });
		expect(kindHint('cascade', { tree: { x: ['y'] } })).toEqual({ k: 'cascade', o: { x: ['y'] } });
		expect(kindHint('labels', { choices: [] })).toEqual({ k: 'labels' });
		expect(kindHint('url', { formula: 'x' })).toEqual({ k: 'url' });
		expect(kindStorage('formula')).toBe('NUMBER');
		expect(kindStorage('people')).toBe('TEXT');
	});
	it('merges the entry into the field', () => {
		const base = { id: 'F', name: 'Area', dataType: 'TEXT' as const };
		expect(withKind(base, undefined)).toBe(base);
		expect(withKind(base, { k: 'cascade', o: { Web: ['Chrome'] } })).toEqual({ ...base, kind: 'cascade', tree: { Web: ['Chrome'] } });
	});
	it('round-trips type icons, kinds and layout rules through the config schema', () => {
		const cfg = SpaceConfig.parse({
			...defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'acme/app', type: 'scrum' }),
			typeIcons: { Bug: 'shield' },
			fieldKinds: { PVTF_1: { k: 'formula', f: '{Story points} * 2' } },
			fieldLayouts: { Bug: { order: [], hidden: [], required: ['priority'], hideEmpty: ['due'], main: ['labels'] } }
		});
		expect(cfg.typeIcons).toEqual({ Bug: 'shield' });
		expect(encodeConfigBlock(cfg)).toContain('"required":["priority"]');
		expect(() => SpaceConfig.parse({ ...cfg, typeIcons: { Bug: 'skull' } })).toThrow();
		expect(() => SpaceConfig.parse({ ...cfg, fieldKinds: { F: { k: 'rich' } } })).toThrow();
	});
});
