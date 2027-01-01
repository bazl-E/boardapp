/**
 * Saves changes to one settings object one after another.
 *
 * The screen shows the server's last answer plus every change still on its way, and each save is built on that last
 * answer. So a slow answer to an earlier change never undoes a later one, on screen or on the server, and a change that
 * fails is taken back without touching the others.
 */
export function saveQueue<T extends object>(opts: {
	/** What the screen shows now; read when nothing is on its way. */
	read: () => T | undefined;
	show: (value: T) => void;
	send: (value: T, patch: Partial<T>) => Promise<T>;
	/** Changes that only show once the server has answered. */
	quiet?: (patch: Partial<T>) => boolean;
}): (fallback: T, patch: Partial<T>) => Promise<T> {
	let base: T;
	let waiting: Partial<T>[] = [];
	let chain: Promise<unknown> = Promise.resolve();
	const draw = () => opts.show(waiting.filter((p) => !opts.quiet?.(p)).reduce<T>((v, p) => ({ ...v, ...p }), base));

	return (fallback, patch) => {
		if (!waiting.length) base = opts.read() ?? fallback;
		waiting = [...waiting, patch];
		draw();
		const run = chain.then(async () => {
			try {
				base = await opts.send({ ...base, ...patch }, patch);
				return base;
			} finally {
				waiting = waiting.filter((p) => p !== patch);
				draw();
			}
		});
		chain = run.catch(() => {});
		return run;
	};
}
