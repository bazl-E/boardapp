<!-- Space settings > Automation: the rules builder. "When <event> if <query> then <actions>", with a dry run that
     shows what a rule would change right now. Runs and skips appear in the automation log above. -->
<script lang="ts">
	import {
		ASSIGN_SPECIAL,
		MAX_RULES,
		RULE_EVENTS,
		RULE_FIELDS,
		ruleProblems,
		type AutomationEventKind,
		type AutomationRule,
		type DryRunResult,
		type RuleAction,
		type RuleField
	} from '@boardapp/shared/automationRules';
	import type { SpaceDetail } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import Modal from '#lib/ui/Modal.svelte';
	import { Plus, Trash2, Zap } from '@lucide/svelte';

	let { space, admin }: { space: SpaceDetail; admin: boolean } = $props();
	const sid = $derived(space.id);
	const qc = useQueryClient();
	const key = $derived(['automation-rules', sid]);
	const q = createQuery(() => ({ queryKey: key, queryFn: () => api('GET /spaces/:sid/automation-rules', { params: { sid } }) }));
	const rules = $derived(q.data?.rules ?? []);

	const ACTION_KINDS = { transition: 'Move to a status', set_field: 'Set a field', assign: 'Assign', add_label: 'Add a label', comment: 'Add a comment' } as const;
	const statusName = (id: string | null | undefined) => space.statuses.find((s) => s.id === id)?.name ?? 'a missing status';

	function describeTrigger(r: AutomationRule): string {
		if (r.trigger.event === 'status_changed' && r.trigger.toStatus) return `Status changes to ${statusName(r.trigger.toStatus)}`;
		if (r.trigger.event === 'field_changed' && r.trigger.field) return `${RULE_FIELDS[r.trigger.field]} changes`;
		return RULE_EVENTS[r.trigger.event];
	}
	function describeAction(a: RuleAction): string {
		if (a.kind === 'transition') return `move to ${statusName(a.statusId)}`;
		if (a.kind === 'set_field') return `set ${RULE_FIELDS[a.field]}`;
		if (a.kind === 'assign') return a.to in ASSIGN_SPECIAL ? ASSIGN_SPECIAL[a.to as keyof typeof ASSIGN_SPECIAL].toLowerCase() : `assign ${a.to.replace(/^@/, '')}`;
		if (a.kind === 'add_label') return `add the label ${a.label}`;
		return 'add a comment';
	}

	let saving = $state(false);
	async function saveAll(next: AutomationRule[], done: string) {
		saving = true;
		try {
			const res = await api('PUT /spaces/:sid/automation-rules', { params: { sid }, body: { rules: next } });
			qc.setQueryData(key, res);
			toast(done, 'success');
			return true;
		} catch (e) {
			toastError(e, 'Could not save the automation rules');
			return false;
		} finally {
			saving = false;
		}
	}
	const toggle = (r: AutomationRule) => saveAll(rules.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x)), `${r.name} turned ${r.enabled ? 'off' : 'on'}`);
	async function remove(r: AutomationRule) {
		if (!(await confirmDialog({ title: `Delete the rule "${r.name}"?`, message: 'Changes it already made stay.', confirmLabel: 'Delete', tone: 'danger' }))) return;
		await saveAll(rules.filter((x) => x.id !== r.id), `${r.name} deleted`);
	}

	/* ---------- editor ---------- */
	let draft = $state<AutomationRule | null>(null);
	let isNew = $state(false);
	let dry = $state<DryRunResult | null>(null);
	let dryBusy = $state(false);
	const problems = $derived(draft ? [...(draft.name.trim() ? [] : ['Give the rule a name.']), ...ruleProblems(draft, space)] : []);

	function startNew() {
		draft = { id: `r_${Date.now().toString(36)}`, name: '', enabled: true, trigger: { event: 'created' }, condition: '', actions: [{ kind: 'comment', body: '' }], triggersOthers: false };
		isNew = true;
		dry = null;
	}
	function startEdit(r: AutomationRule) {
		draft = structuredClone($state.snapshot(r)) as AutomationRule;
		isNew = false;
		dry = null;
	}
	function setEvent(ev: AutomationEventKind) {
		if (!draft) return;
		draft.trigger = ev === 'status_changed' ? { event: ev, toStatus: null } : ev === 'field_changed' ? { event: ev, field: 'priority' } : { event: ev };
		dry = null;
	}
	function blankAction(kind: RuleAction['kind']): RuleAction {
		if (kind === 'transition') return { kind, statusId: space.statuses[0]?.id ?? '' };
		if (kind === 'set_field') return { kind, field: 'priority', value: space.priorities[0]?.id ?? null };
		if (kind === 'assign') return { kind, to: '@actor' };
		if (kind === 'add_label') return { kind, label: '' };
		return { kind, body: '' };
	}
	function setActionKind(i: number, kind: RuleAction['kind']) {
		if (!draft) return;
		draft.actions[i] = blankAction(kind);
		dry = null;
	}
	function setField(i: number, field: RuleField) {
		if (!draft) return;
		draft.actions[i] = { kind: 'set_field', field, value: field === 'priority' ? (space.priorities[0]?.id ?? null) : field === 'sprint' ? (space.sprints.find((s) => s.state !== 'closed')?.id ?? null) : null };
	}
	function fieldValue(a: RuleAction & { kind: 'set_field' }, raw: string) {
		a.value = raw === '' ? null : a.field === 'points' ? Number(raw) : raw;
	}
	/** Empty text actions are invalid; the schema needs at least one character. */
	const emptyText = $derived(!!draft?.actions.some((a) => (a.kind === 'comment' && !a.body.trim()) || (a.kind === 'add_label' && !a.label.trim()) || (a.kind === 'assign' && !a.to.trim())));
	const canSave = $derived(!!draft && !problems.length && !emptyText && draft.actions.length > 0);

	async function runDry() {
		if (!draft || !canSave) return;
		dryBusy = true;
		try {
			dry = await api('POST /spaces/:sid/automation-rules/dry-run', { params: { sid }, body: { rule: $state.snapshot(draft) as AutomationRule } });
		} catch (e) {
			toastError(e, 'Could not run the dry run');
		} finally {
			dryBusy = false;
		}
	}
	async function saveDraft() {
		if (!draft || !canSave) return;
		const r = { ...($state.snapshot(draft) as AutomationRule), name: draft.name.trim() };
		const next = isNew ? [...rules, r] : rules.map((x) => (x.id === r.id ? r : x));
		if (await saveAll(next, `Rule ${r.name} saved`)) draft = null;
	}
</script>

<section class="mt-8 max-w-3xl" aria-labelledby="au-rules">
	<div class="mb-1 flex items-center gap-2">
		<h2 id="au-rules" class="flex-1 text-base font-semibold">Rules</h2>
		{#if admin}<button class="btn btn-secondary" disabled={rules.length >= MAX_RULES} onclick={startNew}><Plus size={14} /> New rule</button>{/if}
	</div>
	<p class="mb-3 text-sm text-muted">
		When something happens to a work item, and it matches a query, make changes. Rules for app events run as the person who made the change, with their access. Pull request rules run only as the person named under "Automation
		from GitHub events". A rule's own changes start other rules only when you allow it, and a rule never runs twice in a row on the same change.
	</p>
	{#if q.isPending}
		<div class="skeleton h-10"></div>
	{:else if q.isError}
		<p class="text-sm text-danger-text">Could not load the rules. <button class="underline" onclick={() => q.refetch()}>Try again</button></p>
	{:else if !rules.length}
		<p class="rounded-md border border-dashed border-line p-4 text-sm text-muted">No rules yet.</p>
	{:else}
		<ul class="divide-y divide-line rounded-md border border-line" aria-label="Automation rules">
			{#each rules as r (r.id)}
				<li class="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
					<input type="checkbox" checked={r.enabled} disabled={!admin || saving} aria-label={`Rule ${r.name} on`} onchange={() => toggle(r)} />
					<Zap size={14} class={r.enabled ? 'text-link' : 'text-disabled'} />
					<div class="min-w-0 flex-1">
						<p class="font-semibold">{r.name}</p>
						<p class="text-muted">
							When {describeTrigger(r).toLowerCase()}{r.condition.trim() ? `, if ${r.condition.trim()}` : ''}: {r.actions.map(describeAction).join(', ')}{r.triggersOthers ? ' (can start other rules)' : ''}
						</p>
					</div>
					{#if admin}
						<button class="btn btn-subtle btn-sm" aria-label={`Edit rule ${r.name}`} onclick={() => startEdit(r)}>Edit</button>
						<button class="icon-btn size-7" aria-label={`Delete rule ${r.name}`} disabled={saving} onclick={() => remove(r)}><Trash2 size={14} /></button>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>

{#if draft}
	<Modal open={true} title={isNew ? 'New rule' : `Edit ${draft.name || 'rule'}`} width="max-w-2xl" onclose={() => (draft = null)}>
		<div class="flex flex-col gap-4">
			<label class="block"><span class="field-label">Name</span><input class="input" bind:value={draft.name} maxlength="80" placeholder="Triage new bugs" /></label>

			<fieldset class="flex flex-wrap items-end gap-2">
				<legend class="field-label">When</legend>
				<select class="input w-auto" aria-label="When" value={draft.trigger.event} onchange={(e) => setEvent((e.currentTarget as HTMLSelectElement).value as AutomationEventKind)}>
					{#each Object.entries(RULE_EVENTS) as [v, label] (v)}<option value={v}>{label}</option>{/each}
				</select>
				{#if draft.trigger.event === 'status_changed'}
					<select class="input w-auto" aria-label="To status" bind:value={draft.trigger.toStatus}>
						<option value={null}>Any status</option>
						{#each space.statuses as s (s.id)}<option value={s.id}>to {s.name}</option>{/each}
					</select>
				{:else if draft.trigger.event === 'field_changed'}
					<select class="input w-auto" aria-label="Which field" bind:value={draft.trigger.field}>
						{#each Object.entries(RULE_FIELDS) as [v, label] (v)}<option value={v}>{label}</option>{/each}
					</select>
				{/if}
			</fieldset>
			{#if draft.trigger.event === 'pr_opened' || draft.trigger.event === 'pr_merged'}
				<p class="-mt-2 text-sm text-muted">Runs only while someone runs automation from GitHub events (above), as that person.</p>
			{/if}

			<label class="block">
				<span class="field-label">If the work item matches (query, optional)</span>
				<input class="input font-mono" bind:value={draft.condition} maxlength="500" placeholder="type = Bug AND priority IS EMPTY" oninput={() => (dry = null)} />
			</label>

			<fieldset class="flex flex-col gap-2">
				<legend class="field-label">Then</legend>
				{#each draft.actions as a, i (i)}
					<div class="flex flex-wrap items-center gap-2 rounded-sm border border-line p-2">
						<select class="input w-auto" aria-label={`Action ${i + 1}`} value={a.kind} onchange={(e) => setActionKind(i, (e.currentTarget as HTMLSelectElement).value as RuleAction['kind'])}>
							{#each Object.entries(ACTION_KINDS) as [v, label] (v)}<option value={v}>{label}</option>{/each}
						</select>
						{#if a.kind === 'transition'}
							<select class="input w-auto" aria-label={`Action ${i + 1} status`} bind:value={a.statusId}>
								{#each space.statuses as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
							</select>
						{:else if a.kind === 'set_field'}
							<select class="input w-auto" aria-label={`Action ${i + 1} field`} value={a.field} onchange={(e) => setField(i, (e.currentTarget as HTMLSelectElement).value as RuleField)}>
								{#each Object.entries(RULE_FIELDS) as [v, label] (v)}<option value={v}>{label}</option>{/each}
							</select>
							{#if a.field === 'priority'}
								<select class="input w-auto" aria-label={`Action ${i + 1} value`} value={a.value ?? ''} onchange={(e) => fieldValue(a, (e.currentTarget as HTMLSelectElement).value)}>
									<option value="">Nothing</option>
									{#each space.priorities as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
								</select>
							{:else if a.field === 'sprint'}
								<select class="input w-auto" aria-label={`Action ${i + 1} value`} value={a.value ?? ''} onchange={(e) => fieldValue(a, (e.currentTarget as HTMLSelectElement).value)}>
									<option value="">No sprint</option>
									{#each space.sprints.filter((s) => s.state !== 'closed') as s (s.id)}<option value={s.id}>{s.title}</option>{/each}
								</select>
							{:else if a.field === 'points'}
								<input class="input w-24" type="number" min="0" step="0.5" aria-label={`Action ${i + 1} value`} value={a.value ?? ''} oninput={(e) => fieldValue(a, (e.currentTarget as HTMLInputElement).value)} />
							{:else}
								<input class="input w-auto" type="date" aria-label={`Action ${i + 1} value`} value={a.value ?? ''} oninput={(e) => fieldValue(a, (e.currentTarget as HTMLInputElement).value)} />
							{/if}
						{:else if a.kind === 'assign'}
							<input class="input w-48" list="rule-assign" aria-label={`Action ${i + 1} person`} bind:value={a.to} maxlength="40" />
						{:else if a.kind === 'add_label'}
							<input class="input w-48" aria-label={`Action ${i + 1} label`} bind:value={a.label} maxlength="50" />
						{:else}
							<textarea class="input min-h-16 flex-1 basis-64" aria-label={`Action ${i + 1} comment`} bind:value={a.body} maxlength="2000"></textarea>
						{/if}
						{#if draft.actions.length > 1}
							<button class="icon-btn ml-auto size-7" aria-label={`Remove action ${i + 1}`} onclick={() => draft!.actions.splice(i, 1)}><Trash2 size={14} /></button>
						{/if}
					</div>
				{/each}
				<datalist id="rule-assign">
					{#each Object.entries(ASSIGN_SPECIAL) as [v, label] (v)}<option value={v}>{label}</option>{/each}
				</datalist>
				{#if draft.actions.length < 5}
					<div><button class="btn btn-subtle btn-sm" onclick={() => draft!.actions.push(blankAction('comment'))}><Plus size={14} /> Add action</button></div>
				{/if}
			</fieldset>

			<label class="flex items-start gap-2 text-sm"><input type="checkbox" bind:checked={draft.triggersOthers} /> <span>Let this rule's changes start other rules</span></label>

			{#if problems.length}
				<ul class="list-disc pl-5 text-sm text-danger-text" aria-label="Problems with this rule">
					{#each problems as p (p)}<li>{p}</li>{/each}
				</ul>
			{/if}

			{#if dry}
				<section class="rounded-sm bg-sunken p-3 text-sm" aria-label="Dry run result" role="status">
					<p class="mb-1 font-semibold">Dry run: {dry.matches.length} of {dry.checked} work items would change</p>
					{#if dry.matches.length}
						<ul class="flex flex-col gap-0.5">
							{#each dry.matches as m (m.key)}<li><span class="font-mono">{m.key}</span> {m.title}: {m.actions.join(', ')}</li>{/each}
						</ul>
					{:else}
						<p class="text-muted">Nothing matches right now, or the items already look like this.</p>
					{/if}
					<p class="mt-1 text-xs text-muted">Nothing was changed. The trigger is taken as given.</p>
				</section>
			{/if}
		</div>
		{#snippet footer()}
			<button class="btn btn-subtle" onclick={() => (draft = null)}>Cancel</button>
			<button class="btn btn-secondary" disabled={!canSave || dryBusy} onclick={runDry}>{dryBusy ? 'Checking…' : 'Dry run'}</button>
			<button class="btn btn-primary" disabled={!canSave || saving} onclick={saveDraft}>{saving ? 'Saving…' : 'Save rule'}</button>
		{/snippet}
	</Modal>
{/if}
