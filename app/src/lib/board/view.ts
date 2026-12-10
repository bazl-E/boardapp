// Board view (rows 29 to 32): layout options (column size, scroll mode, hidden card fields) and the shared saved view
// (layout plus starting filters, grouping and collapsed columns) kept in the board's config entry. A person's
// changes stay local (URL, this browser) until an admin saves them for everyone; Save and Reset show only while
// the current view differs from the saved one.
import type { Board, BoardView } from '@boardapp/shared';
import { CARD_DEFAULT_FIELDS } from '@boardapp/shared';
import { FILTER_PARAMS } from '#lib/filterUrl.js';
import { savedLaneMode } from './swimlanes';

export type CardField = (typeof CARD_DEFAULT_FIELDS)[number];
export const CARD_FIELD_LABELS: Record<CardField, string> = {
	labels: 'Labels',
	epic: 'Parent (epic)',
	due: 'Due date',
	subtasks: 'Sub-task count',
	points: 'Story points',
	priority: 'Priority',
	assignee: 'Assignee'
};

export interface Layout {
	columnSize: 'fixed' | 'flex';
	scroll: 'column' | 'board';
	hide: CardField[];
}
export interface ViewState extends Layout {
	/** Filter params of the URL, normalised (see `filterString`). */
	filter: string;
	lanes: string;
	/** Collapsed column names. */
	collapsed: string[];
}

export const DEFAULT_LAYOUT: Layout = { columnSize: 'fixed', scroll: 'column', hide: [] };

/** The filter part of a query string, in a stable order, so two URLs with the same filters compare equal. */
export function filterString(sp: Pick<URLSearchParams, 'get'>): string {
	const out = new URLSearchParams();
	for (const p of [...FILTER_PARAMS].sort()) {
		const v = sp.get(p);
		if (v) out.set(p, v);
	}
	return out.toString();
}

/** True when the URL names any filter or a grouping (the person chose a view, so the saved filters are not applied). */
export function urlHasView(sp: Pick<URLSearchParams, 'get'>): boolean {
	return !!filterString(sp) || !!sp.get('lanes');
}

/** The saved layout of a board, defaults filled in. */
export function savedLayout(board: Pick<Board, 'view'>): Layout {
	const v = board.view ?? {};
	return { columnSize: v.columnSize ?? 'fixed', scroll: v.scroll ?? 'column', hide: sortHide(v.hide ?? []) };
}

/** The saved view of a board, defaults filled in. */
export function savedView(board: Pick<Board, 'view' | 'swimlanes'>): ViewState {
	const v = board.view ?? {};
	return { ...savedLayout(board), filter: v.filter ?? '', lanes: savedLaneMode(board), collapsed: [...(v.collapsed ?? [])].sort() };
}

const sortHide = (h: readonly string[]) => CARD_DEFAULT_FIELDS.filter((f) => h.includes(f));

/** The layout in effect: the person's draft over the saved layout. */
export function effectiveLayout(board: Pick<Board, 'view'>, draft: Partial<Layout> | null): Layout {
	const base = savedLayout(board);
	if (!draft) return base;
	return {
		columnSize: draft.columnSize === 'flex' || draft.columnSize === 'fixed' ? draft.columnSize : base.columnSize,
		scroll: draft.scroll === 'board' || draft.scroll === 'column' ? draft.scroll : base.scroll,
		hide: Array.isArray(draft.hide) ? sortHide(draft.hide) : base.hide
	};
}

/** The fields of a view that differ from another (empty when they are the same). */
export function viewDiff(a: ViewState, b: ViewState): (keyof ViewState)[] {
	const out: (keyof ViewState)[] = [];
	if (a.columnSize !== b.columnSize) out.push('columnSize');
	if (a.scroll !== b.scroll) out.push('scroll');
	if (sortHide(a.hide).join() !== sortHide(b.hide).join()) out.push('hide');
	if (a.filter !== b.filter) out.push('filter');
	if (a.lanes !== b.lanes) out.push('lanes');
	if ([...a.collapsed].sort().join('\n') !== [...b.collapsed].sort().join('\n')) out.push('collapsed');
	return out;
}

/** The config entry for a view: defaults are left out so the README stays small; undefined when everything is default. */
export function toConfigView(v: ViewState, board: Pick<Board, 'swimlanes'>): BoardView | undefined {
	const out: BoardView = {};
	if (v.columnSize !== 'fixed') out.columnSize = v.columnSize;
	if (v.scroll !== 'column') out.scroll = v.scroll;
	if (v.hide.length) out.hide = sortHide(v.hide);
	if (v.filter) out.filter = v.filter.slice(0, 1000);
	if (v.lanes && v.lanes !== savedLaneMode({ swimlanes: board.swimlanes })) out.lanes = v.lanes;
	if (v.collapsed.length) out.collapsed = [...v.collapsed].sort().slice(0, 30);
	return Object.keys(out).length ? out : undefined;
}

/* The person's layout draft, per board in this browser. */
const key = (boardKey: string) => `boardapp:board-layout:${boardKey}`;
export function loadLayoutDraft(boardKey: string): Partial<Layout> | null {
	try {
		const raw = localStorage.getItem(key(boardKey));
		const v = raw ? (JSON.parse(raw) as unknown) : null;
		return v && typeof v === 'object' ? (v as Partial<Layout>) : null;
	} catch {
		return null;
	}
}
export function saveLayoutDraft(boardKey: string, draft: Partial<Layout> | null): void {
	try {
		if (draft) localStorage.setItem(key(boardKey), JSON.stringify(draft));
		else localStorage.removeItem(key(boardKey));
	} catch {
		/* storage unavailable: the layout lasts until reload */
	}
}
