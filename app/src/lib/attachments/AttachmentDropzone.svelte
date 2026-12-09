<!--
	Drop files anywhere on the wrapped content: highlights while files hover, accepts several files.
	<AttachmentDropzone onfiles={(files) => list.upload(files)} disabled={!canWrite}> ...content... </AttachmentDropzone>
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Upload } from '@lucide/svelte';
	import { dropzone } from './dropzone';

	let {
		onfiles,
		disabled = false,
		multiple = true,
		label = 'Drop files to attach',
		class: klass = '',
		children
	}: {
		onfiles: (files: File[]) => void;
		disabled?: boolean;
		multiple?: boolean;
		label?: string;
		class?: string;
		children: Snippet;
	} = $props();

	let active = $state(false);
</script>

<div
	class="relative {klass}"
	data-testid="attachment-dropzone"
	use:dropzone={{ onfiles, disabled, multiple, onactive: (on) => (active = on) }}
>
	{@render children()}
	{#if active}
		<div
			class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-md border-2 border-dashed border-drop-border bg-drop-bg"
			aria-hidden="true"
		>
			<span class="flex items-center gap-2 rounded-sm bg-raised px-3 py-1.5 text-base font-medium text-fg shadow-overlay">
				<Upload size={16} aria-hidden="true" />
				{label}
			</span>
		</div>
	{/if}
	<span class="sr-only" aria-live="polite">{active ? label : ''}</span>
</div>
