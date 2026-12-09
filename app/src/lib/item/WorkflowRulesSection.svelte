<!-- "Rules" section of the Workflow settings page: per transition, fields the transition screen asks for, assign on
     move, and who may move. Saves `workflow.rules` on its own (the rest of the workflow is kept as stored). -->
<script lang="ts">
	import type { SpaceConfig, SpaceDetail } from '@boardapp/shared';
	import { REPO_ROLES, RULE_FIELDS, type RepoRole, type RuleField, type TransitionRule } from '@boardapp/shared/workflow';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { Plus, Trash2 } from '@lucide/svelte';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { blankRule, cleanRules, parseLogins } from './workflowRules';

	let { space, admin, typeNames = [] }: { space: SpaceDetail; admin: boolean; typeNames?: string[] } = $props();

	const qc = useQueryClient();
	const sid = $derived(space.id);
	const members = createQuery(() => ({ queryKey: qk.members(sid), queryFn: () => api('GET /spaces/:sid/members', { params: { sid }, query: {} }), staleTime: 300_000 }));

	let rules = $state<TransitionRule[]>([]);
	let usersText = $state<Record<string, string>>({});
	let dirty = $state(false);
	let saving = $state(false);
	let loadedFrom: SpaceConfig['workflow'] | null = null;
	function load() {
		rules = JSON.parse(JSON.stringify(space.config.workflow.rules ?? []));
		usersText = Object.fromEntries(rules.map((r) => [r.id, (r.allow?.users ?? []).join(', ')]));
		dirty = false;
		loadedFrom = space.config.workflow;
	}
	$effect(() => {
		if (space.config.workflow !== loadedFrom && !dirty) load();
	});
	const touch = () => (dirty = true);

	function add() {
		const r = blankRule(space.statuses[0]?.id ?? '');
		rules = [...rules, r];
		usersText[r.id] = '';
		touch();
	}
	function remove(id: string) {
		rules = rules.filter((r) => r.id !== id);
		touch();
	}
	function toggleRequire(r: TransitionRule, f: RuleField) {
		const cur = new Set(r.require ?? []);
		if (cur.has(f)) cur.delete(f);
		else cur.add(f);
		r.require = RULE_FIELDS.map((x) => x.id).filter((x) => cur.has(x));
		touch();
	}
	function setLimit(r: TransitionRule, on: boolean) {
		r.allow = on ? { roles: [...REPO_ROLES], users: [] } : null;
		usersText[r.id] = '';
		touch();
	}
	function toggleRole(r: TransitionRule, role: RepoRole) {
		if (!r.allow) return;
		r.allow.roles = r.allow.roles.includes(role) ? r.allow.roles.filter((x) => x !== role) : REPO_ROLES.filter((x) => x === role || r.allow!.roles.includes(x));
		touch();
	}
	function setAssign(r: TransitionRule, v: string) {
		r.assign = v === 'mover' || v === 'reporter' ? { kind: v } : v === 'user' ? { kind: 'user', login: members.data?.users[0]?.login ?? '' } : null;
		touch();
	}

	async function save() {
		saving = true;
		try {
			const next = cleanRules(rules.map((r) => (r.allow ? { ...r, allow: { ...r.allow, users: parseLogins(usersText[r.id] ?? '') } } : r)));
			const workflow: SpaceConfig['workflow'] = { ...space.config.workflow, rules: next };
			if (!next.length) delete workflow.rules;
			await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: space.config.rev, patch: { workflow } } });
			dirty = false;
			await qc.invalidateQueries({ queryKey: qk.space(sid) });
			toast('Transition rules saved', 'success');
		} catch (e) {
			toastError(e, 'Could not save the rules');
		} finally {
			saving = false;
		}
	}
	const statusName = (id: string) => (id === '*' ? 'Any status' : (space.statuses.find((s) => s.id === id)?.name ?? id));
</script>

<section class="mt-8 max-w-4xl" aria-labelledby="wf-rules-h">
	<div class="mb-1 flex flex-wrap items-center gap-2">
		<h2 id="wf-rules-h" class="text-md">Rules</h2>
		<span class="flex-1"></span>
		{#if admin}
			{#if dirty}<span class="text-sm text-muted">Unsaved rules</span><button class="btn btn-subtle btn-sm" onclick={load}>Discard</button>{/if}
			<button class="btn btn-primary btn-sm" disabled={!dirty || saving} onclick={save}>{saving ? 'Saving…' : 'Save rules'}</button>
		{/if}
	</div>
	<p class="mb-3 text-sm text-muted">
		For a move between two statuses: ask for fields first (a transition screen), assign someone when it moves, or limit who can make the move by
		GitHub repository role or by name. The board, the item view, bulk changes and connected AI apps all follow these rules.
	</p>

	{#each rules as r, i (r.id)}
		<fieldset class="mb-3 rounded-md border border-line p-3" disabled={!admin} aria-label={`Rule ${i + 1}: ${statusName(r.from)} to ${statusName(r.to)}`}>
			<div class="mb-2 flex flex-wrap items-center gap-2 text-sm">
				<label class="flex items-center gap-1">From
					<select class="input h-7 w-auto text-sm" aria-label={`Rule ${i + 1} from`} bind:value={r.from} onchange={touch}>
						<option value="*">Any status</option>
						{#each space.statuses as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
					</select>
				</label>
				<label class="flex items-center gap-1">to
					<select class="input h-7 w-auto text-sm" aria-label={`Rule ${i + 1} to`} bind:value={r.to} onchange={touch}>
						{#each space.statuses as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
					</select>
				</label>
				<label class="flex items-center gap-1">for
					<select class="input h-7 w-auto text-sm" aria-label={`Rule ${i + 1} work type`} value={r.types?.[0] ?? ''} onchange={(e) => { const v = e.currentTarget.value; r.types = v ? [v] : undefined; touch(); }}>
						<option value="">every work type</option>
						{#each typeNames as n (n)}<option value={n}>{n}</option>{/each}
					</select>
				</label>
				<span class="flex-1"></span>
				{#if admin}<button class="icon-btn size-7" aria-label={`Remove rule ${i + 1}`} onclick={() => remove(r.id)}><Trash2 size={14} /></button>{/if}
			</div>
			<div class="grid gap-3 text-sm sm:grid-cols-3">
				<div role="group" aria-label={`Rule ${i + 1} required fields`}>
					<p class="field-label">Ask for</p>
					{#each RULE_FIELDS as f (f.id)}
						<label class="flex items-center gap-2"><input type="checkbox" checked={r.require?.includes(f.id) ?? false} onchange={() => toggleRequire(r, f.id)} /> {f.label}</label>
					{/each}
					{#if r.require?.includes('resolution')}<p class="text-xs text-muted">Resolution is asked only when the target is a done status.</p>{/if}
				</div>
				<div>
					<label class="field-label" for={`rule-assign-${r.id}`}>Assign on move</label>
					<select id={`rule-assign-${r.id}`} class="input h-7 text-sm" value={r.assign?.kind ?? ''} onchange={(e) => setAssign(r, e.currentTarget.value)}>
						<option value="">Nobody (no change)</option>
						<option value="mover">The person who moves it</option>
						<option value="reporter">The reporter</option>
						<option value="user">A named person</option>
					</select>
					{#if r.assign?.kind === 'user'}
						<select class="input mt-1 h-7 text-sm" aria-label={`Rule ${i + 1} assign to`} value={r.assign.login ?? ''} onchange={(e) => { r.assign = { kind: 'user', login: e.currentTarget.value }; touch(); }}>
							{#each members.data?.users ?? [] as m (m.login)}<option value={m.login}>{m.name ?? m.login}</option>{/each}
						</select>
					{/if}
				</div>
				<div>
					<label class="flex items-center gap-2"><input type="checkbox" checked={!!r.allow} onchange={(e) => setLimit(r, e.currentTarget.checked)} /> Limit who can move</label>
					{#if r.allow}
						<div class="mt-1 flex flex-wrap gap-3" role="group" aria-label={`Rule ${i + 1} roles`}>
							{#each REPO_ROLES as role (role)}
								<label class="flex items-center gap-1"><input type="checkbox" checked={r.allow.roles.includes(role)} onchange={() => toggleRole(r, role)} /> {role}</label>
							{/each}
						</div>
						<input class="input mt-1 h-7 text-sm" aria-label={`Rule ${i + 1} people`} placeholder="Also these people (logins, comma separated)" bind:value={usersText[r.id]} oninput={touch} />
					{/if}
				</div>
			</div>
		</fieldset>
	{:else}
		<p class="mb-3 text-sm text-muted">No rules yet. Every move the workflow allows needs nothing extra.</p>
	{/each}
	{#if admin}<button class="btn btn-secondary btn-sm" onclick={add} disabled={!space.statuses.length}><Plus size={14} /> Add a rule</button>{/if}
</section>
