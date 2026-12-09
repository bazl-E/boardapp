<!-- Dev mail catcher: messages the `log` mail provider kept. The API answers only with DEV_MODE (404 otherwise). -->
<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api, ApiRequestError } from '#lib/api.js';
	import { toastError } from '#lib/toast.svelte.js';

	const qc = useQueryClient();
	const q = createQuery(() => ({ queryKey: ['devMail'], queryFn: () => api('GET /dev/mail'), refetchInterval: 5000 }));
	let openId = $state<string | null>(null);
	let view = $state<'text' | 'html'>('text');

	async function clear() {
		try {
			await api('DELETE /dev/mail');
			qc.invalidateQueries({ queryKey: ['devMail'] });
		} catch (e) {
			toastError(e, 'Could not clear the mail');
		}
	}

	/** Links in the text body become clickable (same origin only). */
	function parts(text: string): { t: string; href?: string }[] {
		const out: { t: string; href?: string }[] = [];
		let last = 0;
		for (const m of text.matchAll(/(https?:\/\/[^\s]+|\/email\/[^\s]+)/g)) {
			out.push({ t: text.slice(last, m.index) });
			let href = m[0];
			try {
				const u = new URL(href, location.origin);
				href = u.pathname + u.search;
			} catch {
				/* keep */
			}
			out.push({ t: m[0], href });
			last = m.index! + m[0].length;
		}
		out.push({ t: text.slice(last) });
		return out;
	}
</script>

<svelte:head><title>Dev mail · boardapp</title></svelte:head>

<main class="mx-auto w-full max-w-4xl overflow-auto p-6 max-sm:p-4">
	<header class="settings-head">
		<h1>Dev mail</h1>
		<button class="btn btn-secondary ml-auto" onclick={clear} disabled={!q.data?.messages.length}>Clear</button>
		<p class="settings-desc">Emails the development mail provider kept instead of sending. Only available on a development server.</p>
	</header>
	{#if q.isPending}
		<div class="skeleton h-24"></div>
	{:else if q.isError}
		<p class="text-muted" data-testid="dev-mail-off">
			{q.error instanceof ApiRequestError && q.error.status === 404 ? 'The mail catcher only runs on a development server.' : q.error.message}
		</p>
	{:else if !q.data.messages.length}
		<p class="text-muted">No mail yet.</p>
	{:else}
		<ul class="divide-y divide-line rounded-md border border-line" data-testid="dev-mail">
			{#each q.data.messages as m (m.id)}
				<li>
					<button class="flex w-full flex-wrap items-baseline gap-x-3 px-4 py-2 text-left hover:bg-hover" aria-expanded={openId === m.id} onclick={() => (openId = openId === m.id ? null : m.id)}>
						<span class="font-semibold">{m.subject}</span>
						<span class="text-sm text-muted">to {m.to} · {m.kind} · {new Date(m.createdAt).toLocaleString()}</span>
					</button>
					{#if openId === m.id}
						<div class="border-t border-line px-4 py-3">
							<div class="mb-2 flex gap-2" role="group" aria-label="Format">
								<button class="btn btn-sm {view === 'text' ? 'btn-primary' : 'btn-secondary'}" onclick={() => (view = 'text')}>Text</button>
								<button class="btn btn-sm {view === 'html' ? 'btn-primary' : 'btn-secondary'}" onclick={() => (view = 'html')}>HTML source</button>
							</div>
							{#if view === 'text'}
								<pre class="font-sans text-sm break-words whitespace-pre-wrap">{#each parts(m.text ?? '') as p, i (i)}{#if p.href}<a class="text-link" href={p.href}>{p.t}</a>{:else}{p.t}{/if}{/each}</pre>
							{:else}
								<pre class="overflow-auto text-xs whitespace-pre-wrap">{m.html}</pre>
							{/if}
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</main>
