<!-- Space settings: notification rules. For each event, extra recipients on top of everyone's own preferences. Admins edit. -->
<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { NO_RECIPIENTS, RULE_EVENTS, type RuleEvent, type RuleRecipients, type SpaceNotificationRules } from '@boardapp/shared/notifyRules';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { Lock } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const admin = $derived(ctx.isAdmin);
	const sid = $derived(space.id);
	const key = $derived(['notificationRules', sid] as const);
	const q = createQuery(() => ({ queryKey: key, queryFn: () => api('GET /spaces/:sid/notification-rules', { params: { sid } }) }));
	const members = createQuery(() => ({ queryKey: qk.members(sid), queryFn: () => api('GET /spaces/:sid/members', { params: { sid }, query: {} }) }));

	const COLS: { k: Exclude<keyof RuleRecipients, 'users'>; label: string }[] = [
		{ k: 'assignee', label: 'Assignee' },
		{ k: 'reporter', label: 'Reporter' },
		{ k: 'watchers', label: 'Watchers' },
		{ k: 'admins', label: 'Space admins' }
	];

	let draft = $state<Record<RuleEvent, RuleRecipients>>(Object.fromEntries(RULE_EVENTS.map((e) => [e.kind, { ...NO_RECIPIENTS, users: [] as string[] }])) as unknown as Record<RuleEvent, RuleRecipients>);
	let people = $state<Record<string, string>>({});
	/** "Notify about changes made on github.com" (saved with the rules). */
	let githubChanges = $state(true);
	let dirty = $state(false);
	let saving = $state(false);
	let loadedFrom: SpaceNotificationRules | null = null;

	function load(r: SpaceNotificationRules) {
		for (const e of RULE_EVENTS) {
			const v = r.rules[e.kind] ?? NO_RECIPIENTS;
			draft[e.kind] = { ...v, users: [...v.users] };
			people[e.kind] = v.users.join(', ');
		}
		githubChanges = r.githubChanges ?? true;
		dirty = false;
		loadedFrom = r;
	}
	$effect(() => {
		if (q.data && q.data !== loadedFrom && !dirty) load(q.data);
	});

	const parsePeople = (s: string) => [...new Set(s.split(/[\s,]+/).map((x) => x.replace(/^@/, '').trim().toLowerCase()).filter(Boolean))];
	const LOGIN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/;

	async function save() {
		const rules: Partial<Record<RuleEvent, RuleRecipients>> = {};
		for (const e of RULE_EVENTS) {
			const users = parsePeople(people[e.kind] ?? '');
			const bad = users.find((u) => !LOGIN.test(u));
			if (bad) {
				toast(`"${bad}" is not a GitHub login`, 'error');
				return;
			}
			const r = { ...draft[e.kind], users };
			if (r.assignee || r.reporter || r.watchers || r.admins || r.users.length) rules[e.kind] = r;
		}
		saving = true;
		try {
			const out = await api('PUT /spaces/:sid/notification-rules', { params: { sid }, body: { rules, githubChanges } });
			qc.setQueryData(key, out);
			load(out);
			toast('Notification rules saved', 'success');
		} catch (e) {
			toastError(e, 'Could not save the notification rules');
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head><title>Notifications · {space.name} · boardapp</title></svelte:head>

<div class="settings-head" class:pinned={dirty}>
	<h1>Notifications</h1>
	<p class="settings-desc">Who else hears about each event in this space. Everyone still filters with their own notification settings, and nobody hears about their own changes.</p>
	{#if admin}
		<span class="settings-actions">
			{#if dirty}<span class="text-sm text-muted">Unsaved changes</span><button class="btn btn-subtle" onclick={() => q.data && load(q.data)}>Discard</button>{/if}
			<button class="btn btn-primary" disabled={!dirty || saving} onclick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
		</span>
	{/if}
</div>

{#if !admin}
	<p class="mb-4 flex items-center gap-2 text-sm text-muted"><Lock size={14} /> Only space admins can change these rules.</p>
{/if}

{#if q.isPending}
	<div class="skeleton h-48"></div>
{:else if q.isError}
	<p class="text-muted">We could not load the rules. {q.error.message}</p>
{:else}
	<label class="mb-4 flex cursor-pointer items-start gap-3 rounded-md border border-line p-4" class:cursor-default={!admin}>
		<input
			type="checkbox"
			class="mt-0.5 size-4 accent-[var(--color-accent)]"
			checked={githubChanges}
			disabled={!admin}
			onchange={(ev) => ((githubChanges = ev.currentTarget.checked), (dirty = true))}
		/>
		<span>
			<span class="block">Notify about changes made on github.com</span>
			<span class="block text-sm text-muted">
				Assignments, labels, closes, renames, comments and status moves made directly on GitHub notify people too, after the next check while anyone has the app open (or at once with webhooks).
			</span>
		</span>
	</label>
	<div class="overflow-x-auto rounded-md border border-line">
		<table class="w-full min-w-[640px] text-sm">
			<thead class="bg-sunken text-left text-xs text-muted">
				<tr>
					<th class="px-3 py-2">Event</th>
					{#each COLS as c (c.k)}<th class="px-3 py-2 text-center">{c.label}</th>{/each}
					<th class="px-3 py-2">People</th>
				</tr>
			</thead>
			<tbody class="divide-y divide-line">
				{#each RULE_EVENTS as e (e.kind)}
					<tr>
						<th scope="row" class="px-3 py-2 text-left font-normal">{e.label}</th>
						{#each COLS as c (c.k)}
							<td class="px-3 py-2 text-center">
								<input
									type="checkbox"
									class="size-4 accent-[var(--color-accent)]"
									aria-label={`${e.label}: ${c.label}`}
									disabled={!admin}
									checked={draft[e.kind][c.k]}
									onchange={(ev) => ((draft[e.kind][c.k] = ev.currentTarget.checked), (dirty = true))}
								/>
							</td>
						{/each}
						<td class="px-3 py-2">
							<input
								class="input"
								list="rule-people"
								aria-label={`${e.label}: people`}
								placeholder="login, login"
								disabled={!admin}
								value={people[e.kind] ?? ''}
								oninput={(ev) => ((people[e.kind] = ev.currentTarget.value), (dirty = true))}
							/>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<datalist id="rule-people">{#each members.data?.users ?? [] as u (u.login)}<option value={u.login}>{u.name ?? u.login}</option>{/each}</datalist>
	<p class="mt-3 text-sm text-muted">
		Space admins: {q.data.admins.length ? q.data.admins.join(', ') : 'filled in from GitHub when the rules are saved'}.
		People added by a rule only hear about items they can open on GitHub.
		{#if q.data.updatedBy}Last changed by {q.data.updatedBy}{q.data.updatedAt ? ` on ${new Date(q.data.updatedAt).toLocaleString()}` : ''}.{/if}
	</p>
{/if}
