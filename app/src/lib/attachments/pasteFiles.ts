import type { Attachment } from '@boardapp/shared/attachments';
import { nameForPasted, UploadError, uploadAttachment, type UploadOptions } from './upload';

/**
 * Paste (and drop) files into a Markdown textarea: each file gets an "Uploading..." placeholder at the cursor,
 * replaced by its Markdown (`![name](url)` for images, `[name](url)` otherwise) when the upload finishes, or
 * removed when it fails. Text typed meanwhile is kept: the placeholder is found again in the current value.
 */

/** Files on a clipboard or drop (images pasted from screenshots, files copied in Finder). */
export function filesFromTransfer(dt: Pick<DataTransfer, 'items' | 'files'> | null | undefined): File[] {
	if (!dt) return [];
	const out: File[] = [];
	if (dt.items && dt.items.length) {
		for (const it of Array.from(dt.items)) {
			if (it.kind !== 'file') continue;
			const f = it.getAsFile();
			if (f) out.push(f);
		}
		if (out.length) return out;
	}
	return dt.files ? Array.from(dt.files) : [];
}

let seq = 0;
/** A placeholder unique within the text. */
export function placeholderFor(name: string): string {
	seq += 1;
	return `![Uploading ${name.replace(/[[\]]/g, '')}...](uploading-${Date.now().toString(36)}-${seq})`;
}

/** Inserts text at the selection, adding a line break before or after when the text sits next to other text. */
export function insertAtCursor(value: string, start: number, end: number, text: string): { value: string; cursor: number } {
	const s = Math.max(0, Math.min(start, value.length));
	const e = Math.max(s, Math.min(end, value.length));
	const before = value.slice(0, s);
	const after = value.slice(e);
	const lead = before && !before.endsWith('\n') ? '\n' : '';
	const trail = after && !after.startsWith('\n') ? '\n' : '';
	const ins = lead + text + trail;
	return { value: before + ins + after, cursor: before.length + lead.length + text.length };
}

/** Replaces the placeholder (wherever it is now); removes it and its line break when `replacement` is empty. */
export function replacePlaceholder(value: string, placeholder: string, replacement: string): string {
	const i = value.indexOf(placeholder);
	if (i < 0) return replacement ? value : value; // the user deleted it: leave the text alone
	if (replacement) return value.slice(0, i) + replacement + value.slice(i + placeholder.length);
	let a = i;
	let b = i + placeholder.length;
	if (value[b] === '\n') b++;
	else if (a > 0 && value[a - 1] === '\n') a--;
	return value.slice(0, a) + value.slice(b);
}

export interface EditorAccess {
	getValue(): string;
	setValue(v: string): void;
	getSelection(): [number, number];
	setCursor(pos: number): void;
}

export interface InsertUploadsOptions extends Omit<UploadOptions, 'name' | 'onProgress'> {
	itemId: string;
	/** Injected for tests; defaults to uploadAttachment. */
	upload?: (itemId: string, file: File, opts: UploadOptions) => Promise<Attachment>;
	onUploaded?: (a: Attachment) => void;
	onError?: (file: File, e: UploadError) => void;
}

/** Inserts a placeholder per file at the cursor, uploads them one after another and swaps in the Markdown. */
export async function insertUploads(files: File[], ed: EditorAccess, opts: InsertUploadsOptions): Promise<Attachment[]> {
	if (!files.length) return [];
	const upload = opts.upload ?? uploadAttachment;
	const jobs = files.map((file) => ({ file, name: nameForPasted(file), ph: '' }));
	for (const j of jobs) j.ph = placeholderFor(j.name);
	const [start, end] = ed.getSelection();
	const ins = insertAtCursor(ed.getValue(), start, end, jobs.map((j) => j.ph).join('\n'));
	ed.setValue(ins.value);
	ed.setCursor(ins.cursor);
	const done: Attachment[] = [];
	for (const j of jobs) {
		try {
			const a = await upload(opts.itemId, j.file, { sid: opts.sid, signal: opts.signal, base: opts.base, name: j.name });
			ed.setValue(replacePlaceholder(ed.getValue(), j.ph, a.markdown));
			done.push(a);
			opts.onUploaded?.(a);
		} catch (e) {
			ed.setValue(replacePlaceholder(ed.getValue(), j.ph, ''));
			opts.onError?.(j.file, e instanceof UploadError ? e : new UploadError('network', (e as Error).message));
		}
	}
	return done;
}

/** Editor access for a plain textarea: setting the value fires `input`, so `bind:value` follows. */
export function textareaAccess(ta: HTMLTextAreaElement): EditorAccess {
	return {
		getValue: () => ta.value,
		setValue: (v) => {
			if (ta.value === v) return;
			const keep = document.activeElement === ta ? [ta.selectionStart, ta.selectionEnd] : null;
			ta.value = v;
			if (keep) ta.setSelectionRange(Math.min(keep[0]!, v.length), Math.min(keep[1]!, v.length));
			ta.dispatchEvent(new Event('input', { bubbles: true }));
		},
		getSelection: () => [ta.selectionStart ?? ta.value.length, ta.selectionEnd ?? ta.value.length],
		setCursor: (p) => ta.setSelectionRange(p, p)
	};
}

export interface PasteUploadParams extends Omit<InsertUploadsOptions, 'itemId'> {
	/** Item to attach to; null or empty turns the action off (for example in the create dialog before the item exists). */
	itemId: string | null | undefined;
	/** Also accept files dropped on the textarea (default true). */
	drop?: boolean;
}

/**
 * Svelte action: `<textarea use:pasteUpload={{ itemId, sid, onError }} bind:value />`.
 * Pasting or dropping files uploads them; pasting plain text is untouched.
 */
export function pasteUpload(ta: HTMLTextAreaElement, params: PasteUploadParams) {
	let p = params;
	const run = (files: File[], e: Event) => {
		if (!p.itemId || !files.length) return;
		e.preventDefault();
		void insertUploads(files, textareaAccess(ta), { ...p, itemId: p.itemId });
	};
	const onPaste = (e: ClipboardEvent) => run(filesFromTransfer(e.clipboardData), e);
	const onDrop = (e: DragEvent) => {
		if (p.drop === false) return;
		const files = filesFromTransfer(e.dataTransfer);
		if (files.length) e.stopPropagation(); // the textarea handles it, not an outer dropzone
		run(files, e);
	};
	ta.addEventListener('paste', onPaste);
	ta.addEventListener('drop', onDrop);
	return {
		update(next: PasteUploadParams) {
			p = next;
		},
		destroy() {
			ta.removeEventListener('paste', onPaste);
			ta.removeEventListener('drop', onDrop);
		}
	};
}
