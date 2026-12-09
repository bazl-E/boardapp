<!-- S13: work item, full page. [n] is `123` or `web-123` in multi-repo spaces (see shared/keys.ts) -->
<script lang="ts">
	import { page } from '$app/state';
</script>

<h1 class="text-xl">{page.params.key}-{page.params.n}</h1>
