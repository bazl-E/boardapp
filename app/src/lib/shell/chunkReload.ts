// After a new build is deployed, an open tab still points at the old lazy-loaded chunks, which are gone.
// Reload the page once to pick up the new build; a guard stops a reload loop when the chunk really is broken.

const KEY = 'boardapp-chunk-reload-at';
/** A second failure within this window after a reload does not reload again. */
export const RELOAD_GUARD_MS = 60_000;

const CHUNK_ERROR = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|Loading chunk .* failed/i;

export function isChunkError(reason: unknown): boolean {
	const msg = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : '';
	return CHUNK_ERROR.test(msg);
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Whether to reload now; records the reload time when it says yes. */
export function shouldReload(store: Store | null, now = Date.now()): boolean {
	try {
		const last = Number(store?.getItem(KEY) ?? 0);
		if (last && now - last < RELOAD_GUARD_MS) return false;
		store?.setItem(KEY, String(now));
		return true;
	} catch {
		return false; // no storage: never risk a loop
	}
}

function session(): Store | null {
	try {
		return sessionStorage;
	} catch {
		return null;
	}
}

/** Installs the listeners; returns a cleanup function. `onGiveUp` runs when the guard blocks a second reload. */
export function installChunkReload(onGiveUp: () => void, reload: () => void = () => location.reload()): () => void {
	const handle = (e: Event, reason: unknown) => {
		if (!isChunkError(reason) && e.type !== 'vite:preloadError') return;
		e.preventDefault();
		if (shouldReload(session())) reload();
		else onGiveUp();
	};
	const onPreload = (e: Event) => handle(e, (e as Event & { payload?: unknown }).payload);
	const onRejection = (e: PromiseRejectionEvent) => handle(e, e.reason);
	const onError = (e: ErrorEvent) => handle(e, e.error ?? e.message);
	window.addEventListener('vite:preloadError', onPreload);
	window.addEventListener('unhandledrejection', onRejection);
	window.addEventListener('error', onError);
	return () => {
		window.removeEventListener('vite:preloadError', onPreload);
		window.removeEventListener('unhandledrejection', onRejection);
		window.removeEventListener('error', onError);
	};
}
