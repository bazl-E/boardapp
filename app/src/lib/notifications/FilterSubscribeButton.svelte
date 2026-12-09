<!-- Email subscription for one saved filter: a mail button in the filter's row that opens a small dialog. -->
<script lang="ts">
	import type { SavedFilter } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { Mail } from '@lucide/svelte';
	import { api } from '#lib/api.js';
	import { isBoardFilter } from '#lib/filters/saved.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import { browserTimeZone, hourLabel, WEEKDAYS } from './email';

	let { filter }: { filter: SavedFilter } = $props();

	const qc = useQueryClient();
	let open = $state(false);
	const subsKey = ['filterSubscriptions'];
	const subs = createQuery(() => ({ queryKey: subsKey, queryFn: () => api('GET /me/filter-subscriptions') }));
	const email = createQuery(() => ({ queryKey: ['emailSettings'], queryFn: () => api('GET /me/email'), enabled: open }));
	const mine = $derived((subs.data?.subscriptions ?? []).filter((s) => s.filterId === filter.id));

	let frequency = $state<'daily' | 'weekly'>('daily');
	let hour = $state(8);
	let weekday = $state(1);
	let busy = $state(false);

	async function subscribe() {
		busy = true;
		try {
			await api('POST /me/filter-subscriptions', { body: { filterId: filter.id, frequency, hour, weekday: frequency === 'weekly' ? weekday : null, timeZone: browserTimeZone() } });
			await qc.invalidateQueries({ queryKey: subsKey });
			toast(`Subscribed to ${filter.name}`);
		} catch (e) {
			toastError(e, 'Could not subscribe');
		} finally {
			busy = false;
		}
	}

	async function remove(id: string) {
		try {
			await api('DELETE /me/filter-subscriptions/:id', { params: { id } });
			await qc.invalidateQueries({ queryKey: subsKey });
		} catch (e) {
			toastError(e, 'Could not remove the subscription');
		}
	}
</script>

{#if !isBoardFilter(filter)}
	<button class="icon-btn" aria-label={`Email subscription for ${filter.name}`} title="Email subscription" onclick={() => (open = true)}>
		<Mail size={15} class={mine.length ? 'text-link' : ''} />
	</button>
	<Modal bind:open title={`Email "${filter.name}"`}>
		<div class="flex flex-col gap-4">
			{#if email.data && (!email.data.available || !email.data.address || !email.data.verified)}
				<p class="rounded-md border border-line bg-sunken p-3 text-sm" data-testid="subscribe-email-note">
					{#if !email.data.available}{email.data.reason}
					{:else}Emails go out once your address is confirmed in <a class="text-link" href="/settings/notifications">notification settings</a>.{/if}
				</p>
			{/if}
			{#if mine.length}
				<ul class="divide-y divide-line rounded-md border border-line" aria-label="Current subscriptions">
					{#each mine as s (s.id)}
						<li class="flex items-center justify-between gap-2 px-3 py-2 text-sm">
							<span>{s.frequency === 'daily' ? 'Every day' : `Every ${WEEKDAYS[s.weekday ?? 1]}`} at {hourLabel(s.hour)} ({s.timeZone})</span>
							<button class="btn btn-subtle btn-sm" onclick={() => remove(s.id)}>Unsubscribe</button>
						</li>
					{/each}
				</ul>
			{/if}
			<form class="flex flex-wrap items-end gap-3" onsubmit={(e) => (e.preventDefault(), subscribe())}>
				<label class="flex flex-col gap-1 text-sm">
					How often
					<select class="input w-32" aria-label="How often" bind:value={frequency}>
						<option value="daily">Daily</option>
						<option value="weekly">Weekly</option>
					</select>
				</label>
				{#if frequency === 'weekly'}
					<label class="flex flex-col gap-1 text-sm">
						Day
						<select class="input w-36" aria-label="Day of the week" bind:value={weekday}>
							{#each WEEKDAYS as d, i (d)}<option value={i}>{d}</option>{/each}
						</select>
					</label>
				{/if}
				<label class="flex flex-col gap-1 text-sm">
					At
					<select class="input w-28" aria-label="Hour" bind:value={hour}>
						{#each Array.from({ length: 24 }, (_, h) => h) as h (h)}<option value={h}>{hourLabel(h)}</option>{/each}
					</select>
				</label>
				<button class="btn btn-primary" disabled={busy}>Subscribe</button>
			</form>
			<p class="text-sm text-muted">Times are in {browserTimeZone()}. Each email lists up to 50 matching work items and has a link to stop it.</p>
		</div>
	</Modal>
{/if}
