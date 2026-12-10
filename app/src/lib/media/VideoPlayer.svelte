<!--
	Video with our own controls: play/pause, seek slider with the buffered range and a hover time tooltip,
	time, volume and mute (remembered per browser), speed, picture in picture, fullscreen. Controls hide
	after 2 s without movement while playing. Keyboard actions come from the MediaViewer through `act()`.

	<VideoPlayer bind:this={player} src={url} name={name} />
-->
<script lang="ts">
	import { Maximize, Minimize, Pause, PictureInPicture2, Play, Volume2, VolumeX } from '@lucide/svelte';
	import { formatTime, SPEEDS, type MediaAction } from './media';

	let { src, name }: { src: string; name: string } = $props();

	const VOL_KEY = 'boardapp.media.volume';
	function loadVolume(): { volume: number; muted: boolean } {
		try {
			const v = JSON.parse(localStorage.getItem(VOL_KEY) ?? 'null');
			if (v && typeof v.volume === 'number') return { volume: Math.min(1, Math.max(0, v.volume)), muted: !!v.muted };
		} catch {
			/* storage blocked or bad value */
		}
		return { volume: 1, muted: false };
	}
	const saved = loadVolume();

	let video = $state<HTMLVideoElement>();
	let wrap = $state<HTMLDivElement>();
	let playing = $state(false);
	let current = $state(0);
	let duration = $state(0);
	let buffered = $state(0);
	let volume = $state(saved.volume);
	let muted = $state(saved.muted);
	let speed = $state(1);
	let fullscreen = $state(false);
	let showControls = $state(true);
	let hover = $state<{ x: number; t: number } | null>(null);
	let hideTimer: ReturnType<typeof setTimeout> | undefined;

	function persist() {
		try {
			localStorage.setItem(VOL_KEY, JSON.stringify({ volume, muted }));
		} catch {
			/* storage blocked */
		}
	}

	$effect(() => {
		if (!video) return;
		video.volume = volume;
		video.muted = muted;
	});
	$effect(() => {
		if (video) video.playbackRate = speed;
	});

	function poke() {
		showControls = true;
		clearTimeout(hideTimer);
		if (playing) hideTimer = setTimeout(() => (showControls = false), 2000);
	}
	$effect(() => {
		void playing;
		poke();
		return () => clearTimeout(hideTimer);
	});

	export function togglePlay() {
		if (!video) return;
		if (video.paused) void video.play().catch(() => undefined);
		else video.pause();
	}
	function seekTo(t: number) {
		if (!video) return;
		const d = Number.isFinite(video.duration) ? video.duration : duration;
		video.currentTime = Math.max(0, Math.min(d || 0, t));
		current = video.currentTime;
	}
	export function toggleMute() {
		muted = !muted;
		if (!muted && volume === 0) volume = 0.5;
		persist();
	}
	function setVolume(v: number) {
		volume = Math.min(1, Math.max(0, v));
		muted = volume === 0;
		persist();
	}
	export async function toggleFullscreen() {
		try {
			if (document.fullscreenElement) await document.exitFullscreen();
			else await wrap?.requestFullscreen();
		} catch {
			/* not allowed */
		}
	}
	async function togglePip() {
		try {
			if (document.pictureInPictureElement) await document.exitPictureInPicture();
			else await video?.requestPictureInPicture();
		} catch {
			/* not supported */
		}
	}
	const pipSupported = typeof document !== 'undefined' && 'pictureInPictureEnabled' in document && document.pictureInPictureEnabled;

	/** Keyboard actions from the viewer. Returns true when handled. */
	export function act(a: MediaAction): boolean {
		poke();
		if (a.type === 'togglePlay') togglePlay();
		else if (a.type === 'seek') seekTo((video?.currentTime ?? 0) + a.by);
		else if (a.type === 'mute') toggleMute();
		else if (a.type === 'volume') setVolume(volume + a.by);
		else if (a.type === 'fullscreen') void toggleFullscreen();
		else return false;
		return true;
	}

	function onProgress() {
		if (!video || !video.buffered.length) return;
		const t = video.currentTime;
		let end = 0;
		for (let i = 0; i < video.buffered.length; i++) {
			if (video.buffered.start(i) <= t + 0.5) end = Math.max(end, video.buffered.end(i));
		}
		buffered = end;
	}

	function onTrackMove(e: PointerEvent) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
		hover = { x: f * r.width, t: f * duration };
	}

	/** Volume slider and speed menu keep plain arrow keys; Shift + arrows and other keys reach the viewer. */
	function ownArrows(e: KeyboardEvent) {
		if (e.key.startsWith('Arrow') && !e.shiftKey) e.stopPropagation();
	}

	const pct = (v: number) => (duration > 0 ? `${(v / duration) * 100}%` : '0%');
</script>

<svelte:document onfullscreenchange={() => (fullscreen = !!document.fullscreenElement)} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	bind:this={wrap}
	class="video-wrap relative flex max-h-full max-w-full items-center justify-center"
	class:hide-cursor={!showControls}
	onpointermove={poke}
	data-testid="media-video"
>
	<!-- svelte-ignore a11y_media_has_caption, a11y_click_events_have_key_events -->
	<video
		bind:this={video}
		{src}
		class="max-h-[calc(100vh-11rem)] max-w-full"
		preload="metadata"
		playsinline
		aria-label={name}
		onclick={(e) => {
			if ((e as unknown as PointerEvent).pointerType === 'touch') return void (showControls = !showControls);
			togglePlay();
		}}
		onplay={() => (playing = true)}
		onpause={() => (playing = false)}
		onended={() => (playing = false)}
		ontimeupdate={() => {
			current = video?.currentTime ?? 0;
			onProgress();
		}}
		onprogress={onProgress}
		onloadedmetadata={() => (duration = Number.isFinite(video?.duration) ? video!.duration : 0)}
		ondurationchange={() => (duration = Number.isFinite(video?.duration) ? video!.duration : 0)}
		onvolumechange={() => {
			if (!video) return;
			volume = video.volume;
			muted = video.muted;
		}}
	></video>

	<div class="controls absolute inset-x-0 bottom-0 flex flex-col gap-1 px-3 pt-6 pb-2 text-white" class:hidden-controls={!showControls} data-testid="video-controls">
		<div class="track relative h-4" onpointermove={onTrackMove} onpointerleave={() => (hover = null)}>
			<div class="pointer-events-none absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/25">
				<div class="absolute inset-y-0 left-0 rounded-full bg-white/40" style:width={pct(buffered)} data-testid="video-buffered"></div>
				<div class="absolute inset-y-0 left-0 rounded-full bg-white" style:width={pct(current)}></div>
			</div>
			<input
				type="range"
				class="seek absolute inset-0 w-full cursor-pointer opacity-0"
				min="0"
				max={duration || 0}
				step="0.01"
				value={current}
				aria-label="Seek"
				aria-valuetext="{formatTime(current)} of {formatTime(duration)}"
				oninput={(e) => seekTo(Number((e.currentTarget as HTMLInputElement).value))}
				onkeydown={(e) => e.key.startsWith('Arrow') && e.preventDefault()}
			/>
			{#if hover}
				<span class="pointer-events-none absolute -top-7 -translate-x-1/2 rounded-sm bg-black/80 px-1.5 py-0.5 text-xs tabular-nums" style:left="{hover.x}px" data-testid="video-hover-time">{formatTime(hover.t)}</span>
			{/if}
		</div>
		<div class="flex items-center gap-2">
			<button type="button" class="icon-btn text-white hover:bg-white/10" aria-label={playing ? 'Pause' : 'Play'} onclick={togglePlay}>
				{#if playing}<Pause size={18} aria-hidden="true" />{:else}<Play size={18} aria-hidden="true" />{/if}
			</button>
			<span class="text-xs tabular-nums" data-testid="video-time">{formatTime(current)} / {formatTime(duration)}</span>
			<span class="flex-1"></span>
			<button type="button" class="icon-btn text-white hover:bg-white/10" aria-label={muted ? 'Unmute' : 'Mute'} aria-pressed={muted} onclick={toggleMute}>
				{#if muted || volume === 0}<VolumeX size={18} aria-hidden="true" />{:else}<Volume2 size={18} aria-hidden="true" />{/if}
			</button>
			<input
				type="range"
				class="volume w-20 accent-white"
				min="0"
				max="1"
				step="0.05"
				value={muted ? 0 : volume}
				aria-label="Volume"
				oninput={(e) => setVolume(Number((e.currentTarget as HTMLInputElement).value))}
				onkeydown={ownArrows}
			/>
			<label class="flex items-center gap-1 text-xs">
				<span class="sr-only">Playback speed</span>
				<select class="select-on-media rounded-sm bg-black/60 py-0.5 pl-1 text-xs text-white" aria-label="Playback speed" bind:value={speed} onkeydown={ownArrows} onchange={(e) => (e.currentTarget as HTMLSelectElement).blur()}>
					{#each SPEEDS as s (s)}<option value={s}>{s}x</option>{/each}
				</select>
			</label>
			{#if pipSupported}
				<button type="button" class="icon-btn text-white hover:bg-white/10" aria-label="Picture in picture" onclick={togglePip}><PictureInPicture2 size={18} aria-hidden="true" /></button>
			{/if}
			<button type="button" class="icon-btn text-white hover:bg-white/10" aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} onclick={toggleFullscreen}>
				{#if fullscreen}<Minimize size={18} aria-hidden="true" />{:else}<Maximize size={18} aria-hidden="true" />{/if}
			</button>
		</div>
	</div>
</div>

<style>
	.controls {
		background: linear-gradient(to top, rgb(0 0 0 / 0.7), transparent);
		transition: opacity 200ms ease;
	}
	.hidden-controls {
		opacity: 0;
		pointer-events: none;
	}
	.hide-cursor {
		cursor: none;
	}
	.video-wrap:fullscreen video {
		max-height: 100vh;
	}
	@media (prefers-reduced-motion: reduce) {
		.controls {
			transition: none;
		}
	}
</style>
