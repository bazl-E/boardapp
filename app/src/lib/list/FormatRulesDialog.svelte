<!--
	Format rules for the list (gap row 115): colour rows or cells when an item matches. The rules belong to the
	list view, so they are saved with Save (this browser) or Save for everyone (admins, the space's shared view).
-->
<script lang="ts">
	import type { CustomField, FormatRule } from '@boardapp/shared';
	import Modal from '#lib/ui/Modal.svelte';
	import { columnLabel, type ColumnId } from './columns';
	import { colorClass, describeRule, isDateField, RULE_COLORS, RULE_FIELDS, RULE_OPS, ruleValid, type RuleColor, type RuleOp } from './formatRules';
	import { ArrowDown, ArrowUp, Trash2 } from '@lucide/svelte';

	let { open = $bindable(false), rules, fields = [], onchange }: { open?: boolean; rules: FormatRule[]; fields?: CustomField[]; onchange: (rules: FormatRule[]) => void } = $props();

	let field = $state<string>('priority');
	let op = $state<RuleOp>('is');
	let value = $state('');
	let color = $state<RuleColor>('red');
	let target = $state<'row' | 'cell'>('row');
	const ops = $derived(RULE_OPS.filter((o) => isDateField(field) || !['before', 'after', 'overdue'].includes(o.id)));
	const needsValue = $derived(RULE_OPS.find((o) => o.id === op)?.needsValue ?? true);
	const valid = $derived(ruleValid({ field, op, value }));
	$effect(() => {
		if (!ops.some((o) => o.id === op)) op = 'is';
	});

	function add() {
		if (!valid || rules.length >= 20) return;
		const rule: FormatRule = { id: `r${Date.now().toString(36)}`, field, op, color, target, ...(needsValue ? { value: value.trim() } : {}) };
		onchange([...rules, rule]);
		value = '';
	}
	function move(i: number, d: -1 | 1) {
		const j = i + d;
		if (j < 0 || j >= rules.length) return;
		const next = [...rules];
		[next[i], next[j]] = [next[j]!, next[i]!];
		onchange(next);
	}
</script>

<Modal bind:open title="Format rules" width="max-w-xl">
	<div class="flex flex-col gap-4">
		<p class="text-sm text-muted">Colour a row or a cell when a work item matches. The first matching rule wins. Rules are part of the list view: save the view to keep them.</p>
		{#if rules.length}
			<ol class="flex flex-col gap-1" aria-label="Rules">
				{#each rules as r, i (r.id)}
					<li class="flex items-center gap-2 rounded-sm border border-line px-2 py-1 text-sm">
						<span class="size-4 shrink-0 rounded-xs border border-line {colorClass(r.color)}" aria-hidden="true"></span>
						<span class="min-w-0 flex-1 truncate">{describeRule(r, fields)}</span>
						<button type="button" class="icon-btn size-7" aria-label={`Move rule ${i + 1} up`} disabled={i === 0} onclick={() => move(i, -1)}><ArrowUp size={14} /></button>
						<button type="button" class="icon-btn size-7" aria-label={`Move rule ${i + 1} down`} disabled={i === rules.length - 1} onclick={() => move(i, 1)}><ArrowDown size={14} /></button>
						<button type="button" class="icon-btn size-7" aria-label={`Remove rule ${i + 1}`} onclick={() => onchange(rules.filter((x) => x.id !== r.id))}><Trash2 size={14} /></button>
					</li>
				{/each}
			</ol>
		{:else}
			<p class="text-sm">No rules yet.</p>
		{/if}
		<form
			class="grid grid-cols-2 gap-2 rounded-sm bg-sunken p-2 max-sm:grid-cols-1"
			aria-label="New rule"
			onsubmit={(e) => {
				e.preventDefault();
				add();
			}}
		>
			<label class="flex flex-col gap-1 text-sm">Field
				<select class="input" bind:value={field}>
					{#each RULE_FIELDS as f (f)}<option value={f}>{columnLabel(f as ColumnId, fields)}</option>{/each}
					{#each fields.filter((f) => f.name.toLowerCase() !== 'start date') as f (f.id)}<option value={`cf:${f.id}`}>{f.name}</option>{/each}
				</select>
			</label>
			<label class="flex flex-col gap-1 text-sm">Condition
				<select class="input" bind:value={op}>
					{#each ops as o (o.id)}<option value={o.id}>{o.label}</option>{/each}
				</select>
			</label>
			{#if needsValue}
				<label class="flex flex-col gap-1 text-sm">Value
					<input class="input" type={op === 'before' || op === 'after' ? 'date' : op === 'gt' || op === 'lt' ? 'number' : 'text'} bind:value maxlength="100" />
				</label>
			{/if}
			<label class="flex flex-col gap-1 text-sm">Colour
				<select class="input" bind:value={color}>
					{#each RULE_COLORS as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
				</select>
			</label>
			<fieldset class="flex items-center gap-3 text-sm">
				<legend class="sr-only">Colour what</legend>
				<label class="flex items-center gap-1"><input type="radio" name="rule-target" value="row" checked={target === 'row'} onchange={() => (target = 'row')} />Whole row</label>
				<label class="flex items-center gap-1"><input type="radio" name="rule-target" value="cell" checked={target === 'cell'} onchange={() => (target = 'cell')} />Only that cell</label>
			</fieldset>
			<div class="flex items-end justify-end">
				<button class="btn btn-secondary" disabled={!valid || rules.length >= 20}>Add rule</button>
			</div>
		</form>
	</div>
	{#snippet footer()}
		<button class="btn btn-primary" onclick={() => (open = false)}>Done</button>
	{/snippet}
</Modal>
