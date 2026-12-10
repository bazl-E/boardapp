// The list view people work from (gap row 112): columns, widths, sort, grouping, hide done, nesting and format
// rules. Admins save it for everyone (space config `listView`); anyone can keep their own in this browser.
// Unsaved changes show Save and Reset.
import type { ListView, SpaceConfig } from '@boardapp/shared';
import { ListView as ListViewSchema } from '@boardapp/shared';
import { cleanColumns, DEFAULT_COLUMNS, loadColumns } from './columns';

export const DEFAULT_VIEW: ListView = { columns: DEFAULT_COLUMNS, widths: {}, sort: null, group: null, hideDone: false, nest: false, rules: [] };

/** Fill the optional parts, so two views compare field by field. */
export function normalizeView(v: Partial<ListView> | null | undefined): ListView {
	return {
		columns: cleanColumns(v?.columns ?? DEFAULT_COLUMNS),
		widths: { ...(v?.widths ?? {}) },
		sort: v?.sort ?? null,
		group: v?.group && v.group !== 'none' ? v.group : null,
		hideDone: !!v?.hideDone,
		nest: !!v?.nest,
		rules: [...(v?.rules ?? [])]
	};
}

export function sameView(a: ListView, b: ListView): boolean {
	const x = normalizeView(a);
	const y = normalizeView(b);
	const sortKeys = (o: Record<string, number> | undefined) => Object.entries(o ?? {}).sort(([p], [q]) => p.localeCompare(q));
	return (
		JSON.stringify(x.columns) === JSON.stringify(y.columns) &&
		JSON.stringify(sortKeys(x.widths)) === JSON.stringify(sortKeys(y.widths)) &&
		x.sort === y.sort &&
		x.group === y.group &&
		x.hideDone === y.hideDone &&
		x.nest === y.nest &&
		JSON.stringify(x.rules) === JSON.stringify(y.rules)
	);
}

const keyOf = (space: string) => `boardapp.list.view.${space}`;
const oldKeyOf = (space: string) => `boardapp.list.columns.${space}`;

/** A person's own saved view for a space, or null. Older saves held only the columns. */
export function loadPersonal(space: string, store: Pick<Storage, 'getItem'> | null = safeStorage()): ListView | null {
	if (!store) return null;
	try {
		const raw = store.getItem(keyOf(space));
		if (raw) {
			const r = ListViewSchema.safeParse(JSON.parse(raw));
			if (r.success) return normalizeView(r.data);
		}
		const old = store.getItem(oldKeyOf(space));
		return old ? normalizeView({ columns: loadColumns(old) }) : null;
	} catch {
		return null;
	}
}

export function savePersonal(space: string, v: ListView | null, store: Pick<Storage, 'setItem' | 'removeItem'> | null = safeStorage()): boolean {
	if (!store) return false;
	try {
		if (v) store.setItem(keyOf(space), JSON.stringify(normalizeView(v)));
		else store.removeItem(keyOf(space));
		store.removeItem(oldKeyOf(space));
		return true;
	} catch {
		return false;
	}
}

/** The view a person starts from: their own, else the space's shared one, else the default. */
export function baseView(personal: ListView | null, config: Pick<SpaceConfig, 'listView'>): { view: ListView; source: 'personal' | 'shared' | 'default' } {
	if (personal) return { view: normalizeView(personal), source: 'personal' };
	if (config.listView) return { view: normalizeView(config.listView), source: 'shared' };
	return { view: normalizeView(DEFAULT_VIEW), source: 'default' };
}

/** The view as stored in the config: empty parts left out, so the README stays small. */
export function compactView(v: ListView): ListView {
	const n = normalizeView(v);
	return {
		columns: n.columns,
		...(Object.keys(n.widths ?? {}).length ? { widths: n.widths } : {}),
		...(n.sort ? { sort: n.sort } : {}),
		...(n.group ? { group: n.group } : {}),
		...(n.hideDone ? { hideDone: true } : {}),
		...(n.nest ? { nest: true } : {}),
		...(n.rules?.length ? { rules: n.rules } : {})
	};
}

/** URL params for a view's sort, grouping, hide done and nesting (other params stay). */
export function applyViewParams(sp: URLSearchParams, v: ListView): URLSearchParams {
	const out = new URLSearchParams(sp);
	const set = (k: string, val: string | null) => (val ? out.set(k, val) : out.delete(k));
	set('sort', v.sort ?? null);
	set('group', v.group ?? null);
	set('done', v.hideDone ? 'hide' : null);
	set('nest', v.nest ? '1' : null);
	return out;
}

/** True when the URL says nothing about the view, so the saved view's settings apply. */
export function urlHasView(sp: Pick<URLSearchParams, 'has'>): boolean {
	return ['sort', 'group', 'done', 'nest'].some((k) => sp.has(k));
}

function safeStorage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}
