<!-- S13: one work item, laid out like Jira's work item view. Left: breadcrumb, summary, actions, description, children,
     links, activity. Right: status and transitions, the Details panel, dates. Used in the side panel and on the full page. -->
<script lang="ts">
	import StarButton from '#lib/shell/StarButton.svelte';
	import { archiveItem, deleteItem, linkItems, setFlag, setItemLabels, setParentOf } from './quickActions';
	import { featureOn } from '#lib/settings/tabs.js';
	import type { Comment, Item, ItemDetail, ItemRef } from '@boardapp/shared';
	import { AFFECTS_PREFIX, isFieldLabel, isFlagged } from '@boardapp/shared';
	import { branchName } from '@boardapp/shared/branch';
	import { missingOnItem, REQUIRABLE_LABELS, requiredFor } from '@boardapp/shared/fieldRules';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { fmtDate, timeAgo } from '#lib/board.js';
	import { newRequestId, qk, replaceItem } from '#lib/queries.js';
	import { getSpaceCtx, isTyping, ui } from '#lib/ui.svelte.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { patchItem, setField, usersFor } from './actions';
	import { recordRecentView } from '#lib/foryou/recent.js';
	import { renderBody } from './attachmentHtml';
	import AttachmentList from '#lib/attachments/AttachmentList.svelte';
	import { mediaClicks } from '#lib/media/viewer.svelte.js';
	import AttachmentDropzone from '#lib/attachments/AttachmentDropzone.svelte';
	import { attachmentsKey } from '#lib/attachments/upload.js';
	import type { PasteUploadParams } from '#lib/attachments/pasteFiles.js';
	import ShareMenu from '#lib/share/ShareMenu.svelte';
	import { browsePath, browseUrl, copyText } from '#lib/share/links.js';
	import Modal from '#lib/ui/Modal.svelte';
	import { goto } from '$app/navigation';
	import MarkdownEditor from './MarkdownEditor.svelte';
	import ItemSearch from './ItemSearch.svelte';
	import CustomFieldsPanel from './CustomFieldsPanel.svelte';
	import SplitDialog from './SplitDialog.svelte';
	import SocialBar from './SocialBar.svelte';
	import Presence from './Presence.svelte';
	import ShareDialog from './ShareDialog.svelte';
	import ArchivedDialog from './ArchivedDialog.svelte';
	import { rankTarget } from './itemOps';
	import WebLinks from './WebLinks.svelte';
	import ChildTable from './ChildTable.svelte';
	import { arrangeFields, DETAIL_FIELDS, fieldEmpty, fieldLabel, layoutFor, loadPinned, pinnedFieldsKey, togglePin, type FieldId } from './fieldLayout';
	import { changeStatus, moveTargets as statusMoveTargets } from './transition';
	import { parseRelLinks, parseWebLinks, stripWebLinks, withWebLinks, REL_KINDS, type RelKind, type RelLink } from './webLinks';
	import { setRel } from './itemRels';
	import type { SmartRef } from './smartLinks';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import PriorityIcon from '#lib/ui/PriorityIcon.svelte';
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import LabelPicker from '#lib/ui/LabelPicker.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import Activity from './Activity.svelte';
	import TimeTracking from './TimeTracking.svelte';
	import { TIME_FIELDS } from '@boardapp/shared';
	import type { ActivityTab } from './history';
	import { layout, setItemLayout } from './layout.svelte';
	import CloneDialog from './CloneDialog.svelte';
	import MoveSpaceDialog from './MoveSpaceDialog.svelte';
	import DeleteItemDialog from './DeleteItemDialog.svelte';
	import PersonPicker from '#lib/ui/PersonPicker.svelte';
	import ItemPicker from '#lib/ui/ItemPicker.svelte';
	import { componentAssignee } from '@boardapp/shared/componentLead';
	import { EXPORT_TYPES, exportText, type ExportFormat } from './itemExport';
	import { ChevronDown, ChevronRight, Copy, Download, Ellipsis, Paperclip, MoveRight, GitPullRequest, GitBranch, ExternalLink, Eye, EyeOff, Flag, Link2, ListTree, Maximize2, PanelRight, Pin, PinOff, Plus, Printer, Trash2, Workflow, X } from '@lucide/svelte';

	let { sid, iid, preview, mode = 'panel', onclose }: { sid: string; iid: string; preview?: Item; mode?: 'panel' | 'page'; onclose?: () => void } = $props();
	const uid = $props.id();

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const detailQ = createQuery(() => ({ queryKey: qk.item(iid), queryFn: () => api('GET /items/:iid', { params: { iid }, query: { sid } }) }));
	const commentsQ = createQuery(() => ({ queryKey: qk.comments(iid), queryFn: () => api('GET /items/:iid/comments', { params: { iid }, query: {} }) }));
	const membersQ = createQuery(() => ({ queryKey: qk.members(sid), queryFn: () => api('GET /spaces/:sid/members', { params: { sid }, query: {} }), staleTime: 300_000 }));
	const labelsQ = createQuery(() => ({ queryKey: qk.labels(sid), queryFn: () => api('GET /spaces/:sid/labels', { params: { sid } }), staleTime: 300_000 }));
	const componentsQ = createQuery(() => ({ queryKey: qk.components(sid), queryFn: () => api('GET /spaces/:sid/components', { params: { sid } }), staleTime: 300_000 }));
	const devQ = createQuery(() => ({ queryKey: ['development', iid], queryFn: () => api('GET /items/:iid/development', { params: { iid } }), staleTime: 60_000 }));
	let devOpen = $state(true);
	const deployQ = createQuery(() => ({ queryKey: ['deployments', iid], queryFn: () => api('GET /items/:iid/deployments', { params: { iid } }), staleTime: 60_000 }));
	/* Create a branch from this item (POST /items/:iid/branch), named KEY-123-short-summary by default. */
	let branchOpen = $state(false);
	let branchDraft = $state('');
	let branchBusy = $state(false);
	function startBranch() {
		if (!it) return;
		branchDraft = branchName(it.key, it.title);
		branchOpen = true;
	}
	async function createBranch() {
		const name = branchDraft.trim();
		if (!name || branchBusy) return;
		branchBusy = true;
		try {
			const b = await api('POST /items/:iid/branch', { params: { iid }, body: { name } });
			branchOpen = false;
			toast(`Branch ${b.name} created`);
			devQ.refetch();
		} catch (e) {
			toastError(e);
		} finally {
			branchBusy = false;
		}
	}
	const PR_STATE = { OPEN: ['Open', 'bg-success-subtle text-success-text'], MERGED: ['Merged', 'bg-info-subtle text-info-text'], CLOSED: ['Closed', 'bg-danger-subtle text-danger-text'] } as const;
	const versionsQ = createQuery(() => ({ queryKey: qk.versions(sid), queryFn: () => api('GET /spaces/:sid/versions', { params: { sid } }), staleTime: 300_000 }));

	const d = $derived(detailQ.data);
	// While the detail loads, show what the list already knows.
	const it = $derived<Item | undefined>(d ?? preview);
	const canEdit = $derived(ctx.canWrite && (d?.viewerCanUpdate ?? true));
	// "Recently viewed" (For you page): once per item when its detail has loaded, in the side panel and on the full page.
	let recordedKey = '';
	$effect(() => {
		if (!d || d.key === recordedKey) return;
		recordedKey = d.key;
		recordRecentView({ key: d.key, spaceKey: space.key, title: d.title });
	});
	const members = $derived(membersQ.data?.users ?? []);
	const status = $derived(space.statuses.find((s) => s.id === it?.statusId));
	const priority = $derived(space.priorities.find((p) => p.id === it?.priorityId));
	const fullHref = $derived(it ? `/s/${ctx.key}/item/${it.number}` : '');
	const all = $derived(ctx.items ?? []);
	/** Smart links: bare links to our items (by key, or by GitHub repo and number) render as chips with title and state. */
	function findRef(ref: SmartRef) {
		const hit = ref.kind === 'key' ? all.find((x) => x.key === ref.key) : all.find((x) => x.repoName === ref.repo && x.number === ref.number);
		return hit ? { key: hit.key, title: hit.title, state: hit.state } : null;
	}
	const me = $derived(ui.me?.user.login ?? '');

	/* title */
	let editingTitle = $state(false);
	let titleDraft = $state('');
	function startTitle() {
		if (!canEdit || !it) return;
		titleDraft = it.title;
		editingTitle = true;
	}
	async function saveTitle() {
		// Only an open edit saves: Escape (and Enter) close the editor first, and the blur that follows
		// when the input unmounts must not save the draft again (BUG-03).
		if (!editingTitle) return;
		editingTitle = false;
		const t = titleDraft.trim();
		if (!it || !t || t === it.title) return;
		await patchItem(qc, sid, it, { title: t }, { title: t });
	}

	/* description */
	let editingBody = $state(false);
	let bodyDraft = $state('');
	let savingBody = $state(false);
	async function saveBody() {
		if (!it) return;
		savingBody = true;
		// The web links block is edited in its own section: keep it when the description is saved.
		const r = await patchItem(qc, sid, it, { body: withWebLinks(bodyDraft, parseWebLinks(d?.body ?? ''), parseRelLinks(d?.body ?? '')) }, {});
		savingBody = false;
		if (r) editingBody = false;
	}

	/* fields */
	const setStatus = (v: string) => it && changeStatus(qc, sid, space, { ...it, author: d?.author ?? null }, v, me);
	/** Statuses the status menu offers: all others in a free workflow, only allowed moves in a restricted one, minus moves a rule keeps from me. */
	const statusTargets = $derived.by(() => {
		if (!it) return [];
		const allowed = statusMoveTargets(space, it, me);
		return space.statuses.filter((s) => s.id !== it!.statusId && (allowed === 'all' || allowed.has(s.id)));
	});
	function setAssignees(logins: string[]) {
		if (!it) return;
		patchItem(qc, sid, it, { assignees: logins }, { assignees: usersFor(logins, members) });
	}
	function setLabels(names: string[]) {
		if (!it) return;
		setItemLabels(qc, sid, it, names, labelsQ.data?.labels ?? []);
	}
	/** Components are `component:<name>` labels; `type:*` and `flagged` are other fields. The Labels field shows the rest
	 *  (the same `isFieldLabel` rule as the board) and keeps the hidden ones when it writes. */
	const COMP = 'component:';
	const plainLabels = $derived(it ? it.labels.map((l) => l.name).filter((n) => !isFieldLabel(n)) : []);
	const otherFieldLabels = $derived(it ? it.labels.map((l) => l.name).filter((n) => isFieldLabel(n) && !n.startsWith(COMP)) : []);
	const itemComponents = $derived(it ? it.labels.map((l) => l.name).filter((n) => n.startsWith(COMP)).map((n) => n.slice(COMP.length)) : []);
	const setPlainLabels = (names: string[]) => setLabels([...names, ...otherFieldLabels, ...itemComponents.map((c) => COMP + c)]);
	const setComponents = (names: string[]) => setLabels([...plainLabels, ...otherFieldLabels, ...names.map((c) => COMP + c)]);
	/* Affects versions (`affects:<version>` labels) and Start date (Project date field "Start date", made on first use). */
	const affects = $derived(it ? it.labels.map((l) => l.name).filter((n) => n.toLowerCase().startsWith(AFFECTS_PREFIX)).map((n) => n.slice(AFFECTS_PREFIX.length)) : []);
	function setAffects(versions: string[]) {
		const keep = otherFieldLabels.filter((n) => !n.toLowerCase().startsWith(AFFECTS_PREFIX));
		setLabels([...plainLabels, ...keep, ...itemComponents.map((c) => COMP + c), ...versions.map((v) => AFFECTS_PREFIX + v)]);
	}
	const customFieldsQ = createQuery(() => ({ queryKey: ['custom-fields', sid], queryFn: () => api('GET /spaces/:sid/custom-fields', { params: { sid } }), staleTime: 300_000 }));
	const startField = $derived(customFieldsQ.data?.fields.find((f) => f.dataType === 'DATE' && f.name.toLowerCase() === 'start date'));
	const startDate = $derived(startField && it?.custom ? ((it.custom[startField.id] as string | undefined) ?? null) : null);
	async function setStartDate(v: string) {
		if (!it) return;
		try {
			const out = await api('PUT /items/:iid/start-date', { params: { iid: it.id }, body: { sid, date: v || null } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, out));
			qc.setQueryData<ItemDetail>(qk.item(it.id), (old) => (old ? { ...old, custom: out.custom } : old));
			if (!startField) qc.invalidateQueries({ queryKey: ['custom-fields', sid] });
		} catch (e) {
			toastError(e, 'Could not save the start date');
		}
	}
	function setVersion(v: string) {
		if (!it) return;
		patchItem(qc, sid, it, { milestone: v || null }, { milestone: v || null });
	}
	let detailsOpen = $state(true);
	/* Details fields: layout per work type (space config), fields pinned to the top (per person), "Find a field". */
	let fieldQuery = $state('');
	function readPinned(login: string): FieldId[] {
		try {
			return loadPinned(localStorage.getItem(pinnedFieldsKey(login)));
		} catch {
			return [];
		}
	}
	let pinnedFields = $state<FieldId[]>([]);
	$effect(() => {
		pinnedFields = readPinned(me);
	});
	function pinField(f: FieldId) {
		pinnedFields = togglePin(pinnedFields, f);
		try {
			localStorage.setItem(pinnedFieldsKey(me), JSON.stringify(pinnedFields));
		} catch {
			/* private window: pins last until reload */
		}
	}
	const availableFields = $derived(
		DETAIL_FIELDS.map((f) => f.id).filter(
			(f) => !(f === 'parent' && it?.type === 'Epic') && !(f === 'sprint' && !featureOn(space.config, 'sprints')) && !(f === 'points' && !featureOn(space.config, 'estimation'))
		)
	);
	const shownFields = $derived(
		arrangeFields({
			available: availableFields,
			layout: layoutFor(space.config, it?.type),
			pinned: pinnedFields,
			query: fieldQuery,
			isEmpty: (f) => !!it && fieldEmpty(f, { ...it, author: d?.author ?? it.author }, { start: startDate })
		})
	);
	/* Required fields of the work type (Fields settings > Field layout): marked, and listed while empty. */
	const requiredSet = $derived(new Set<string>(requiredFor(space.config, it?.type)));
	const missingRequired = $derived(it ? missingOnItem(space.config, it.type, { ...it, body: d ? stripWebLinks(d.body) : undefined }) : []);
	let actionsOpen = $state(false);

	/** Attachments "Insert into description": into the open editor, or appended to the saved description. */
	async function insertAttachment(a: { markdown: string; name: string }) {
		if (!it) return;
		if (editingBody) {
			bodyDraft = `${bodyDraft.replace(/\s+$/, '')}${bodyDraft.trim() ? '\n\n' : ''}${a.markdown}`;
			return;
		}
		const base = stripWebLinks(d?.body ?? '');
		const next = withWebLinks(`${base.replace(/\s+$/, '')}${base.trim() ? '\n\n' : ''}${a.markdown}`, parseWebLinks(d?.body ?? ''), parseRelLinks(d?.body ?? ''));
		const r = await patchItem(qc, sid, it, { body: next }, {});
		if (r) {
			qc.invalidateQueries({ queryKey: qk.item(it.id) });
			toast(`${a.name} added to the description`);
		}
	}

	/* Clone, split, convert, archive, rank (the "..." menu). */
	let splitOpen = $state(false);
	let shareOpen = $state(false);
	let archivedOpen = $state(false);
	let parentPickOpen = $state(false);
	const refreshList = () => qc.invalidateQueries({ queryKey: qk.items(sid) });
	function afterClone(created: Item) {
		if (!it) return;
		refreshList();
		qc.invalidateQueries({ queryKey: qk.item(it.id) });
		toast(`Cloned as ${created.key}`, 'info', { label: 'Open', run: () => goto(`/s/${ctx.key}/item/${created.number}`) });
	}
	async function afterSplit(created: Item) {
		refreshList();
		if (it) qc.invalidateQueries({ queryKey: qk.item(it.id) });
		toast(`Split into ${created.key}`, 'info', { label: 'Open', run: () => goto(`/s/${ctx.key}/item/${created.number}`) });
	}
	async function makeTopLevel() {
		if (!it?.parentId) return;
		try {
			await api('DELETE /items/:iid/children/:cid', { params: { iid: it.parentId, cid: it.id }, query: { sid } });
			qc.setQueryData<ItemDetail>(qk.item(it.id), (old) => (old ? { ...old, parentId: null, parent: null } : old));
			refreshList();
			toast(`${it.key} is no longer a sub-task`);
		} catch (e) {
			toastError(e, 'Could not convert');
		}
	}
	async function makeSubtaskOf(parent: Item) {
		if (!it) return;
		parentPickOpen = false;
		try {
			await api('POST /items/:iid/children', { params: { iid: parent.id }, body: { sid, childId: it.id } });
			qc.invalidateQueries({ queryKey: qk.item(it.id) });
			refreshList();
			toast(`${it.key} is now a sub-task of ${parent.key}`);
		} catch (e) {
			toastError(e, 'Could not convert');
		}
	}
	async function archiveIt() {
		if (!it) return;
		if (await archiveItem(qc, sid, it)) onclose?.();
	}
	async function rankEdge(where: 'top' | 'bottom') {
		if (!it) return;
		try {
			const out = await api('POST /items/:iid/rank', { params: { iid: it.id }, body: { sid, afterItemId: rankTarget(all, it.id, where) } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, out));
			refreshList();
			toast(`${it.key} ranked to the ${where}`);
		} catch (e) {
			toastError(e, 'Could not rank');
		}
	}
	/* Assignee picker (row 75): search, Unassigned, Automatic (the lead of the item's first component that has one). */
	const autoAssignee = $derived(it ? componentAssignee(space.config.components, it.labels.map((l) => l.name)) : null);
	function pickAssignee(p: { kind: 'person' | 'auto'; login: string } | { kind: 'none' }) {
		if (!it) return;
		if (p.kind === 'none') setAssignees([]);
		else if (!it.assignees.some((a) => a.login === p.login)) setAssignees([...it.assignees.map((x) => x.login), p.login]);
	}
	/* Parent picker (row 77): no sub-tasks, not the item itself or its own sub-tasks; done items behind "Show done". */
	const isDoneItem = (x: Item) => x.state === 'CLOSED' || space.statuses.find((s) => s.id === x.statusId)?.category === 'done';
	const parentChoices = $derived(it ? all.filter((x) => x.id !== it!.id && x.type !== 'Subtask' && x.parentId !== it!.id) : []);
	/* Sub-tasks: choose an existing item (row 68), not an ancestor, not already a child. */
	let choosingChild = $state(false);
	const ancestors = $derived.by(() => {
		const out = new Set<string>();
		let p = it?.parentId ?? null;
		while (p && !out.has(p)) {
			out.add(p);
			p = all.find((x) => x.id === p)?.parentId ?? null;
		}
		return out;
	});
	const childChoices = $derived(it ? all.filter((x) => x.id !== it!.id && x.parentId !== it!.id && !ancestors.has(x.id) && x.type !== 'Epic') : []);
	async function chooseChild(c: Item | null) {
		if (!it || !c) return;
		choosingChild = false;
		try {
			await api('POST /items/:iid/children', { params: { iid: it.id }, body: { sid, childId: c.id } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.map((x) => (x.id === c.id ? { ...x, parentId: it!.id } : x)));
			qc.invalidateQueries({ queryKey: qk.item(it.id) });
			toast(`${c.key} is now a sub-task of ${it.key}`);
		} catch (e) {
			toastError(e, 'Could not add the sub-task');
		}
	}
	/* Work type from the breadcrumb icon (row 60). */
	const typesQ = createQuery(() => ({ queryKey: qk.workTypes(sid), queryFn: () => api('GET /spaces/:sid/work-types', { params: { sid } }), staleTime: 300_000 }));
	const workTypes = $derived(typesQ.data?.workTypes ?? []);
	/** Types it can change to: the same hierarchy level (an epic stays above stories, a sub-task stays below). */
	const typeChoices = $derived.by(() => {
		const cur = workTypes.find((t) => t.name === it?.type)?.level;
		return workTypes.filter((t) => t.name !== it?.type && (cur === undefined || t.level === cur));
	});
	function setType(t: string) {
		if (!it || t === it.type) return;
		patchItem(qc, sid, it, { type: t }, { type: t });
	}
	/* Clone with options (row 190), move to another space (row 191), typed delete (row 194). */
	let cloneOpen = $state(false);
	let moveSpaceOpen = $state(false);
	let deleteOpen = $state(false);
	/** The typed confirmation (DeleteItemDialog) is done: delete through the board card menu's shared action. */
	async function deleteIt() {
		if (!it) return;
		if (await deleteItem(qc, sid, it)) onclose?.();
	}
	/* Print and export (row 66). */
	const nameOf = (list: { id: string; name?: string; title?: string }[]) => (id: string | null) => {
		const x = id ? list.find((o) => o.id === id) : undefined;
		return x ? (x.name ?? x.title ?? '') : '';
	};
	function exportAs(fmt: ExportFormat) {
		if (!d) return;
		const text = exportText(fmt, d, { status: nameOf(space.statuses), priority: nameOf(space.priorities), sprint: nameOf(space.sprints) });
		const url = URL.createObjectURL(new Blob([text], { type: `${EXPORT_TYPES[fmt]};charset=utf-8` }));
		const a = document.createElement('a');
		a.href = url;
		a.download = `${d.key}.${fmt}`;
		document.body.append(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
	function printIt() {
		// app.css prints only the item ([data-print-root]) while the root carries data-print="item".
		document.documentElement.dataset.print = 'item';
		const done = () => {
			delete document.documentElement.dataset.print;
			window.removeEventListener('afterprint', done);
		};
		window.addEventListener('afterprint', done);
		window.print();
	}
	/* Create a linked item from the link form (row 71). */
	let linkCreate = $state(false);
	let linkTitle = $state('');
	let linkType = $state('');
	let linkBusy = $state(false);
	async function createLinked(e: SubmitEvent) {
		e.preventDefault();
		const kind = linking;
		const t = linkTitle.trim();
		if (!it || !kind || !t || linkBusy) return;
		linkBusy = true;
		try {
			const created = await api('POST /spaces/:sid/items', { params: { sid }, body: { repo: it.repo, type: linkType || null, title: t, fields: [], clientRequestId: newRequestId() } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, created));
			linkTitle = '';
			linkCreate = false;
			await addLink(created, kind);
			toast(`${created.key} created and linked`, 'success', { label: 'Open', run: () => goto(`/s/${ctx.key}/item/${created.number}`) });
		} catch (err) {
			toastError(err, 'Could not create the item');
		} finally {
			linkBusy = false;
		}
	}

	/* Item shortcuts: i assign to me, a assign, m comment, . actions, w watch, l labels, p priority, s status,
	   Shift+P parent, Shift+S sprint, Shift+D due date (direct field keys, listed in the shortcuts dialog). */
	function focusDetails(sel: string, name?: string) {
		detailsOpen = true;
		fieldQuery = '';
		setTimeout(() => {
			const el = document.querySelector<HTMLElement>(`aside[aria-label="Details"] ${sel}`);
			if (!el && name) toast(`${name} is not shown for this work item`);
			el?.scrollIntoView({ block: 'nearest' });
			el?.focus();
		});
	}
	const FIELD_KEYS: Record<string, [string, string]> = { P: ['f-parent', 'Parent'], S: ['f-sprint', 'Sprint'], D: ['f-due', 'Due date'] };
	function onKey(e: KeyboardEvent) {
		if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e) || !it) return;
		if (document.querySelector('[role="dialog"][aria-modal="true"]:not([data-item-dialog])')) return;
		// Watching needs read access only.
		if (e.key === 'w' && d) {
			e.preventDefault();
			toggleWatch();
			return;
		}
		if (!canEdit) return;
		const direct = e.shiftKey ? FIELD_KEYS[e.key] : undefined;
		if (direct) {
			e.preventDefault();
			focusDetails(`#${direct[0]}-${CSS.escape(it.id)}`, direct[1]);
		} else if (e.key === 'l') {
			e.preventDefault();
			focusDetails('input[aria-label="Add a label"]');
		} else if (e.key === 'p') {
			e.preventDefault();
			focusDetails(`#f-priority-${CSS.escape(it.id)}`);
		} else if (e.key === 's') {
			e.preventDefault();
			document.querySelector<HTMLButtonElement>('button[aria-label^="Status: "][aria-label$=", change status"]')?.click();
		} else if (e.key === 'i') {
			e.preventDefault();
			if (me && !it.assignees.some((a) => a.login === me)) setAssignees([...it.assignees.map((x) => x.login), me]);
		} else if (e.key === 'a') {
			e.preventDefault();
			focusDetails(`#f-assignee-${CSS.escape(it.id)}`, 'Assignee');
		} else if (e.key === 'm') {
			e.preventDefault();
			if (tab === 'history' || tab === 'worklog') tab = 'comments';
			queueMicrotask(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="New comment"]')?.focus());
		} else if (e.key === '.') {
			e.preventDefault();
			actionsOpen = true;
		}
	}

	async function createLabel(name: string) {
		try {
			await api('PUT /spaces/:sid/labels', { params: { sid }, body: { ops: [{ op: 'create', name }] } });
			qc.invalidateQueries({ queryKey: qk.labels(sid) });
		} catch (e) {
			toastError(e, 'Could not create the label');
		}
	}
	/* Flag: Jira asks for an optional comment when flagging; it is posted as a comment with the flag. */
	let flagOpen = $state(false);
	let flagNote = $state('');
	function toggleFlag() {
		if (!it) return;
		const names = it.labels.map((l) => l.name);
		if (isFlagged(it)) setLabels(names.filter((n) => n !== 'flagged'));
		else {
			flagNote = '';
			flagOpen = true;
		}
	}
	async function confirmFlag() {
		if (!it) return;
		flagOpen = false;
		await setFlag(qc, sid, it, true, flagNote, labelsQ.data?.labels ?? []);
	}

	/* Move to another repository linked to the space (GitHub transferIssue). */
	let moveOpen = $state(false);
	let moveTo = $state('');
	let moving = $state(false);
	const moveTargets = $derived(it ? space.repos.filter((r) => r.id !== it!.repo) : []);
	async function confirmMove() {
		if (!it || !moveTo) return;
		moving = true;
		try {
			const r = await api('POST /items/:iid/transfer', { params: { iid: it.id }, body: { sid, repoId: moveTo } });
			const oldId = it.id;
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old?.filter((x) => x.id !== oldId), r));
			qc.invalidateQueries({ queryKey: qk.item(oldId) });
			moveOpen = false;
			toast(`Moved to ${r.repoName} as ${r.key}`, 'success');
			if (mode === 'page') goto(browsePath(r.key));
			else onclose?.();
		} catch (e) {
			toastError(e, 'Could not move the item');
		} finally {
			moving = false;
		}
	}
	async function setParent(pid: string) {
		if (!it) return;
		await setParentOf(qc, sid, it, pid || null);
	}

	/* children */
	let addingChild = $state(false);
	let childTitle = $state('');
	async function addChild(e: SubmitEvent) {
		e.preventDefault();
		const t = childTitle.trim();
		if (!t || !it) return;
		childTitle = '';
		try {
			const c = await api('POST /spaces/:sid/items', {
				params: { sid },
				body: { repo: it.repo, type: 'Subtask', title: t, parentId: it.id, fields: it.sprintId ? [{ field: 'sprint', value: it.sprintId }] : [], clientRequestId: newRequestId() }
			});
			// The parent's sub-issue count comes back with the live hint (it names the parent too).
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, c));
			qc.invalidateQueries({ queryKey: qk.item(it.id) });
		} catch (err) {
			toastError(err, 'Could not add the sub-task');
		}
	}

	/* links */
	let linking = $state<'blockedBy' | 'blocking' | 'relates' | RelKind | null>(null);
	const isRel = (k: string | null): k is RelKind => !!k && (REL_KINDS as string[]).includes(k);
	const LINK_TEXT: Record<string, string> = { blockedBy: 'is blocked by', blocking: 'blocks', relates: 'relates to', clones: 'clones', 'is cloned by': 'is cloned by', causes: 'causes', 'is caused by': 'is caused by', duplicates: 'duplicates', 'is duplicated by': 'is duplicated by' };
	/** Clones, causes and duplicates links from the body markers, shown with the loaded item when there is one. */
	const relGroups = $derived.by(() => {
		const rels = parseRelLinks(d?.body ?? '');
		return REL_KINDS.map((k) => ({
			kind: k,
			refs: rels
				.filter((r) => r.kind === k)
				.map((r): ItemRef & { rel: RelLink } => {
					const x = all.find((i) => i.id === r.id);
					return x
						? { id: x.id, key: x.key, number: x.number, repoName: x.repoName, title: x.title, state: x.state, type: x.type, statusId: x.statusId, rel: r }
						: { id: r.id, key: r.key, number: Number(r.key.split('-').at(-1)) || 0, repoName: '', title: r.key, state: 'OPEN', type: null, statusId: null, rel: r };
				})
		})).filter((g) => g.refs.length);
	});
	async function removeRel(r: RelLink) {
		if (!it) return;
		try {
			await setRel(qc, sid, it, r.kind, { id: r.id, key: r.key }, 'remove');
		} catch (e) {
			toastError(e, 'Could not remove the link');
		}
	}
	async function addLink(target: Item, kind = linking) {
		if (!it) return;
		linking = null;
		linkCreate = false;
		if (kind) await linkItems(qc, sid, it, kind, target);
	}
	async function removeLink(kind: 'blockedBy' | 'blocking', ref: ItemRef) {
		if (!it) return;
		try {
			if (kind === 'blockedBy') await api('DELETE /items/:iid/blocked-by', { params: { iid: it.id }, body: { sid, issueId: ref.id } });
			else await api('DELETE /items/:iid/blocked-by', { params: { iid: ref.id }, body: { sid, issueId: it.id } });
			qc.invalidateQueries({ queryKey: qk.item(it.id) });
		} catch (e) {
			toastError(e, 'Could not remove the link');
		}
	}

	/* close with resolution */
	let closing = $state<'duplicate' | null>(null);
	async function closeAs(reason: 'completed' | 'not_planned' | 'duplicate', duplicateOf?: string) {
		if (!it) return;
		closing = null;
		try {
			const r = await api('POST /items/:iid/close', { params: { iid: it.id }, body: { sid, reason, duplicateOf } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, r));
			qc.invalidateQueries({ queryKey: qk.item(it.id) });
			toast(`${it.key} closed`, 'success');
		} catch (e) {
			toastError(e, 'Could not close the item');
		}
	}

	async function toggleWatch() {
		if (!d) return;
		const next = !d.watching;
		qc.setQueryData<ItemDetail>(qk.item(iid), (old) => old && { ...old, watching: next });
		try {
			if (next) await api('PUT /items/:iid/watch', { params: { iid }, body: { sid } });
			else await api('DELETE /items/:iid/watch', { params: { iid } });
		} catch (e) {
			qc.setQueryData<ItemDetail>(qk.item(iid), (old) => old && { ...old, watching: !next });
			toastError(e, 'Could not change watching');
		}
	}

	async function copyLink() {
		if (!it) return;
		if (await copyText(browseUrl(it.key))) toast('Link copied');
		else toast('Could not copy the link', 'error');
	}

	/* attachments */
	let att: AttachmentList | undefined = $state();
	let filePicker: HTMLInputElement | undefined = $state();
	const attQ = createQuery(() => ({ queryKey: attachmentsKey(iid), queryFn: async () => (await api('GET /items/:iid/attachments', { params: { iid } })).attachments, staleTime: 60_000 }));
	const attList = $derived(attQ.data ?? []);
	const paste = $derived<PasteUploadParams>({
		itemId: canEdit ? iid : null,
		sid,
		onUploaded: () => qc.invalidateQueries({ queryKey: attachmentsKey(iid) }),
		onError: (_f: File, e: Error) => toast(e.message, 'error')
	});
	function pickFiles(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		input.value = '';
		if (files.length) att?.upload(files);
	}

	let tab = $state<ActivityTab>('comments');

	const versionOptions = $derived.by(() => {
		const open = (versionsQ.data?.versions ?? []).filter((v) => v.state === 'open').map((v) => v.title);
		return it?.milestone && !open.includes(it.milestone) ? [...open, it.milestone] : open;
	});
</script>

<svelte:window onkeydown={onKey} />

{#snippet refRow(r: ItemRef, onremove?: () => void)}
	{@const done = r.state === 'CLOSED' || space.statuses.find((s) => s.id === r.statusId)?.category === 'done'}
	<li class="group flex items-center gap-2 rounded-sm px-2 py-1 hover:bg-hover" data-done={done ? 'true' : undefined}>
		<TypeIcon type={r.type} label={false} />
		<a href={`/s/${ctx.key}/item/${r.number}`} class="font-mono text-xs whitespace-nowrap text-muted {done ? 'line-through' : ''}">{r.key}</a>
		<span class="min-w-0 flex-1 truncate text-sm {done ? 'text-muted line-through' : ''}">{r.title}</span>
		<StatusLozenge status={space.statuses.find((s) => s.id === r.statusId)} />
		{#if onremove && canEdit}<button class="icon-btn size-6 opacity-0 group-hover:opacity-100 focus:opacity-100" aria-label={`Remove link to ${r.key}`} onclick={onremove}><X size={14} /></button>{/if}
	</li>
{/snippet}

{#snippet statusBar()}
	<div class="flex flex-wrap items-center gap-2">
		{#if canEdit && it}
			<Menu label={`Status: ${status?.name ?? 'none'}, change status`} triggerClass="btn btn-secondary flex items-center gap-1">
				{#snippet trigger()}<StatusLozenge {status} size="md" /><ChevronDown size={14} />{/snippet}
				{#snippet children(close)}
					{#each statusTargets as s (s.id)}
						<button role="menuitem" class="menu-item" onclick={() => { close(); setStatus(s.id); }}><StatusLozenge status={s} /></button>
					{:else}
						<p class="px-3 py-2 text-sm text-muted">The workflow allows no move from this status.</p>
					{/each}
					<div class="my-1 border-t border-line" role="separator"></div>
					<a role="menuitem" class="menu-item" href={`/s/${ctx.key}/settings/workflow`} onclick={close}><Workflow size={14} /> View workflow</a>
					{#if ctx.isAdmin}
						<a role="menuitem" class="menu-item" href={`/s/${ctx.key}/settings/board#statuses`} onclick={close}><Plus size={14} /> Add or edit statuses</a>
					{/if}
				{/snippet}
			</Menu>
			{#if it.state === 'OPEN'}
				<Menu label="Close with a resolution" triggerClass="btn btn-subtle btn-sm">
					{#snippet trigger()}Resolve<ChevronDown size={14} />{/snippet}
					{#snippet children(close)}
						<button role="menuitem" class="menu-item" onclick={() => { close(); closeAs('completed'); }}>Done</button>
						<button role="menuitem" class="menu-item" onclick={() => { close(); closeAs('not_planned'); }}>Won't do</button>
						<button role="menuitem" class="menu-item" onclick={() => { close(); closing = 'duplicate'; }}>Duplicate of…</button>
					{/snippet}
				</Menu>
			{:else}
				<span class="text-sm text-muted">Resolved: {it.stateReason === 'NOT_PLANNED' ? "won't do" : it.stateReason === 'DUPLICATE' ? 'duplicate' : 'done'}</span>
			{/if}
		{:else}
			<StatusLozenge {status} size="md" />
		{/if}
	</div>
	{#if closing === 'duplicate' && it}
		<div class="mt-2 rounded-sm border border-line p-2">
			<p class="mb-1 text-sm">Which item does this duplicate?</p>
			<ItemSearch items={all} exclude={[it.id]} onselect={(t) => closeAs('duplicate', t.id)} />
			<button class="btn btn-subtle btn-sm mt-1" onclick={() => (closing = null)}>Cancel</button>
		</div>
	{/if}
{/snippet}

{#snippet pinBtn(f: FieldId)}
	{@const on = pinnedFields.includes(f)}
	<!-- The field name is the description, not the label, so "Due date" still names only the field itself. -->
	<span id="{uid}-pin-{f}" class="sr-only">{fieldLabel(f)}</span>
	{#if requiredSet.has(f)}<span class="pt-1 text-sm text-danger-text" title="Required" data-required={f}>*<span class="sr-only"> (required)</span></span>{/if}
	<button class="icon-btn ml-auto size-6 shrink-0 {on ? 'text-link' : 'opacity-0 group-hover/pin:opacity-100 focus:opacity-100'}" aria-pressed={on} aria-label={on ? 'Unpin' : 'Pin to the top'} aria-describedby="{uid}-pin-{f}" title={`${on ? 'Unpin' : 'Pin'} ${fieldLabel(f)}`} onclick={() => pinField(f)}>{#if on}<PinOff size={12} />{:else}<Pin size={12} />{/if}</button>
{/snippet}

{#snippet detailField(f: FieldId)}
	{#if !it}<span></span>
	{:else if f === 'assignee'}
		<div class="group/pin flex min-w-0 items-start gap-0.5" data-field="assignee">{@render field('Assignee')}{@render pinBtn(f)}</div>
		<div>
			<div class="flex flex-wrap items-center gap-1">
				{#each it.assignees as a (a.login)}
					<span class="flex items-center gap-1 rounded-pill bg-sunken py-0.5 pr-2 pl-0.5 text-sm">
						<Avatar user={a} size={20} />{a.name ?? a.login}
						{#if canEdit}<button aria-label={`Unassign ${a.login}`} class="text-muted hover:text-fg" onclick={() => setAssignees(it!.assignees.map((x) => x.login).filter((l) => l !== a.login))}><X size={12} /></button>{/if}
					</span>
				{:else}
					<span class="text-sm text-muted">Unassigned</span>
				{/each}
			</div>
			{#if canEdit}
				<div class="mt-1">
					<PersonPicker
						id={`f-assignee-${it.id}`}
						label="Add an assignee"
						placeholder="Add someone…"
						people={members.filter((m) => m.assignable !== false)}
						exclude={it.assignees.map((a) => a.login)}
						unassigned={it.assignees.length > 0}
						auto={autoAssignee && !it.assignees.some((a) => a.login === autoAssignee) ? autoAssignee : it.assignees.length ? undefined : null}
						autoHint="No component lead"
						onpick={pickAssignee}
					/>
				</div>
				{#if me && !it.assignees.some((a) => a.login === me)}
					<button class="mt-0.5 block text-sm text-link hover:underline" onclick={() => setAssignees([...it!.assignees.map((x) => x.login), me])}>Assign to me</button>
				{/if}
			{/if}
		</div>
	{:else if f === 'labels'}
		<div class="group/pin flex min-w-0 items-start gap-0.5" data-field="labels">{@render field('Labels')}{@render pinBtn(f)}</div>
		<LabelPicker all={(labelsQ.data?.labels ?? []).filter((l) => !isFieldLabel(l.name))} selected={plainLabels} onchange={setPlainLabels} oncreate={createLabel} disabled={!canEdit} />
	{:else if f === 'parent'}
		<div class="group/pin flex min-w-0 items-start gap-0.5" data-field="parent"><label for={`f-parent-${it.id}`} class="field-label pt-1.5 text-muted">Parent</label>{@render pinBtn(f)}</div>
		<div>
			{#if d?.parent}
				<span class="mb-1 flex items-center gap-1 text-sm" data-testid="parent-current">
					<TypeIcon type={d.parent.type} label={false} /><a href={`/s/${ctx.key}/item/${d.parent.number}`} class="font-mono text-xs text-link hover:underline">{d.parent.key}</a>
					<span class="min-w-0 flex-1 truncate">{d.parent.title}</span>
				</span>
			{/if}
			<ItemPicker
				id={`f-parent-${it.id}`}
				label="Parent"
				items={parentChoices}
				isDone={isDoneItem}
				none={it.parentId ? 'None (remove the parent)' : undefined}
				placeholder={it.parentId ? 'Change the parent' : 'None'}
				disabled={!canEdit}
				onpick={(p) => setParent(p?.id ?? '')}
			/>
		</div>
	{:else if f === 'sprint'}
		<div class="group/pin flex min-w-0 items-start gap-0.5" data-field="sprint"><label for={`f-sprint-${it.id}`} class="field-label pt-1.5 text-muted">Sprint</label>{@render pinBtn(f)}</div>
		<select id={`f-sprint-${it.id}`} class="input h-7 text-sm" disabled={!canEdit} value={it.sprintId ?? ''} onchange={(e) => setField(qc, sid, it!, { field: 'sprint', value: (e.currentTarget as HTMLSelectElement).value || null })}>
			<option value="">Backlog (no sprint)</option>
			{#each space.sprints.filter((s) => s.state !== 'closed' || s.id === it!.sprintId) as s (s.id)}<option value={s.id}>{s.title}{s.state === 'active' ? ' (active)' : ''}</option>{/each}
		</select>
	{:else if f === 'points'}
		<div class="group/pin flex min-w-0 items-start gap-0.5" data-field="points"><label for={`f-points-${it.id}`} class="field-label pt-1.5 text-muted">Story points</label>{@render pinBtn(f)}</div>
		<input
			id={`f-points-${it.id}`}
			class="input h-7 text-sm tabular-nums"
			type="number"
			min="0"
			step="0.5"
			disabled={!canEdit}
			value={it.points ?? ''}
			placeholder="None"
			onchange={(e) => {
				const v = (e.currentTarget as HTMLInputElement).value;
				setField(qc, sid, it!, { field: 'points', value: v === '' ? null : Number(v) });
			}}
		/>
	{:else if f === 'reporter'}
		<div class="group/pin flex min-w-0 items-start gap-0.5" data-field="reporter">{@render field('Reporter')}{@render pinBtn(f)}</div>
		<span class="flex items-center gap-1 pt-1 text-sm">{#if d?.author}<Avatar user={d.author} size={20} />{d.author.name ?? d.author.login}{:else}<span class="text-muted">Unknown</span>{/if}</span>
	{:else if f === 'priority'}
		<div class="group/pin flex min-w-0 items-start gap-0.5" data-field="priority"><label for={`f-priority-${it.id}`} class="field-label pt-1.5 text-muted">Priority</label>{@render pinBtn(f)}</div>
		<span class="flex items-center gap-2">
			<PriorityIcon {priority} all={space.priorities} />
			<select id={`f-priority-${it.id}`} class="input h-7 text-sm" disabled={!canEdit} value={it.priorityId ?? ''} onchange={(e) => setField(qc, sid, it!, { field: 'priority', value: (e.currentTarget as HTMLSelectElement).value || null })}>
				<option value="">No priority</option>
				{#each space.priorities as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
			</select>
		</span>
	{:else if f === 'due'}
		<div class="group/pin flex min-w-0 items-start gap-0.5" data-field="due"><label for={`f-due-${it.id}`} class="field-label pt-1.5 text-muted">Due date</label>{@render pinBtn(f)}</div>
		<input id={`f-due-${it.id}`} class="input h-7 text-sm" type="date" disabled={!canEdit} value={it.dueDate ?? ''} onchange={(e) => setField(qc, sid, it!, { field: 'due', value: (e.currentTarget as HTMLInputElement).value || null })} />
	{:else if f === 'components'}
		<div class="group/pin flex min-w-0 items-start gap-0.5" data-field="components"><label for={`f-components-${it.id}`} class="field-label pt-1.5 text-muted">Components</label>{@render pinBtn(f)}</div>
		{#if (componentsQ.data?.components.length ?? 0) > 0}
			<select
				id={`f-components-${it.id}`}
				class="input h-auto min-h-7 text-sm"
				multiple
				size={Math.min(3, componentsQ.data?.components.length ?? 1)}
				disabled={!canEdit}
				onchange={(e) => setComponents([...(e.currentTarget as HTMLSelectElement).selectedOptions].map((o) => o.value))}
			>
				{#each componentsQ.data?.components ?? [] as c (c.name)}<option value={c.name} selected={itemComponents.includes(c.name)}>{c.name}</option>{/each}
			</select>
		{:else}
			<span id={`f-components-${it.id}`} class="pt-1 text-sm text-muted">{itemComponents.join(', ') || 'None'}</span>
		{/if}
	{:else if f === 'fixVersions'}
		<div class="group/pin flex min-w-0 items-start gap-0.5" data-field="fixVersions"><label for={`f-version-${it.id}`} class="field-label pt-1.5 text-muted">Fix versions</label>{@render pinBtn(f)}</div>
		<select id={`f-version-${it.id}`} class="input h-7 text-sm" disabled={!canEdit} value={it.milestone ?? ''} onchange={(e) => setVersion((e.currentTarget as HTMLSelectElement).value)}>
			<option value="">None</option>
			{#each versionOptions as v (v)}<option value={v}>{v}</option>{/each}
		</select>
	{:else if f === 'affects'}
		<div class="group/pin flex min-w-0 items-start gap-0.5" data-field="affects"><span class="field-label pt-1.5 text-muted" id={`f-affects-${it.id}`}>Affects versions</span>{@render pinBtn(f)}</div>
		<div class="flex flex-wrap items-center gap-1" role="group" aria-labelledby={`f-affects-${it.id}`}>
			{#each affects as v (v)}
				<span class="inline-flex items-center gap-1 rounded-sm bg-neutral-subtle px-1.5 text-xs">
					{v}{#if canEdit}<button class="icon-btn size-4" aria-label={`Remove affects version ${v}`} onclick={() => setAffects(affects.filter((x) => x !== v))}><X size={10} /></button>{/if}
				</span>
			{/each}
			{#if canEdit}
				<select class="input h-7 min-w-24 flex-1 text-sm" aria-label="Add an affects version" value="" onchange={(e) => { const v = e.currentTarget.value; if (v) setAffects([...affects, v]); e.currentTarget.value = ''; }}>
					<option value="">{affects.length ? 'Add…' : 'None'}</option>
					{#each versionOptions.filter((v) => !affects.includes(v)) as v (v)}<option value={v}>{v}</option>{/each}
				</select>
			{:else if !affects.length}<span class="pt-1 text-sm text-muted">None</span>{/if}
		</div>
	{:else if f === 'start'}
		<div class="group/pin flex min-w-0 items-start gap-0.5" data-field="start"><label for={`f-start-${it.id}`} class="field-label pt-1.5 text-muted">Start date</label>{@render pinBtn(f)}</div>
		<input id={`f-start-${it.id}`} type="date" class="input h-7 text-sm" disabled={!canEdit} value={startDate ?? ''} onchange={(e) => setStartDate(e.currentTarget.value)} />
	{/if}
{/snippet}

{#snippet field(name: string)}
	<span class="field-label pt-1.5 text-muted">{name}</span>
{/snippet}

{#if detailQ.isError && !it}
	<div class="p-6">
		<p class="mb-3">We could not load this work item. {(detailQ.error as Error).message}</p>
		<button class="btn btn-secondary" onclick={() => detailQ.refetch()}>Try again</button>
	</div>
{:else if !it}
	<div class="flex flex-col gap-3 p-6" aria-busy="true"><div class="skeleton h-5 w-32"></div><div class="skeleton h-8 w-3/4"></div><div class="skeleton h-32"></div></div>
{:else}
	<div class="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-5 py-2">
		<nav aria-label="Breadcrumb" class="flex min-w-0 max-w-full items-center gap-1 text-sm">
			<a href={`/s/${ctx.key}/backlog`} class="min-w-8 truncate text-muted hover:underline" title={space.name}>{space.name}</a>
			<ChevronRight size={14} class="shrink-0 text-muted" />
			{#if d?.parent}
				<TypeIcon type={d.parent.type} label={false} />
				<a href={`/s/${ctx.key}/item/${d.parent.number}`} class="shrink-0 font-mono whitespace-nowrap text-muted hover:underline" title={d.parent.title}>{d.parent.key}</a>
				<ChevronRight size={14} class="shrink-0 text-muted" />
			{/if}
			{#if canEdit && workTypes.length}
				<Menu label={`Work type: ${it.type ?? 'none'}, change work type`} triggerClass="flex shrink-0 items-center rounded-sm p-0.5 hover:bg-hover" width="w-48">
					{#snippet trigger()}<TypeIcon type={it!.type} size={16} label={false} />{/snippet}
					{#snippet children(close)}
						<p class="px-3 pt-1 pb-0.5 text-xs font-semibold text-muted">Change work type</p>
						{#each typeChoices as t (t.name)}
							<button role="menuitem" class="menu-item" onclick={() => { close(); setType(t.name); }}><TypeIcon type={t.name} label={false} />{t.name}</button>
						{:else}
							<p class="px-3 py-2 text-sm text-muted">No other work types at this level.</p>
						{/each}
					{/snippet}
				</Menu>
			{:else}
				<TypeIcon type={it.type} size={16} />
			{/if}
			<span class="shrink-0 font-mono whitespace-nowrap text-muted {it.state === 'CLOSED' ? 'line-through' : ''}" aria-current="page">{it.key}</span>
		</nav>
		<StarButton target={{ kind: 'item', targetId: iid, spaceId: sid, key: it.key, title: it.title }} name={it.key} />
		<button class="icon-btn size-7" aria-label="Copy link" title="Copy link" onclick={copyLink}><Copy size={14} /></button>
		<ShareMenu itemKey={it.key} title={it.title} repoName={it.repoName} number={it.number} githubUrl={d?.url} triggerClass="icon-btn size-7" align="left" onshare={canEdit ? () => (shareOpen = true) : undefined} />
		<span class="flex-1"></span>
		{#if d}
			<button class="btn btn-subtle btn-sm" aria-pressed={d.watching} onclick={toggleWatch} title={d.watching ? 'You get notified about changes. Click to stop.' : 'Get notified about changes'}>
				{#if d.watching}<Eye size={14} /> Watching{:else}<EyeOff size={14} /> Watch{/if}
			</button>
			<Presence {sid} {iid} {me} />
			<SocialBar {sid} {iid} {canEdit} watching={d.watching} {members} />
		{/if}
		{#if canEdit}
			<Menu label="More actions" triggerClass="icon-btn size-7" align="right" bind:open={actionsOpen}>
				{#snippet trigger()}<Ellipsis size={16} />{/snippet}
				{#snippet children(close)}
					<button role="menuitem" class="menu-item" onclick={() => { close(); toggleFlag(); }}>{isFlagged(it!) ? 'Remove the flag' : 'Add a flag'}</button>
					<button role="menuitem" class="menu-item" onclick={() => { close(); copyLink(); }}>Copy link</button>
					<button role="menuitem" class="menu-item" onclick={() => { close(); moveTo = moveTargets[0]?.id ?? ''; moveOpen = true; }}><MoveRight size={14} /> Move…</button>
					<button role="menuitem" class="menu-item" onclick={() => { close(); rankEdge('top'); }}>Rank to top</button>
					<button role="menuitem" class="menu-item" onclick={() => { close(); rankEdge('bottom'); }}>Rank to bottom</button>
					<button role="menuitem" class="menu-item" onclick={() => { close(); moveSpaceOpen = true; }}><MoveRight size={14} /> Move to another space…</button>
					<button role="menuitem" class="menu-item" onclick={() => { close(); cloneOpen = true; }}>Clone…</button>
					<button role="menuitem" class="menu-item" onclick={() => { close(); splitOpen = true; }}>Split…</button>
					{#if it!.parentId}
						<button role="menuitem" class="menu-item" onclick={() => { close(); makeTopLevel(); }}>Convert to item</button>
					{:else}
						<button role="menuitem" class="menu-item" onclick={() => { close(); parentPickOpen = true; }}>Convert to sub-task…</button>
					{/if}
					<button role="menuitem" class="menu-item" onclick={() => { close(); archiveIt(); }}>Archive</button>
					<button role="menuitem" class="menu-item" onclick={() => { close(); archivedOpen = true; }}>Show archived items…</button>
					<button role="menuitem" class="menu-item text-danger-text" onclick={() => { close(); deleteOpen = true; }}><Trash2 size={14} /> Delete</button>
				{/snippet}
			</Menu>
		{/if}
		{#if d}
			<Menu label="Print or export" triggerClass="icon-btn size-7" align="right">
				{#snippet trigger()}<Download size={16} />{/snippet}
				{#snippet children(close)}
					<button role="menuitem" class="menu-item" onclick={() => { close(); printIt(); }}><Printer size={14} /> Print</button>
					<button role="menuitem" class="menu-item" onclick={() => { close(); exportAs('md'); }}>Export as Markdown</button>
					<button role="menuitem" class="menu-item" onclick={() => { close(); exportAs('csv'); }}>Export as CSV</button>
					<button role="menuitem" class="menu-item" onclick={() => { close(); exportAs('json'); }}>Export as JSON</button>
				{/snippet}
			</Menu>
		{/if}
		{#if d?.url}<a class="icon-btn size-7" href={d.url} target="_blank" rel="noopener noreferrer" aria-label="Open on GitHub" title="Open on GitHub"><ExternalLink size={16} /></a>{/if}
		{#if mode === 'panel' && onclose}
			<Menu label="Item layout" triggerClass="icon-btn size-7" align="right">
				{#snippet trigger()}<PanelRight size={16} />{/snippet}
				{#snippet children(close)}
					<p class="px-3 pt-1 pb-1.5 text-xs text-muted">Open work items from the board, backlog and list in</p>
					{#each [['panel', 'Side panel'], ['modal', 'Centered dialog']] as const as [v, label] (v)}
						<button role="menuitemradio" aria-checked={layout.value === v} class="menu-item" onclick={() => { close(); setItemLayout(me, v); }}>
							<span class="inline-block w-4" aria-hidden="true">{layout.value === v ? '✓' : ''}</span>{label}
						</button>
					{/each}
				{/snippet}
			</Menu>
		{/if}
		{#if mode === 'panel'}<a class="icon-btn size-7" href={fullHref} aria-label="Open full page" title="Open full page"><Maximize2 size={16} /></a>{/if}
		{#if onclose}<button class="icon-btn size-7" aria-label="Close" onclick={onclose}><X size={18} /></button>{/if}
	</div>

	<AttachmentDropzone onfiles={(f) => att?.upload(f)} disabled={!canEdit} class="flex min-h-0 flex-1 flex-col">
	<div class="min-h-0 flex-1 overflow-auto px-5 py-4" data-print-root>
		<div class={mode === 'page' ? 'grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]' : 'flex flex-col gap-5'}>
			<div class={mode === 'panel' ? 'contents' : 'flex min-w-0 flex-col gap-5'}>
				<div class="order-0">
					{#if isFlagged(it)}
						<div class="mb-3 flex items-center gap-2 rounded-sm border-l-[3px] border-flagged-edge bg-flagged-bg px-3 py-1.5 text-sm"><Flag size={14} class="fill-current text-flagged-icon" /> Flagged</div>
					{/if}
					{#if editingTitle}
						<!-- svelte-ignore a11y_autofocus -->
						<input
							class="input mb-2 h-auto py-1 text-xl font-semibold"
							aria-label="Title"
							bind:value={titleDraft}
							autofocus
							maxlength="256"
							onblur={saveTitle}
							onkeydown={(e) => {
								if (e.key === 'Enter') saveTitle();
								if (e.key === 'Escape') {
									e.stopPropagation();
									editingTitle = false;
								}
							}}
						/>
					{:else}
						<h1 class="mb-2 text-xl">
							<button class="w-full rounded-sm text-left {canEdit ? 'hover:bg-hover' : 'cursor-default'}" onclick={startTitle} disabled={!canEdit} title={canEdit ? 'Edit summary' : undefined}>{it.title}</button>
						</h1>
					{/if}
					{#if canEdit}
						<div class="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Work item actions">
							{#if it.type !== 'Subtask'}<button class="btn btn-secondary btn-sm" onclick={() => ((choosingChild = false), (addingChild = true))}><Plus size={14} /> Add sub-task</button>{/if}
							<Menu label="Add a link" triggerClass="btn btn-secondary btn-sm">
								{#snippet trigger()}<Link2 size={14} /> Link work item{/snippet}
								{#snippet children(close)}
									<button role="menuitem" class="menu-item" onclick={() => { close(); linking = 'blockedBy'; }}>Is blocked by…</button>
									<button role="menuitem" class="menu-item" onclick={() => { close(); linking = 'blocking'; }}>Blocks…</button>
									<button role="menuitem" class="menu-item" onclick={() => { close(); linking = 'relates'; }}>Relates to…</button>
										{#each REL_KINDS as k (k)}<button role="menuitem" class="menu-item" onclick={() => { close(); linking = k; }}>{k[0]!.toUpperCase() + k.slice(1)}…</button>{/each}
								{/snippet}
							</Menu>
							<button class="btn btn-secondary btn-sm" onclick={() => filePicker?.click()}><Paperclip size={14} /> Attach</button>
							<input bind:this={filePicker} type="file" multiple class="hidden" aria-label="Attach files" data-testid="attach-input" onchange={pickFiles} />
							<button class="btn btn-subtle btn-sm" onclick={toggleFlag}><Flag size={14} />{isFlagged(it) ? 'Remove flag' : 'Flag'}</button>
						</div>
					{/if}
					{#if mode === 'panel'}<div class="mt-3">{@render statusBar()}</div>{/if}
				</div>

				<section class="order-1">
					<h2 class="mb-1 text-sm font-semibold">Description</h2>
					{#if editingBody}
						<MarkdownEditor bind:value={bodyDraft} {members} rows={8} label="Description" onsubmit={saveBody} {paste} />
						<div class="mt-2 flex gap-2">
							<button class="btn btn-primary btn-sm" onclick={saveBody} disabled={savingBody}>{savingBody ? 'Saving…' : 'Save'}</button>
							<button class="btn btn-subtle btn-sm" onclick={() => (editingBody = false)}>Cancel</button>
						</div>
					{:else if d && !canEdit}
						<!-- Read-only: a div, since a disabled button swallows clicks and its media could not open the viewer. -->
						<div class="prose-body block w-full rounded-sm p-1 text-left" data-testid="description-readonly" use:mediaClicks={() => attList}>
							{#if d.bodyHTML}{@html renderBody(d.bodyHTML, attList, findRef)}{:else}<span class="text-muted">No description</span>{/if}
						</div>
					{:else if d}
						<button
							class="prose-body block w-full rounded-sm p-1 text-left hover:bg-hover"
							use:mediaClicks={() => attList}
							onclick={() => {
								bodyDraft = stripWebLinks(d.body);
								editingBody = true;
							}}
						>
							{#if d.bodyHTML}{@html renderBody(d.bodyHTML, attList, findRef)}{:else}<span class="text-muted">Add a description…</span>{/if}
						</button>
					{:else}
						<div class="skeleton h-16"></div>
					{/if}
				</section>

				{#if shownFields.main.length}
					<section class="order-1" aria-label="Fields">
						<h2 class="mb-1 text-sm font-semibold">Fields</h2>
						<div class="grid grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-3 rounded-md border border-line p-3">
							{#each shownFields.main as f (f)}{@render detailField(f)}{/each}
						</div>
					</section>
				{/if}

				<div class="order-1">
					<AttachmentList bind:this={att} itemId={iid} {sid} canWrite={canEdit} oninsert={insertAttachment} />
				</div>
				{#if d}<WebLinks {sid} item={d} {canEdit} />{/if}

				{#if d}
					{#if d.children.length || addingChild || choosingChild}
						<section class="order-3" aria-label="Child work items">
							<ChildTable {sid} parentId={it.id} kids={d.children} {all} {space} spaceKey={ctx.key} {canEdit} {me} />
							{#if addingChild}
								<form class="mt-1 flex flex-wrap gap-2" onsubmit={addChild}>
									<!-- svelte-ignore a11y_autofocus -->
									<input class="input min-w-40 flex-1" placeholder="What needs doing?" aria-label="Sub-task title" bind:value={childTitle} autofocus onkeydown={(e) => e.key === 'Escape' && (e.stopPropagation(), (addingChild = false))} />
									<button class="btn btn-primary btn-sm h-8">Add</button>
									<button type="button" class="btn btn-subtle btn-sm h-8" onclick={() => ((addingChild = false), (choosingChild = true))}><ListTree size={14} /> Choose existing</button>
									<button type="button" class="btn btn-subtle btn-sm h-8" onclick={() => (addingChild = false)}>Cancel</button>
								</form>
							{:else if choosingChild}
								<div class="mt-1 flex flex-col gap-1 rounded-sm border border-line p-2" data-testid="choose-child">
									<p class="text-sm">Make an existing work item a sub-task of {it.key}</p>
									<ItemPicker label="Choose an existing work item" items={childChoices} isDone={isDoneItem} autofocus onpick={chooseChild} />
									<button type="button" class="btn btn-subtle btn-sm self-start" onclick={() => (choosingChild = false)}>Cancel</button>
								</div>
							{/if}
						</section>
					{/if}

					<section class="order-3">
						<h2 class="mb-1 text-sm font-semibold">Linked work items</h2>
						{#if linking}
							<div class="mb-2 rounded-sm border border-line p-2">
								<p class="mb-1 text-sm">This item {LINK_TEXT[linking]}</p>
								{#if linkCreate}
									<form class="flex flex-col gap-1.5" onsubmit={createLinked} data-testid="create-linked">
										<!-- svelte-ignore a11y_autofocus -->
										<input class="input" bind:value={linkTitle} maxlength="256" placeholder="Summary of the new item" aria-label="Summary of the new linked item" autofocus />
										{#if workTypes.length}
											<select class="input h-8 text-sm" bind:value={linkType} aria-label="Work type of the new linked item">
												{#each workTypes.filter((t) => t.level === 0) as t (t.name)}<option value={t.name}>{t.name}</option>{/each}
											</select>
										{/if}
										<span class="flex gap-2">
											<button class="btn btn-primary btn-sm" disabled={linkBusy || !linkTitle.trim()}>{linkBusy ? 'Creating…' : 'Create and link'}</button>
											<button type="button" class="btn btn-subtle btn-sm" onclick={() => (linkCreate = false)}>Back to search</button>
										</span>
									</form>
								{:else}
									<ItemSearch items={all} exclude={[it.id]} onselect={(t) => addLink(t)} />
								{/if}
								<span class="mt-1 flex gap-2">
									{#if !linkCreate}<button class="btn btn-subtle btn-sm" onclick={() => ((linkCreate = true), (linkType = workTypes.find((t) => t.name === 'Task')?.name ?? workTypes.find((t) => t.level === 0)?.name ?? ''))}><Plus size={14} /> Create new</button>{/if}
									<button class="btn btn-subtle btn-sm" onclick={() => ((linking = null), (linkCreate = false))}>Cancel</button>
								</span>
							</div>
						{/if}
						{#if d.blockedBy.length}
							<h3 class="mt-1 text-xs font-semibold text-muted">is blocked by</h3>
							<ul>{#each d.blockedBy as r (r.id)}{@render refRow(r, () => removeLink('blockedBy', r))}{/each}</ul>
						{/if}
						{#if d.blocking.length}
							<h3 class="mt-1 text-xs font-semibold text-muted">blocks</h3>
							<ul>{#each d.blocking as r (r.id)}{@render refRow(r, () => removeLink('blocking', r))}{/each}</ul>
						{/if}
						{#if d.relatedRefs.length}
							<h3 class="mt-1 text-xs font-semibold text-muted">relates to</h3>
							<ul>{#each d.relatedRefs as r (r.id)}{@render refRow(r)}{/each}</ul>
						{/if}
						{#each relGroups as g (g.kind)}
							<h3 class="mt-1 text-xs font-semibold text-muted">{g.kind}</h3>
							<ul>{#each g.refs as r (r.id)}{@render refRow(r, () => removeRel(r.rel))}{/each}</ul>
						{/each}
						{#if !d.blockedBy.length && !d.blocking.length && !d.relatedRefs.length && !relGroups.length && !linking}<p class="text-sm text-muted">No linked items.</p>{/if}
					</section>
				{/if}

				<Activity {sid} {iid} item={it} detail={d} {space} {members} canWrite={ctx.canWrite} {me} {paste} attachments={attList} {findRef} bind:tab />
			</div>

			<div class="flex flex-col gap-3 {mode === 'panel' ? 'order-2' : 'self-start'}">
				{#if mode === 'page'}{@render statusBar()}{/if}
				<aside class="rounded-md border border-line" aria-label="Details">
					<h2>
						<button class="flex w-full items-center gap-1 px-3 py-2 text-left text-sm font-semibold" aria-expanded={detailsOpen} onclick={() => (detailsOpen = !detailsOpen)}>
							Details <span class="flex-1"></span>
							<ChevronDown size={16} class={detailsOpen ? '' : '-rotate-90'} />
						</button>
					</h2>
					{#if detailsOpen}
						{#if missingRequired.length}
							<p class="mx-3 mt-3 rounded-sm bg-warning-subtle px-2 py-1 text-sm text-warning-text" role="status" data-testid="required-missing">
								Required for {it.type ?? 'this type'}: {missingRequired.map((f) => REQUIRABLE_LABELS[f]).join(', ')}
							</p>
						{/if}
						<div class="border-t border-line px-3 pt-3">
							<input class="input h-7 text-sm" type="search" aria-label="Find a field" placeholder="Find a field" bind:value={fieldQuery} onkeydown={(e) => e.key === 'Escape' && fieldQuery && (e.stopPropagation(), (fieldQuery = ''))} />
						</div>
						<div class="grid grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-3 p-3">
							{#each shownFields.pinned as f (f)}{@render detailField(f)}{/each}
							{#if shownFields.pinned.length && shownFields.rest.length}<hr class="col-span-2 border-line" aria-hidden="true" />{/if}
							{#each shownFields.rest as f (f)}{@render detailField(f)}{/each}
							{#if !shownFields.pinned.length && !shownFields.rest.length}<p class="col-span-2 text-sm text-muted">No fields match "{fieldQuery}".</p>{/if}
							{#if !fieldQuery || 'time tracking estimate logged remaining'.includes(fieldQuery.trim().toLowerCase())}<TimeTracking {sid} item={it} {canEdit} />{/if}
						</div>
					{/if}
				</aside>
				<CustomFieldsPanel {sid} item={it} {canEdit} {members} hide={['start date', ...Object.values(TIME_FIELDS).map((n) => n.toLowerCase())]} />
				<aside class="rounded-md border border-line" aria-label="Development">
					<h2>
						<button class="flex w-full items-center gap-1 px-3 py-2 text-left text-sm font-semibold" aria-expanded={devOpen} onclick={() => (devOpen = !devOpen)}>
							<GitPullRequest size={14} /> Development <span class="flex-1"></span>
							{#if devQ.data}<span class="text-xs font-normal text-muted">{devQ.data.pullRequests.length} pull request{devQ.data.pullRequests.length === 1 ? '' : 's'}</span>{/if}
							<ChevronDown size={16} class={devOpen ? '' : '-rotate-90'} />
						</button>
					</h2>
					{#if devOpen}
						<div class="flex flex-col gap-2 border-t border-line p-3 text-sm">
							{#if devQ.isPending}
								<div class="skeleton h-8"></div>
							{:else if devQ.isError}
								<p class="text-danger-text">Could not load pull requests. <button class="underline" onclick={() => devQ.refetch()}>Try again</button></p>
							{:else if !devQ.data.pullRequests.length && !devQ.data.branches.length}
								<p class="text-muted">No pull requests or branches yet. Mention {it.key} or #{it.number} in a pull request, or write "fixes #{it.number}" to close this item when it merges.</p>
							{:else}
								{#if devQ.data.pullRequests.length}
									<ul class="flex flex-col gap-1.5" aria-label="Pull requests">
										{#each devQ.data.pullRequests as p (p.id)}
											<li class="flex items-start gap-2">
												<span class="mt-0.5 shrink-0 rounded-sm px-1.5 text-xs font-semibold uppercase {PR_STATE[p.state][1]}">{p.isDraft && p.state === 'OPEN' ? 'Draft' : PR_STATE[p.state][0]}</span>
												<span class="min-w-0 flex-1">
													<a href={p.url} target="_blank" rel="noopener noreferrer" class="text-link hover:underline">#{p.number} {p.title}</a>
													<span class="block text-xs text-muted">{p.repo}{p.closes ? ', closes this item when merged' : ''}</span>
												</span>
											</li>
										{/each}
									</ul>
								{/if}
								{#if devQ.data.branches.length}
									<ul class="flex flex-col gap-1" aria-label="Branches">
										{#each devQ.data.branches as b (b.repo + b.name)}
											<li class="flex items-center gap-2">
												<GitBranch size={14} class="shrink-0 text-muted" /><a href={b.url} target="_blank" rel="noopener noreferrer" class="min-w-0 flex-1 truncate font-mono text-xs text-link hover:underline">{b.name}</a>
												<button class="btn btn-subtle h-6 px-1.5" aria-label={`Copy branch name ${b.name}`} title="Copy branch name" onclick={async () => (await copyText(b.name)) && toast('Branch name copied')}><Copy size={12} /></button>
											</li>
										{/each}
									</ul>
								{/if}
							{/if}
							{#if deployQ.data?.deployments.length}
								<ul class="flex flex-col gap-1" aria-label="Deployments">
									{#each deployQ.data.deployments as dep (dep.id)}
										<li class="flex items-center gap-2 text-xs">
											<span class="rounded-sm px-1.5 font-semibold uppercase {dep.state === 'ACTIVE' ? 'bg-success-subtle text-success-text' : dep.state === 'FAILURE' || dep.state === 'ERROR' ? 'bg-danger-subtle text-danger-text' : 'bg-neutral-subtle text-muted'}">{dep.state.toLowerCase().replace('_', ' ')}</span>
											{#if dep.url}<a href={dep.url} target="_blank" rel="noopener noreferrer" class="text-link hover:underline">{dep.environment}</a>{:else}<span>{dep.environment}</span>{/if}
											<span class="ml-auto text-muted">#{dep.pr}, {timeAgo(dep.createdAt)}</span>
										</li>
									{/each}
								</ul>
							{/if}
							{#if canEdit && !devQ.isPending}
								{#if branchOpen}
									<form class="flex flex-col gap-1.5" onsubmit={(e) => (e.preventDefault(), createBranch())}>
										<label class="field-label" for={`branch-${it.id}`}>Branch name (from the default branch)</label>
										<input id={`branch-${it.id}`} class="input h-7 font-mono text-xs" bind:value={branchDraft} pattern="[\w.\/\-]+" maxlength="200" />
										<span class="flex gap-1.5">
											<button class="btn btn-primary h-7" type="submit" disabled={branchBusy || !branchDraft.trim()}>{branchBusy ? 'Creating…' : 'Create branch'}</button>
											<button class="btn btn-subtle h-7" type="button" onclick={() => (branchOpen = false)}>Cancel</button>
										</span>
									</form>
								{:else}
									<button class="btn btn-subtle h-7 self-start" onclick={startBranch}><GitBranch size={14} /> Create branch</button>
								{/if}
							{/if}
						</div>
					{/if}
				</aside>
				{#if d}
					<p class="text-xs text-muted">Created {fmtDate(d.createdAt)}<br />Updated {timeAgo(d.updatedAt)}</p>
				{/if}
			</div>
		</div>
	</div>
	</AttachmentDropzone>

	<Modal bind:open={flagOpen} title={`Add a flag to ${it.key}`} width="max-w-lg">
		<p class="mb-2 text-sm text-muted">Flagged items stand out on the board and backlog. Add a comment to say why (optional).</p>
		<MarkdownEditor bind:value={flagNote} {members} rows={3} label="Flag comment" placeholder="Why is this flagged?" onsubmit={confirmFlag} />
		{#snippet footer()}
			<button class="btn btn-primary" onclick={confirmFlag}>Add flag</button>
			<button class="btn btn-subtle" onclick={() => (flagOpen = false)}>Cancel</button>
		{/snippet}
	</Modal>

	<SplitDialog bind:open={splitOpen} {sid} {space} item={{ ...it, body: d?.body ?? '' }} ondone={afterSplit} />
	<ArchivedDialog bind:open={archivedOpen} {sid} />
	{#if canEdit}
		<CloneDialog bind:open={cloneOpen} {sid} item={it} detail={d} {all} comments={commentsQ.data?.items ?? []} attachments={attList} sprintName={space.sprints.find((s) => s.id === it!.sprintId)?.title ?? null} ondone={afterClone} />
		<MoveSpaceDialog bind:open={moveSpaceOpen} {sid} {space} item={it} ondone={() => (mode === 'page' ? goto(`/s/${ctx.key}/backlog`) : onclose?.())} />
		<DeleteItemDialog bind:open={deleteOpen} itemKey={it.key} children={d?.children.length ?? 0} ondelete={deleteIt} onarchive={archiveIt} />
	{/if}
	<ShareDialog bind:open={shareOpen} {sid} {iid} itemKey={it.key} {members} {me} />
	<Modal bind:open={parentPickOpen} title={`Make ${it.key} a sub-task`} width="max-w-lg">
		<p class="mb-2 text-sm text-muted">Pick the parent item.</p>
		<ItemSearch items={all} exclude={[it.id]} onselect={makeSubtaskOf} placeholder="Search for the parent by key or title" />
	</Modal>

	<Modal bind:open={moveOpen} title={`Move ${it.key}`} width="max-w-lg">
		{#if moveTargets.length}
			<p class="mb-2 text-sm">GitHub transfers the issue to the repository you pick. It gets a new number there; comments, labels that exist in the target and assignees with access come along.</p>
			<label class="block">
				<span class="field-label">Move to repository</span>
				<select class="input" bind:value={moveTo}>
					{#each moveTargets as r (r.id)}<option value={r.id}>{r.fullName}</option>{/each}
				</select>
			</label>
		{:else}
			<p class="text-sm">This space has one repository. Link another repository in Space settings to move items between them.</p>
		{/if}
		{#snippet footer()}
			<button class="btn btn-primary" onclick={confirmMove} disabled={!moveTo || moving}>{moving ? 'Moving…' : 'Move'}</button>
			<button class="btn btn-subtle" onclick={() => (moveOpen = false)}>Cancel</button>
		{/snippet}
	</Modal>
{/if}
