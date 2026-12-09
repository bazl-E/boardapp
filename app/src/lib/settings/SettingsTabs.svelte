<!-- The space settings navigation now lives in routes/s/[key]/settings/+layout.svelte (a left menu, a tab strip on
     phones). Pages still render this component, so it stays as an empty placeholder until they drop it. -->
<script lang="ts">
	let { spaceKey }: { spaceKey: string } = $props();
	void spaceKey;
</script>
