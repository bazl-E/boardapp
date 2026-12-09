<!-- S12: quick create. Space, type and title first; "More fields" opens the rest. -->
<script lang="ts">
	import type { FieldWrite, Item } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { page } from '$app/state';
	import { api } from '$lib/api';
	import { fetchSpace, newRequestId, qk, replaceItem } from '$lib/queries';
	import { ui } from '$lib/ui.svelte';
	import { toast, toastError } from '$lib/toast.svelte';
	import Modal from '$lib/ui/Modal.svelte';
	import LabelPicker from '$lib/ui/LabelPicker.svelte';
	import TypeIcon from '$lib/ui/TypeIcon.svelte';
	import { goto } from '$app/navigation';

	const qc = useQueryClient();
	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));

	let sid = $state('');
	let type = $state('Task');
	let title = $state('');
	let more = $state(false);
	let body = $state('');
	let assignee = $state('');
	let priorityId = $state('');
	let labels = $state<string[]>([]);
	let sprintId = $state('');
	let points = $state('');
	let due = $state('');
	let parentId = $state('');
	let another = $state(false);
	let saving = $state(false);
	let error = $state('');

	// Default space: the one in the URL, else the first.
	$effect(() => {
		if (!ui.createOpen) return;
		const list = spaces.data?.spaces ?? [];
		const fromUrl = list.find((s) => s.key === page.params.key);
		if (!sid || !list.some((s) => s.id === sid)) sid = (fromUrl ?? list[0])?.id ?? '';
	});
	// Apply defaults each time it opens.
	let wasOpen = false;
	$effect(() => {
		const o = ui.createOpen;
		if (o && !wasOpen) {
			const d = ui.createDefaults;
			sprintId = d.sprintId ?? '';
			parentId = d.parentId ?? '';
			type = d.type ?? (d.parentId ? 'Subtask' : 'Task');
			error = '';
		}
		wasOpen = o;
	});

	const space = createQuery(() => ({ queryKey: qk.space(sid), queryFn: () => fetchSpace(sid), enabled: !!sid }));
	const types = createQuery(() => ({ queryKey: qk.workTypes(sid), queryFn: () => api('GET /spaces/:sid/work-types', { params: { sid } }), enabled: !!sid }));
	const members = createQuery(() => ({ queryKey: qk.members(sid), queryFn: () => api('GET /spaces/:sid/members', { params: { sid }, query: {} }), enabled: !!sid && more }));
	const labelsQ = createQuery(() => ({ queryKey: qk.labels(sid), queryFn: () => api('GET /spaces/:sid/labels', { params: { sid } }), enabled: !!sid && more }));
	const items = $derived(sid ? qc.getQueryData<Item[]>(qk.items(sid)) : undefined);
	const parents = $derived((items ?? []).filter((i) => i.type !== 'Subtask' && i.state === 'OPEN'));
	const canWrite = $derived(space.data ? space.data.viewerPermission !== 'read' : true);

	function reset() {
		title = '';
		body = '';
		assignee = '';
		priorityId = '';
		labels = [];
		points = '';
		due = '';
	}

	async function createLabel(name: string) {
		try {
			await api('PUT /spaces/:sid/labels', { params: { sid }, body: { ops: [{ op: 'create', name }] } });
			qc.invalidateQueries({ queryKey: qk.labels(sid) });
		} catch (e) {
			toastError(e, 'Could not create the label');
		}
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		if (!title.trim()) {
			error = 'Give the work item a title.';
			return;
		}
		const sp = space.data;
		if (!sp) return;
		const fields: FieldWrite[] = [];
		if (priorityId) fields.push({ field: 'priority', value: priorityId });
		if (sprintId) fields.push({ field: 'sprint', value: sprintId });
		if (points !== '' && !Number.isNaN(Number(points))) fields.push({ field: 'points', value: Number(points) });
		if (due) fields.push({ field: 'due', value: due });
		if (ui.createDefaults.statusId) fields.push({ field: 'status', value: ui.createDefaults.statusId });
		saving = true;
		try {
			const item = await api('POST /spaces/:sid/items', {
				params: { sid },
				body: {
					repo: sp.config.defaultRepo || sp.repos[0]!.id,
					type,
					title: title.trim(),
					body,
					fields,
					assignees: assignee ? [assignee] : undefined,
					labels: labels.length ? labels : undefined,
					parentId: parentId || null,
					clientRequestId: newRequestId()
				}
			});
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, item));
			if (parentId) qc.invalidateQueries({ queryKey: qk.item(parentId) });
			toast(`${item.key} created`, 'success', { label: 'Open', run: () => goto(`/s/${sp.key}/item/${item.number}`) });
			reset();
			if (!another) ui.createOpen = false;
		} catch (err) {
			error = (err as Error).message;
		} finally {
			saving = false;
		}
	}
</script>

<Modal bind:open={ui.createOpen} title="Create work item" width="max-w-xl">
	<form id="create-form" class="flex flex-col gap-4" onsubmit={submit}>
		<div class="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
			<label>
				<span class="field-label">Space</span>
				<select class="input" bind:value={sid}>
					{#each spaces.data?.spaces ?? [] as s (s.id)}<option value={s.id}>{s.name} ({s.key})</option>{/each}
				</select>
			</label>
			<label>
				<span class="field-label">Work type</span>
				<div class="flex items-center gap-2">
					<TypeIcon {type} size={20} label={false} />
					<select class="input" bind:value={type}>
						{#each types.data?.workTypes ?? [{ name: 'Task' }] as t (t.name)}<option value={t.name}>{t.name}</option>{/each}
					</select>
				</div>
			</label>
		</div>
		{#if !canWrite}
			<p class="rounded-sm bg-warning-subtle p-2 text-sm text-warning-text">You can view this space but not add work to it.</p>
		{/if}
		<label>
			<span class="field-label">Title (required)</span>
			<input class="input" bind:value={title} maxlength="256" placeholder="What needs doing?" aria-invalid={!!error} autofocus />
		</label>
		{#if error}<p class="text-sm text-danger-text" role="alert">{error}</p>{/if}

		{#if !more}
			<button type="button" class="btn btn-subtle self-start" onclick={() => (more = true)}>More fields</button>
		{:else}
			<label>
				<span class="field-label">Description</span>
				<textarea class="textarea" rows="4" bind:value={body} placeholder="Markdown works here"></textarea>
			</label>
			<div class="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
				<label>
					<span class="field-label">Assignee</span>
					<select class="input" bind:value={assignee}>
						<option value="">Unassigned</option>
						{#each (members.data?.users ?? []).filter((u) => u.assignable !== false) as u (u.login)}<option value={u.login}>{u.name ?? u.login}</option>{/each}
					</select>
				</label>
				<label>
					<span class="field-label">Priority</span>
					<select class="input" bind:value={priorityId}>
						<option value="">No priority</option>
						{#each space.data?.priorities ?? [] as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
					</select>
				</label>
				<label>
					<span class="field-label">Sprint</span>
					<select class="input" bind:value={sprintId}>
						<option value="">Backlog (no sprint)</option>
						{#each (space.data?.sprints ?? []).filter((s) => s.state !== 'closed') as s (s.id)}<option value={s.id}>{s.title}</option>{/each}
					</select>
				</label>
				<label>
					<span class="field-label">Story points</span>
					<input class="input" type="number" min="0" step="0.5" bind:value={points} />
				</label>
				<label>
					<span class="field-label">Due date</span>
					<input class="input" type="date" bind:value={due} />
				</label>
				<label>
					<span class="field-label">Parent</span>
					<select class="input" bind:value={parentId}>
						<option value="">None</option>
						{#each parents as p (p.id)}<option value={p.id}>{p.key} {p.title}</option>{/each}
					</select>
				</label>
			</div>
			<div>
				<span class="field-label">Labels</span>
				<LabelPicker all={labelsQ.data?.labels ?? []} selected={labels} onchange={(l) => (labels = l)} oncreate={createLabel} />
			</div>
		{/if}
	</form>
	{#snippet footer()}
		<label class="mr-auto flex items-center gap-2 text-sm">
			<input type="checkbox" bind:checked={another} /> Create another
		</label>
		<button type="button" class="btn btn-subtle" onclick={() => (ui.createOpen = false)}>Cancel</button>
		<button type="submit" form="create-form" class="btn btn-primary" disabled={saving || !canWrite || !space.data} aria-busy={saving}>{saving ? 'Creating…' : 'Create'}</button>
	{/snippet}
</Modal>
