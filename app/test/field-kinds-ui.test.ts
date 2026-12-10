import { describe, expect, it } from 'vitest';
import { arrangeFields, DETAIL_FIELDS, fieldEmpty, type FieldId } from '../src/lib/item/fieldLayout';
import { fromLocalInput, toLocalInput } from '../src/lib/item/fieldKindsView';
import { choicesFromText, fieldTypeLabel, isKind, parseTreeText, treeText } from '../src/lib/settings/fieldKindsForm';
import { builtInIcon, iconFor } from '../src/lib/ui/typeIconNames';

const all = DETAIL_FIELDS.map((f) => f.id);
const item = { assignees: [], labels: [{ name: 'type:bug' }, { name: 'component:web' }], parentId: null, sprintId: 's1', points: null, priorityId: null, dueDate: null, milestone: null };

describe('field layout rules in the item view', () => {
	it('moves main column fields out of the Details panel', () => {
		const r = arrangeFields({ available: all, layout: { order: [], hidden: [], main: ['labels', 'due'] }, pinned: ['due'], query: '' });
		expect(r.main).toEqual(['labels', 'due']);
		expect(r.pinned).toEqual([]);
		expect(r.rest).not.toContain('labels');
	});
	it('hides empty fields marked Hide when empty, unless pinned or required', () => {
		const layout = { order: [], hidden: [], hideEmpty: ['points', 'priority', 'sprint', 'due'], required: ['priority'] };
		const isEmpty = (f: FieldId) => fieldEmpty(f, item);
		const r = arrangeFields({ available: all, layout, pinned: ['due'], query: '', isEmpty });
		expect(r.rest).not.toContain('points');
		expect(r.rest).toContain('priority');
		expect(r.rest).toContain('sprint');
		expect(r.pinned).toEqual(['due']);
	});
	it('tells which fields are empty', () => {
		expect(fieldEmpty('labels', item)).toBe(true);
		expect(fieldEmpty('components', item)).toBe(false);
		expect(fieldEmpty('affects', item)).toBe(true);
		expect(fieldEmpty('sprint', item)).toBe(false);
		expect(fieldEmpty('points', { ...item, points: 0 })).toBe(false);
		expect(fieldEmpty('start', item, { start: '2026-12-01' })).toBe(false);
		expect(fieldEmpty('reporter', item)).toBe(true);
	});
});

describe('fields settings form', () => {
	it('reads and writes a dependent dropdown tree', () => {
		const tree = parseTreeText('Web: Chrome, Safari\n\n Mobile \nWeb: Firefox');
		expect(tree).toEqual({ Web: ['Chrome', 'Safari', 'Firefox'], Mobile: [] });
		expect(treeText(tree)).toBe('Web: Chrome, Safari, Firefox\nMobile');
		expect(parseTreeText(treeText({ A: ['x'] }))).toEqual({ A: ['x'] });
	});
	it('reads label choices and names types', () => {
		expect(choicesFromText(' ui, api, ui ,')).toEqual(['ui', 'api']);
		expect(isKind('TEXT')).toBe(false);
		expect(isKind('formula')).toBe(true);
		expect(fieldTypeLabel({ dataType: 'TEXT', kind: 'cascade' })).toBe('Dependent dropdown');
		expect(fieldTypeLabel({ dataType: 'TEXT' })).toBe('Short text');
		expect(fieldTypeLabel({ dataType: 'ITERATION' })).toBe('Iteration');
	});
});

describe('time stamp editor', () => {
	it('round-trips local input and ISO time', () => {
		const local = toLocalInput('2026-12-10T09:30:00.000Z');
		expect(local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
		expect(fromLocalInput(local)).toBe('2026-12-10T09:30:00.000Z');
		expect(toLocalInput(null)).toBe('');
		expect(toLocalInput('garbage')).toBe('');
		expect(fromLocalInput('')).toBe('');
	});
});

describe('work type icons', () => {
	it('uses the space choice, else the built-in icon', () => {
		expect(iconFor({ bug: 'shield' }, 'Bug')).toBe('shield');
		expect(iconFor({}, 'Story')).toBe('story');
		expect(iconFor({}, 'Sub-task')).toBe('subtask');
		expect(iconFor({}, 'Feature')).toBeNull();
		expect(iconFor({ Feature: 'rocket' as never }, 'Feature')).toBeNull();
		expect(iconFor({ Feature: 'bolt' }, 'feature')).toBe('bolt');
		expect(builtInIcon(null)).toBeNull();
	});
});
