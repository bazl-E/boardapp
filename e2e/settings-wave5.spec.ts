// Wave 5 batch F: workflow diagram (zoom, fit, keyboard node moves), work type icons, field layout rules
// (Required blocks create and done moves, main column, hide when empty) and the new custom field kinds.
import type { Page } from '@playwright/test';
import { test, expect, mockConfig, mockItem, SPACE, SID, card, gotoBoard } from './fixtures';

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

async function createField(page: Page, name: string, type: string, fill?: (box: ReturnType<Page['getByRole']>) => Promise<void>) {
	await page.getByRole('button', { name: 'Create field' }).click();
	const box = page.getByRole('dialog', { name: 'Create field' });
	await box.getByRole('textbox', { name: 'Name' }).fill(name);
	await box.getByLabel('Type').selectOption({ label: type });
	if (fill) await fill(box);
	await box.getByRole('button', { name: 'Create', exact: true }).click();
	await expect(page.getByText(`Field ${name} created`)).toBeVisible();
}

test.describe('W5F workflow diagram', () => {
	test('W5F-W1 the diagram shows statuses and moves; zoom, fit and arrow keys move a node that is saved', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/workflow`);
		const diagram = page.getByTestId('workflow-diagram');
		// Free workflow: every status is reachable from the Any status node.
		await expect(diagram.locator('[data-node="any"]')).toBeVisible();
		await expect(diagram.locator('[data-edge="Any status > Done"]')).toHaveCount(1);
		await page.getByLabel('Restricted: only listed moves').check();
		await page.getByRole('checkbox', { name: 'To Do to In Progress', exact: true }).check();
		await page.getByRole('checkbox', { name: 'In Progress to In Review', exact: true }).check();
		for (const n of ['To Do', 'In Progress', 'In Review', 'Done']) await expect(diagram.locator(`[data-node="${n}"]`)).toBeVisible();
		await expect(diagram.locator('[data-edge="To Do > In Progress"]')).toHaveCount(1);
		await expect(diagram.locator('[data-edge="In Progress > In Review"]')).toHaveCount(1);
		await expect(diagram.locator('[data-edge="Any status > Done"]')).toHaveCount(0);
		await expect(diagram.getByRole('button', { name: 'To Do. Moves to In Progress.' })).toBeVisible();

		const zoom = diagram.getByLabel('Zoom level');
		await diagram.getByRole('button', { name: 'Fit to screen' }).click();
		const before = await zoom.textContent();
		await diagram.getByRole('button', { name: 'Zoom in' }).click();
		await expect(zoom).not.toHaveText(before!);
		await diagram.getByRole('button', { name: 'Fit to screen' }).click();
		await expect(zoom).toHaveText(before!);

		const todo = diagram.getByRole('button', { name: /^To Do\./ });
		const at = await todo.getAttribute('transform');
		await todo.focus();
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Shift+ArrowRight');
		await expect(todo).not.toHaveAttribute('transform', at!);
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('Workflow saved')).toBeVisible();
		const { config } = await mockConfig(page);
		const m = /translate\((\d+) (\d+)\)/.exec(at!)!;
		expect(config.workflow.positions.st_todo).toEqual({ x: Number(m[1]) + 50, y: Number(m[2]) + 10 });
		expect(config.workflow.transitions).toHaveLength(2);
	});
});

test.describe('W5F work type icons', () => {
	test('W5F-I1 an admin picks an icon for a work type; cards use it', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/fields`);
		await page.getByRole('button', { name: 'Icon for Bug' }).click();
		await page.getByRole('menuitemradio', { name: 'Shield' }).click();
		await expect(page.getByText('Bug uses the shield icon')).toBeVisible();
		expect((await mockConfig(page)).config.typeIcons).toEqual({ Bug: 'shield' });
		await gotoBoard(page);
		// The card's link is a stretched overlay; the card content (and its type icon) sits in the link's parent.
		await expect(card(page, 'APP-7').locator('..').locator('svg[data-icon="shield"]')).toHaveCount(1);
		await expect(card(page, 'APP-6').locator('..').locator('svg[data-icon="task"]')).toHaveCount(1);

		await page.goto(`/s/${SPACE}/settings/fields`);
		await page.getByRole('button', { name: 'Icon for Bug' }).click();
		await expect(page.getByRole('menuitemradio', { name: 'Shield' })).toHaveAttribute('aria-checked', 'true');
		await page.getByRole('menuitem', { name: 'Use the default icon' }).click();
		await expect(page.getByText('Bug uses its default icon')).toBeVisible();
		expect((await mockConfig(page)).config.typeIcons).toEqual({});
	});
});

test.describe('W5F field layout rules', () => {
	async function bugLayout(page: Page, set: (page: Page) => Promise<void>) {
		await page.goto(`/s/${SPACE}/settings/fields`);
		await page.getByLabel('Work type', { exact: true }).selectOption('Bug');
		await set(page);
		await page.getByRole('button', { name: 'Save layout' }).click();
		await expect(page.getByText('Field layout for Bug saved')).toBeVisible();
	}

	test('W5F-L1 a required field blocks create, shows in the item, and blocks a move to done', async ({ page }) => {
		await bugLayout(page, async (p) => {
			await p.getByRole('checkbox', { name: 'Assignee is required' }).check();
			await p.getByRole('checkbox', { name: 'Due date is required' }).check();
		});
		expect((await mockConfig(page)).config.fieldLayouts.Bug.required).toEqual(['assignee', 'due']);

		// The server (mock) refuses a create without them; the dialog shows why.
		await page.getByRole('banner').getByRole('button', { name: 'Create' }).click();
		const d = page.getByRole('dialog', { name: 'Create work item' });
		await d.getByLabel('Work type').selectOption('Bug');
		await d.getByLabel('Summary (required)').fill('Crash on save');
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(page.getByText('Assignee and Due date are required for Bug items.')).toBeVisible();
		await expect(d).toBeVisible();
		await d.getByRole('button', { name: 'Cancel' }).click();

		// The item view marks required fields and lists the empty ones.
		await page.goto(`/s/${SPACE}/item/19`);
		const details = page.getByRole('complementary', { name: 'Details' });
		await expect(details.getByTestId('required-missing')).toHaveText('Required for Bug: Assignee, Due date');
		await expect(details.locator('[data-required="due"]')).toBeVisible();
		const iid = (await mockItem(page, 'APP-19')).id as string;
		expect(await mockCall(page, 'PATCH /items/:iid/fields', { iid }, { sid: SID, field: 'status', value: 'st_done' })).toBe('required_fields');
		expect(await mockCall(page, 'PATCH /items/:iid/fields', { iid }, { sid: SID, field: 'status', value: 'st_prog' })).toBe('ok');
		await details.getByLabel('Due date').fill('2026-12-20');
		await details.getByLabel('Due date').blur();
		await expect(details.getByTestId('required-missing')).toHaveText('Required for Bug: Assignee');
	});

	test('W5F-L2 main column placement and hide when empty', async ({ page }) => {
		await bugLayout(page, async (p) => {
			await p.getByRole('checkbox', { name: 'Labels in the main column' }).check();
			await p.getByRole('checkbox', { name: 'Hide Fix versions when empty' }).check();
		});
		await page.goto(`/s/${SPACE}/item/19`);
		const main = page.getByRole('region', { name: 'Fields' });
		await expect(main.locator('[data-field="labels"]')).toBeVisible();
		const details = page.getByRole('complementary', { name: 'Details' });
		await expect(details.locator('[data-field="labels"]')).toHaveCount(0);
		await expect(details.locator('[data-field="fixVersions"]')).toHaveCount(0);
		await expect(details.locator('[data-field="priority"]')).toBeVisible();
		// A Story keeps the default layout.
		await page.goto(`/s/${SPACE}/item/9`);
		await expect(page.getByRole('region', { name: 'Fields' })).toHaveCount(0);
		await expect(page.getByRole('complementary', { name: 'Details' }).locator('[data-field="fixVersions"]')).toBeVisible();
	});
});

test.describe('W5F custom field kinds', () => {
	test('W5F-K1 new field kinds are created in settings and edited in the item', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/fields`);
		await createField(page, 'Reviewed', 'Checkbox');
		await createField(page, 'Spec', 'URL');
		await createField(page, 'Area', 'Dependent dropdown', (b) => b.getByRole('textbox', { name: 'Options' }).fill('Web: Chrome, Safari\nMobile: iOS'));
		await createField(page, 'Double points', 'Formula', (b) => b.getByRole('textbox', { name: 'Formula' }).fill('{story points} * 2'));
		await createField(page, 'Tags', 'Labels', (b) => b.getByRole('textbox', { name: 'Allowed labels (optional)' }).fill('alpha, beta'));
		await createField(page, 'Reviewers', 'People');
		await createField(page, 'Notes', 'Paragraph');
		await createField(page, 'Seen at', 'Time stamp');
		await expect(page.getByRole('cell', { name: '{Story points} * 2' })).toBeVisible();
		await expect(page.getByRole('row', { name: /Area Dependent dropdown Web, Mobile/ })).toBeVisible();
		const kinds = (await mockConfig(page)).config.fieldKinds as Record<string, { k: string }>;
		expect(Object.values(kinds).map((k) => k.k).sort()).toEqual(['cascade', 'checkbox', 'formula', 'labels', 'paragraph', 'people', 'timestamp', 'url']);

		// A formula that reads a text field is refused.
		await page.getByRole('button', { name: 'Create field' }).click();
		const box = page.getByRole('dialog', { name: 'Create field' });
		await box.getByRole('textbox', { name: 'Name' }).fill('Bad');
		await box.getByLabel('Type').selectOption({ label: 'Formula' });
		await box.getByRole('textbox', { name: 'Formula' }).fill('{Environment} + 1');
		await box.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(page.getByText('No number field named "Environment"')).toBeVisible();
		await box.getByRole('button', { name: 'Cancel' }).click();

		await page.goto(`/s/${SPACE}/item/4`);
		const more = page.getByRole('complementary', { name: 'More fields' });
		await expect(more.getByLabel('Double points')).toHaveText('10');
		await more.getByRole('checkbox', { name: 'Reviewed' }).check();
		await expect(more.getByText('Yes', { exact: true })).toBeVisible();
		await more.getByLabel('Spec').fill('https://example.com/spec');
		await more.getByLabel('Spec').press('Enter');
		await expect(more.getByRole('link', { name: 'Open Spec' })).toHaveAttribute('href', 'https://example.com/spec');
		await more.getByLabel('Area', { exact: true }).selectOption('Web');
		await more.getByLabel('Area: Web').selectOption('Safari');
		await more.getByLabel('Add to Tags').selectOption('beta');
		await more.getByLabel('Add to Reviewers').selectOption('riya-k');
		await more.getByLabel('Notes').fill('Two\nlines');
		await more.getByLabel('Notes').blur();
		await more.getByLabel('Seen at').fill('2026-12-10T09:30');
		await more.getByLabel('Seen at').blur();
		await expect(more.getByRole('button', { name: 'Remove riya-k from Reviewers' })).toBeVisible();
		await expect(more.getByRole('button', { name: 'Remove beta from Tags' })).toBeVisible();

		const saved = async () => Object.values(((await mockItem(page, 'APP-4')).custom ?? {}) as Record<string, string>);
		// Stored in UTC, so the day and hour depend on the test machine's time zone. Saved last, so wait for it.
		await expect.poll(async () => (await saved()).some((v) => /^2026-12-\d{2}T\d{2}:\d{2}:00\.000Z$/.test(v))).toBe(true);
		const values = await saved();
		expect(values).toEqual(expect.arrayContaining(['true', 'https://example.com/spec', 'Web > Safari', 'beta', 'riya-k', 'Two\nlines']));
		// The server (mock) checks values too.
		const fid = Object.entries(kinds).find(([, k]) => k.k === 'url')![0];
		expect(await mockCall(page, 'PUT /items/:iid/custom/:fid', { iid: 'I_4', fid }, { sid: SID, value: 'not a url' })).toBe('invalid');
	});
});
