// Fields settings form helpers: the field types people pick (GitHub's own and our kinds), and the dependent
// dropdown tree as editable text, one parent option per line: `Web: Chrome, Safari`.
import type { CustomField, CustomKind } from '@boardapp/shared';
import { KIND_LABELS } from '@boardapp/shared/fieldKinds';

export type FieldTypeChoice = 'TEXT' | 'NUMBER' | 'DATE' | 'SINGLE_SELECT' | CustomKind;

export const FIELD_TYPE_CHOICES: { id: FieldTypeChoice; label: string; hint: string }[] = [
	{ id: 'TEXT', label: 'Short text', hint: 'One line of text.' },
	{ id: 'paragraph', label: KIND_LABELS.paragraph, hint: 'Several lines of text.' },
	{ id: 'NUMBER', label: 'Number', hint: 'A number.' },
	{ id: 'DATE', label: 'Date', hint: 'A day.' },
	{ id: 'timestamp', label: KIND_LABELS.timestamp, hint: 'A day and a time.' },
	{ id: 'SINGLE_SELECT', label: 'Single select', hint: 'One option from a list.' },
	{ id: 'cascade', label: KIND_LABELS.cascade, hint: 'An option, then an option that depends on it.' },
	{ id: 'checkbox', label: KIND_LABELS.checkbox, hint: 'Yes or no.' },
	{ id: 'url', label: KIND_LABELS.url, hint: 'A web address.' },
	{ id: 'people', label: KIND_LABELS.people, hint: 'One or more people of the space.' },
	{ id: 'labels', label: KIND_LABELS.labels, hint: 'Several labels, from a list or free.' },
	{ id: 'formula', label: KIND_LABELS.formula, hint: 'Computed from number fields; read only.' }
];

export const isKind = (c: FieldTypeChoice): c is CustomKind => !['TEXT', 'NUMBER', 'DATE', 'SINGLE_SELECT'].includes(c);

/** The type column of the fields table. */
export function fieldTypeLabel(f: Pick<CustomField, 'dataType' | 'kind'>): string {
	if (f.kind) return KIND_LABELS[f.kind];
	if (f.dataType === 'ITERATION') return 'Iteration';
	return FIELD_TYPE_CHOICES.find((c) => c.id === f.dataType)?.label ?? f.dataType;
}

/** `Web: Chrome, Safari` lines to a tree. Lines without a colon are parents with no children. */
export function parseTreeText(text: string): Record<string, string[]> {
	const out: Record<string, string[]> = {};
	for (const line of text.split('\n')) {
		const i = line.indexOf(':');
		const parent = (i < 0 ? line : line.slice(0, i)).trim();
		if (!parent) continue;
		const kids = i < 0 ? [] : line.slice(i + 1).split(',').map((k) => k.trim()).filter(Boolean);
		out[parent] = [...(out[parent] ?? []), ...kids];
	}
	return out;
}

export const treeText = (tree: Record<string, string[]> | undefined): string =>
	Object.entries(tree ?? {})
		.map(([p, kids]) => (kids.length ? `${p}: ${kids.join(', ')}` : p))
		.join('\n');

export const choicesFromText = (text: string): string[] => [...new Set(text.split(',').map((c) => c.trim()).filter(Boolean))];
