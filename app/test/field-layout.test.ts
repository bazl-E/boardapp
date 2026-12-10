import { describe, expect, it } from 'vitest';
import { arrangeFields, DETAIL_FIELDS, layoutFor, loadPinned, moveField, orderedFields, pinnedFieldsKey, togglePin, type FieldId } from '../src/lib/item/fieldLayout';

const all = DETAIL_FIELDS.map((f) => f.id);

describe('item view field layout, pins and find', () => {
	it('layout per work type, by name in any case', () => {
		const cfg = { fieldLayouts: { Bug: { order: ['priority', 'assignee'], hidden: ['sprint'] } } };
		expect(layoutFor(cfg, 'bug')).toEqual(cfg.fieldLayouts.Bug);
		expect(layoutFor(cfg, 'Story')).toBeNull();
		expect(layoutFor({}, 'Bug')).toBeNull();
		expect(orderedFields(cfg.fieldLayouts.Bug).slice(0, 3)).toEqual(['priority', 'assignee', 'labels']);
		expect(orderedFields(null)).toEqual(all);
		expect(orderedFields({ order: ['nope', 'due', 'due'], hidden: [] })[0]).toBe('due');
	});

	it('pinned first, hidden left out unless pinned, find filters by name', () => {
		const layout = { order: ['priority'], hidden: ['sprint', 'reporter'] };
		const r = arrangeFields({ available: all, layout, pinned: ['due', 'reporter'], query: '' });
		expect(r.pinned).toEqual(['due', 'reporter']);
		expect(r.rest[0]).toBe('priority');
		expect(r.rest).not.toContain('sprint');
		expect(r.rest).not.toContain('due');
		const f = arrangeFields({ available: all, layout: null, pinned: ['due'], query: 'DATE' });
		expect(f).toEqual({ pinned: ['due'], rest: ['start'], main: [] });
		expect(arrangeFields({ available: all.filter((x) => x !== 'parent'), layout: null, pinned: ['parent'], query: 'par' })).toEqual({ pinned: [], rest: [], main: [] });
	});

	it('pins are saved per person; toggling and moving', () => {
		expect(pinnedFieldsKey('riya-k')).toBe('boardapp:pinned-fields:riya-k');
		expect(loadPinned('["due","bogus","due"]')).toEqual(['due']);
		expect(loadPinned('x')).toEqual([]);
		expect(togglePin(['due'], 'labels')).toEqual(['due', 'labels']);
		expect(togglePin(['due', 'labels'], 'due')).toEqual(['labels']);
		const o: FieldId[] = ['assignee', 'labels', 'parent'];
		expect(moveField(o, 'labels', -1)).toEqual(['labels', 'assignee', 'parent']);
		expect(moveField(o, 'parent', 1)).toEqual(o);
	});
});
