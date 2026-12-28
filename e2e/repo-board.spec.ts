// Repository boards (/gh/owner/repo): any GitHub repository's issues as a board. The website forwards
// boardapp.example.com/owner/repo here. Mock repositories (app/src/lib/repo/mock.ts): acme/app (public, in the APP
// space, you are admin), octo/hello (public, read-only for you), acme/web (private), acme/quiet (issues off),
// acme/big (230 open and 120 closed issues, pages of 100), acme/backlog (160 open; the 7 in progress are the oldest).
import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';

const column = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name},`) });
const card = (page: Page, n: number) => page.locator(`[data-issue="${n}"]`);
const signOut = (page: Page) => page.addInitScript(() => sessionStorage.setItem('boardapp-mock-signed-out', '1'));
const count = (page: Page) => page.getByTestId('repo-count');
/** Ticks one value in the Filter menu (it stays open; Escape closes it). */
async function pick(page: Page, name: string) {
	const dialog = page.getByRole('dialog', { name: 'Filter' });
	if (!(await dialog.isVisible())) await page.getByRole('button', { name: /^Filter( \(\d+\))?$/ }).click();
	await dialog.getByRole('checkbox', { name, exact: true }).click();
}

test('RB-1 a repository opens as a board with To do, In progress and Done, and a card opens beside it', async ({ page }) => {
	await page.goto('/gh/acme/app');
	await expect(page.getByRole('heading', { level: 1 })).toContainText('app');
	await expect(page.getByRole('link', { name: 'Open the APP space' })).toBeVisible();
	await expect(column(page, 'To do').locator('[data-issue]')).toHaveCount(3);
	await expect(column(page, 'In progress').locator('[data-issue]')).toHaveCount(3);
	// Closed as not planned (#18) is in Done with a grey badge, so the column, its header and the count line agree.
	await expect(column(page, 'Done').locator('[data-issue]')).toHaveCount(3);
	await expect(column(page, 'Done').locator('[data-col-count]')).toHaveText('3');
	await expect(count(page)).toHaveText('Showing 6 of 6 open and 3 of 3 closed issues');
	await expect(card(page, 18).getByText('Not planned')).toBeVisible();
	await expect(card(page, 17).getByText('Not planned')).toHaveCount(0);
	await pick(page, 'Done');
	await expect(column(page, 'Done').locator('[data-issue]')).toHaveCount(2);
	await expect(column(page, 'Done').locator('[data-col-count]')).toHaveText('2');
	await pick(page, 'Done');
	await pick(page, 'Closed as not planned');
	await expect(column(page, 'Done').locator('[data-issue]')).toHaveCount(1);
	await expect(card(page, 18)).toBeVisible();
	await expect(column(page, 'To do').locator('[data-issue]')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Clear filters' }).click();
	await expect(column(page, 'To do').locator('[data-issue]')).toHaveCount(3);

	await card(page, 11).click();
	await expect(page).toHaveURL(/\/gh\/acme\/app\/issues\/11$/);
	const panel = page.getByTestId('repo-issue-panel');
	await expect(panel.getByRole('heading', { name: 'Sign-in redirect loses the page you were on' })).toBeVisible();
	await expect(panel.getByText('I can reproduce this on Safari.')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(panel).toBeHidden();
	await expect(page).toHaveURL(/\/gh\/acme\/app$/);
	await expect(card(page, 11)).toBeFocused();
});

test('RB-2 moving: the Column picker closes an issue, dragging to In progress assigns you, To do unassigns', async ({ page }) => {
	await page.goto('/gh/acme/app/issues/12');
	const panel = page.getByTestId('repo-issue-panel');
	await panel.getByLabel('Column').selectOption('done');
	await expect(page.getByText('#12 moved to Done: closed.')).toBeVisible();
	await expect(column(page, 'Done').locator('[data-issue="12"]')).toBeVisible();
	await expect(panel.getByText('Closed', { exact: true })).toBeVisible();

	await card(page, 13).dragTo(column(page, 'In progress'));
	await expect(page.getByText('#13 moved to In progress: assigned to alex-dev.')).toBeVisible();
	await expect(column(page, 'In progress').locator('[data-issue="13"]')).toBeVisible();

	await card(page, 13).dragTo(column(page, 'To do'));
	await expect(page.getByText('#13 moved to To do: unassigned alex-dev.')).toBeVisible();
	// The change stays after a reload (it went to the mock GitHub).
	await page.reload();
	await expect(column(page, 'Done').locator('[data-issue="12"]')).toBeVisible();
});

test('RB-3 a refused move is put back', async ({ page }) => {
	await page.goto('/gh/acme/app');
	await expect(card(page, 12)).toBeVisible();
	await page.evaluate(() => ((window as unknown as { __mock: { failNext: string } }).__mock.failNext = 'PATCH /gh/:owner/:repo/issues/:n'));
	await card(page, 12).dragTo(column(page, 'Done'));
	await expect(page.getByText(/#12 was not changed/)).toBeVisible();
	await expect(column(page, 'To do').locator('[data-issue="12"]')).toBeVisible();
});

test('RB-4 signed out: read-only, with sign-in where a change would be', async ({ page }) => {
	await signOut(page);
	await page.goto('/gh/acme/app/issues/11');
	await expect(page.getByRole('link', { name: /Sign in/ }).first()).toBeVisible();
	await expect(page.getByTestId('repo-access')).toHaveText(/^Read only/);
	await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in with GitHub', exact: true })).toBeVisible();
	await expect(page.getByTestId('repo-access')).toHaveAttribute('title', /Sign in with GitHub to move cards/);
	const panel = page.getByTestId('repo-issue-panel');
	await expect(panel.getByRole('heading', { name: 'Sign-in redirect loses the page you were on' })).toBeVisible();
	await expect(panel.getByRole('link', { name: 'Sign in with GitHub to comment' })).toBeVisible();
	await expect(panel.getByLabel('Column')).toHaveCount(0);
	await expect(panel.getByRole('button', { name: 'Assign me' })).toHaveCount(0);

	// A drag that is refused at once (Playwright's dragTo would wait for a drop that never comes).
	await card(page, 12).dispatchEvent('dragstart', { dataTransfer: await page.evaluateHandle(() => new DataTransfer()) });
	await expect(page.getByText('Sign in with GitHub to move cards.')).toBeVisible();
	await expect(column(page, 'To do').locator('[data-issue="12"]')).toBeVisible();
	// Sign in comes back to the same board.
	await page.getByRole('link', { name: 'Sign in with GitHub to comment' }).click();
	await expect(page).toHaveURL(/\/gh\/acme\/app\/issues\/11/);
	await expect(page.getByTestId('repo-issue-panel').getByLabel('Column')).toBeVisible();
});

test('RB-5 signed out, a private repository says so and offers sign-in', async ({ page }) => {
	await signOut(page);
	await page.goto('/gh/acme/web');
	await expect(page.getByRole('heading', { name: 'acme/web did not open' })).toBeVisible();
	await expect(page.getByText(/it is private\. Sign in with GitHub/)).toBeVisible();
});

test('RB-6 read access: comment and open issues, but no moving', async ({ page }) => {
	await page.goto('/gh/octo/hello/issues/1');
	await expect(page.getByTestId('repo-access')).toHaveText(/^Read access/);
	await expect(page.getByTestId('repo-access')).toHaveAttribute('title', /Moving cards needs write access to this repository/);
	const panel = page.getByTestId('repo-issue-panel');
	await expect(panel.getByLabel('Column')).toHaveCount(0);
	await panel.getByLabel('Comment').fill('Works on **Node 24** here');
	await panel.getByRole('button', { name: 'Comment' }).click();
	await expect(panel.getByText('Works on Node 24 here')).toBeVisible();
	await expect(card(page, 1)).toContainText('1');

	await page.getByRole('button', { name: 'New issue' }).click();
	const dialog = page.getByRole('dialog', { name: 'New issue in octo/hello' });
	await dialog.getByLabel('Title').fill('Typo in the docs');
	await page.getByRole('button', { name: 'Open issue' }).click();
	await expect(page.getByText('Opened #4 on GitHub.')).toBeVisible();
	await expect(page).toHaveURL(/\/gh\/octo\/hello\/issues\/4$/);
	await expect(panel.getByRole('heading', { name: 'Typo in the docs' })).toBeVisible();
});

test('RB-7 search, label and assignee filters; a repository with issues off says so', async ({ page }) => {
	await page.goto('/gh/acme/app');
	await page.getByPlaceholder('Search this board').fill('#14');
	await expect(page.locator('[data-issue]')).toHaveCount(1);
	await page.getByRole('button', { name: 'Clear filters' }).click();
	await pick(page, 'documentation');
	await expect(page.locator('[data-issue]')).toHaveCount(1);
	await expect(page.getByRole('button', { name: 'Filter (1)' })).toBeVisible();
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Clear filters' }).click();
	// The person avatars beside the search box: Unassigned.
	await page.getByRole('group', { name: 'Filter by assignee' }).getByRole('button', { name: 'Unassigned' }).click();
	await expect(column(page, 'In progress').locator('[data-issue]')).toHaveCount(1);
	await expect(count(page)).toHaveText('Showing 4 of 4 open and 2 of 2 closed issues that match');

	await page.goto('/gh/acme/quiet');
	await expect(page.getByRole('heading', { name: 'Issues are turned off for this repository' })).toBeVisible();
});

test('RB-8 a big repository: real totals, Load more page by page, and search and filters reach unloaded issues', async ({ page }) => {
	await page.goto('/gh/acme/big');
	const total = count(page);
	const open = page.locator('[data-col="todo"] [data-issue], [data-col="inprogress"] [data-issue]');
	await expect(total).toHaveText('Showing 100 of 230 open and 100 of 120 closed issues');
	await expect(open).toHaveCount(100);
	// #7 is old: not on the first page, but GitHub's search finds it.
	await expect(card(page, 7)).toHaveCount(0);
	await page.getByPlaceholder('Search this board').fill('huge file');
	await expect(total).toHaveText('Showing 1 of 1 open and 0 of 0 closed issues that match');
	await expect(card(page, 7)).toBeVisible();
	await page.getByRole('button', { name: 'Clear filters' }).click();
	await expect(total).toHaveText('Showing 100 of 230 open and 100 of 120 closed issues');

	// A label filter asks GitHub for every match, not only the loaded ones.
	await pick(page, 'good first issue');
	await expect(total).toHaveText('Showing 32 of 32 open and 18 of 18 closed issues that match');
	await expect(page.getByRole('button', { name: /^Load more/ })).toHaveCount(0);
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Clear filters' }).click();

	// Load more: each column loads its own issues and leaves the others as they are.
	const cards = (name: string) => column(page, name).locator('[data-issue]');
	const more = (name: string) => column(page, name).getByRole('button', { name: `Load more, ${name}` });
	await more('To do').click();
	await expect(cards('To do')).toHaveCount(173);
	await expect(cards('In progress')).toHaveCount(25);
	await expect(total).toHaveText('Showing 198 of 230 open and 100 of 120 closed issues');
	await expect(more('To do')).toHaveCount(0);
	await expect(card(page, 7)).toBeVisible();
	await more('In progress').click();
	await expect(cards('In progress')).toHaveCount(57);
	await expect(cards('To do')).toHaveCount(173);
	await expect(total).toHaveText('Showing 230 of 230 open and 100 of 120 closed issues');
	await more('Done').click();
	await expect(total).toHaveText('Showing 230 of 230 open and 120 of 120 closed issues');
	await expect(page.getByRole('button', { name: /^Load more/ })).toHaveCount(0);

	// Closing a card moves one from the open total to the closed total.
	await card(page, 1).dragTo(column(page, 'Done'));
	await expect(page.getByText('#1 moved to Done: closed.')).toBeVisible();
	await expect(total).toHaveText('Showing 229 of 229 open and 121 of 121 closed issues');
});

test('RB-9 laid out like a space board: Group lanes, View fields, the List tab, Create in To do, the sidebar', async ({ page }) => {
	await page.goto('/gh/acme/app');
	await expect(page.getByTestId('repo-sidebar')).toContainText('App platform');
	await expect(column(page, 'To do').locator('[data-issue]')).toHaveCount(3);

	// Group by assignee: a lane per person, Unassigned last.
	await page.getByRole('button', { name: 'Group' }).click();
	await page.getByRole('menuitemradio', { name: 'Assignee' }).click();
	await expect(page.locator('[data-lane]')).toHaveText([/alex-dev/, /riya-k/, /sam-ortiz/, /Unassigned/]);
	await page.getByRole('button', { name: 'Group', exact: true }).click();
	await page.getByRole('menuitemradio', { name: 'None' }).click();
	await expect(page.locator('[data-lane]')).toHaveCount(0);

	// View: hide labels on the cards (kept in this browser).
	await expect(card(page, 11).getByText('bug')).toBeVisible();
	await page.getByRole('button', { name: 'View' }).click();
	await page.getByRole('checkbox', { name: 'Labels' }).uncheck();
	await expect(card(page, 11).getByText('bug')).toHaveCount(0);
	await page.getByRole('checkbox', { name: 'Labels' }).check();
	await page.keyboard.press('Escape');

	// Create at the bottom of To do opens an issue on GitHub.
	await column(page, 'To do').getByRole('button', { name: 'Create' }).click();
	await page.getByLabel('New issue title').fill('Keyboard shortcut for search');
	await page.keyboard.press('Enter');
	await expect(page.getByText('Opened #20 on GitHub.')).toBeVisible();
	await expect(column(page, 'To do').locator('[data-issue="20"]')).toBeVisible();

	// The List tab: the same issues as a table; a row opens the issue beside it.
	await page.getByRole('link', { name: 'List' }).click();
	await expect(page).toHaveURL(/\/gh\/acme\/app\?view=list$/);
	await expect(page.getByTestId('repo-list').locator('tbody tr')).toHaveCount(10);
	await expect(page.getByTestId('repo-list').getByRole('row', { name: /Add a Slack integration/ })).toContainText('Not planned');
	await page.getByTestId('repo-list').getByRole('link', { name: 'Export invoices as CSV' }).click();
	await expect(page).toHaveURL(/\/gh\/acme\/app\/issues\/14\?view=list$/);
	await expect(page.getByTestId('repo-issue-panel').getByRole('heading', { name: 'Export invoices as CSV' })).toBeVisible();
});

test('RB-10 the columns start where a space board\'s do: no strip across the page, the description is the title\'s tooltip', async ({ page }) => {
	await page.goto('/gh/octo/hello');
	await expect(page.getByRole('heading', { level: 1 })).toHaveAttribute('title', 'A small public library.');
	await expect(page.getByText('A small public library.')).toHaveCount(0);
	const repoTitle = await page.getByRole('heading', { level: 1 }).boundingBox();
	const repoCol = await column(page, 'To do').boundingBox();
	await page.goto('/s/APP/board');
	const spaceTitle = await page.getByRole('heading', { level: 1 }).boundingBox();
	const spaceCol = await page.locator('[data-drop-key="0:0"]').boundingBox();
	// Same header and title; the space's columns sit lower only by its sprint goal line.
	expect(Math.abs(repoTitle!.y - spaceTitle!.y)).toBeLessThan(2);
	expect(repoCol!.y).toBeLessThanOrEqual(spaceCol!.y + 1);
});

test('RB-11 column headers show GitHub\'s full count per column, and follow a move', async ({ page }) => {
	await page.goto('/gh/acme/big');
	const head = (name: string) => column(page, name).locator('[data-col-count]');
	// acme/big: #1 to #230 open (every 4th assigned, so In progress), #231 to #350 closed; pages of 100.
	await expect(head('To do')).toHaveText('75 of 173');
	await expect(head('In progress')).toHaveText('25 of 57');
	await expect(head('Done')).toHaveText('100 of 120');
	await expect(page.getByRole('region', { name: 'To do, 75 issues of 173' })).toBeVisible();

	await card(page, 230).dragTo(column(page, 'Done'));
	await expect(page.getByText('#230 moved to Done: closed.')).toBeVisible();
	await expect(head('To do')).toHaveText('74 of 172');
	await expect(head('Done')).toHaveText('101 of 121');

	// Away to a space and back: the board mounts again on cached pages, and the totals stay right.
	await page.getByTestId('repo-sidebar').getByRole('link', { name: 'App platform' }).click();
	await expect(page).toHaveURL(/\/s\/APP/);
	await page.goBack();
	await expect(head('To do')).toHaveText('74 of 172');
	await expect(head('In progress')).toHaveText('25 of 57');
	await expect(head('Done')).toHaveText('101 of 121');

	// Once every card of a column is loaded, the header is just the number.
	await column(page, 'To do').getByRole('button', { name: 'Load more, To do' }).click();
	await expect(head('To do')).toHaveText('172');
	await expect(head('In progress')).toHaveText('25 of 57');
	await column(page, 'In progress').getByRole('button', { name: 'Load more, In progress' }).click();
	await expect(head('In progress')).toHaveText('57');
});

test('RB-12 a column whose issues are all older than the first page loads its own, not the next To do cards', async ({ page }) => {
	await page.goto('/gh/acme/backlog');
	// acme/backlog: the newest 100 open issues are all To do; #1 to #7 are assigned and the oldest.
	await expect(column(page, 'In progress').locator('[data-issue]')).toHaveCount(7);
	await expect(column(page, 'In progress').locator('[data-col-count]')).toHaveText('7');
	await expect(column(page, 'In progress').getByRole('button', { name: /^Load more/ })).toHaveCount(0);
	await expect(column(page, 'To do').locator('[data-issue]')).toHaveCount(100);
	await expect(column(page, 'To do').locator('[data-col-count]')).toHaveText('100 of 153');

	// In lanes, each column still has its own button.
	await page.getByRole('button', { name: 'Group' }).click();
	await page.getByRole('menuitemradio', { name: 'Assignee' }).click();
	await expect(page.getByRole('button', { name: /^Load more/ })).toHaveText(['Load more']);
	await page.getByRole('button', { name: 'Load more, To do' }).click();
	await expect(count(page)).toHaveText('Showing 160 of 160 open and 0 of 0 closed issues');
	await expect(page.getByRole('button', { name: /^Load more/ })).toHaveCount(0);
});

test('RB-13 the List tab loads more of the open or closed list, and a column goes on from there', async ({ page }) => {
	await page.goto('/gh/acme/big?view=list');
	await page.getByRole('button', { name: 'Load more open issues' }).click();
	await expect(count(page)).toHaveText('Showing 200 of 230 open and 100 of 120 closed issues');
	await page.getByRole('link', { name: 'Board', exact: true }).click();
	await column(page, 'To do').getByRole('button', { name: 'Load more, To do' }).click();
	await expect(column(page, 'To do').locator('[data-col-count]')).toHaveText('173');
});
