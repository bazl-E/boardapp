<script lang="ts">
	import { onMount } from 'svelte';
	import { describeError, SANDBOX, STEPS, type SmokeState, type Step } from './steps';

	type Status = 'idle' | 'running' | 'pass' | 'fail';
	interface Row {
		status: Status;
		ms: number | null;
		calls: string[];
		notes: string[];
		error: string | null;
	}

	// Shown only in a Vite dev build or when the API runs with DEV_MODE (health reports `dev: true`).
	let allowed = $state<boolean | null>(import.meta.env.DEV ? true : null);
	onMount(async () => {
		if (allowed) return;
		try {
			const h = (await (await fetch('/api/health', { credentials: 'include' })).json()) as { dev?: boolean };
			allowed = h.dev === true;
		} catch {
			allowed = false;
		}
	});

	const fresh = (): Row => ({ status: 'idle', ms: null, calls: [], notes: [], error: null });
	let rows = $state<Row[]>(STEPS.map(fresh));
	let s = $state<SmokeState>({ template: 'scrum', items: {} });
	let busy = $state(false);
	let stopOnFail = $state(true);

	const passed = $derived(rows.filter((r) => r.status === 'pass').length);
	const failed = $derived(rows.filter((r) => r.status === 'fail').length);

	async function runStep(i: number): Promise<boolean> {
		const step: Step = STEPS[i]!;
		rows[i] = { ...fresh(), status: 'running' };
		const row: Row = rows[i]!; // the $state proxy, so the mutations below update the table
		const t0 = performance.now();
		try {
			await step.run({ s, call: (r) => row.calls.push(r), note: (m) => row.notes.push(m) });
			row.status = 'pass';
		} catch (e) {
			row.status = 'fail';
			row.error = describeError(e);
		}
		row.ms = Math.round(performance.now() - t0);
		return row.status === 'pass';
	}

	async function runOne(i: number) {
		if (busy) return;
		busy = true;
		try {
			await runStep(i);
		} finally {
			busy = false;
		}
	}

	async function runAll() {
		if (busy) return;
		busy = true;
		try {
			for (let i = 0; i < STEPS.length; i++) {
				if (STEPS[i]!.manual) continue;
				const ok = await runStep(i);
				if (!ok && stopOnFail) break;
			}
		} finally {
			busy = false;
		}
	}

	function reset() {
		if (busy) return;
		s = { template: s.template, items: {} };
		rows = STEPS.map(fresh);
	}

	const badge: Record<Status, string> = {
		idle: 'text-muted',
		running: 'text-warning-text',
		pass: 'text-success-text',
		fail: 'text-danger-text'
	};
	const label: Record<Status, string> = { idle: 'not run', running: 'running', pass: 'pass', fail: 'fail' };
</script>

<svelte:head><title>Smoke test (dev)</title></svelte:head>

<main class="mx-auto w-full max-w-6xl overflow-auto p-6 max-sm:p-4">
	{#if allowed === null}
		<p class="text-sm">Checking whether dev tools are enabled...</p>
	{:else if !allowed}
		<h1 class="mb-2 text-xl">Not available</h1>
		<p class="text-sm">This page only exists in development builds or when the API runs with DEV_MODE.</p>
	{:else}
		<h1 class="mb-1 text-xl">Real GitHub smoke test</h1>
		<p class="mb-4 max-w-3xl text-sm">
			Runs the real API routes from this browser with your session, against <strong>{SANDBOX}</strong>. It creates a
			GitHub Project, a label, five issues, a comment and a sprint. Cleanup closes the issues as not planned and leaves the
			Project in place. Steps build on each other: run them in order.
		</p>

		<div class="mb-4 flex flex-wrap items-center gap-3">
			<button class="btn btn-primary" disabled={busy} onclick={runAll}>Run all</button>
			<button class="btn btn-secondary" disabled={busy} onclick={reset}>Reset</button>
			<fieldset class="flex items-center gap-3 text-sm" disabled={busy || !!s.sid}>
				<legend class="sr-only">Board type</legend>
				<label class="flex items-center gap-1"><input type="radio" bind:group={s.template} value="scrum" /> Scrum</label>
				<label class="flex items-center gap-1"><input type="radio" bind:group={s.template} value="kanban" /> Kanban</label>
			</fieldset>
			<label class="flex items-center gap-1 text-sm"><input type="checkbox" bind:checked={stopOnFail} /> Stop at the first failure</label>
			<span class="text-sm" aria-live="polite">{passed} passed, {failed} failed of {STEPS.length}</span>
		</div>

		{#if s.sid || s.projectUrl}
			<p class="mb-4 text-sm">
				Space id <code>{s.sid}</code>
				{#if s.projectUrl}, Project <a class="text-link underline" href={s.projectUrl} target="_blank" rel="noreferrer">{s.projectUrl}</a>{/if}
			</p>
		{/if}

		<div class="overflow-x-auto">
			<table class="w-full border-collapse text-left text-sm">
				<thead>
					<tr class="border-b border-line">
						<th class="py-2 pr-3">#</th>
						<th class="py-2 pr-3">Step</th>
						<th class="py-2 pr-3">Route</th>
						<th class="py-2 pr-3">Result</th>
						<th class="py-2 pr-3">Time</th>
						<th class="py-2"></th>
					</tr>
				</thead>
				<tbody>
					{#each STEPS as step, i (step.n)}
						{@const row = rows[i]!}
						<tr class="border-b border-line align-top">
							<td class="py-2 pr-3">{step.n}</td>
							<td class="py-2 pr-3">
								<div>{step.title}</div>
								{#each row.notes as n, j (j)}<pre class="mt-1 text-xs whitespace-pre-wrap">{n}</pre>{/each}
								{#if row.error}<pre class="mt-1 max-h-64 overflow-auto rounded-sm bg-danger-subtle p-2 text-xs whitespace-pre-wrap text-danger-text">{row.error}</pre>{/if}
							</td>
							<td class="py-2 pr-3">
								<code class="text-xs">{step.route}</code>
								{#if row.calls.length}<div class="mt-1 text-xs">{row.calls.length} call(s)</div>{/if}
							</td>
							<td class="py-2 pr-3 font-medium {badge[row.status]}">{label[row.status]}</td>
							<td class="py-2 pr-3 tabular-nums">{row.ms === null ? '' : `${(row.ms / 1000).toFixed(1)} s`}</td>
							<td class="py-2">
								<button class="btn btn-sm {step.manual ? 'btn-danger' : 'btn-secondary'}" disabled={busy} onclick={() => runOne(i)}>
									{step.manual ? 'Clean up' : 'Run'}
								</button>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</main>
