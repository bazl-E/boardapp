import type { Attachment } from '@boardapp/shared/attachments';
import { indexOfUrl, kindOf, type MediaEntry } from './media';

/**
 * One MediaViewer for the app. Anything can open it:
 *
 *   openMedia(entries, index, openerElement)
 *
 * and a single <MediaViewerHost /> (mounted by AttachmentList) shows it. Focus returns to the opener on close.
 */
export const viewer = $state<{ list: MediaEntry[]; index: number; opener: HTMLElement | null; open: boolean }>({ list: [], index: 0, opener: null, open: false });

export function openMedia(list: MediaEntry[], index: number, opener: HTMLElement | null = null): void {
	if (!list.length) return;
	viewer.list = list;
	viewer.index = Math.max(0, Math.min(index, list.length - 1));
	viewer.opener = opener;
	viewer.open = true;
}

export function closeMedia(): void {
	const opener = viewer.opener;
	viewer.open = false;
	viewer.opener = null;
	if (opener?.isConnected) queueMicrotask(() => opener.focus({ preventScroll: true }));
}

export function fromAttachment(a: Attachment): MediaEntry {
	const kind = a.kind === 'file' ? kindOf(a.type, a.name) : a.kind;
	return { id: a.id, name: a.name, url: a.url, kind: kind === 'image' || kind === 'video' || kind === 'pdf' ? kind : 'file', size: a.size, type: a.type, openUrl: a.url };
}

/** The viewer list for a work item: images and videos (and PDFs) in attachment order. */
export function mediaOf(atts: Attachment[]): MediaEntry[] {
	return atts.map(fromAttachment).filter((e) => e.kind !== 'file');
}

/* Host bookkeeping: only the first mounted host renders, so two attachment lists never show two overlays. */
let hosts = 0;
export function claimHost(): { primary: boolean; release: () => void } {
	hosts++;
	const primary = hosts === 1;
	return { primary, release: () => hosts-- };
}

/**
 * Svelte action for rendered Markdown (descriptions, comments): one delegated click handler; a click on an
 * <img> or <video> opens the viewer at that media with the item's media list.
 *
 *   <div use:mediaClicks={() => attachments}>{@html html}</div>
 */
export function mediaClicks(node: HTMLElement, getAttachments: () => Attachment[]) {
	let get = getAttachments;
	const onClick = (e: MouseEvent) => {
		const t = e.target as HTMLElement | null;
		const el = t?.closest?.('img, video') as HTMLImageElement | HTMLVideoElement | null;
		if (!el || !node.contains(el)) return;
		// Let native video controls work: only a click on the picture (not the control bar) opens the viewer.
		if (el instanceof HTMLVideoElement && el.controls) {
			const r = el.getBoundingClientRect();
			if (e.clientY > r.bottom - 48) return;
		}
		const src = el.currentSrc || el.getAttribute('src') || (el.querySelector('source')?.getAttribute('src') ?? '');
		if (!src) return;
		e.preventDefault();
		e.stopPropagation();
		const list = mediaOf(get());
		let i = indexOfUrl(list, src, location.href);
		if (i < 0) {
			const name = decodeURIComponent(src.split(/[?#]/)[0]!.split('/').pop() || 'media');
			const kind = el instanceof HTMLVideoElement ? 'video' : 'image';
			list.push({ id: `inline-${src}`, name: (el as HTMLImageElement).alt || name, url: src, kind, openUrl: src });
			i = list.length - 1;
		}
		openMedia(list, i, el);
	};
	node.addEventListener('click', onClick, true);
	return {
		update(g: () => Attachment[]) {
			get = g;
		},
		destroy() {
			node.removeEventListener('click', onClick, true);
		}
	};
}
