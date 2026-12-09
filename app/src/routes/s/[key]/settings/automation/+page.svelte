<!-- Space settings: development automation. Pull request rules and smart commits. Admin only. -->
<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '$lib/api';
	import { qk } from '$lib/queries';
	import { getSpaceCtx } from '$lib/ui.svelte';
	import { toast, toastError } from '$lib/toast.svelte';
	import SettingsTabs from '$lib/settings/SettingsTabs.svelte';
	import { Lock } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const admin = $derived(ctx.isAdmin);
	const sid = $derived(space.id);
	const slug = (n: string) => n.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

	// Webhook automation acts with ONE person's GitHub account, only after they turn it on here.
	const autoKey = $derived(['automation', sid] as const);
	const autoQ = createQuery(() => ({ queryKey: autoKey, queryFn: () => api('GET /spaces/:sid/automation', { params: { sid } }) }));
	const meQ = createQuery(() => ({ queryKey: qk.me, queryFn: () => api('GET /me') }));
	const actor = $derived(autoQ.data?.actor ?? null);
	const myLogin = $derived(meQ.data?.user.login ?? '');
	const actorIsMe = $derived(!!actor && actor.login.toLowerCase() === myLogin.toLowerCase());
	let consentBusy = $state(false);
	async function setConsent(on: boolean) {
		consentBusy = true;
		try {
			const next = on ? await api('PUT /spaces/:sid/automation/actor', { params: { sid } }) : await api('DELETE /spaces/:sid/automation/actor', { params: { sid } });
			qc.setQueryData(autoKey, next);
			await qc.invalidateQueries({ queryKey: qk.space(sid) });
			toast(on ? 'Automation from GitHub events now runs as you' : 'Automation from GitHub events is off', 'success');
		} catch (e) {
			toastError(e, 'Could not change who automation runs as');
		} finally {
			consentBusy = false;
		}
	}
	const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

	let prOpened = $state('');
	let prMerged = $state('');
	let smart = $state(false);
	let dirty = $state(false);
	let saving = $state(false);
	let loadedFrom: unknown = null;
	function load() {
		prOpened = space.config.automation.prOpened ?? '';
		prMerged = space.config.automation.prMerged ?? '';
		smart = !!space.config.smartCommits;
		dirty = false;
		loadedFrom = space.config;
	}
	$effect(() => {
		if (space.config !== loadedFrom && !dirty) load();
	});
	const touch = () => (dirty = true);
	async function save() {
		saving = true;
		try {
			await api('PATCH /spaces/:sid/config', {
				params: { sid },
				body: { rev: space.config.rev, patch: { automation: { prOpened: prOpened || null, prMerged: prMerged || null }, smartCommits: smart } }
			});
			dirty = false;
			await qc.invalidateQueries({ queryKey: qk.space(sid) });
			toast('Automation saved', 'success');
		} catch (e) {
			toastError(e, 'Could not save the automation rules');
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head><title>Automation · {space.name} · boardapp</title></svelte:head>

<div class="min-h-0 flex-1 overflow-auto px-6 pt-3 pb-16 max-sm:px-3">
	<nav class="text-sm text-muted" aria-label="Breadcrumb"><a href="/spaces" class="hover:underline">Spaces</a> / <a href={`/s/${ctx.key}/board`} class="hover:underline">{space.name}</a></nav>
	<SettingsTabs spaceKey={ctx.key} />
	<div class="mb-4 flex flex-wrap items-center gap-3">
		<h1 class="text-xl">Automation</h1>
		{#if admin}
			<span class="ml-auto flex items-center gap-2">
				{#if dirty}<span class="text-sm text-muted">Unsaved changes</span><button class="btn btn-subtle" onclick={load}>Discard</button>{/if}
				<button class="btn btn-primary" disabled={!dirty || saving} onclick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
			</span>
		{/if}
	</div>
	{#if !admin}
		<p class="mb-4 flex items-center gap-2 rounded-sm bg-info-subtle px-3 py-2 text-sm text-info-text" role="status"><Lock size={14} /> Only space admins can change automation.</p>
	{/if}

	<section class="mb-8 flex max-w-xl flex-col gap-3" aria-labelledby="au-actor">
		<h2 id="au-actor" class="text-base font-semibold">Automation from GitHub events</h2>
		<p class="text-sm text-muted">
			When GitHub tells us a pull request was opened or merged, or commits were pushed, nobody is signed in to make the change. So these rules only run
			when a space admin agrees that the changes are made with <strong>their</strong> GitHub account. Moved work items and smart commit comments then show
			that person's name on GitHub, and each move adds a comment such as "Moved by automation (PR #12 merged)". It stops by itself when that person has no
			active session here or loses write access. Spaces without webhooks still apply pull request rules while someone with write access has the board open,
			as that person.
		</p>
		{#if autoQ.isPending}
			<p class="text-sm text-muted">Loading…</p>
		{:else if autoQ.isError}
			<p class="text-sm text-danger-text">Could not load the automation settings.</p>
		{:else}
			<label class="flex items-start gap-2 text-sm">
				<input
					type="checkbox"
					checked={actorIsMe}
					disabled={!admin || consentBusy || (!!actor && !actorIsMe)}
					onchange={(e) => setConsent((e.currentTarget as HTMLInputElement).checked)}
				/>
				<span>Run automation from GitHub events as me{myLogin ? ` (@${myLogin})` : ''}</span>
			</label>
			{#if actor}
				<p class="text-sm" role="status">
					Runs as <strong>@{actor.login}</strong> since {when(actor.consentedAt)}.
					{#if !actorIsMe && admin}
						<button class="btn btn-subtle ml-1" disabled={consentBusy} onclick={() => setConsent(false)}>Turn off</button>
						<button class="btn btn-subtle" disabled={consentBusy} onclick={() => setConsent(true)}>Run as me instead</button>
					{/if}
				</p>
			{:else}
				<p class="text-sm text-muted" role="status">Off. Pull request rules from webhooks and smart commits do nothing.</p>
			{/if}
			{#if autoQ.data?.log.length}
				<h3 class="mt-2 text-sm font-semibold">Recent automation</h3>
				<ul class="flex flex-col gap-1 text-sm" aria-label="Automation log">
					{#each autoQ.data.log as e, i (i)}
						<li>
							<span class="text-muted">{when(e.at)}</span> · {e.event}:
							<span class={e.outcome === 'skipped' ? 'text-warning-text' : ''}>{e.outcome === 'skipped' ? 'skipped: ' : ''}{e.detail}</span>
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	</section>

	<section class="mb-8 flex max-w-xl flex-col gap-3" aria-labelledby="au-pr">
		<h2 id="au-pr" class="text-base font-semibold">Pull requests</h2>
		<p class="text-sm text-muted">For work items a pull request closes (it says "Fixes #12" or "Closes owner/repo#12"). Spaces with webhooks apply these at once; other spaces apply them on the next check for changes.</p>
		<label class="block">
			<span class="field-label">When a pull request is opened, move to</span>
			<select class="input" bind:value={prOpened} onchange={touch} disabled={!admin}>
				<option value="">Do nothing</option>
				{#each space.statuses as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
			</select>
		</label>
		<label class="block">
			<span class="field-label">When a pull request is merged, move to</span>
			<select class="input" bind:value={prMerged} onchange={touch} disabled={!admin}>
				<option value="">Do nothing</option>
				{#each space.statuses as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
			</select>
		</label>
	</section>

	<section class="max-w-xl" aria-labelledby="au-smart">
		<h2 id="au-smart" class="mb-2 text-base font-semibold">Smart commits</h2>
		<label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={smart} onchange={touch} disabled={!admin} /> Act on commit messages pushed to the space's repositories</label>
		<p class="mt-2 text-sm text-muted">Needs repository webhooks. In a commit message:</p>
		<ul class="mt-1 list-disc pl-5 text-sm">
			<li><code>{ctx.key}-12 #comment Fixed the layout</code> adds a comment</li>
			{#each space.statuses as s (s.id)}<li><code>{ctx.key}-12 #{slug(s.name)}</code> moves to {s.name}</li>{/each}
		</ul>
	</section>
</div>
