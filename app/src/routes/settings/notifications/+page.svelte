<!-- S25: notification settings (which events, muted spaces, only my items, browser push). -->
<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import type { NotificationKind, NotificationPrefs } from '@boardapp/shared';
	import { api, ApiRequestError } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { disablePush, enablePush, pushState, type PushState } from '#lib/notifications/push.js';
	import EmailSettings from '#lib/notifications/EmailSettings.svelte';

	const qc = useQueryClient();
	const prefsKey = ['notificationPrefs'] as const;
	const prefs = createQuery(() => ({ queryKey: prefsKey, queryFn: () => api('GET /me/notification-prefs') }));
	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));

	const EVENTS: { kind: NotificationKind; label: string; hint: string }[] = [
		{ kind: 'assigned', label: 'Assigned to me', hint: 'Someone gives you an item' },
		{ kind: 'unassigned', label: 'Taken off an item', hint: 'Someone removes you as assignee' },
		{ kind: 'mentioned', label: 'Mentions', hint: 'Someone writes @you in a comment or description' },
		{ kind: 'commented', label: 'Comments', hint: 'New comments on items you are part of' },
		{ kind: 'status_changed', label: 'Status changes', hint: 'An item you are part of moves to another status' },
		{ kind: 'priority_changed', label: 'Priority changes', hint: 'Its priority goes up or down' },
		{ kind: 'sprint_changed', label: 'Sprint changes', hint: 'It moves into another sprint or back to the backlog' },
		{ kind: 'created', label: 'New work items', hint: 'Something is added under an item you watch, or a space rule announces a new item' },
		{ kind: 'sprint_started', label: 'Sprint started', hint: 'A sprint with your work in it begins' },
		{ kind: 'sprint_completed', label: 'Sprint completed', hint: 'A sprint with your work in it ends' },
		{ kind: 'labeled', label: 'Label changes', hint: 'A label is added to or removed from an item you are part of (on github.com)' },
		{ kind: 'renamed', label: 'Title changes', hint: 'An item you are part of is renamed (on github.com)' }
	];

	let saving = $state(false);
	let push: PushState | 'busy' = $state('off');
	$effect(() => {
		pushState().then((s) => (push = s));
	});

	async function save(next: NotificationPrefs) {
		const prev = prefs.data;
		qc.setQueryData(prefsKey, next);
		saving = true;
		try {
			qc.setQueryData(prefsKey, await api('PUT /me/notification-prefs', { body: next }));
		} catch (e) {
			if (prev) qc.setQueryData(prefsKey, prev);
			toastError(e, 'Could not save your settings');
		} finally {
			saving = false;
		}
	}

	function toggleEvent(p: NotificationPrefs, kind: NotificationKind, on: boolean) {
		save({ ...p, events: on ? [...new Set([...p.events, kind])] : p.events.filter((k) => k !== kind) });
	}
	function toggleMute(p: NotificationPrefs, sid: string, muted: boolean) {
		save({ ...p, mutedSpaces: muted ? [...new Set([...p.mutedSpaces, sid])] : p.mutedSpaces.filter((x) => x !== sid) });
	}

	async function setPush(p: NotificationPrefs, on: boolean) {
		const before = push;
		push = 'busy';
		try {
			push = on ? await enablePush() : await disablePush();
			if (on && push === 'denied') toast('Your browser blocks notifications for this site. Allow them in the site settings, then try again.');
			if (p.pushEnabled !== (push === 'on')) await save({ ...p, pushEnabled: push === 'on' });
		} catch (e) {
			push = before;
			// REV-22: the server refuses endpoints that are not browser push services (400) or belong to another account (409).
			if (on && e instanceof ApiRequestError && (e.status === 400 || e.status === 409)) toast('Push could not be turned on for this browser', 'error');
			else toastError(e, on ? 'Could not turn on push' : 'Could not turn off push');
		}
	}
</script>

<svelte:head><title>Notification settings · boardapp</title></svelte:head>

<main class="mx-auto w-full max-w-2xl overflow-auto p-6 max-sm:p-4">
	<h1 class="mb-1 text-xl">Notification settings</h1>
	<p class="mb-6 text-muted">Choose what reaches your inbox and this browser. You never hear about your own changes.</p>

	{#if prefs.isPending}
		<div class="flex flex-col gap-2">{#each [1, 2, 3, 4] as i (i)}<div class="skeleton h-10"></div>{/each}</div>
	{:else if prefs.isError}
		<div class="rounded-md border border-line p-6 text-center">
			<p class="mb-3">We could not load your settings. {prefs.error.message}</p>
			<button class="btn btn-secondary" onclick={() => prefs.refetch()}>Try again</button>
		</div>
	{:else}
		{@const p = prefs.data}
		<section class="mb-8" aria-labelledby="push-h">
			<h2 id="push-h" class="mb-2 text-md">Browser push</h2>
			<div class="flex items-center justify-between gap-4 rounded-md border border-line p-4">
				<div>
					<div class="font-semibold">Push to this browser</div>
					<div class="text-sm text-muted">
						{#if push === 'unsupported'}This browser cannot receive push notifications.
						{:else if push === 'denied'}Notifications are blocked for this site in your browser settings.
						{:else if push === 'on'}This browser gets a notification for each new inbox entry.
						{:else}Get a system notification even when the tab is closed.{/if}
					</div>
				</div>
				{#if push === 'on'}
					<button class="btn btn-secondary" onclick={() => setPush(p, false)}>Turn off</button>
				{:else}
					<button class="btn btn-primary" onclick={() => setPush(p, true)} disabled={push === 'busy' || push === 'unsupported'}>
						{push === 'busy' ? 'Working…' : 'Turn on'}
					</button>
				{/if}
			</div>
		</section>

		<EmailSettings />

		<section class="mb-8" aria-labelledby="events-h">
			<h2 id="events-h" class="mb-2 text-md">Tell me when</h2>
			<ul class="divide-y divide-line rounded-md border border-line">
				{#each EVENTS as ev (ev.kind)}
					<li>
						<label class="flex cursor-pointer items-center justify-between gap-4 px-4 py-3">
							<span>
								<span class="block">{ev.label}</span>
								<span class="block text-sm text-muted">{ev.hint}</span>
							</span>
							<input type="checkbox" class="size-4 accent-[var(--color-accent)]" checked={p.events.includes(ev.kind)} onchange={(e) => toggleEvent(p, ev.kind, e.currentTarget.checked)} />
						</label>
					</li>
				{/each}
			</ul>
			<label class="mt-3 flex cursor-pointer items-center gap-2">
				<input type="checkbox" class="size-4 accent-[var(--color-accent)]" checked={p.onlyMyItems} onchange={(e) => save({ ...p, onlyMyItems: e.currentTarget.checked })} />
				<span>Only items I am assigned to or created (skip ones I only watch)</span>
			</label>
			<label class="mt-3 flex cursor-pointer items-start gap-2">
				<input type="checkbox" class="mt-0.5 size-4 accent-[var(--color-accent)]" checked={p.githubChanges !== false} onchange={(e) => save({ ...p, githubChanges: e.currentTarget.checked })} />
				<span>
					<span class="block">Changes made on github.com</span>
					<span class="block text-sm text-muted">Also tell me about the events above when someone makes them directly on GitHub, not in boardapp</span>
				</span>
			</label>
		</section>

		<section aria-labelledby="mute-h">
			<h2 id="mute-h" class="mb-2 text-md">Spaces</h2>
			{#if spaces.data?.spaces.length}
				<ul class="divide-y divide-line rounded-md border border-line">
					{#each spaces.data.spaces as s (s.id)}
						<li>
							<label class="flex cursor-pointer items-center justify-between gap-4 px-4 py-3">
								<span><span class="mr-2 rounded-xs bg-accent-subtle px-1 font-mono text-xs text-link">{s.key}</span>{s.name}</span>
								<span class="flex items-center gap-2 text-sm text-muted">
									Mute
									<input type="checkbox" class="size-4 accent-[var(--color-accent)]" checked={p.mutedSpaces.includes(s.id)} onchange={(e) => toggleMute(p, s.id, e.currentTarget.checked)} />
								</span>
							</label>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-sm text-muted">{spaces.isPending ? 'Loading spaces…' : 'No spaces yet.'}</p>
			{/if}
		</section>
		<p class="mt-4 h-5 text-sm text-muted" aria-live="polite">{saving ? 'Saving…' : ''}</p>
	{/if}
</main>
