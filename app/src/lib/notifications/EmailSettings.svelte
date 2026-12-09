<!-- Email notifications: address (confirmed by a link), immediate events, daily digest, and filter subscriptions. -->
<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { EMAIL_EVENTS, EMAIL_RE, type EmailEvent, type EmailSettings } from '@boardapp/shared/email';
	import { api } from '#lib/api.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import { browserTimeZone, hourLabel, WEEKDAYS } from './email';

	const qc = useQueryClient();
	const key = ['emailSettings'] as const;
	const q = createQuery(() => ({ queryKey: key, queryFn: () => api('GET /me/email') }));
	const subs = createQuery(() => ({ queryKey: ['filterSubscriptions'], queryFn: () => api('GET /me/filter-subscriptions') }));

	let draft = $state('');
	let editing = $state(false);
	let busy = $state(false);
	let pending = $state(0);
	let savedOnce = $state(false);

	// Saves run one after another, each on top of the latest settings, so quick clicks never undo each other.
	let chain: Promise<unknown> = Promise.resolve();
	function save(s: EmailSettings, patch: Partial<EmailSettings> & { address?: string | null }): Promise<boolean> {
		const cur = qc.getQueryData<EmailSettings>(key) ?? s;
		const next = { ...cur, ...patch };
		if (!('address' in patch)) qc.setQueryData(key, next);
		pending++;
		const p = chain.then(() => put(next, patch, cur)).finally(() => (pending--, (savedOnce = true)));
		chain = p;
		return p;
	}
	async function put(next: EmailSettings, patch: Partial<EmailSettings>, cur: EmailSettings): Promise<boolean> {
		busy = true;
		try {
			const out = await api('PUT /me/email', {
				body: { address: next.address, enabled: next.enabled, events: next.events, digest: next.digest, digestHour: next.digestHour, timeZone: next.timeZone }
			});
			qc.setQueryData(key, out);
			if (patch.address && !out.verified) toast(`We sent a confirmation link to ${out.address}. Nothing else is sent until you open it.`);
			return true;
		} catch (e) {
			qc.setQueryData(key, cur);
			toastError(e, 'Could not save your email settings');
			return false;
		} finally {
			busy = false;
		}
	}

	async function saveAddress(s: EmailSettings) {
		const a = draft.trim();
		if (!EMAIL_RE.test(a)) {
			toast('That does not look like an email address', 'error');
			return;
		}
		if (await save(s, { address: a, timeZone: s.address ? s.timeZone : browserTimeZone() })) editing = false;
	}

	async function removeAddress(s: EmailSettings) {
		const ok = await confirmDialog({ title: 'Remove your email address?', message: 'No more email will be sent until you add an address again.', confirmLabel: 'Remove', tone: 'danger' });
		if (ok) await save(s, { address: null });
	}

	async function again() {
		try {
			await api('POST /me/email/confirm-again');
			toast('Sent. Check your mailbox.');
		} catch (e) {
			toastError(e, 'Could not send the link');
		}
	}

	function toggle(s: EmailSettings, kind: EmailEvent, on: boolean) {
		save(s, { events: on ? [...new Set([...s.events, kind])] : s.events.filter((k) => k !== kind) });
	}

	async function unsubscribe(id: string) {
		try {
			await api('DELETE /me/filter-subscriptions/:id', { params: { id } });
			qc.invalidateQueries({ queryKey: ['filterSubscriptions'] });
		} catch (e) {
			toastError(e, 'Could not remove the subscription');
		}
	}
</script>

<section class="mb-8" aria-labelledby="email-h" data-testid="email-settings">
	<h2 id="email-h" class="mb-2 text-md">Email</h2>
	{#if q.isPending}
		<div class="skeleton h-24"></div>
	{:else if q.isError}
		<p class="text-sm text-muted">We could not load your email settings. {q.error.message}</p>
	{:else}
		{@const s = q.data}
		{#if !s.available}
			<p class="rounded-md border border-line bg-sunken p-4 text-sm" data-testid="email-off">{s.reason}</p>
		{:else}
			<div class="flex flex-col gap-4 rounded-md border border-line p-4">
				<div>
					<div class="font-semibold">Address</div>
					{#if s.address && !editing}
						<div class="mt-1 flex flex-wrap items-center gap-2">
							<span data-testid="email-address">{s.address}</span>
							{#if s.verified}
								<span class="rounded-xs bg-success-subtle px-1.5 text-xs text-success-text">Confirmed</span>
							{:else}
								<span class="rounded-xs bg-warning-subtle px-1.5 text-xs text-warning-text">Waiting for confirmation</span>
								<button class="btn btn-subtle text-sm" onclick={again}>Send the link again</button>
							{/if}
							<button class="btn btn-subtle text-sm" onclick={() => ((draft = s.address ?? ''), (editing = true))}>Change</button>
							<button class="btn btn-subtle text-sm" onclick={() => removeAddress(s)}>Remove</button>
						</div>
					{:else}
						<form class="mt-1 flex flex-wrap gap-2" onsubmit={(e) => (e.preventDefault(), saveAddress(s))}>
							<label class="sr-only" for="email-input">Email address</label>
							<input id="email-input" class="input max-w-80" type="email" autocomplete="email" placeholder="you@example.com" bind:value={draft} />
							<button class="btn btn-primary" disabled={busy}>Save address</button>
							{#if editing}<button type="button" class="btn btn-secondary" onclick={() => (editing = false)}>Cancel</button>{/if}
						</form>
						<p class="mt-1 text-sm text-muted">We mail a confirmation link first. GitHub does not share your address with this app.</p>
					{/if}
				</div>

				{#if s.address}
					<label class="flex cursor-pointer items-center gap-2">
						<input type="checkbox" class="size-4 accent-[var(--color-accent)]" checked={s.enabled} onchange={(e) => save(s, { enabled: e.currentTarget.checked })} />
						<span>Send me email</span>
					</label>
					<fieldset class="flex flex-col gap-2" disabled={!s.enabled}>
						<legend class="mb-1 text-sm font-semibold">Right away when</legend>
						{#each EMAIL_EVENTS as ev (ev.kind)}
							<label class="flex cursor-pointer items-start gap-2">
								<input type="checkbox" class="mt-1 size-4 accent-[var(--color-accent)]" checked={s.events.includes(ev.kind)} onchange={(e) => toggle(s, ev.kind, e.currentTarget.checked)} />
								<span><span class="block">{ev.label}</span><span class="block text-sm text-muted">{ev.hint}</span></span>
							</label>
						{/each}
					</fieldset>
					<fieldset class="flex flex-wrap items-center gap-2" disabled={!s.enabled}>
						<legend class="sr-only">Daily digest</legend>
						<label class="flex cursor-pointer items-center gap-2">
							<input type="checkbox" class="size-4 accent-[var(--color-accent)]" checked={s.digest} onchange={(e) => save(s, { digest: e.currentTarget.checked })} />
							<span>Daily digest of unread updates at</span>
						</label>
						<label class="sr-only" for="digest-hour">Digest hour</label>
						<select id="digest-hour" class="input w-28" value={s.digestHour} onchange={(e) => save(s, { digestHour: Number(e.currentTarget.value) })}>
							{#each Array.from({ length: 24 }, (_, h) => h) as h (h)}<option value={h}>{hourLabel(h)}</option>{/each}
						</select>
						<span class="text-sm text-muted">({s.timeZone})</span>
						{#if s.timeZone !== browserTimeZone()}
							<button class="btn btn-subtle text-sm" onclick={() => save(s, { timeZone: browserTimeZone() })}>Use {browserTimeZone()}</button>
						{/if}
					</fieldset>
					<p class="text-sm text-muted">At most 12 emails an hour; anything over that waits for the digest. Every email has a link to stop it.</p>
					<p class="h-5 text-sm text-muted" role="status" data-testid="email-save-state">{pending ? 'Saving…' : savedOnce ? 'Saved' : ''}</p>
				{/if}
			</div>
		{/if}

		<h3 class="mt-6 mb-2 font-semibold" id="subs-h">Filter subscriptions</h3>
		{#if subs.data?.subscriptions.length}
			<ul class="divide-y divide-line rounded-md border border-line" aria-labelledby="subs-h" data-testid="filter-subscriptions">
				{#each subs.data.subscriptions as sub (sub.id)}
					<li class="flex items-center justify-between gap-3 px-4 py-2">
						<span>
							<span class="block">{sub.filterName}</span>
							<span class="block text-sm text-muted">
								{sub.frequency === 'daily' ? 'Every day' : `Every ${WEEKDAYS[sub.weekday ?? 1]}`} at {hourLabel(sub.hour)} ({sub.timeZone}){sub.lastSentAt ? `, last sent ${new Date(sub.lastSentAt).toLocaleString()}` : ''}
							</span>
						</span>
						<button class="btn btn-subtle text-sm" onclick={() => unsubscribe(sub.id)} aria-label={`Unsubscribe from ${sub.filterName}`}>Unsubscribe</button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-sm text-muted">None yet. Subscribe to a saved filter from the <a class="text-link" href="/filters">Filters page</a>.</p>
		{/if}
	{/if}
</section>
