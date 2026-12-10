// PLATFORM round 4: email notifications, filter email subscriptions, space notification rules, space templates,
// automation rules, query functions, organization work types, phone fixes. Mock mode.
import { expect, test } from './fixtures';

test.describe('email notifications', () => {
	test('PE-1 add an address, confirm it from the dev mail catcher, choose emails, unsubscribe from the digest', async ({ page }) => {
		await page.goto('/settings/notifications');
		const email = page.getByTestId('email-settings');
		await email.getByLabel('Email address').fill('alex@example.com');
		await email.getByRole('button', { name: 'Save address' }).click();
		await expect(email.getByTestId('email-address')).toHaveText('alex@example.com');
		await expect(email.getByText('Waiting for confirmation')).toBeVisible();

		await page.goto('/dev/mail');
		const mail = page.getByTestId('dev-mail');
		await mail.getByRole('button', { name: /Confirm your email for boardapp/ }).click();
		await mail.getByRole('link', { name: /\/email\/confirm\?token=/ }).click();
		await expect(page.getByTestId('email-confirmed')).toContainText('alex@example.com');

		await page.goto('/settings/notifications');
		await expect(email.getByText('Confirmed')).toBeVisible();
		await email.getByLabel('Daily digest of unread updates at').check();
		await email.getByLabel('Digest hour').selectOption('7');
		await email.getByRole('checkbox', { name: /Status changes on items I watch/ }).uncheck();
		await expect(email.getByTestId('email-save-state')).toHaveText('Saved');
		await page.reload();
		await expect(email.getByLabel('Daily digest of unread updates at')).toBeChecked();
		await expect(email.getByLabel('Digest hour')).toHaveValue('7');
		await expect(email.getByRole('checkbox', { name: /Status changes on items I watch/ })).not.toBeChecked();

		await page.goto('/email/unsubscribe?token=mock-unsub.digest');
		await page.getByRole('button', { name: 'Unsubscribe' }).click();
		await expect(page.getByTestId('unsubscribed')).toContainText('the daily digest');
		await page.goto('/settings/notifications');
		await expect(email.getByLabel('Daily digest of unread updates at')).not.toBeChecked();
	});

	test('PE-3 subscribe to a saved filter, get its email, stop it from the email link', async ({ page }) => {
		// A confirmed address first.
		await page.goto('/settings/notifications');
		const email = page.getByTestId('email-settings');
		await email.getByLabel('Email address').fill('alex@example.com');
		await email.getByRole('button', { name: 'Save address' }).click();
		await expect(email.getByText('Waiting for confirmation')).toBeVisible();
		await page.goto('/email/confirm?token=mock.alex%40example.com');
		await expect(page.getByTestId('email-confirmed')).toBeVisible();

		await page.goto('/filters');
		// Board views cannot be emailed: no mail button on them.
		await expect(page.getByRole('button', { name: 'Email subscription for High priority on the board' })).toHaveCount(0);
		await page.getByRole('button', { name: 'Email subscription for My open bugs' }).click();
		const dlg = page.getByRole('dialog', { name: 'Email "My open bugs"' });
		await dlg.getByRole('combobox', { name: 'How often' }).selectOption('weekly');
		await dlg.getByRole('combobox', { name: 'Day of the week' }).selectOption('2');
		await dlg.getByRole('combobox', { name: 'Hour' }).selectOption('9');
		await dlg.getByRole('button', { name: 'Subscribe' }).click();
		await expect(dlg.getByRole('list', { name: 'Current subscriptions' })).toContainText('Every Tuesday at 09:00');
		await page.keyboard.press('Escape');

		await page.goto('/settings/notifications');
		await expect(page.getByTestId('filter-subscriptions')).toContainText('My open bugs');
		await expect(page.getByTestId('filter-subscriptions')).toContainText('Every Tuesday at 09:00');

		// The hourly run (the mock sends at once).
		expect(await page.evaluate(() => (window as unknown as { __mock: { platformSendDue: () => number } }).__mock.platformSendDue())).toBe(1);
		await page.goto('/dev/mail');
		await page.getByRole('button', { name: /My open bugs: \d+ work items?/ }).click();
		await page.getByTestId('dev-mail').getByRole('link', { name: /\/email\/unsubscribe\?token=/ }).click();
		await page.getByRole('button', { name: 'Unsubscribe' }).click();
		await expect(page.getByTestId('unsubscribed')).toContainText('this filter subscription');
		await page.goto('/settings/notifications');
		await expect(page.getByText('None yet. Subscribe to a saved filter')).toBeVisible();
	});

	test('PE-2 a bad unsubscribe link explains itself', async ({ page }) => {
		await page.goto('/email/unsubscribe?token=forged');
		await page.getByRole('button', { name: 'Unsubscribe' }).click();
		await expect(page.getByText('This unsubscribe link is not valid or has expired')).toBeVisible();
	});
});

test.describe('space notification rules', () => {
	test('PN-1 an admin picks recipients per event; the rules survive a reload; Discard undoes edits', async ({ page }) => {
		await page.goto('/s/APP/settings/notifications');
		await expect(page.getByRole('heading', { name: 'Notifications', level: 1 })).toBeVisible();
		await page.getByRole('checkbox', { name: 'Comment added: Space admins' }).check();
		await page.getByRole('checkbox', { name: 'Status changed: Watchers' }).check();
		await page.getByLabel('Sprint started: people', { exact: true }).fill('@Riya-K, sam-ortiz');
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('Notification rules saved')).toBeVisible();
		await page.reload();
		await expect(page.getByRole('checkbox', { name: 'Comment added: Space admins' })).toBeChecked();
		await expect(page.getByRole('checkbox', { name: 'Status changed: Watchers' })).toBeChecked();
		await expect(page.getByLabel('Sprint started: people', { exact: true })).toHaveValue('riya-k, sam-ortiz');
		await expect(page.getByText(/Space admins: alex-dev/)).toBeVisible();

		await page.getByRole('checkbox', { name: 'Work item created: Reporter' }).check();
		await page.getByRole('button', { name: 'Discard' }).click();
		await expect(page.getByRole('checkbox', { name: 'Work item created: Reporter' })).not.toBeChecked();

		// A typo in a login is caught before saving.
		await page.getByLabel('Comment added: people', { exact: true }).fill('not a login!');
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('"not" is not a GitHub login').or(page.getByText('"login!" is not a GitHub login'))).toBeVisible();
	});
});

test.describe('query functions', () => {
	test('PQ-1 version functions and the new fields work in search, with a clear error on a board-only field', async ({ page }) => {
		await page.goto('/search?mode=query&q=' + encodeURIComponent('fixVersion = earliestUnreleasedVersion()'));
		await expect(page.getByText('15 results')).toBeVisible();
		await page.goto('/search?mode=query&q=' + encodeURIComponent('fixVersion IN releasedVersions()'));
		await expect(page.getByText(/^0 results|No work items match/).first()).toBeVisible();
		await page.goto('/search?mode=query&q=' + encodeURIComponent('status = latestReleasedVersion()'));
		await expect(page.getByText('latestReleasedVersion() cannot be used with status').first()).toBeVisible();
	});
});

test.describe('automation rules', () => {
	test('PA-1 build a rule, dry run it, save it, turn it off, and delete it', async ({ page }) => {
		await page.goto('/s/APP/settings/automation');
		await page.getByRole('button', { name: 'New rule' }).click();
		const dlg = page.getByRole('dialog', { name: 'New rule' });
		await dlg.getByRole('textbox', { name: 'Name' }).fill('Triage new work');
		await dlg.getByRole('combobox', { name: 'When' }).selectOption('status_changed');
		await dlg.getByRole('combobox', { name: 'To status' }).selectOption({ label: 'to In Review' });
		await dlg.getByRole('textbox', { name: /If the work item matches/ }).fill('status = Nowhere');
		await expect(dlg.getByRole('list', { name: 'Problems with this rule' })).toContainText("Unknown status 'Nowhere'");
		await expect(dlg.getByRole('button', { name: 'Save rule' })).toBeDisabled();
		await dlg.getByRole('textbox', { name: /If the work item matches/ }).fill('statusCategory = "To Do"');
		await dlg.getByRole('combobox', { name: 'Action 1', exact: true }).selectOption('add_label');
		await dlg.getByRole('textbox', { name: 'Action 1 label' }).fill('triage');
		await dlg.getByRole('button', { name: 'Add action' }).click();
		await dlg.getByRole('combobox', { name: 'Action 2', exact: true }).selectOption('transition');
		await dlg.getByRole('combobox', { name: 'Action 2 status' }).selectOption({ label: 'In Progress' });
		await dlg.getByRole('button', { name: 'Dry run' }).click();
		const dry = dlg.getByRole('status', { name: 'Dry run result' });
		await expect(dry).toContainText(/Dry run: [1-9]\d* of \d+ work items would change/);
		await expect(dry).toContainText('add the label triage, move to In Progress');
		await dlg.getByRole('button', { name: 'Save rule' }).click();
		await expect(dlg).toBeHidden();
		const list = page.getByRole('list', { name: 'Automation rules' });
		await expect(list).toContainText('When status changes to in review, if statusCategory = "To Do": add the label triage, move to In Progress');

		await page.getByRole('checkbox', { name: 'Rule Triage new work on' }).uncheck();
		await expect(page.getByText('Triage new work turned off')).toBeVisible();
		await page.reload();
		await expect(page.getByRole('checkbox', { name: 'Rule Triage new work on' })).not.toBeChecked();
		await page.getByRole('button', { name: 'Delete rule Triage new work' }).click();
		await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Delete' }).click();
		await expect(page.getByText('No rules yet.')).toBeVisible();
	});
});

test.describe('organization work types', () => {
	test('PW-1 an org admin adds, edits and turns on a native work type from the Fields page', async ({ page }) => {
		await page.goto('/s/APP/settings/fields');
		const list = page.getByRole('list', { name: 'Organization work types' });
		await expect(list.getByText('Feature')).toBeVisible();
		await page.getByRole('textbox', { name: 'Organization work type' }).fill('Spike');
		await page.getByRole('combobox', { name: 'Colour' }).selectOption('PINK');
		await page.getByRole('button', { name: 'Add to organization' }).click();
		await expect(page.getByText('Work type Spike added to the organization')).toBeVisible();
		await expect(list.getByText('Spike', { exact: true })).toBeVisible();

		await page.getByRole('button', { name: 'Edit work type Spike' }).click();
		await page.getByRole('textbox', { name: 'New name for Spike' }).fill('Research');
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(list.getByText('Research', { exact: true })).toBeVisible();

		await page.getByRole('button', { name: 'Turn on work type Feature' }).click();
		await expect(page.getByRole('button', { name: 'Turn off work type Feature' })).toBeVisible();
		await page.reload();
		await expect(page.getByRole('button', { name: 'Turn off work type Feature' })).toBeVisible();
		await expect(list.getByText('Research', { exact: true })).toBeVisible();
	});
});

test.describe('phone', () => {
	test('PP-1 the command palette placeholder fits a 375px screen', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 812 });
		await page.goto('/s/APP/board');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await page.locator('body').click({ position: { x: 5, y: 5 } });
		await page.keyboard.press('ControlOrMeta+k');
		const input = page.getByRole('dialog', { name: 'Command palette' }).getByRole('combobox', { name: 'Command' });
		await expect(input).toBeVisible();
		const fit = await input.evaluate((el: HTMLInputElement) => {
			const cs = getComputedStyle(el);
			const ctx = document.createElement('canvas').getContext('2d')!;
			ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
			const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
			return { text: ctx.measureText(el.placeholder).width, room };
		});
		expect(fit.text).toBeLessThanOrEqual(fit.room);
	});
});

test.describe('space templates', () => {
	test('PT-1 save a space as a template; create a space from Bug tracking; the saved template is offered', async ({ page }) => {
		await page.goto('/s/APP/settings/details');
		await page.getByRole('textbox', { name: 'Template name' }).fill('Team flow');
		await page.getByRole('button', { name: 'Save as template' }).click();
		await expect(page.getByText('Saved the template "Team flow"')).toBeVisible();
		await expect(page.getByRole('list', { name: 'Your templates' }).getByText('Team flow')).toBeVisible();

		await page.goto('/spaces/new');
		await expect(page.getByRole('radio', { name: /Team flow/ })).toBeVisible();
		await page.getByRole('combobox', { name: /Owner/ }).selectOption('acme');
		await page.getByRole('checkbox', { name: /acme\/web/ }).check();
		await page.getByRole('textbox', { name: 'Space name' }).fill('Bug desk');
		await page.getByRole('textbox', { name: 'Key' }).fill('BUGS');
		await page.getByRole('radio', { name: /Bug tracking/ }).click();
		await page.getByRole('button', { name: 'Create space' }).click();
		await expect(page).toHaveURL(/\/s\/BUGS\/board$/, { timeout: 15_000 });
		// The template groups by priority, so the columns show as lane headings (no per-column collapse button).
		for (const col of ['New', 'Triaged', 'Fixing', 'Verifying', 'Closed']) await expect(page.getByRole('heading', { level: 2, name: new RegExp(`^${col} ,`) })).toBeVisible();
	});
});
