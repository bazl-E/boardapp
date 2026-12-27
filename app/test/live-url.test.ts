import { describe, expect, it } from 'vitest';
import { liveSearch, trackNavigation } from '../src/lib/liveUrl';

const u = (p: string) => new URL(p, 'http://x.test');
const later = () => {
	let ok!: () => void, fail!: (e: Error) => void;
	const p = new Promise<void>((a, b) => ((ok = a), (fail = b)));
	return { p, ok, fail };
};
const now = u('/s/APP/board?lanes=assignee&q=a');

describe('the address a change builds on', () => {
	it('is the page being opened while a navigation on the same page is under way, then the page shown', async () => {
		expect(liveSearch(now)).toBe('?lanes=assignee&q=a');
		const n = later();
		trackNavigation(u('/s/APP/board?q=a'), n.p);
		expect(liveSearch(now)).toBe('?q=a');
		n.ok();
		await n.p;
		expect(liveSearch(now)).toBe('?lanes=assignee&q=a');
	});

	it('a navigation to another page does not count', async () => {
		const n = later();
		trackNavigation(u('/s/APP/list?q=b'), n.p);
		expect(liveSearch(now)).toBe('?lanes=assignee&q=a');
		n.ok();
		await n.p;
	});

	it('a replaced navigation that ends late does not clear the newer one', async () => {
		const first = later();
		const second = later();
		trackNavigation(u('/s/APP/board?q=1'), first.p);
		trackNavigation(u('/s/APP/board?q=2'), second.p);
		first.fail(new Error('replaced'));
		await first.p.catch(() => undefined);
		expect(liveSearch(now)).toBe('?q=2');
		second.ok();
		await second.p;
		expect(liveSearch(now)).toBe('?lanes=assignee&q=a');
	});
});
