<!-- Connected apps: AI assistants connected to the board app over MCP (site/help/mcp.html). -->
<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { qk } from '#lib/queries.js';
	import { api } from '#lib/api.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { loadConnectedApps, revokeConnectedApp, setApprovals } from './data';

	const qc = useQueryClient();
	const key = ['connectedApps'] as const;
	const apps = createQuery(() => ({ queryKey: key, queryFn: loadConnectedApps }));
	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));

	let confirming: string | null = $state(null);
	let busy: string | null = $state(null);

	const spaceName = (id: string) => spaces.data?.spaces.find((s) => s.id === id)?.name ?? id;
	const when = (t: string | null) => (t ? new Date(t).toLocaleString() : 'Never');
	const SCOPE_TEXT: Record<string, string> = { read: 'Read', write: 'Write', admin: 'Admin' };

	async function approveIn(id: string, name: string, mode: 'browser' | 'chat') {
		busy = id;
		try {
			await setApprovals(id, mode);
			toast(mode === 'browser' ? `You approve what ${name} deletes on a boardapp page.` : `You approve what ${name} deletes in the chat.`);
		} catch (e) {
			toastError(e, 'Could not change the setting');
		} finally {
			await qc.invalidateQueries({ queryKey: key });
			busy = null;
		}
	}

	async function revoke(id: string, name: string) {
		busy = id;
		try {
			await revokeConnectedApp(id);
			await qc.invalidateQueries({ queryKey: key });
			toast(`${name} is disconnected. Its next request will be refused.`);
		} catch (e) {
			toastError(e, 'Could not revoke the connection');
		} finally {
			busy = null;
			confirming = null;
		}
	}
</script>

<svelte:head><title>Connected apps · boardapp</title></svelte:head>

<main class="mx-auto w-full max-w-3xl overflow-auto p-6 max-sm:p-4">
	<h1 class="mb-1 text-xl">Connected apps</h1>
	<p class="mb-6 text-muted">
		AI assistants you connected to the board app (over MCP). Each one has its own GitHub access, limited to the permissions and spaces you chose.
		Revoking stops it at once.
	</p>

	{#if apps.isPending}
		<div class="flex flex-col gap-2">{#each [1, 2, 3] as i (i)}<div class="skeleton h-16"></div>{/each}</div>
	{:else if apps.isError}
		<div class="rounded-md border border-line p-6 text-center">
			<p class="mb-3">We could not load your connected apps. {apps.error.message}</p>
			<button class="btn btn-secondary" onclick={() => apps.refetch()}>Try again</button>
		</div>
	{:else}
		{@const active = apps.data.grants.filter((g) => !g.revokedAt)}
		{@const revoked = apps.data.grants.filter((g) => g.revokedAt)}
		<section class="mb-8" aria-labelledby="apps-h">
			<h2 id="apps-h" class="mb-2 text-md">Connections</h2>
			{#if !active.length}
				<div class="rounded-md border border-line p-6 text-muted">
					No apps are connected. To connect one, add <code class="font-mono text-sm">/mcp</code> on this site as a remote MCP server in your assistant (see the MCP guide).
				</div>
			{:else}
				<ul class="divide-y divide-line rounded-md border border-line" data-testid="grants">
					{#each active as g (g.id)}
						<li class="flex flex-wrap items-start justify-between gap-4 px-4 py-3">
							<div class="min-w-0">
								<div class="font-semibold">{g.clientName}</div>
								<div class="text-sm break-all text-muted">Returns to {g.redirectUri}</div>
								<div class="mt-1 flex flex-wrap gap-1">
									{#each g.scopes as s (s)}
										<span class="rounded-xs px-1.5 text-xs {s === 'admin' ? 'bg-danger-subtle text-danger-text' : 'bg-accent-subtle text-link'}">{SCOPE_TEXT[s] ?? s}</span>
									{/each}
								</div>
								<div class="mt-1 text-sm text-muted">
									Spaces: {g.spaces ? g.spaces.map(spaceName).join(', ') : 'every space you can open'}
								</div>
								<div class="text-sm text-muted">Connected {when(g.createdAt)} · Last used {when(g.lastUsedAt)}</div>
								{#if g.scopes.some((s) => s !== 'read')}
									<label class="mt-2 flex flex-wrap items-center gap-2 text-sm">
										Approve deletions
										<select
											class="input w-auto"
											disabled={busy === g.id}
											value={g.approvals}
											onchange={(e) => approveIn(g.id, g.clientName, e.currentTarget.value === 'chat' ? 'chat' : 'browser')}
										>
											<option value="browser">On a boardapp page</option>
											<option value="chat">In the chat</option>
										</select>
									</label>
									<p class="mt-1 text-xs text-muted">
										{g.approvals === 'browser'
											? 'You get a link for each deletion or removal. The app cannot approve for you.'
											: 'The app goes ahead when it says you agreed. boardapp cannot check that it asked you.'}
									</p>
								{/if}
							</div>
							{#if confirming === g.id}
								<div class="flex items-center gap-2">
									<span class="text-sm">Disconnect {g.clientName}?</span>
									<button class="btn btn-secondary" onclick={() => (confirming = null)}>Cancel</button>
									<button class="btn btn-danger" disabled={busy === g.id} onclick={() => revoke(g.id, g.clientName)}>{busy === g.id ? 'Revoking…' : 'Revoke'}</button>
								</div>
							{:else}
								<button class="btn btn-secondary" onclick={() => (confirming = g.id)}>Revoke</button>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if revoked.length}
				<details class="mt-3 text-sm text-muted">
					<summary class="cursor-pointer">Revoked ({revoked.length})</summary>
					<ul class="mt-2 flex flex-col gap-1">
						{#each revoked as g (g.id)}<li>{g.clientName}, revoked {when(g.revokedAt)}</li>{/each}
					</ul>
				</details>
			{/if}
		</section>

		<section aria-labelledby="audit-h">
			<h2 id="audit-h" class="mb-2 text-md">Recent activity</h2>
			{#if !apps.data.audit.length}
				<p class="text-muted">Nothing yet.</p>
			{:else}
				<div class="overflow-x-auto rounded-md border border-line">
					<table class="w-full text-sm" data-testid="audit">
						<thead class="text-left text-muted">
							<tr><th class="px-3 py-2 font-semibold">When</th><th class="px-3 py-2 font-semibold">App</th><th class="px-3 py-2 font-semibold">Action</th><th class="px-3 py-2 font-semibold">Details</th><th class="px-3 py-2 font-semibold">Result</th></tr>
						</thead>
						<tbody class="divide-y divide-line">
							{#each apps.data.audit as a, i (i)}
								<tr>
									<td class="px-3 py-2 whitespace-nowrap">{when(a.at)}</td>
									<td class="px-3 py-2">{a.clientName}</td>
									<td class="px-3 py-2 font-mono text-xs">{a.tool}</td>
									<td class="px-3 py-2 font-mono text-xs break-all text-muted">{a.summary}</td>
									<td class="px-3 py-2 {a.result === 'ok' ? '' : a.result === 'preview' ? 'text-muted' : 'text-danger-text'}">{a.result === 'ok' ? 'Done' : a.result === 'preview' ? 'Asked first (no change)' : a.result}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<p class="mt-2 text-xs text-muted">Activity is kept for 90 days.</p>
			{/if}
		</section>
	{/if}
</main>
