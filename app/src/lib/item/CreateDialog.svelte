<!-- S12: create a work item. Full form in Jira's order: Space, Work type, Status, Summary, Description, then the details. -->
<script lang="ts">
	import { featureOn } from '#lib/settings/tabs.js';
	import type { FieldWrite, Item } from '@boardapp/shared';
	import { isFieldLabel } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { page } from '$app/state';
	import { api } from '#lib/api.js';
	import { fetchSpace, newRequestId, qk, replaceItem } from '#lib/queries.js';
	import { ui } from '#lib/ui.svelte.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import LabelPicker from '#lib/ui/LabelPicker.svelte';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { goto } from '$app/navigation';
	import AttachmentDropzone from '#lib/attachments/AttachmentDropzone.svelte';
	import { attachmentsKey, formatBytes, uploadFiles } from '#lib/attachments/upload.js';
	import { Paperclip, X } from '@lucide/svelte';

	const qc = useQueryClient();
	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));

	/** Our own starter text for a bug's description (Jira-style sections, our wording). */
	const BUG_TEMPLATE = '**Steps to reproduce**\n1. \n\n**Expected result**\n\n**Actual result**\n';

	let sid = $state('');
	let type = $state('Task');
	let statusId = $state('');
	let title = $state('');
	let body = $state('');
	let environment = $state('');
	let assignee = $state('');
	let priorityId = $state('');
	let labels = $state<string[]>([]);
	let sprintId = $state('');
	let points = $state('');
	let due = $state('');
	let parentId = $state('');
	let components = $state<string[]>([]);
	let version = $state('');
	let another = $state(false);
	let saving = $state(false);
	let error = $state('');
	let parentError = $state('');
	/** Files to attach once the item exists (uploaded right after it is created). */
	let files = $state<File[]>([]);
	let filePicker: HTMLInputElement | undefined = $state();
	const addFiles = (f: File[]) => (files = [...files, ...f]);
	async function uploadAfterCreate(itemId: string, key: string, list: File[]) {
		if (!list.length) return;
		const r = await uploadFiles(itemId, list, { sid });
		qc.invalidateQueries({ queryKey: attachmentsKey(itemId) });
		if (r.failed.length) toast(`${key}: ${r.failed.length} attachment${r.failed.length > 1 ? 's' : ''} could not be uploaded (${r.failed[0]!.error.message})`, 'error');
		else toast(`${list.length} attachment${list.length > 1 ? 's' : ''} added to ${key}`, 'success', undefined, 2500);
	}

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
			statusId = d.statusId ?? '';
			type = d.type ?? (d.parentId ? 'Subtask' : 'Task');
			error = '';
			parentError = '';
		}
		wasOpen = o;
	});

	const space = createQuery(() => ({ queryKey: qk.space(sid), queryFn: () => fetchSpace(sid), enabled: !!sid }));
	const types = createQuery(() => ({ queryKey: qk.workTypes(sid), queryFn: () => api('GET /spaces/:sid/work-types', { params: { sid } }), enabled: !!sid }));
	const members = createQuery(() => ({ queryKey: qk.members(sid), queryFn: () => api('GET /spaces/:sid/members', { params: { sid }, query: {} }), enabled: !!sid && ui.createOpen }));
	const labelsQ = createQuery(() => ({ queryKey: qk.labels(sid), queryFn: () => api('GET /spaces/:sid/labels', { params: { sid } }), enabled: !!sid && ui.createOpen }));
	const componentsQ = createQuery(() => ({ queryKey: qk.components(sid), queryFn: () => api('GET /spaces/:sid/components', { params: { sid } }), enabled: !!sid && ui.createOpen }));
	const versionsQ = createQuery(() => ({ queryKey: qk.versions(sid), queryFn: () => api('GET /spaces/:sid/versions', { params: { sid } }), enabled: !!sid && ui.createOpen }));
	const items = $derived(sid ? qc.getQueryData<Item[]>(qk.items(sid)) : undefined);
	const canWrite = $derived(space.data ? space.data.viewerPermission !== 'read' : true);
	const me = $derived(ui.me?.user);

	/** Work type level: 1 epic, 0 standard, -1 sub-task. */
	const level = $derived((types.data?.workTypes ?? []).find((t) => t.name === type)?.level ?? (type === 'Epic' ? 1 : type === 'Subtask' ? -1 : 0));
	const isBug = $derived(type === 'Bug');
	const isSubtask = $derived(level === -1);
	const isEpic = $derived(level === 1);
	// A sub-task's parent is a standard item; a standard item's parent is an epic (or any non-sub-task when none exist).
	const parents = $derived(
		(items ?? []).filter((i) => {
			if (i.state !== 'OPEN' || i.type === 'Subtask') return false;
			return isSubtask ? i.type !== 'Epic' : true;
		})
	);
	const statuses = $derived(space.data?.statuses ?? []);
	const defaultStatus = $derived(statuses.find((s) => s.category === 'todo') ?? statuses[0]);
	const plainLabels = $derived((labelsQ.data?.labels ?? []).filter((l) => !isFieldLabel(l.name)));

	// Type-driven defaults: a Bug starts with the steps template; an Epic has no parent.
	let lastType = '';
	$effect(() => {
		const t = type;
		if (t === lastType) return;
		if (t === 'Bug' && !body.trim()) body = BUG_TEMPLATE;
		else if (lastType === 'Bug' && body === BUG_TEMPLATE) body = '';
		if (isEpic) parentId = '';
		parentError = '';
		lastType = t;
	});

	function reset() {
		title = '';
		body = type === 'Bug' ? BUG_TEMPLATE : '';
		environment = '';
		assignee = '';
		priorityId = '';
		labels = [];
		points = '';
		due = '';
		components = [];
		version = '';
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
		parentError = '';
		if (!title.trim()) {
			error = 'Give the work item a summary.';
			return;
		}
		if (isSubtask && !parentId) {
			parentError = 'A sub-task needs a parent. Choose one.';
			return;
		}
		const sp = space.data;
		if (!sp) return;
		const fields: FieldWrite[] = [];
		const st = statusId || ui.createDefaults.statusId || '';
		if (st) fields.push({ field: 'status', value: st });
		if (priorityId) fields.push({ field: 'priority', value: priorityId });
		if (sprintId) fields.push({ field: 'sprint', value: sprintId });
		if (points !== '' && !Number.isNaN(Number(points))) fields.push({ field: 'points', value: Number(points) });
		if (due) fields.push({ field: 'due', value: due });
		let text = body === BUG_TEMPLATE ? '' : body;
		if (isBug && environment.trim()) text = `${text.trimEnd()}${text.trim() ? '\n\n' : ''}**Environment**\n${environment.trim()}\n`;
		const allLabels = [...labels, ...components.map((c) => `component:${c}`)];
		saving = true;
		try {
			let item = await api('POST /spaces/:sid/items', {
				params: { sid },
				body: {
					repo: sp.config.defaultRepo || sp.repos[0]!.id,
					type,
					title: title.trim(),
					body: text,
					fields,
					assignees: assignee ? [assignee] : undefined,
					labels: allLabels.length ? allLabels : undefined,
					parentId: isEpic ? null : parentId || null,
					clientRequestId: newRequestId()
				}
			});
			if (version) {
				try {
					item = await api('PATCH /items/:iid', { params: { iid: item.id }, body: { sid, milestone: version } });
				} catch (err) {
					toastError(err, 'Created, but could not set the fix version');
				}
			}
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, item));
			if (parentId) qc.invalidateQueries({ queryKey: qk.item(parentId) });
			toast(`${item.key} created`, 'success', { label: 'Open', run: () => goto(`/s/${sp.key}/item/${item.number}`) });
			const toUpload = files;
			files = [];
			void uploadAfterCreate(item.id, item.key, toUpload);
			reset();
			if (!another) ui.createOpen = false;
		} catch (err) {
			error = (err as Error).message;
		} finally {
			saving = false;
		}
	}
</script>

<Modal bind:open={ui.createOpen} title="Create work item" width="max-w-2xl">
	<form id="create-form" class="flex flex-col gap-4" onsubmit={submit} novalidate>
		<p class="text-xs text-muted">Required fields are marked with an asterisk <span class="text-danger-text">*</span></p>
		<div class="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
			<label>
				<span class="field-label">Space <span class="text-danger-text" aria-hidden="true">*</span></span>
				<select class="input" bind:value={sid}>
					{#each spaces.data?.spaces ?? [] as s (s.id)}<option value={s.id}>{s.name} ({s.key})</option>{/each}
				</select>
			</label>
			<label>
				<span class="field-label">Work type <span class="text-danger-text" aria-hidden="true">*</span></span>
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
		<hr class="border-line" />
		<label class="max-w-60">
			<span class="field-label">Status</span>
			<select class="input" value={statusId || defaultStatus?.id || ''} onchange={(e) => (statusId = e.currentTarget.value)}>
				{#each statuses as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
			</select>
			<span class="mt-0.5 block text-xs text-muted">The status the new item starts in.</span>
		</label>
		<label>
			<span class="field-label">Summary (required) <span class="text-danger-text" aria-hidden="true">*</span></span>
			<!-- svelte-ignore a11y_autofocus -->
			<input class="input" bind:value={title} maxlength="256" placeholder="A short line that says what needs doing" aria-invalid={!!error} aria-required="true" autofocus />
		</label>
		{#if error}<p class="text-sm text-danger-text" role="alert">{error}</p>{/if}
		<label>
			<span class="field-label">Description</span>
			<textarea class="textarea" rows={isBug ? 7 : 4} bind:value={body} placeholder="Markdown works here"></textarea>
		</label>
		<div>
			<span class="field-label">Attachments</span>
			<AttachmentDropzone onfiles={addFiles} disabled={!canWrite}>
				<div class="flex flex-col gap-2 rounded-sm border border-dashed border-line p-3 text-sm" data-testid="create-attachments">
					<p class="text-muted">
						Drop files here or <button type="button" class="text-link hover:underline" onclick={() => filePicker?.click()}>browse</button>. They upload when the item is created.
					</p>
					<input bind:this={filePicker} type="file" multiple class="hidden" aria-label="Attach files to the new item" onchange={(e) => { addFiles(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''; }} />
					{#if files.length}
						<ul class="flex flex-wrap gap-2">
							{#each files as f, i (i)}
								<li class="flex items-center gap-1 rounded-pill bg-sunken py-0.5 pr-1 pl-2">
									<Paperclip size={12} aria-hidden="true" /> {f.name} <span class="text-muted">{formatBytes(f.size)}</span>
									<button type="button" class="icon-btn size-5" aria-label="Remove {f.name}" onclick={() => (files = files.filter((_, j) => j !== i))}><X size={12} /></button>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			</AttachmentDropzone>
		</div>
		{#if isBug}
			<label>
				<span class="field-label">Environment</span>
				<textarea class="textarea" rows="2" bind:value={environment} placeholder="Browser, device, OS, build or app version"></textarea>
			</label>
		{/if}

		<div class="grid grid-cols-[10rem_minmax(0,1fr)] items-start gap-x-4 gap-y-3 max-sm:grid-cols-1">
			<label for="cf-assignee" class="field-label pt-1.5">Assignee</label>
			<div>
				<select id="cf-assignee" class="input" bind:value={assignee}>
					<option value="">Unassigned</option>
					{#each (members.data?.users ?? []).filter((u) => u.assignable !== false) as u (u.login)}<option value={u.login}>{u.name ?? u.login}</option>{/each}
				</select>
				{#if me && assignee !== me.login}<button type="button" class="mt-0.5 text-sm text-link hover:underline" onclick={() => (assignee = me!.login)}>Assign to me</button>{/if}
			</div>

			<span class="field-label pt-1.5">Labels</span>
			<LabelPicker all={plainLabels} selected={labels} onchange={(l) => (labels = l)} oncreate={createLabel} />

			{#if !isEpic}
				<label for="cf-parent" class="field-label pt-1.5">{isSubtask ? 'Parent (required) ' : 'Parent'}{#if isSubtask}<span class="text-danger-text" aria-hidden="true">*</span>{/if}</label>
				<div>
					<select id="cf-parent" class="input" bind:value={parentId} aria-invalid={!!parentError} aria-required={isSubtask}>
						<option value="">{isSubtask ? 'Choose a parent' : 'None'}</option>
						{#each parents as p (p.id)}<option value={p.id}>{p.key} {p.title}</option>{/each}
					</select>
					{#if parentError}<p class="mt-0.5 text-sm text-danger-text" role="alert">{parentError}</p>{/if}
				</div>
			{/if}

			{#if featureOn(space.data?.config, 'sprints')}
			<label for="cf-sprint" class="field-label pt-1.5">Sprint</label>
			<select id="cf-sprint" class="input" bind:value={sprintId}>
				<option value="">Backlog (no sprint)</option>
				{#each (space.data?.sprints ?? []).filter((s) => s.state !== 'closed') as s (s.id)}<option value={s.id}>{s.title}{s.state === 'active' ? ' (active)' : ''}</option>{/each}
			</select>
			{/if}

			{#if featureOn(space.data?.config, 'estimation')}
			<label for="cf-points" class="field-label pt-1.5">Story points</label>
			<input id="cf-points" class="input max-w-32" type="number" min="0" step="0.5" bind:value={points} />
			{/if}

			<span class="field-label pt-1.5">Reporter</span>
			<span class="flex items-center gap-2 pt-1 text-sm">{#if me}<Avatar user={me} size={20} />{me.name ?? me.login}{/if}</span>

			<label for="cf-priority" class="field-label pt-1.5">Priority</label>
			<select id="cf-priority" class="input" bind:value={priorityId}>
				<option value="">{space.data?.priorities.find((p) => p.id === space.data?.config.defaultPriority)?.name ? `Default (${space.data.priorities.find((p) => p.id === space.data?.config.defaultPriority)!.name})` : 'No priority'}</option>
				{#each space.data?.priorities ?? [] as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
			</select>

			<label for="cf-due" class="field-label pt-1.5">Due date</label>
			<input id="cf-due" class="input max-w-48" type="date" bind:value={due} />

			<label for="cf-components" class="field-label pt-1.5">Components</label>
			<select
				id="cf-components"
				class="input h-auto min-h-8"
				multiple
				size={Math.min(3, Math.max(1, componentsQ.data?.components.length ?? 1))}
				value={components}
				onchange={(e) => (components = [...e.currentTarget.selectedOptions].map((o) => o.value))}
			>
				{#each componentsQ.data?.components ?? [] as c (c.name)}<option value={c.name}>{c.name}</option>{/each}
			</select>

			<label for="cf-version" class="field-label pt-1.5">Fix versions</label>
			<select id="cf-version" class="input" bind:value={version}>
				<option value="">None</option>
				{#each (versionsQ.data?.versions ?? []).filter((v) => v.state === 'open') as v (v.title)}<option value={v.title}>{v.title}</option>{/each}
			</select>
		</div>
	</form>
	{#snippet footer()}
		<label class="mr-auto flex items-center gap-2 text-sm">
			<input type="checkbox" bind:checked={another} /> Create another
		</label>
		<button type="button" class="btn btn-subtle" onclick={() => (ui.createOpen = false)}>Cancel</button>
		<button type="submit" form="create-form" class="btn btn-primary" disabled={saving || !canWrite || !space.data} aria-busy={saving}>{saving ? 'Creating…' : 'Create'}</button>
	{/snippet}
</Modal>
