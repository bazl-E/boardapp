<!-- Space settings > Fields: the organization's native work types (GitHub issue types). Organization admins
     add, rename, recolour and turn them on or off; everyone else sees them read-only with the reason. -->
<script lang="ts">
	import { ISSUE_TYPE_COLORS, type IssueTypeColor, type OrgWorkType } from '@boardapp/shared/orgTypes';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { Building2, Lock } from '@lucide/svelte';

	let { sid }: { sid: string } = $props();
	const qc = useQueryClient();
	const key = $derived(['org-work-types', sid]);
	const q = createQuery(() => ({ queryKey: key, queryFn: () => api('GET /spaces/:sid/org-work-types', { params: { sid } }), retry: false }));
	const COLOR_LABEL: Record<IssueTypeColor, string> = { GRAY: 'Gray', BLUE: 'Blue', GREEN: 'Green', YELLOW: 'Yellow', ORANGE: 'Orange', RED: 'Red', PINK: 'Pink', PURPLE: 'Purple' };
	const SWATCH: Record<string, string> = { GRAY: '#8b8f98', BLUE: '#3b7ddd', GREEN: '#2f9e5b', YELLOW: '#d6a21e', ORANGE: '#e2772a', RED: '#d8453c', PINK: '#d64a92', PURPLE: '#8456d6' };

	let name = $state('');
	let color = $state<IssueTypeColor>('BLUE');
	let description = $state('');
	let busy = $state(false);
	let editing = $state<string | null>(null);
	let editName = $state('');
	let editColor = $state<IssueTypeColor>('GRAY');

	async function refresh() {
		await Promise.all([qc.invalidateQueries({ queryKey: key }), qc.invalidateQueries({ queryKey: qk.workTypes(sid) })]);
	}
	async function add(e: SubmitEvent) {
		e.preventDefault();
		if (!name.trim()) return;
		busy = true;
		try {
			const t = await api('POST /spaces/:sid/org-work-types', { params: { sid }, body: { name: name.trim(), color, description: description.trim() || null } });
			toast(`Work type ${t.name} added to the organization`);
			name = '';
			description = '';
			await refresh();
		} catch (err) {
			toastError(err, 'Could not add the work type');
		} finally {
			busy = false;
		}
	}
	async function patch(t: OrgWorkType, body: { name?: string; color?: IssueTypeColor; isEnabled?: boolean }, done: string) {
		busy = true;
		try {
			await api('PATCH /spaces/:sid/org-work-types/:tid', { params: { sid, tid: t.id }, body });
			toast(done);
			editing = null;
			await refresh();
		} catch (err) {
			toastError(err, 'Could not change the work type');
		} finally {
			busy = false;
		}
	}
	function startEdit(t: OrgWorkType) {
		editing = t.id;
		editName = t.name;
		editColor = (ISSUE_TYPE_COLORS as readonly string[]).includes(t.color ?? '') ? (t.color as IssueTypeColor) : 'GRAY';
	}
</script>

<section class="mt-8 max-w-2xl" aria-labelledby="owt-h">
	<h2 id="owt-h" class="mb-1 flex items-center gap-2 text-base font-semibold"><Building2 size={16} /> Organization work types</h2>
	{#if q.isPending}
		<div class="skeleton h-10"></div>
	{:else if q.isError}
		<p class="text-sm text-danger-text">Could not load the organization's work types. <button class="underline" onclick={() => q.refetch()}>Try again</button></p>
	{:else if q.data}
		{@const d = q.data}
		<p class="mb-2 text-sm text-muted">
			{#if d.ownerType === 'Organization'}Native GitHub issue types of <strong>{d.owner}</strong>. They are shared by every repository in the organization.{/if}
		</p>
		{#if d.note}
			<p class="mb-3 flex items-start gap-2 rounded-sm bg-sunken p-2 text-sm" role="note"><Lock size={14} class="mt-0.5 shrink-0" />{d.note}</p>
		{/if}
		{#if d.types.length}
			<ul class="mb-4 divide-y divide-line rounded-md border border-line" aria-label="Organization work types">
				{#each d.types as t (t.id)}
					<li class="flex min-h-10 flex-wrap items-center gap-3 px-3 py-1.5 text-sm">
						{#if editing === t.id}
							<input class="input w-40" aria-label={`New name for ${t.name}`} bind:value={editName} maxlength="64" />
							<select class="input w-auto" aria-label={`Colour of ${t.name}`} bind:value={editColor}>
								{#each ISSUE_TYPE_COLORS as c (c)}<option value={c}>{COLOR_LABEL[c]}</option>{/each}
							</select>
							<button class="btn btn-primary btn-sm" disabled={busy || !editName.trim()} onclick={() => patch(t, { name: editName.trim(), color: editColor }, `Work type ${editName.trim()} saved`)}>Save</button>
							<button class="btn btn-subtle btn-sm" onclick={() => (editing = null)}>Cancel</button>
						{:else}
							<span class="size-3 shrink-0 rounded-pill" style:background={SWATCH[t.color ?? 'GRAY'] ?? SWATCH.GRAY} aria-hidden="true"></span>
							<span class="min-w-0 flex-1 truncate {t.isEnabled ? '' : 'text-muted line-through'}" title={t.description ?? t.name}>{t.name}</span>
							{#if !t.isEnabled}<span class="text-xs text-muted">Off</span>{/if}
							{#if d.canManage}
								<button class="btn btn-subtle btn-sm" aria-label={`Edit work type ${t.name}`} disabled={busy} onclick={() => startEdit(t)}>Edit</button>
								<button
									class="btn btn-subtle btn-sm"
									aria-label={`${t.isEnabled ? 'Turn off' : 'Turn on'} work type ${t.name}`}
									disabled={busy}
									onclick={() => patch(t, { isEnabled: !t.isEnabled }, `Work type ${t.name} turned ${t.isEnabled ? 'off' : 'on'}`)}>{t.isEnabled ? 'Turn off' : 'Turn on'}</button
								>
							{/if}
						{/if}
					</li>
				{/each}
			</ul>
		{:else if d.ownerType === 'Organization'}
			<p class="mb-3 text-sm text-muted">The organization has no work types yet.</p>
		{/if}
		{#if d.canManage}
			<form class="flex flex-wrap items-end gap-2" onsubmit={add}>
				<label class="block"><span class="field-label">Organization work type</span><input class="input w-44" bind:value={name} maxlength="64" /></label>
				<label class="block">
					<span class="field-label">Colour</span>
					<select class="input w-auto" bind:value={color}>{#each ISSUE_TYPE_COLORS as c (c)}<option value={c}>{COLOR_LABEL[c]}</option>{/each}</select>
				</label>
				<label class="block"><span class="field-label">Description</span><input class="input w-56" bind:value={description} maxlength="255" /></label>
				<button class="btn btn-secondary" disabled={!name.trim() || busy}>Add to organization</button>
			</form>
		{/if}
	{/if}
</section>
