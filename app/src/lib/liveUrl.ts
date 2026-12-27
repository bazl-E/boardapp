/**
 * The address a change should build on. `page.url` still holds the old address while a navigation is under way, so two
 * quick changes (clear the search, then pick a grouping) both started from it and the second undid the first.
 */
let target: URL | null = null;

/** Root calls this for every navigation inside the app; `complete` settles when it is done or was replaced. */
export function trackNavigation(to: URL | null | undefined, complete: Promise<unknown>): void {
	target = to ?? null;
	const mine = target;
	const done = () => {
		if (target === mine) target = null;
	};
	complete.then(done, done);
}

/** The query of the page being opened when it is this same page, else of the page shown now. */
export function liveSearch(now: Pick<URL, 'pathname' | 'search'>): string {
	const { pathname, search } = now;
	return target && target.pathname === pathname ? target.search : search;
}
