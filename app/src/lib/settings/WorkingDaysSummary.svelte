<!-- Space settings > Details: the space's working days, read-only, with a link to Board settings where they are edited. -->
<script lang="ts">
	import type { WorkingDays } from '@boardapp/shared';
	import { WEEKDAY_NAMES } from '@boardapp/shared/reports/workdays';

	let { workingDays, spaceKey, admin }: { workingDays: WorkingDays | null | undefined; spaceKey: string; admin: boolean } = $props();

	/** Monday first, as people read a week. */
	const ORDER = [1, 2, 3, 4, 5, 6, 0];
	const days = $derived(workingDays ? ORDER.filter((d) => workingDays.weekdays.includes(d)).map((d) => WEEKDAY_NAMES[d]) : []);
	const holidays = $derived([...(workingDays?.nonWorking ?? [])].sort());
</script>

<section class="mb-8 max-w-xl" aria-labelledby="sd-workdays" data-testid="details-working-days">
	<h2 id="sd-workdays" class="mb-2 text-base font-semibold">Working days</h2>
	{#if workingDays}
		<p class="text-sm">{days.length ? days.join(', ') : 'No weekdays'}{holidays.length ? `, except ${holidays.length} non-working ${holidays.length === 1 ? 'date' : 'dates'}` : ''}.</p>
		{#if holidays.length}
			<p class="mt-1 text-xs text-muted">Non-working: {holidays.slice(0, 6).join(', ')}{holidays.length > 6 ? `, and ${holidays.length - 6} more` : ''}</p>
		{/if}
	{:else}
		<p class="text-sm">Every day counts (no working days set).</p>
	{/if}
	<p class="mt-1 text-sm text-muted">
		The burndown, cycle time and days left on sprint headers count only working days.
		<a class="text-link hover:underline" href={`/s/${spaceKey}/settings/board#wd-h`}>{admin ? 'Edit working days in Board settings' : 'See them in Board settings'}</a>
	</p>
</section>
