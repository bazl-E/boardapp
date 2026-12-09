import { filesFromTransfer } from './pasteFiles';

/**
 * Drop-files-anywhere logic, shared by AttachmentDropzone.svelte and the `dropzone` action.
 * dragenter/dragleave fire for every child element, so a depth counter decides when the highlight goes away.
 */

/** True when a drag carries files (not text or a card being dragged on the board). */
export function dragHasFiles(dt: Pick<DataTransfer, 'types'> | null | undefined): boolean {
	if (!dt?.types) return false;
	return Array.from(dt.types as ArrayLike<string>).includes('Files');
}

export class DragTracker {
	private depth = 0;
	active = false;
	constructor(private onChange: (active: boolean) => void = () => {}) {}

	private set(v: boolean) {
		if (v !== this.active) {
			this.active = v;
			this.onChange(v);
		}
	}
	enter(dt: Pick<DataTransfer, 'types'> | null | undefined): boolean {
		if (!dragHasFiles(dt)) return false;
		this.depth += 1;
		this.set(true);
		return true;
	}
	leave(dt: Pick<DataTransfer, 'types'> | null | undefined): void {
		if (!dragHasFiles(dt)) return;
		this.depth = Math.max(0, this.depth - 1);
		if (this.depth === 0) this.set(false);
	}
	reset(): void {
		this.depth = 0;
		this.set(false);
	}
}

export interface DropzoneParams {
	onfiles: (files: File[]) => void;
	disabled?: boolean;
	/** Accept several files per drop (default true); otherwise only the first. */
	multiple?: boolean;
	/** Called when the highlight should show or hide. */
	onactive?: (active: boolean) => void;
	/** Class added to the element while files hover over it (default `drop-active`). */
	activeClass?: string;
}

/** Picks the files of a drop (first one only when multiple is false). */
export function droppedFiles(dt: Pick<DataTransfer, 'items' | 'files'> | null | undefined, multiple = true): File[] {
	const files = filesFromTransfer(dt);
	return multiple ? files : files.slice(0, 1);
}

/**
 * Svelte action: `<div use:dropzone={{ onfiles: (f) => list.upload(f) }}>`. Highlights the element (class and
 * `data-drop-active`) while files are dragged over it.
 */
export function dropzone(node: HTMLElement, params: DropzoneParams) {
	let p = params;
	const cls = () => p.activeClass ?? 'drop-active';
	const tracker = new DragTracker((on) => {
		node.classList.toggle(cls(), on);
		if (on) node.setAttribute('data-drop-active', '');
		else node.removeAttribute('data-drop-active');
		p.onactive?.(on);
	});
	const enter = (e: DragEvent) => {
		if (p.disabled) return;
		if (tracker.enter(e.dataTransfer)) e.preventDefault();
	};
	const over = (e: DragEvent) => {
		if (p.disabled || !dragHasFiles(e.dataTransfer)) return;
		e.preventDefault(); // allows the drop
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
	};
	const leave = (e: DragEvent) => tracker.leave(e.dataTransfer);
	const drop = (e: DragEvent) => {
		if (p.disabled || !dragHasFiles(e.dataTransfer)) return tracker.reset();
		e.preventDefault();
		tracker.reset();
		const files = droppedFiles(e.dataTransfer, p.multiple !== false);
		if (files.length) p.onfiles(files);
	};
	node.addEventListener('dragenter', enter);
	node.addEventListener('dragover', over);
	node.addEventListener('dragleave', leave);
	node.addEventListener('drop', drop);
	return {
		update(next: DropzoneParams) {
			p = next;
			if (p.disabled) tracker.reset();
		},
		destroy() {
			node.removeEventListener('dragenter', enter);
			node.removeEventListener('dragover', over);
			node.removeEventListener('dragleave', leave);
			node.removeEventListener('drop', drop);
		}
	};
}
