// Wave 5 batch G, work log and time tracking (mock, rows 91 and 189): log work through the dialog (the time fields
// are created on first use), the Work log tab with edit and delete, marker comments kept out of Comments, the time
// tracking bar with an editable estimate, time columns in the list, the Time report with CSV export, and read-only
// people who cannot log.
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { confirmDialog, expect, seedWith, SPACE, test } from './fixtures';

async function openPage(page: Page, n: number) {
	await page.goto(`/s/${SPACE}/item/${n}`);
	await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
}

async function logWork(page: Page, spent: string, note = '', remaining?: string) {
	const d = page.getByRole('dialog', { name: /^Log work on APP-/ });
	await expect(d).toBeVisible();
	await d.getByRole('textbox', { name: 'Time spent' }).fill(spent);
	if (remaining !== undefined) {
		await d.getByRole('radio', { name: 'Set to' }).check();
		await d.getByRole('textbox', { name: 'Remaining time' }).fill(remaining);
	}
	if (note) await d.getByRole('textbox', { name: /^Note/ }).fill(note);
	await d.getByRole('button', { name: 'Log work', exact: true }).click();
	await expect(d).toBeHidden();
}

const mockComments = (page: Page, iid: string) =>
	page.evaluate((id) => {
		const m = (window as unknown as { __mock: { spaces: Map<string, { comments: Record<string, { id: string; body: string }[]> }> } }).__mock;
		return JSON.parse(JSON.stringify(m.spaces.get('sp_app')!.comments[id] ?? []));
	}, iid) as Promise<{ id: string; body: string }[]>;

test.describe('work log and time tracking', () => {
	test('W5G-1 log work from the Work log tab: fields created on first use, entry saved as a hidden comment', async ({ page }) => {
		await openPage(page, 7);
		await expect(page.getByTestId('time-logged')).toHaveText('No time logged');
		await page.getByRole('tab', { name: 'Work log' }).click();
		await expect(page.getByTestId('work-log-empty')).toBeVisible();
		await expect(page.getByText('The first time someone logs work, the Original estimate, Time spent and Remaining fields are added')).toBeVisible();
		await page.getByTestId('work-log-empty').getByRole('button', { name: 'Log time' }).click();
		await expect(page.getByRole('dialog', { name: 'Log work on APP-7' })).toContainText('also adds the Original estimate, Time spent and Remaining fields');
		await logWork(page, '2h 30m', 'Traced the redirect');

		const entry = page.getByTestId('work-log-entry');
		await expect(entry).toHaveCount(1);
		await expect(entry).toContainText('alex-dev logged 2h 30m');
		await expect(entry).toContainText('Traced the redirect');
		await expect(page.getByTestId('work-log-totals')).toContainText('2h 30m logged');
		await expect(page.getByTestId('time-logged')).toHaveText('2h 30m logged');

		// Stored as a GitHub comment with the hidden marker.
		const comments = await mockComments(page, 'I_7');
		const marker = comments.find((c) => c.body.includes('<!-- boardapp:worklog'));
		expect(marker?.body).toContain('Logged 2h 30m on');
		expect(marker?.body).toContain('Traced the redirect');

		// The marker comment stays out of the Comments tab; the All tab shows it as a logged-work row.
		await page.getByRole('tab', { name: 'Comments' }).click();
		await expect(page.getByTestId('activity-list')).not.toContainText('Logged 2h 30m');
		await expect(page.getByTestId('activity-list')).not.toContainText('boardapp:worklog');
		await page.getByRole('tab', { name: 'All' }).click();
		await expect(page.getByTestId('activity-worklog')).toContainText('2h 30m');
	});

	test('W5G-2 estimate in the time tracking bar; remaining drops, edit and delete recount it', async ({ page }) => {
		await openPage(page, 9);
		await page.getByRole('button', { name: /^Original estimate: none/ }).click();
		const est = page.getByRole('textbox', { name: 'Original estimate' });
		await est.fill('1d');
		await est.press('Enter');
		await expect(page.getByTestId('time-remaining')).toHaveText('1d remaining');
		await expect(page.getByRole('button', { name: /^Original estimate: 1d/ })).toBeVisible();

		await page.getByTestId('time-tracking').getByRole('button', { name: 'Log time' }).click();
		await logWork(page, '2h');
		await expect(page.getByTestId('time-remaining')).toHaveText('6h remaining');
		await expect(page.getByTestId('time-logged')).toHaveText('2h logged');

		await page.getByRole('tab', { name: 'Work log' }).click();
		await page.getByRole('button', { name: 'Edit the entry of 2h by alex-dev' }).click();
		const d = page.getByRole('dialog', { name: 'Edit work log entry on APP-9' });
		await d.getByRole('textbox', { name: 'Time spent' }).fill('3h');
		await d.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(d).toBeHidden();
		await expect(page.getByTestId('time-remaining')).toHaveText('5h remaining');
		await expect(page.getByTestId('work-log-entry')).toContainText('logged 3h');

		// Setting remaining by hand restarts the count from that value.
		await page.getByTestId('work-log').getByRole('button', { name: 'Log time' }).click();
		await logWork(page, '1h', 'Review', '2h');
		await expect(page.getByTestId('time-remaining')).toHaveText('2h remaining');
		await expect(page.getByTestId('time-logged')).toHaveText('4h logged');

		await page.getByRole('button', { name: 'Delete the entry of 1h by alex-dev' }).click();
		await confirmDialog(page, 'Delete this work log entry?').getByRole('button', { name: 'Delete entry' }).click();
		await expect(page.getByTestId('work-log-entry')).toHaveCount(1);
		await expect(page.getByTestId('time-remaining')).toHaveText('5h remaining');
		await expect(page.getByTestId('time-logged')).toHaveText('3h logged');
	});

	test('W5G-3 bad durations are refused in the dialog', async ({ page }) => {
		await openPage(page, 9);
		await page.getByTestId('time-tracking').getByRole('button', { name: 'Log time' }).click();
		const d = page.getByRole('dialog', { name: 'Log work on APP-9' });
		await d.getByRole('textbox', { name: 'Time spent' }).fill('soon');
		await d.getByRole('button', { name: 'Log work', exact: true }).click();
		await expect(d.getByRole('alert')).toBeVisible();
		await expect(d).toBeVisible();
		expect((await mockComments(page, 'I_9')).some((c) => c.body.includes('boardapp:worklog'))).toBe(false);
	});

	test('W5G-4 time columns in the list and the Time report with CSV export (row 189)', async ({ page }) => {
		await openPage(page, 7);
		await page.getByTestId('time-tracking').getByRole('button', { name: 'Log time' }).click();
		await logWork(page, '1d 2h', 'Big push');

		await page.goto(`/s/${SPACE}/list`);
		await page.getByRole('button', { name: 'Choose columns' }).click();
		await page.getByRole('textbox', { name: 'Find a field' }).fill('time');
		await page.getByRole('checkbox', { name: 'Time spent', exact: true }).check();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('columnheader', { name: /Time spent/ })).toBeVisible();
		await expect(page.getByRole('row').filter({ hasText: 'APP-7' })).toContainText('1d 2h');

		await page.goto(`/s/${SPACE}/reports?view=time`);
		const report = page.getByTestId('time-report');
		await expect(report).toBeVisible();
		await expect(page.getByTestId('time-total')).toHaveText('1d 2h');
		await expect(page.getByTestId('time-by-person')).toContainText('alex-dev');
		const [dl] = await Promise.all([page.waitForEvent('download'), report.getByRole('button', { name: 'Export CSV' }).click()]);
		expect(dl.suggestedFilename()).toMatch(/^APP-time-report-.+\.csv$/);
		const csv = readFileSync((await dl.path())!, 'utf8');
		expect(csv).toContain('alex-dev');
		expect(csv).toContain('APP-7');
	});

	test('W5G-5 the Time report has an empty state', async ({ page }) => {
		await page.goto(`/s/${SPACE}/reports?view=time`);
		await expect(page.getByTestId('time-report-empty')).toBeVisible();
	});

	test('W5G-6 people with read access see the log but cannot log time', async ({ page }) => {
		await seedWith(page, `m.spaces.get('sp_app').permission = 'read';`);
		await openPage(page, 7);
		await expect(page.getByTestId('time-tracking')).toContainText('Logging time and changing the estimate need write access to this space.');
		await expect(page.getByTestId('time-tracking').getByRole('button', { name: 'Log time' })).toHaveCount(0);
		await page.getByRole('tab', { name: 'Work log' }).click();
		await expect(page.getByText('You can read the work log. Logging time needs write access to this space.')).toBeVisible();
		await expect(page.getByTestId('work-log').getByRole('button', { name: 'Log time' })).toHaveCount(0);
	});
});
