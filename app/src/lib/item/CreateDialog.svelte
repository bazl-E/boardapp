<!-- S12: create a work item. Full form in Jira's order: Space, Work type, Status, Summary, Description, then the details.
     Per person (localStorage, createPrefs.ts): the view it opens in (full modal, compact modal with "Show more fields",
     or a docked floating panel) and the optional fields the person hides. Submit runs validate(), then the create call,
     then afterCreate() (fix version, linked items, attachments). -->
<script lang="ts">
	import { featureOn } from '#lib/settings/tabs.js';
	import type { FieldWrite, Item } from '@boardapp/shared';
	import { isFieldLabel } from '@boardapp/shared';
	import { missingRequiredFields, requiredFor, requiredMessage, REQUIRABLE_LABELS, type RequirableField } from '@boardapp/shared/fieldRules';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { page } from '$app/state';
	import { api } from '#lib/api.js';
	import { fetchSpace, newRequestId, qk, replaceItem } from '#lib/queries.js';
	import { createRepoId } from './createRepo';
	import { ui } from '#lib/ui.svelte.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import LabelPicker from '#lib/ui/LabelPicker.svelte';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { goto } from '$app/navigation';
	import AttachmentDropzone from '#lib/attachments/AttachmentDropzone.svelte';
	import { attachmentsKey, formatBytes, uploadFiles } from '#lib/attachments/upload.js';
	import { Ellipsis, Paperclip, Plus, X } from '@lucide/svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import MarkdownEditor from './MarkdownEditor.svelte';
	import SpacePicker from './SpacePicker.svelte';
	import { recentViews } from '#lib/foryou/recent.js';
	import { setRel } from './itemRels';
	import {
		CREATE_LINK_KINDS,
		CREATE_VIEWS,
		HIDEABLE_FIELDS,
		fieldShown,
		linkCall,
		loadCreateView,
		loadHiddenFields,
		recentSpaces,
		saveCreateView,
		saveHiddenFields,
		type CreateField,
		type CreateLinkKind,
		type CreateView
	} from './createPrefs';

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
	/** The repository picked in a space with several (empty: the parent's or the space default). */
	let repoPick = $state('');
	let saving = $state(false);
	let error = $state('');
	let parentError = $state('');
	/* view mode and hidden fields (per person) */
	let view = $state<CreateView>(loadCreateView());
	let hidden = $state<CreateField[]>(loadHiddenFields());
	let showAll = $state(false);
	let configuring = $state(false);
	let optionsOpen = $state(false);
	const shown = (f: CreateField, required = false) => fieldShown(f, { view, hidden, showAll, required: required || (required_ as string[]).includes(f) });
	const anyHidden = $derived(!showAll && HIDEABLE_FIELDS.some((f) => !shown(f.id)));
	function setView(v: CreateView) {
		view = v;
		saveCreateView(v);
	}
	function toggleHidden(f: CreateField, hide: boolean) {
		hidden = hide ? [...hidden.filter((x) => x !== f), f] : hidden.filter((x) => x !== f);
		saveHiddenFields(hidden);
	}
	let recentKeys = $state<string[]>([]);
	const recent = $derived(recentSpaces(spaces.data?.spaces ?? [], recentKeys, page.params.key));

	/* linked items, applied after the item exists */
	let links = $state<{ kind: CreateLinkKind; id: string; key: string }[]>([]);
	let linkKind = $state<CreateLinkKind>('relates');
	let linkTarget = $state('');
	function addLink() {
		const t = (items ?? []).find((i) => i.id === linkTarget);
		if (!t || links.some((l) => l.id === t.id && l.kind === linkKind)) return;
		links = [...links, { kind: linkKind, id: t.id, key: t.key }];
		linkTarget = '';
	}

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
			repoPick = '';
			error = '';
			parentError = '';
			showAll = false;
			configuring = false;
			links = (d.links ?? []).map((l) => ({ ...l }));
			checked = false;
			if (links.length && !shown('links')) showAll = true;
			recentKeys = recentViews().map((r) => r.spaceKey);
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
	// Several repositories: the person picks where the issue is created (row in the dialog below).
	const repoChoices = $derived(space.data?.repos ?? []);
	const multiRepo = $derived(repoChoices.length > 1);
	const parentRepo = $derived(parentId ? (items ?? []).find((i) => i.id === parentId)?.repo : null);
	const repoForNew = $derived(space.data ? createRepoId(space.data, repoPick, parentRepo) : '');
	let lastSid = '';
	$effect(() => {
		// Another space has other repositories: start again from its default.
		if (sid !== lastSid) {
			repoPick = '';
			lastSid = sid;
		}
	});
	const statuses = $derived(space.data?.statuses ?? []);
	const defaultStatus = $derived(statuses.find((s) => s.category === 'todo') ?? statuses[0]);
	const plainLabels = $derived((labelsQ.data?.labels ?? []).filter((l) => !isFieldLabel(l.name)));

	/*
	 * Required fields of the chosen work type (field layout, row 138). They always show and carry an asterisk.
	 * After the first submit the missing ones are listed next to their fields, and the list updates as they are
	 * filled. The server refuses a create with them empty too.
	 */
	const required_ = $derived<RequirableField[]>(space.data ? requiredFor(space.data.config, type) : []);
	let checked = $state(false);
	const missing = $derived<RequirableField[]>(
		checked && space.data
			? missingRequiredFields(space.data.config, type, {
					body: body === BUG_TEMPLATE ? '' : body,
					fields: buildFields(),
					assignees: assignee ? [assignee] : [],
					labels: [...labels, ...components.map((c) => `component:${c}`)],
					parentId: isEpic ? null : parentId || null
				})
			: []
	);
	const isReq = (f: RequirableField) => required_.includes(f);
	const isMissing = (f: RequirableField) => missing.includes(f);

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
		links = [];
	}

	async function createLabel(name: string) {
		try {
			await api('PUT /spaces/:sid/labels', { params: { sid }, body: { ops: [{ op: 'create', name }] } });
			qc.invalidateQueries({ queryKey: qk.labels(sid) });
		} catch (e) {
			toastError(e, 'Could not create the label');
		}
	}

	/**
	 * Checks before the create call. Returns false (with the message shown) to stop.
	 * Add new checks here (for example required custom fields).
	 */
	function validate(): boolean {
		error = '';
		parentError = '';
		checked = true;
		if (!title.trim()) {
			error = 'Give the work item a summary.';
			return false;
		}
		if (isSubtask && !parentId) {
			parentError = 'A sub-task needs a parent. Choose one.';
			showAll = showAll || !shown('parent', true);
			return false;
		}
		const sp = space.data;
		const miss = sp
			? missingRequiredFields(sp.config, type, {
					body: body === BUG_TEMPLATE ? '' : body,
					fields: buildFields(),
					assignees: assignee ? [assignee] : [],
					labels: [...labels, ...components.map((c) => `component:${c}`)],
					parentId: isEpic ? null : parentId || null
				})
			: [];
		if (miss.length) {
			// Focus the first missing field the dialog shows.
			queueMicrotask(() => document.querySelector<HTMLElement>(`#create-form [data-required-field="${miss[0]}"]`)?.focus());
			return false;
		}
		return true;
	}

	function buildFields(): FieldWrite[] {
		const fields: FieldWrite[] = [];
		const st = statusId || ui.createDefaults.statusId || '';
		if (st) fields.push({ field: 'status', value: st });
		if (priorityId) fields.push({ field: 'priority', value: priorityId });
		if (sprintId) fields.push({ field: 'sprint', value: sprintId });
		if (points !== '' && !Number.isNaN(Number(points))) fields.push({ field: 'points', value: Number(points) });
		if (due) fields.push({ field: 'due', value: due });
		return fields;
	}

	/** Steps after the item exists: fix version, linked items. Each failure is reported and the rest still run. */
	let linkFailures = 0;
	async function afterCreate(created: Item): Promise<Item> {
		let item = created;
		linkFailures = 0;
		if (version) {
			try {
				item = await api('PATCH /items/:iid', { params: { iid: item.id }, body: { sid, milestone: version } });
			} catch (err) {
				toastError(err, 'Created, but could not set the fix version');
			}
		}
		for (const l of links) {
			try {
				const c = linkCall(l.kind, item.id, l.id);
				if ('rel' in c) await setRel(qc, sid, item, c.rel, { id: l.id, key: l.key }, 'add');
				else await api(c.route, { params: { iid: c.iid }, body: { sid, issueId: c.issueId } });
				qc.invalidateQueries({ queryKey: qk.item(l.id) });
			} catch (err) {
				linkFailures++;
				toastError(err, `Created, but could not link ${l.key}`);
			}
		}
		return item;
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!validate()) return;
		const sp = space.data;
		if (!sp) return;
		const fields = buildFields();
		let text = body === BUG_TEMPLATE ? '' : body;
		if (isBug && environment.trim()) text = `${text.trimEnd()}${text.trim() ? '\n\n' : ''}**Environment**\n${environment.trim()}\n`;
		const allLabels = [...labels, ...components.map((c) => `component:${c}`)];
		saving = true;
		try {
			let item = await api('POST /spaces/:sid/items', {
				params: { sid },
				body: {
					repo: createRepoId(sp, repoPick, parentRepo) || sp.repos[0]!.id,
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
			const linked = links.length > 0;
			item = await afterCreate(item);
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, item));
			if (parentId) qc.invalidateQueries({ queryKey: qk.item(parentId) });
			toast(linked && !linkFailures ? `${item.key} created and linked` : `${item.key} created`, 'success', { label: 'Open', run: () => goto(`/s/${sp.key}/item/${item.number}`) });
			const toUpload = files;
			files = [];
			void uploadAfterCreate(item.id, item.key, toUpload);
			reset();
			checked = false;
			if (!another) ui.createOpen = false;
		} catch (err) {
			error = (err as Error).message;
		} finally {
			saving = false;
		}
	}

	/* floating view: not modal; Escape closes it, the summary gets focus when it opens */
	let floatBox: HTMLDivElement | undefined = $state();
	$effect(() => {
		if (view === 'floating' && ui.createOpen && floatBox) floatBox.querySelector<HTMLElement>('[autofocus]')?.focus();
	});
	function onFloatKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			ui.createOpen = false;
		}
	}
</script>

{#snippet star(f: RequirableField)}{#if isReq(f)} <span class="text-danger-text" aria-hidden="true">*</span>{/if}{/snippet}
{#snippet missingNote(f: RequirableField)}
	{#if isMissing(f)}<p class="mt-0.5 text-sm text-danger-text" id="cf-{f}-missing" data-testid="missing-{f}">{REQUIRABLE_LABELS[f]} is required.</p>{/if}
{/snippet}

{#snippet formBody()}
	<form id="create-form" class="flex flex-col gap-4" onsubmit={submit} novalidate>
		<div class="flex items-start justify-between gap-2">
			<p class="text-xs text-muted">Required fields are marked with an asterisk <span class="text-danger-text">*</span></p>
			<div
				role="none"
				onkeydown={(e) => {
					if (e.key === 'Escape' && optionsOpen) {
						e.stopPropagation();
						optionsOpen = false;
					}
				}}
			>
				<Menu bind:open={optionsOpen} label="Create dialog options" align="right" triggerClass="icon-btn size-7" width="w-64">
					{#snippet trigger()}<Ellipsis size={16} aria-hidden="true" />{/snippet}
					{#snippet children(close)}
						<p class="px-3 pt-1 pb-0.5 text-xs font-semibold text-muted">Always open in</p>
						{#each CREATE_VIEWS as v (v.id)}
							<button type="button" role="menuitemradio" aria-checked={view === v.id} class="menu-item" onclick={() => { close(); setView(v.id); }}>
								<span class="w-3" aria-hidden="true">{view === v.id ? '✓' : ''}</span>{v.name}
							</button>
						{/each}
						<hr class="my-1 border-line" />
						<button type="button" role="menuitem" class="menu-item" onclick={() => { close(); configuring = !configuring; }}>Hide fields I do not use…</button>
						{#if space.data}
							<a role="menuitem" class="menu-item" href="/s/{space.data.key}/settings/fields" onclick={() => { close(); ui.createOpen = false; }}>Field layout settings</a>
						{/if}
					{/snippet}
				</Menu>
			</div>
		</div>
		{#if configuring}
			<fieldset class="rounded-sm border border-line p-3" data-testid="create-field-chooser">
				<legend class="px-1 text-sm font-semibold">Fields to show</legend>
				<p class="mb-2 text-xs text-muted">Only for you, in this browser. Space, Work type and Summary always show.</p>
				<div class="grid grid-cols-3 gap-x-3 gap-y-1 max-sm:grid-cols-2">
					{#each HIDEABLE_FIELDS as f (f.id)}
						<label class="flex items-center gap-2 text-sm"><input type="checkbox" checked={!hidden.includes(f.id)} onchange={(e) => toggleHidden(f.id, !e.currentTarget.checked)} />{f.name}</label>
					{/each}
				</div>
				<button type="button" class="btn btn-subtle mt-2" onclick={() => (configuring = false)}>Done</button>
			</fieldset>
		{/if}
		<div class="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
			<div>
				<label for="cf-space" class="field-label">Space <span class="text-danger-text" aria-hidden="true">*</span></label>
				<SpacePicker spaces={spaces.data?.spaces ?? []} {recent} bind:value={sid} id="cf-space" />
			</div>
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
		{#if multiRepo}
			<label class="max-w-96">
				<span class="field-label">Repository</span>
				<select class="input" value={repoForNew} onchange={(e) => (repoPick = e.currentTarget.value)}>
					{#each repoChoices as r (r.id)}<option value={r.id}>{r.fullName}{r.id === space.data?.config.defaultRepo ? ' (default)' : ''}</option>{/each}
				</select>
				<span class="mt-0.5 block text-xs text-muted">The GitHub repository the new issue is created in. Its name is part of the key.</span>
			</label>
		{/if}
		{#if !canWrite}
			<p class="rounded-sm bg-warning-subtle p-2 text-sm text-warning-text">You can view this space but not add work to it.</p>
		{/if}
		<hr class="border-line" />
		{#if shown('status')}
			<label class="max-w-60">
				<span class="field-label">Status</span>
				<select class="input" value={statusId || defaultStatus?.id || ''} onchange={(e) => (statusId = e.currentTarget.value)}>
					{#each statuses as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
				</select>
				<span class="mt-0.5 block text-xs text-muted">The status the new item starts in.</span>
			</label>
		{/if}
		<label>
			<span class="field-label">Summary (required) <span class="text-danger-text" aria-hidden="true">*</span></span>
			<!-- svelte-ignore a11y_autofocus -->
			<input class="input" bind:value={title} maxlength="256" placeholder="A short line that says what needs doing" aria-invalid={!!error} aria-required="true" autofocus />
		</label>
		{#if error}<p class="text-sm text-danger-text" role="alert">{error}</p>{/if}
		{#if shown('description')}
			<div data-required-field="description" tabindex="-1" class="outline-none">
				<span class="field-label">Description{@render star('description')}</span>
				<MarkdownEditor bind:value={body} members={members.data?.users ?? []} {items} rows={isBug ? 7 : 4} label="Description" placeholder="Markdown works here" />
				{@render missingNote('description')}
			</div>
		{/if}
		{#if shown('attachments')}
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
		{/if}
		{#if isBug && shown('environment')}
			<label>
				<span class="field-label">Environment</span>
				<textarea class="textarea" rows="2" bind:value={environment} placeholder="Browser, device, OS, build or app version"></textarea>
			</label>
		{/if}

		{#if missing.length}
			<p class="rounded-sm bg-danger-subtle p-2 text-sm text-danger-text" role="alert" data-testid="create-missing">{requiredMessage(missing, type)}. Fill them in to create the item.</p>
		{/if}
		<div class="grid grid-cols-[10rem_minmax(0,1fr)] items-start gap-x-4 gap-y-3 max-sm:grid-cols-1">
			{#if shown('assignee')}
				<label for="cf-assignee" class="field-label pt-1.5">Assignee{@render star('assignee')}</label>
				<div>
					<select id="cf-assignee" class="input" bind:value={assignee} data-required-field="assignee" aria-required={isReq('assignee')} aria-invalid={isMissing('assignee')} aria-describedby={isMissing('assignee') ? 'cf-assignee-missing' : undefined}>
						<option value="">Unassigned</option>
						{#each (members.data?.users ?? []).filter((u) => u.assignable !== false) as u (u.login)}<option value={u.login}>{u.name ?? u.login}</option>{/each}
					</select>
					{#if me && assignee !== me.login}<button type="button" class="mt-0.5 text-sm text-link hover:underline" onclick={() => (assignee = me!.login)}>Assign to me</button>{/if}
					{@render missingNote('assignee')}
				</div>
			{/if}

			{#if shown('labels')}
				<span class="field-label pt-1.5">Labels{@render star('labels')}</span>
				<div data-required-field="labels" tabindex="-1" class="outline-none">
					<LabelPicker all={plainLabels} selected={labels} onchange={(l) => (labels = l)} oncreate={createLabel} />
					{@render missingNote('labels')}
				</div>
			{/if}

			{#if !isEpic && shown('parent', isSubtask)}
				<label for="cf-parent" class="field-label pt-1.5">{isSubtask ? 'Parent (required) ' : 'Parent'}{#if isSubtask}<span class="text-danger-text" aria-hidden="true">*</span>{:else}{@render star('parent')}{/if}</label>
				<div>
					<select id="cf-parent" class="input" bind:value={parentId} data-required-field="parent" aria-invalid={!!parentError || isMissing('parent')} aria-required={isSubtask || isReq('parent')} aria-describedby={isMissing('parent') ? 'cf-parent-missing' : undefined}>
						<option value="">{isSubtask ? 'Choose a parent' : 'None'}</option>
						{#each parents as p (p.id)}<option value={p.id}>{p.key} {p.title}</option>{/each}
					</select>
					{#if parentError}<p class="mt-0.5 text-sm text-danger-text" role="alert">{parentError}</p>{:else}{@render missingNote('parent')}{/if}
				</div>
			{/if}

			{#if featureOn(space.data?.config, 'sprints') && shown('sprint')}
				<label for="cf-sprint" class="field-label pt-1.5">Sprint{@render star('sprint')}</label>
				<div>
					<select id="cf-sprint" class="input" bind:value={sprintId} data-required-field="sprint" aria-required={isReq('sprint')} aria-invalid={isMissing('sprint')} aria-describedby={isMissing('sprint') ? 'cf-sprint-missing' : undefined}>
						<option value="">Backlog (no sprint)</option>
						{#each (space.data?.sprints ?? []).filter((s) => s.state !== 'closed') as s (s.id)}<option value={s.id}>{s.title}{s.state === 'active' ? ' (active)' : ''}</option>{/each}
					</select>
					{@render missingNote('sprint')}
				</div>
			{/if}

			{#if featureOn(space.data?.config, 'estimation') && shown('points')}
				<label for="cf-points" class="field-label pt-1.5">Story points{@render star('points')}</label>
				<div>
					<input id="cf-points" class="input max-w-32" type="number" min="0" step="0.5" bind:value={points} data-required-field="points" aria-required={isReq('points')} aria-invalid={isMissing('points')} aria-describedby={isMissing('points') ? 'cf-points-missing' : undefined} />
					{@render missingNote('points')}
				</div>
			{/if}

			{#if shown('reporter')}
				<span class="field-label pt-1.5">Reporter</span>
				<span class="flex items-center gap-2 pt-1 text-sm">{#if me}<Avatar user={me} size={20} />{me.name ?? me.login}{/if}</span>
			{/if}

			{#if shown('priority')}
				<label for="cf-priority" class="field-label pt-1.5">Priority{@render star('priority')}</label>
				<div>
				<select id="cf-priority" class="input" bind:value={priorityId} data-required-field="priority" aria-required={isReq('priority')} aria-invalid={isMissing('priority')} aria-describedby={isMissing('priority') ? 'cf-priority-missing' : undefined}>
					<option value="">{space.data?.priorities.find((p) => p.id === space.data?.config.defaultPriority)?.name ? `Default (${space.data.priorities.find((p) => p.id === space.data?.config.defaultPriority)!.name})` : 'No priority'}</option>
					{#each space.data?.priorities ?? [] as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
				</select>
				{@render missingNote('priority')}
				</div>
			{/if}

			{#if shown('due')}
				<label for="cf-due" class="field-label pt-1.5">Due date{@render star('due')}</label>
				<div>
					<input id="cf-due" class="input max-w-48" type="date" bind:value={due} data-required-field="due" aria-required={isReq('due')} aria-invalid={isMissing('due')} aria-describedby={isMissing('due') ? 'cf-due-missing' : undefined} />
					{@render missingNote('due')}
				</div>
			{/if}

			{#if shown('components')}
				<label for="cf-components" class="field-label pt-1.5">Components{@render star('components')}</label>
				<div>
				<select
					id="cf-components"
					data-required-field="components"
					aria-required={isReq('components')}
					aria-invalid={isMissing('components')}
					aria-describedby={isMissing('components') ? 'cf-components-missing' : undefined}
					class="input h-auto min-h-8"
					multiple
					size={Math.min(3, Math.max(1, componentsQ.data?.components.length ?? 1))}
					value={components}
					onchange={(e) => (components = [...e.currentTarget.selectedOptions].map((o) => o.value))}
				>
					{#each componentsQ.data?.components ?? [] as c (c.name)}<option value={c.name}>{c.name}</option>{/each}
				</select>
				{@render missingNote('components')}
				</div>
			{/if}

			{#if shown('version')}
				<label for="cf-version" class="field-label pt-1.5">Fix versions</label>
				<select id="cf-version" class="input" bind:value={version}>
					<option value="">None</option>
					{#each (versionsQ.data?.versions ?? []).filter((v) => v.state === 'open') as v (v.title)}<option value={v.title}>{v.title}</option>{/each}
				</select>
			{/if}

			{#if shown('links')}
				<span class="field-label pt-1.5" id="cf-links-label">Linked items</span>
				<div role="group" aria-labelledby="cf-links-label">
					<div class="flex flex-wrap items-center gap-2">
						<select class="input w-auto" aria-label="Link type" bind:value={linkKind}>
							{#each CREATE_LINK_KINDS as k (k.id)}<option value={k.id}>{k.name}</option>{/each}
						</select>
						<select class="input min-w-0 flex-1" aria-label="Item to link" bind:value={linkTarget}>
							<option value="">Choose an item</option>
							{#each items ?? [] as it (it.id)}<option value={it.id}>{it.key} {it.title}</option>{/each}
						</select>
						<button type="button" class="btn btn-subtle" disabled={!linkTarget} onclick={addLink}><Plus size={14} aria-hidden="true" />Add link</button>
					</div>
					{#if links.length}
						<ul class="mt-2 flex flex-col gap-1" aria-label="Links to add">
							{#each links as l, i (l.kind + l.id)}
								<li class="flex items-center gap-2 text-sm">
									<span class="text-muted">{CREATE_LINK_KINDS.find((k) => k.id === l.kind)?.name}</span>
									<span class="font-semibold">{l.key}</span>
									<button type="button" class="icon-btn size-5" aria-label="Remove link to {l.key}" onclick={() => (links = links.filter((_, j) => j !== i))}><X size={12} /></button>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			{/if}
		</div>
		{#if anyHidden}
			<button type="button" class="self-start text-sm text-link hover:underline" onclick={() => (showAll = true)}>Show more fields</button>
		{/if}
	</form>
{/snippet}

{#snippet footerBar()}
	<label class="mr-auto flex items-center gap-2 text-sm">
		<input type="checkbox" bind:checked={another} /> Create another
	</label>
	<button type="button" class="btn btn-subtle" onclick={() => (ui.createOpen = false)}>Cancel</button>
	<button type="submit" form="create-form" class="btn btn-primary" disabled={saving || !canWrite || !space.data} aria-busy={saving}>{saving ? 'Creating…' : 'Create'}</button>
{/snippet}

{#if view === 'floating'}
	{#if ui.createOpen}
		<div
			bind:this={floatBox}
			role="dialog"
			aria-modal="false"
			aria-label="Create work item"
			tabindex="-1"
			onkeydown={onFloatKey}
			data-view="floating"
			class="z-modal fixed right-4 bottom-4 flex max-h-[80vh] w-[min(30rem,calc(100vw-2rem))] flex-col rounded-lg border border-line bg-raised shadow-overlay max-sm:right-2 max-sm:bottom-2 max-sm:w-[calc(100vw-1rem)]"
		>
			<div class="flex items-center justify-between gap-2 border-b border-line px-4 py-2">
				<h2 class="text-base">Create work item</h2>
				<button type="button" class="rounded-sm p-1 text-muted hover:bg-hover hover:text-fg" aria-label="Close" onclick={() => (ui.createOpen = false)}><X size={18} /></button>
			</div>
			<div class="min-h-0 flex-1 overflow-auto px-4 py-3">{@render formBody()}</div>
			<div class="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-2">{@render footerBar()}</div>
		</div>
	{/if}
{:else}
	<Modal bind:open={ui.createOpen} title="Create work item" width={view === 'compact' ? 'max-w-xl' : 'max-w-2xl'}>
		{@render formBody()}
		{#snippet footer()}{@render footerBar()}{/snippet}
	</Modal>
{/if}
