<!-- The messages of a ticket, for the team and for the customer. Text is shown as written: no markdown, no links. -->
<script lang="ts">
	let { messages }: { messages: { who: string; own: boolean; text: string; at: string }[] } = $props();
	const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
</script>

<ol class="flex flex-col gap-3" aria-label="Messages">
	{#each messages as m, i (i)}
		<li class="max-w-[85%] rounded-md border border-line px-3 py-2 {m.own ? 'self-end bg-accent-subtle' : 'self-start bg-raised'}">
			<p class="mb-1 text-xs text-muted"><span class="font-semibold">{m.who}</span> · <time datetime={m.at}>{when(m.at)}</time></p>
			<p class="text-sm break-words whitespace-pre-wrap">{m.text}</p>
		</li>
	{/each}
</ol>
