// Space settings > Details > Repositories: link, make default and unlink (found missing on the real-GitHub check:
// "Move to another repository" had nowhere to go in a one-repository space, and the create page promised
// "add more later in settings").
import { test, expect, confirmDialog, mockConfig, SPACE } from './fixtures';

test.describe('space repositories', () => {
	test('SR-1 link a repository, make it the default, unlink the first', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/details`);
		const section = page.getByTestId('details-repos');
		const linked = section.getByRole('list', { name: 'Linked repositories' });
		await expect(linked.getByRole('listitem')).toHaveCount(1);
		await expect(linked.getByRole('listitem').first()).toContainText('acme/app');
		await expect(linked.getByRole('listitem').first()).toContainText('Default');
		// One repository: nothing to unlink.
		await expect(section.getByRole('button', { name: /^Unlink / })).toHaveCount(0);

		await section.getByRole('button', { name: 'Link a repository' }).click();
		const offered = section.getByRole('list', { name: 'Repositories you can link' });
		// Only the Project owner's repositories, and not the linked one.
		await expect(offered.getByRole('listitem')).toHaveCount(2);
		await expect(offered).toContainText('acme/web');
		await expect(offered).not.toContainText('alex-dev/notes');
		await offered.getByRole('button', { name: 'Link acme/web' }).click();
		const dlg = confirmDialog(page, 'Link acme/web?');
		await expect(dlg).toContainText('APP-12 becomes APP-app-12');
		await dlg.getByRole('button', { name: 'Link repository' }).click();
		await expect(linked.getByRole('listitem')).toHaveCount(2);
		await expect(section).toContainText('Keys show the repository name');

		await section.getByRole('button', { name: 'Make acme/web the default repository' }).click();
		await expect(linked.getByRole('listitem').filter({ hasText: 'acme/web' })).toContainText('Default');
		expect((await mockConfig(page)).config.defaultRepo).toBe('R_web');

		await section.getByRole('button', { name: 'Unlink acme/app' }).click();
		await confirmDialog(page, 'Unlink acme/app?').getByRole('button', { name: 'Unlink repository' }).click();
		await expect(linked.getByRole('listitem')).toHaveCount(1);
		await expect(linked.getByRole('listitem').first()).toContainText('acme/web');
		await expect(section.getByRole('button', { name: /^Unlink / })).toHaveCount(0);
	});
});
