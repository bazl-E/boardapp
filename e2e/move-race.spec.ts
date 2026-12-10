// Reported in use (screen recording 2026-12-10): moving a card To Do -> In Progress -> To Do, the card jumped back to
// In Progress for a moment, then to To Do. On real GitHub each move takes seconds to confirm; the first move's reply
// landed after the second move and replaced it. Older replies and refreshes must not undo a newer change.
import { test, expect, gotoBoard, card, column, drag, mockItem } from './fixtures';

test('MR-1 a slow reply to an earlier move does not undo a later move', async ({ page }) => {
	await gotoBoard(page);
	await page.evaluate(() => {
		(window as unknown as { __mock: { slow: Record<string, number> } }).__mock.slow = { 'POST /items/:iid/rank': 1500 };
	});
	const from = await column(page, 'To Do');
	await expect(card(from, 'APP-7')).toBeVisible();
	await drag(page, card(page, 'APP-7'), column(page, 'In Progress'));
	await expect(card(column(page, 'In Progress'), 'APP-7')).toBeVisible();
	await drag(page, card(page, 'APP-7'), column(page, 'To Do'));
	await expect(card(column(page, 'To Do'), 'APP-7')).toBeVisible();
	// Watch until both replies are in: the card must stay in To Do the whole time.
	const seen = new Set<string>();
	for (let i = 0; i < 40; i++) {
		const inTodo = await card(column(page, 'To Do'), 'APP-7').count();
		const inProg = await card(column(page, 'In Progress'), 'APP-7').count();
		seen.add(inTodo ? 'todo' : inProg ? 'progress' : 'none');
		await page.waitForTimeout(100);
	}
	expect([...seen]).toEqual(['todo']);
	await expect.poll(async () => (await mockItem(page, 'APP-7')).statusId).toBe('st_todo');
});
