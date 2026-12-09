// Calm drag and drop (user report): no layout shift when a drag starts, status zones only as an overlay on hovered
// multi-status columns, drops stay where they land, reduced motion turns the animations off.
import type { Locator, Page } from '@playwright/test';
import { test, expect, gotoBoard, gotoBacklog, column, card, cardKeys, mockItem, row, SID } from './fixtures';

type Box = { x: number; y: number; width: number; height: number };
type MockWin = { __mock: { spaces: Map<string, { items: { key: string }[] }>; touch: (s: unknown, it: unknown, by: string) => void } };

/** Boxes of every card link and every column heading, keyed by accessible name. */
async function layout(page: Page, skip: string): Promise<Map<string, Box>> {
	const out = new Map<string, Box>();
	for (const l of await page.getByRole('link', { name: /^APP-\d+,/ }).all()) {
		const name = (await l.getAttribute('aria-label')) ?? '';
		if (name.startsWith(`${skip},`)) continue;
		const b = await l.boundingBox();
		if (b) out.set(name.split(',')[0]!, b);
	}
	for (const h of await page.getByRole('heading', { level: 2 }).all()) {
		const b = await h.boundingBox();
		if (b) out.set(`h2:${(await h.textContent())?.trim()}`, b);
	}
	return out;
}

function maxShift(a: Map<string, Box>, b: Map<string, Box>): number {
	let m = 0;
	for (const [k, x] of a) {
		const y = b.get(k);
		if (!y) return Infinity;
		m = Math.max(m, Math.abs(x.x - y.x), Math.abs(x.y - y.y), Math.abs(x.width - y.width), Math.abs(x.height - y.height));
	}
	return m;
}

async function pickUp(page: Page, from: Locator) {
	const a = (await from.boundingBox())!;
	await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
	await page.mouse.down();
	await page.mouse.move(a.x + a.width / 2 + 4, a.y + a.height / 2 + 4, { steps: 3 });
	await page.waitForTimeout(250);
}
async function hoverAt(page: Page, target: Locator, fy = 0.5) {
	const b = (await target.boundingBox())!;
	await page.mouse.move(b.x + b.width / 2, b.y + b.height * fy, { steps: 12 });
	await page.waitForTimeout(150);
	await page.mouse.move(b.x + b.width / 2, b.y + b.height * fy + 1);
	await page.waitForTimeout(100);
}
const zones = (page: Page) => page.locator('[data-status-zones]');
const zone = (page: Page, status: string) => page.locator(`[data-drop-zone="${status}"]`);

test.describe('calm drag and drop', () => {
	test('DND-1 picking up a card moves no other card and no column header', async ({ page }) => {
		await gotoBoard(page);
		const before = await layout(page, 'APP-9');
		await pickUp(page, card(page, 'APP-9'));
		const after = await layout(page, 'APP-9');
		const shift = maxShift(before, after);
		console.log(`DND-1 layout shift at drag start: ${shift}px over ${before.size} boxes`);
		expect(shift).toBeLessThanOrEqual(1);
		await expect(zones(page)).toHaveCount(0); // To Do maps one status: no zone labels
		await page.mouse.up();
	});

	test('DND-2 status zones appear only over a hovered multi-status column, as an overlay', async ({ page }) => {
		await gotoBoard(page);
		const ip = column(page, 'In Progress');
		const ipCards = async () => Promise.all((await cardKeys(ip)).map(async (k) => (await card(ip, k).boundingBox())!));
		const cardsBefore = await ipCards();
		await pickUp(page, card(page, 'APP-9'));
		await expect(zones(page)).toHaveCount(0);
		await hoverAt(page, column(page, 'Done'));
		await expect(zones(page)).toHaveCount(0); // single-status column
		await hoverAt(page, ip);
		await expect(zones(page)).toHaveCount(1);
		await expect(zone(page, 'st_prog')).toBeVisible();
		await expect(zone(page, 'st_review')).toBeVisible();
		await expect(ip.locator('[data-status-zones]')).toHaveCount(1);
		// The overlay does not push the column's cards down: the top card stays put (only the placeholder at the
		// pointer, under the overlay, makes room below it).
		const cardsDuring = await ipCards();
		expect(Math.abs(cardsBefore[0]!.y - cardsDuring[0]!.y)).toBeLessThanOrEqual(1);
		const z = (await zones(page).boundingBox())!;
		expect(z.y).toBeGreaterThanOrEqual((await ip.boundingBox())!.y + 30); // below the header, not above the cards
		expect(Math.abs(cardsBefore[0]!.y - z.y)).toBeLessThanOrEqual(12);
		await hoverAt(page, column(page, 'Done'));
		await expect(zones(page)).toHaveCount(0);
		await hoverAt(page, column(page, 'To Do'));
		await page.mouse.up();
		await expect.poll(async () => (await mockItem(page, 'APP-9')).statusId).toBe('st_todo');
	});

	test("DND-3 the card's own column offers no zone for the status it already has", async ({ page }) => {
		await gotoBoard(page);
		const ip = column(page, 'In Progress');
		await pickUp(page, card(page, 'APP-6')); // In Progress status
		await hoverAt(page, ip, 0.75);
		await expect(zone(page, 'st_review')).toBeVisible();
		await expect(zone(page, 'st_prog')).toHaveCount(0);
		await hoverAt(page, zone(page, 'st_review'));
		await page.mouse.up();
		await expect.poll(async () => (await mockItem(page, 'APP-6')).statusId).toBe('st_review');
	});

	test('DND-4 a drop lands at the shown index and stays there after a live hint', async ({ page }) => {
		await gotoBoard(page);
		const todo = column(page, 'To Do');
		await pickUp(page, card(todo, 'APP-14'));
		await hoverAt(page, card(todo, 'APP-7'), 0.1);
		await page.mouse.up();
		const want = ['APP-14', 'APP-7', 'APP-9', 'APP-12'];
		await expect.poll(() => cardKeys(todo)).toEqual(want);
		await page.waitForTimeout(400);
		const landed = (await card(todo, 'APP-14').boundingBox())!;
		// A teammate touches the moved card and a neighbour: live hints, refetches.
		await page.evaluate(
			([sid]) => {
				const m = (window as unknown as MockWin).__mock;
				const s = m.spaces.get(sid!)!;
				for (const k of ['APP-14', 'APP-7']) m.touch(s, s.items.find((x) => x.key === k)!, 'riya-k');
			},
			[SID]
		);
		// Sample the card for a second: it must not move again.
		const ys = new Set<number>();
		for (let i = 0; i < 10; i++) {
			await page.waitForTimeout(100);
			ys.add(Math.round((await card(todo, 'APP-14').boundingBox())!.y));
		}
		expect([...ys]).toEqual([Math.round(landed.y)]);
		expect(await cardKeys(todo)).toEqual(want);
		await page.reload();
		await expect.poll(() => cardKeys(column(page, 'To Do'))).toEqual(want);
	});

	test('DND-5 reduced motion: no animations while dragging', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await gotoBoard(page);
		const todo = column(page, 'To Do');
		await pickUp(page, card(todo, 'APP-12'));
		const b = (await card(todo, 'APP-7').boundingBox())!;
		await page.mouse.move(b.x + b.width / 2, b.y + 4, { steps: 6 });
		const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
		expect(running).toBe(0);
		await page.mouse.up();
		await expect.poll(() => cardKeys(todo)).toEqual(['APP-12', 'APP-7', 'APP-9', 'APP-14']);
	});

	test('DND-6 backlog: picking up a row moves no other row, and the drop into a sprint stays', async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 1500 }); // the backlog and both sprints on screen at once
		await gotoBacklog(page);
		const bl = page.getByRole('region', { name: 'Backlog' });
		const rows = async () => {
			const out: Box[] = [];
			for (const l of await page.locator('a[href*="/item/"]').all()) if (!(await l.getAttribute('href'))!.endsWith('/item/20')) out.push((await l.boundingBox())!);
			expect(out.length).toBeGreaterThan(10);
			return out;
		};
		const before = await rows();
		await pickUp(page, row(bl, 'APP-20'));
		const after = await rows();
		expect(after.length).toBe(before.length);
		for (let i = 0; i < before.length; i++) expect(Math.abs(before[i]!.y - after[i]!.y)).toBeLessThanOrEqual(1);
		const s2 = page.getByRole('region', { name: /Sprint 2/ });
		await hoverAt(page, row(s2, 'APP-16'), 0.9);
		await page.mouse.up();
		await expect(row(s2, 'APP-20')).toBeVisible();
		const y0 = Math.round((await row(s2, 'APP-20').boundingBox())!.y);
		for (let i = 0; i < 6; i++) {
			await page.waitForTimeout(100);
			expect(Math.round((await row(s2, 'APP-20').boundingBox())!.y)).toBe(y0);
		}
		await expect.poll(async () => (await mockItem(page, 'APP-20')).sprintId).toBe('it_2');
	});
});
