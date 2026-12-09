<!-- Votes (+1 reactions on the issue) and the watcher list, next to the Watch button. People with write access
     can add or remove other watchers (members who have signed in to the app). -->
<script lang="ts">
	import type { User } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { ThumbsUp, Users, X } from '@lucide/svelte';
	import { api } from '#lib/api.js';
	import { toastError } from '#lib/toast.svelte.js';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import { ui } from '#lib/ui.svelte.js';

	let { sid, iid, canEdit, watching, members }: { sid: string; iid: string; canEdit: boolean; watching: boolean | undefined; members: User[] } = $props();
	const qc = useQueryClient();
	const key = $derived(['social', iid]);
	const q = createQuery(() => ({ queryKey: key, queryFn: () => api('GET /items/:iid/social', { params: { iid }, query: { sid } }) }));
	// The Watch button changes the viewer's own watch: read the list again.
	let lastWatching: boolean | undefined;
	$effect(() => {
		const w = watching;
		if (lastWatching !== undefined && w !== lastWatching) qc.invalidateQueries({ queryKey: key });
		lastWatching = w;
	});
	let adding = $state('');
	// Other people only: the viewer's own watch is the Watch button.
	const others = $derived(members.filter((m) => m.login !== ui.me?.user.login && !q.data?.watchers.some((w) => w.login === m.login)));

	async function vote() {
		if (!q.data) return;
		const on = !q.data.voted;
		qc.setQueryData(key, { ...q.data, voted: on, votes: q.data.votes + (on ? 1 : -1) });
		try {
			await api(on ? 'PUT /items/:iid/vote' : 'DELETE /items/:iid/vote', { params: { iid } });
		} catch (e) {
			toastError(e, 'Could not vote');
		}
		qc.invalidateQueries({ queryKey: key });
	}
	async function setWatcher(login: string, on: boolean) {
		try {
			await api(on ? 'PUT /items/:iid/watchers' : 'DELETE /items/:iid/watchers', { params: { iid }, body: { sid, login } });
		} catch (e) {
			toastError(e, on ? 'Could not add the watcher' : 'Could not remove the watcher');
		}
		adding = '';
		qc.invalidateQueries({ queryKey: key });
		qc.invalidateQueries({ queryKey: ['item', iid] });
	}
</script>

{#if q.data}
	<button class="btn btn-subtle btn-sm" aria-pressed={q.data.voted} aria-label={`Vote, ${q.data.votes} vote${q.data.votes === 1 ? '' : 's'}`} title={q.data.voted ? 'Remove your vote' : 'Vote for this item'} onclick={vote}>
		<ThumbsUp size={14} /> {q.data.votes}
	</button>
	<Menu label={`Watchers: ${q.data.watchers.length}`} triggerClass="btn btn-subtle btn-sm flex items-center gap-1" align="right">
		{#snippet trigger()}<Users size={14} /> {q.data!.watchers.length}{/snippet}
		{#snippet children()}
			<div class="flex w-64 flex-col gap-2 p-2" role="group" aria-label="Watchers">
				<p class="text-xs font-semibold text-muted uppercase">Watching this item</p>
				{#if !q.data!.watchers.length}<p class="text-sm text-muted">Nobody yet.</p>{/if}
				<ul class="flex flex-col gap-1">
					{#each q.data!.watchers as w (w.login)}
						<li class="flex items-center gap-2 text-sm">
							<Avatar user={w} size={20} /><span class="min-w-0 flex-1 truncate">{w.name ?? w.login}</span>
							{#if canEdit}<button class="icon-btn size-6" aria-label={`Stop ${w.login} watching`} onclick={() => setWatcher(w.login, false)}><X size={12} /></button>{/if}
						</li>
					{/each}
				</ul>
				{#if canEdit && others.length}
					<label class="flex flex-col gap-1 text-sm">
						<span class="field-label">Add a watcher</span>
						<select class="input h-7 text-sm" bind:value={adding} onchange={(e) => e.currentTarget.value && setWatcher(e.currentTarget.value, true)}>
							<option value="">Pick a person</option>
							{#each others as m (m.login)}<option value={m.login}>{m.name ?? m.login}</option>{/each}
						</select>
					</label>
				{/if}
			</div>
		{/snippet}
	</Menu>
{/if}
