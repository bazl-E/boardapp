// Repository boards (/gh/owner/repo): any GitHub repository's issues as a board. The website forwards
// boardapp.example.com/owner/repo here. Mock repositories (app/src/lib/repo/mock.ts): acme/app (public, in the APP
// space, you are admin), octo/hello (public, read-only for you), acme/web (private), acme/quiet (issues off).
import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';

const column = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name},`) });
const card = (page: Page, n: number) => page.locator(`[data-issue="${n}"]`);
const signOut = (page: Page) => page.addInitScript(() => sessionStorage.setItem('boardapp-mock-signed-out', '1'));

test('RB-1 a repository opens as a board with To do, In progress and Done, and a card opens beside it', async ({ page }) => {
	await page.goto('/gh/acme/app');
	await expect(page.getByRole('heading', { level: 1 })).toContainText('app');
	await expect(page.getByText('This repository is in the APP space')).toBeVisible();
	await expect(column(page, 'To do').locator('[data-issue]')).toHaveCount(3);
	await expect(column(page, 'In progress').locator('[data-issue]')).toHaveCount(3);
	// Closed as not planned (#18) stays hidden until asked for.
	await expect(column(page, 'Done').locator('[data-issue]')).toHaveCount(2);
	await page.getByLabel('Show not planned').check();
	await expect(column(page, 'Done').locator('[data-issue]')).toHaveCount(3);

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
	await expect(page.getByText('You are viewing this board read-only.')).toBeVisible();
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
	await expect(page.getByText('Moving cards needs write access to this repository.')).toBeVisible();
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
	await page.getByPlaceholder('Search title or #number').fill('#14');
	await expect(page.locator('[data-issue]')).toHaveCount(1);
	await page.getByRole('button', { name: 'Clear filters' }).click();
	await page.getByLabel('Label').selectOption('documentation');
	await expect(page.locator('[data-issue]')).toHaveCount(1);
	await page.getByLabel('Label').selectOption('');
	await page.getByLabel('Assignee').selectOption('-');
	await expect(column(page, 'In progress').locator('[data-issue]')).toHaveCount(1);

	await page.goto('/gh/acme/quiet');
	await expect(page.getByRole('heading', { name: 'Issues are turned off for this repository' })).toBeVisible();
});
