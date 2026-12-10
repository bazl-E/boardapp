// Folded list groups, remembered per person, per space and per grouping in this browser (like board swimlanes).
// Every storage access is guarded: a private window or blocked storage just forgets the folds on reload.

/** At most this many folded groups are kept per list (old ones drop off). */
export const MAX_FOLDS = 200;

export function groupFoldsKey(login: string, spaceKey: string, groupBy: string): string {
	return `boardapp:list-folds:${login || 'anon'}:${spaceKey}:${groupBy}`;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
function store(): Store | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

export function loadGroupFolds(key: string, s: Store | null = store()): string[] {
	try {
		const v = JSON.parse(s?.getItem(key) ?? '[]') as unknown;
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(-MAX_FOLDS) : [];
	} catch {
		return [];
	}
}

export function saveGroupFolds(key: string, folded: Iterable<string>, s: Store | null = store()): void {
	try {
		const list = [...new Set(folded)].slice(-MAX_FOLDS);
		if (list.length) s?.setItem(key, JSON.stringify(list));
		else s?.removeItem(key);
	} catch {
		/* full or blocked: the folds last for this visit */
	}
}
