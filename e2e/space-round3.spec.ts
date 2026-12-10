// Space settings round 3: workflow editor and enforcement, space details, fields, automation, import, shell.
import type { Page } from '@playwright/test';
import { test, expect, mockConfig, SPACE, SID } from './fixtures';

const saveButton = (page: Page) => page.getByRole('button', { name: 'Save changes' });

/** Call a mock route directly as the signed-in user; returns the error code or 'ok'. */
async function mockCall(page: Page, route: string, params: Record<string, string>, body: unknown) {
	return page.evaluate(
		([route, params, body]) => {
			const m = (window as unknown as { __mock: { routes: Record<string, (r: unknown) => unknown> } }).__mock;
			try {
				m.routes[route as string]!({ params, query: {}, body });
				return 'ok';
			} catch (e) {
				return (e as { code?: string }).code ?? String(e);
			}
		},
		[route, params, body] as const
	);
}

async function todoItemId(page: Page) {
	return page.evaluate((sid) => {
		const m = (window as unknown as { __mock: { spaces: Map<string, { items: { id: string; statusId: string | null }[] }> } }).__mock;
		return m.spaces.get(sid)!.items.find((x) => x.statusId === 'st_todo')!.id;
	}, SID);
}

test.describe('SP3 space details', () => {
	test('SP3-D1 feature toggles and tab settings change the space tabs', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/details`);
		await expect(page.getByRole('heading', { level: 1, name: 'Details' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Releases', exact: true })).toBeVisible();
		await page.getByRole('checkbox', { name: /^Releases/ }).uncheck();
		await page.getByRole('checkbox', { name: 'Show Components tab' }).uncheck();
		await page.getByRole('button', { name: 'Move List tab up' }).click();
		await page.getByRole('textbox', { name: 'Description' }).fill('Customer web app');
		await saveButton(page).click();
		await expect(page.getByText('Space details saved')).toBeVisible();
		await expect(page.getByRole('link', { name: 'Releases', exact: true })).toHaveCount(0);
		await expect(page.getByRole('link', { name: 'Components', exact: true })).toHaveCount(0);
		const { config } = await mockConfig(page);
		expect(config.features.releases).toBe(false);
		expect(config.tabs.hidden).toEqual(['components']);
		// Summary (batch F) leads the tab order.
		expect(config.tabs.order.slice(0, 4)).toEqual(['summary', 'backlog', 'list', 'board']);
		expect(config.description).toBe('Customer web app');
	});

	test('SP3-D2 removing a space needs its name typed', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/details`);
		await page.getByRole('button', { name: 'Remove space…' }).click();
		const box = page.getByRole('dialog', { name: /^Remove / });
		const confirm = box.getByRole('button', { name: 'Remove space' });
		await expect(confirm).toBeDisabled();
		const spaceName = await box.getByRole('textbox', { name: 'Space name' }).getAttribute('placeholder');
		await box.getByRole('textbox', { name: 'Space name' }).fill(spaceName!);
		await confirm.click();
		await expect(page).toHaveURL(/\/spaces$/);
		await expect(page.getByText('was removed from the app')).toBeVisible();
	});
});

test.describe('SP3 fields', () => {
	test('SP3-F1 create, rename and delete a custom field', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/fields`);
		await expect(page.getByRole('heading', { level: 1, name: 'Fields' })).toBeVisible();
		await expect(page.getByRole('cell', { name: 'Team', exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Create field' }).click();
		const box = page.getByRole('dialog', { name: 'Create field' });
		await box.getByRole('textbox', { name: 'Name' }).fill('Risk');
		await box.getByLabel('Type').selectOption({ label: 'Single select' });
		await box.getByRole('textbox', { name: 'Option 1' }).fill('Low');
		await box.getByRole('button', { name: 'Add option' }).click();
		await box.getByRole('textbox', { name: 'Option 2' }).fill('High');
		await box.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(page.getByText('Field Risk created')).toBeVisible();
		await expect(page.getByRole('cell', { name: 'Low, High' })).toBeVisible();

		await page.getByRole('button', { name: 'Edit Risk' }).click();
		const edit = page.getByRole('dialog', { name: 'Edit Risk' });
		await edit.getByRole('textbox', { name: 'Name' }).fill('Danger');
		await edit.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.getByRole('cell', { name: 'Danger', exact: true })).toBeVisible();

		await page.getByRole('button', { name: 'Delete Danger' }).click();
		await page.getByRole('dialog', { name: 'Delete Danger' }).getByRole('button', { name: 'Delete field' }).click();
		await expect(page.getByText('Field Danger deleted')).toBeVisible();
		await expect(page.getByRole('cell', { name: 'Danger', exact: true })).toHaveCount(0);
	});
});

test.describe('SP3 work types', () => {
	test('SP3-T1 a custom label work type is added with a level, listed and removed', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/fields`);
		await page.getByRole('textbox', { name: 'New work type' }).fill('Spike');
		await page.getByLabel('Level').selectOption({ label: 'Standard' });
		await page.getByRole('button', { name: 'Add work type' }).click();
		await expect(page.getByText('Work type Spike added')).toBeVisible();
		await expect(page.getByRole('list', { name: 'Work types' }).getByText('Spike', { exact: true })).toBeVisible();
		const { config } = await mockConfig(page);
		expect(config.workTypes.levels.Spike).toBe(0);
		await page.getByRole('button', { name: 'Remove work type Spike' }).click();
		await expect(page.getByText('Work type Spike removed')).toBeVisible();
	});
});

test.describe('SP3 workflow', () => {
	test('SP3-W1 a restricted workflow is saved and the server refuses moves it does not list', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/workflow`);
		await expect(page.getByRole('heading', { level: 1, name: 'Workflow' })).toBeVisible();
		await page.getByLabel('Restricted: only listed moves').check();
		await page.getByRole('checkbox', { name: 'To Do to In Progress', exact: true }).check();
		await page.getByRole('checkbox', { name: 'Any status to Done', exact: true }).check();
		// A global target ticks (and locks) every row's cell for it.
		await expect(page.getByRole('checkbox', { name: 'In Review to Done', exact: true })).toBeChecked();
		await saveButton(page).click();
		await expect(page.getByText('Workflow saved')).toBeVisible();
		const { config } = await mockConfig(page);
		expect(config.workflow.mode).toBe('restricted');
		expect(config.workflow.transitions).toEqual([{ from: 'st_todo', to: 'st_prog' }]);
		expect(config.workflow.global).toEqual(['st_done']);

		const iid = await todoItemId(page);
		expect(await mockCall(page, 'PATCH /items/:iid/fields', { iid }, { sid: SID, field: 'status', value: 'st_review' })).toBe('workflow_blocked');
		expect(await mockCall(page, 'PATCH /items/:iid/fields', { iid }, { sid: SID, field: 'status', value: 'st_prog' })).toBe('ok');
		expect(await mockCall(page, 'PATCH /items/:iid/fields', { iid }, { sid: SID, field: 'status', value: 'st_done' })).toBe('ok');
	});

	test('SP3-W2 a work type can have its own workflow', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/workflow`);
		await page.getByLabel('Add a workflow for a work type').selectOption({ label: 'Bug' });
		await expect(page.getByLabel('Applies to')).toHaveValue('Bug');
		await page.getByLabel('Restricted: only listed moves').check();
		await saveButton(page).click();
		await expect(page.getByText('Workflow saved')).toBeVisible();
		const { config } = await mockConfig(page);
		expect(config.workflow.mode).toBe('free');
		expect(config.workflow.byType.Bug.mode).toBe('restricted');
	});
});

test.describe('SP3 automation', () => {
	test('SP3-A1 PR rules and smart commits are saved in the space config', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/automation`);
		await expect(page.getByRole('heading', { level: 1, name: 'Automation' })).toBeVisible();
		await page.getByLabel('When a pull request is opened, move to').selectOption({ label: 'In Review' });
		await page.getByLabel('When a pull request is merged, move to').selectOption({ label: 'Done' });
		await page.getByRole('checkbox', { name: /Act on commit messages/ }).check();
		await expect(page.getByText(`${SPACE}-12 #in-progress`)).toBeVisible();
		await saveButton(page).click();
		await expect(page.getByText('Automation saved')).toBeVisible();
		const { config } = await mockConfig(page);
		expect(config.automation).toMatchObject({ prOpened: 'st_review', prMerged: 'st_done' });
		expect(config.smartCommits).toBe(true);
	});
});

test.describe('SP3 import', () => {
	test('SP3-I1 a CSV export is mapped, previewed and imported with parents first', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/import`);
		await expect(page.getByRole('heading', { level: 1, name: 'Import from CSV' })).toBeVisible();
		const csv = ['Summary,Issue key,Issue Type,Status,Assignee,Parent', 'Child import,OLD-2,Task,In Progress,Riya,OLD-1', 'Parent import,OLD-1,Epic,To Do,,'].join('\n');
		await page.getByLabel('CSV file').setInputFiles({ name: 'export.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
		await expect(page.getByRole('table', { name: 'Import preview' }).getByRole('row')).toHaveCount(3);
		await page.getByRole('textbox', { name: 'GitHub login for Riya' }).fill('riya-k');
		await page.getByRole('button', { name: 'Import 2 items' }).click();
		await expect(page.getByRole('status').filter({ hasText: '2 of 2 imported' })).toBeVisible({ timeout: 10_000 });
		const created = await page.evaluate((sid) => {
			const m = (window as unknown as { __mock: { spaces: Map<string, { items: { title: string; parentId?: string | null; id: string; assignees: { login: string }[] }[] }> } }).__mock;
			const items = m.spaces.get(sid)!.items;
			const parent = items.find((x) => x.title === 'Parent import')!;
			const child = items.find((x) => x.title === 'Child import')!;
			return { parentId: parent.id, childParent: child.parentId, childAssignees: child.assignees.map((a) => a.login) };
		}, SID);
		expect(created.childParent).toBe(created.parentId);
		expect(created.childAssignees).toEqual(['riya-k']);
		// Everything is in: no "Resume import" (found on real GitHub), and "Forget the earlier run" allows a fresh run.
		await expect(page.getByRole('button', { name: 'All rows imported' })).toBeDisabled();
		await expect(page.getByRole('button', { name: /Resume import/ })).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Forget the earlier run' })).toBeVisible();
	});
});

test.describe('SP3 shell', () => {
	test('SP3-S1 the command palette jumps to an item key and runs Create', async ({ page }) => {
		await page.goto(`/s/${SPACE}/board`);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await page.keyboard.press('ControlOrMeta+k');
		const pal = page.getByRole('dialog', { name: 'Command palette' });
		await expect(pal).toBeVisible();
		await pal.getByRole('combobox', { name: 'Command' }).fill(`${SPACE}-3`);
		await expect(pal.getByRole('option').first()).toHaveText(`Open ${SPACE}-3`);
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(new RegExp(`${SPACE}-3|/item/`));

		await page.keyboard.press('ControlOrMeta+k');
		await pal.getByRole('combobox', { name: 'Command' }).fill('create work');
		await page.keyboard.press('Enter');
		await expect(page.getByRole('dialog', { name: /Create/ })).toBeVisible();
	});

	test('SP3-S2 turning single-key shortcuts off stops them', async ({ page }) => {
		await page.goto(`/s/${SPACE}/board`);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await page.keyboard.press('?');
		const dlg = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
		await dlg.getByRole('checkbox', { name: 'Single-key shortcuts on' }).uncheck();
		await page.keyboard.press('Escape');
		await expect(dlg).toBeHidden();
		await page.locator('body').click({ position: { x: 5, y: 5 } });
		await page.keyboard.press('c');
		await expect(page.getByRole('dialog', { name: /Create/ })).toHaveCount(0);
		// Ctrl or Cmd+K still opens the palette.
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
	});
});
