// List format rules (gap row 115): colour a row, or one cell, when an item matches. Kept with the list view
// (shared view in the space config, or a person's own view in the browser) and applied in the browser.
import type { CustomField, FormatRule, Item, SpaceDetail } from '@boardapp/shared';
import { columnLabel, type ColumnId } from './columns';
import { cellText } from './view';

type Sp = Pick<SpaceDetail, 'statuses' | 'priorities' | 'sprints'>;
export type RuleOp = FormatRule['op'];
export type RuleColor = FormatRule['color'];

export const RULE_OPS: { id: RuleOp; label: string; needsValue: boolean }[] = [
	{ id: 'is', label: 'is', needsValue: true },
	{ id: 'is_not', label: 'is not', needsValue: true },
	{ id: 'contains', label: 'contains', needsValue: true },
	{ id: 'empty', label: 'is empty', needsValue: false },
	{ id: 'not_empty', label: 'is not empty', needsValue: false },
	{ id: 'gt', label: 'is more than', needsValue: true },
	{ id: 'lt', label: 'is less than', needsValue: true },
	{ id: 'before', label: 'is before', needsValue: true },
	{ id: 'after', label: 'is after', needsValue: true },
	{ id: 'overdue', label: 'is overdue', needsValue: false }
];

/** Colour names map to theme tokens only (light and dark), never raw colours. */
export const RULE_COLORS: { id: RuleColor; label: string; cls: string }[] = [
	{ id: 'red', label: 'Red', cls: 'bg-danger-subtle' },
	{ id: 'yellow', label: 'Yellow', cls: 'bg-warning-subtle' },
	{ id: 'green', label: 'Green', cls: 'bg-success-subtle' },
	{ id: 'blue', label: 'Blue', cls: 'bg-accent-subtle' },
	{ id: 'purple', label: 'Purple', cls: 'bg-type-epic/15' },
	{ id: 'gray', label: 'Gray', cls: 'bg-sunken' }
];
export const colorClass = (c: RuleColor) => RULE_COLORS.find((x) => x.id === c)?.cls ?? '';

/** Fields a rule can test (the date ones take before / after / overdue). */
export const RULE_FIELDS: ColumnId[] = ['status', 'priority', 'type', 'assignee', 'reporter', 'labels', 'components', 'sprint', 'fixVersion', 'resolution', 'title', 'points', 'due', 'created', 'updated', 'resolved', 'startDate'];
const DATE_FIELDS = new Set<string>(['due', 'created', 'updated', 'resolved', 'startDate']);
export const isDateField = (f: string) => DATE_FIELDS.has(f);

const norm = (s: string) => s.trim().toLowerCase();

/** Does the item match the rule? Text compares ignore case; list fields (labels, assignees) match any value. */
export function matches(rule: FormatRule, it: Item, space: Sp, titles: Map<string, string> = new Map(), fields: CustomField[] = [], today = new Date().toISOString().slice(0, 10)): boolean {
	const text = cellText(it, rule.field as ColumnId, space, titles, fields);
	const parts = text.split(', ').map(norm).filter(Boolean);
	const v = norm(rule.value ?? '');
	switch (rule.op) {
		case 'empty':
			return text.trim() === '';
		case 'not_empty':
			return text.trim() !== '';
		case 'is':
			return parts.includes(v) || norm(text) === v;
		case 'is_not':
			return !parts.includes(v) && norm(text) !== v;
		case 'contains':
			return v !== '' && norm(text).includes(v);
		case 'gt':
		case 'lt': {
			const a = Number(text);
			const b = Number(rule.value);
			if (text.trim() === '' || !Number.isFinite(a) || !Number.isFinite(b)) return false;
			return rule.op === 'gt' ? a > b : a < b;
		}
		case 'before':
			return !!text && !!rule.value && text.slice(0, 10) < rule.value;
		case 'after':
			return !!text && !!rule.value && text.slice(0, 10) > rule.value;
		case 'overdue':
			return !!text && text.slice(0, 10) < today && it.state === 'OPEN';
	}
}

/** The colours for one item: the first matching row rule, and per column the first matching cell rule. */
export function formatFor(rules: FormatRule[], it: Item, space: Sp, titles: Map<string, string> = new Map(), fields: CustomField[] = [], today?: string): { row: RuleColor | null; cells: Record<string, RuleColor> } {
	let row: RuleColor | null = null;
	const cells: Record<string, RuleColor> = {};
	for (const r of rules) {
		if (r.target === 'row' && row) continue;
		if (r.target === 'cell' && cells[r.field]) continue;
		if (!matches(r, it, space, titles, fields, today)) continue;
		if (r.target === 'row') row = r.color;
		else cells[r.field] = r.color;
	}
	return { row, cells };
}

/** A rule as a sentence, for the rules list and screen readers. */
export function describeRule(r: FormatRule, fields: CustomField[] = []): string {
	const op = RULE_OPS.find((o) => o.id === r.op);
	const what = r.target === 'row' ? 'row' : 'cell';
	return `${columnLabel(r.field as ColumnId, fields)} ${op?.label ?? r.op}${op?.needsValue ? ` ${r.value ?? ''}` : ''}: ${RULE_COLORS.find((c) => c.id === r.color)?.label.toLowerCase() ?? r.color} ${what}`;
}

/** A new rule is valid when its value is set (for ops that take one). */
export function ruleValid(r: Pick<FormatRule, 'op' | 'value' | 'field'>): boolean {
	const op = RULE_OPS.find((o) => o.id === r.op);
	if (!op) return false;
	if ((r.op === 'before' || r.op === 'after' || r.op === 'overdue') && !isDateField(r.field)) return false;
	return !op.needsValue || !!r.value?.trim();
}
