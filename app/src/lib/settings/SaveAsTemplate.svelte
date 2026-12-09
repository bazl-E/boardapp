<!-- Space settings > Details: save this space's setup (statuses, workflow, board, fields, priorities) as a
     personal template that the create space flow offers. Automation is never part of a template. -->
<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import { Trash2 } from '@lucide/svelte';

	let { sid, spaceName }: { sid: string; spaceName: string } = $props();
	const qc = useQueryClient();
	const templates = createQuery(() => ({ queryKey: ['space-templates'], queryFn: () => api('GET /me/space-templates') }));
	const mine = $derived((templates.data?.templates ?? []).filter((t) => !t.builtIn));

	let name = $state('');
	let description = $state('');
	let busy = $state(false);

	async function saveTemplate(e: SubmitEvent) {
		e.preventDefault();
		const n = name.trim() || `${spaceName} setup`;
		busy = true;
		try {
			await api('POST /me/space-templates', { body: { sid, name: n, description: description.trim() || null } });
			toast(`Saved the template "${n}"`);
			name = '';
			description = '';
			await qc.invalidateQueries({ queryKey: ['space-templates'] });
		} catch (err) {
			toastError(err);
		} finally {
			busy = false;
		}
	}

	async function remove(id: string, n: string) {
		if (!(await confirmDialog({ title: `Delete the template "${n}"?`, message: 'Spaces made from it keep their setup.', confirmLabel: 'Delete', tone: 'danger' }))) return;
		try {
			await api('DELETE /me/space-templates/:id', { params: { id } });
			await qc.invalidateQueries({ queryKey: ['space-templates'] });
		} catch (err) {
			toastError(err);
		}
	}
</script>

<section class="mb-8 max-w-xl" aria-labelledby="sd-template">
	<h2 id="sd-template" class="mb-1 text-base font-semibold">Template</h2>
	<p class="mb-3 text-sm text-muted">Save this space's statuses, workflow, board, fields and priorities to reuse when you create a space. Automation and work items are not included.</p>
	<form class="flex flex-col gap-2" onsubmit={saveTemplate}>
		<label>
			<span class="field-label">Template name</span>
			<input class="input" bind:value={name} maxlength="80" placeholder={`${spaceName} setup`} />
		</label>
		<label>
			<span class="field-label">About this template (optional)</span>
			<input class="input" bind:value={description} maxlength="300" />
		</label>
		<div><button class="btn btn-default" disabled={busy}>Save as template</button></div>
	</form>
	{#if mine.length}
		<h3 class="mt-4 mb-1 text-sm font-semibold">Your templates</h3>
		<ul class="rounded-sm border border-line" aria-label="Your templates">
			{#each mine as t (t.id)}
				<li class="flex items-center gap-2 border-b border-line px-3 py-2 last:border-0">
					<span class="min-w-0 flex-1 truncate">{t.name}</span>
					<button class="icon-btn size-7" aria-label={`Delete template ${t.name}`} onclick={() => remove(t.id, t.name)}><Trash2 size={14} /></button>
				</li>
			{/each}
		</ul>
	{/if}
</section>
