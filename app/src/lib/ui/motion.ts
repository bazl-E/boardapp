/**
 * Motion for folds, panels, rows and toasts (wave 5 motion pass, replica/wave5/motion.md).
 *
 * Rules every helper here follows:
 * - Short: the token durations from styles/tokens.css (fast 120, base 180, slow 260 ms).
 * - Interruptible: they are Svelte `transition:` functions, which reverse from where they are when the state flips
 *   back mid-way (a second click on a fold reverses it smoothly).
 * - Never on page load or initial data load: a fold or a list change only animates right after the person's own
 *   input (a pointer press or a key press in the last INPUT_WINDOW_MS). Restoring saved folds, data arriving and
 *   live updates from other people change the page instantly.
 * - Off with prefers-reduced-motion: duration 0, so the change is instant.
 * - Nothing blocks input: Svelte marks an outroing element inert, and none of these delay the state change itself.
 */
import { cubicOut } from 'svelte/easing';
import type { TransitionConfig } from 'svelte/transition';

/** The duration tokens (styles/tokens.css), in ms, for JS-driven motion. */
export const MOTION_MS = { fast: 120, base: 180, slow: 260 } as const;

/** How long after a pointer or key press a change still counts as the person's own. */
export const INPUT_WINDOW_MS = 600;

let lastInput = Number.NEGATIVE_INFINITY;
let lastKind: 'pointer' | 'key' | null = null;
let listening = false;

function listen(): void {
	if (listening || typeof window === 'undefined') return;
	listening = true;
	const note = (e: Event) => {
		lastInput = performance.now();
		lastKind = e.type === 'keydown' ? 'key' : 'pointer';
	};
	try {
		for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, note, { capture: true, passive: true });
	} catch {
		/* no window events (tests): motion stays off */
	}
}
listen();

/** Marks "the person just did something" (tests, and code paths that change state without a press). */
export function noteInput(at = typeof performance === 'undefined' ? 0 : performance.now(), kind: 'pointer' | 'key' = 'pointer'): void {
	lastInput = at;
	lastKind = kind;
}

/** The last input was a key press (keyboard-driven actions, like j and k between items, stay instant). */
export function lastInputWasKey(): boolean {
	return lastKind === 'key';
}

/** Drops the last input (a new page opened): what settles while its data loads does not animate. */
export function forgetInput(): void {
	lastInput = Number.NEGATIVE_INFINITY;
	lastKind = null;
}

export function reducedMotion(): boolean {
	try {
		return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	} catch {
		return false;
	}
}

/**
 * The duration to use (pure, unit tested): 0 with reduced motion; 0 when `gated` and the last input is older than
 * the window (or there was none); otherwise `ms`.
 */
export function pickDuration(ms: number, o: { reduced: boolean; gated: boolean; sinceInput: number }): number {
	if (o.reduced || ms <= 0) return 0;
	if (o.gated && !(o.sinceInput >= 0 && o.sinceInput <= INPUT_WINDOW_MS)) return 0;
	return ms;
}

/** Duration for this moment: `gated` motion only follows the person's own input. */
export function motionMs(ms: number, gated = true): number {
	const now = typeof performance === 'undefined' ? 0 : performance.now();
	return pickDuration(ms, { reduced: reducedMotion(), gated, sinceInput: now - lastInput });
}

type FoldParams = { duration?: number; axis?: 'y' | 'x' | 'auto'; gated?: boolean };

/**
 * Height fold (axis y): the block grows from 0 and fades in (and the reverse). It animates height, the vertical
 * padding, margin and border, which costs layout, the one accepted case (an accordion); it stays short for that.
 *
 * Width fold (axis x, for side panels and board columns): the element keeps its own width, so nothing inside
 * reflows; a negative right margin pulls the next element in while a clip-path hides what is folded away. The
 * parent's column gap is folded too, so the end state has no extra gap.
 *
 * `auto` picks x when the parent is a flex row (a side panel beside the content) and y otherwise (the same panel
 * stacked on a phone).
 */
export function fold(node: Element, p: FoldParams = {}): TransitionConfig {
	const duration = motionMs(p.duration ?? MOTION_MS.base, p.gated ?? true);
	if (!duration) return { duration: 0 };
	const cs = getComputedStyle(node);
	let axis = p.axis ?? 'y';
	if (axis === 'auto') {
		const parent = node.parentElement ? getComputedStyle(node.parentElement) : null;
		axis = parent && parent.display.includes('flex') && !parent.flexDirection.startsWith('column') ? 'x' : 'y';
	}
	if (axis === 'x') {
		const w = (node as HTMLElement).offsetWidth;
		const mr = parseFloat(cs.marginRight) || 0;
		const gap = node.parentElement ? parseFloat(getComputedStyle(node.parentElement).columnGap) || 0 : 0;
		return {
			duration,
			easing: cubicOut,
			css: (t, u) => `margin-right:${mr - u * (w + gap)}px;clip-path:inset(0 ${u * 100}% 0 0);opacity:${t};`
		};
	}
	const px = (k: string) => parseFloat(cs.getPropertyValue(k)) || 0;
	const h = px('height');
	const [pt, pb, mt, mb, bt, bb] = ['padding-top', 'padding-bottom', 'margin-top', 'margin-bottom', 'border-top-width', 'border-bottom-width'].map(px) as [number, number, number, number, number, number];
	return {
		duration,
		easing: cubicOut,
		css: (t) =>
			`overflow:hidden;opacity:${Math.min(t * 2, 1)};height:${t * h}px;padding-top:${t * pt}px;padding-bottom:${t * pb}px;` +
			`margin-top:${t * mt}px;margin-bottom:${t * mb}px;border-top-width:${t * bt}px;border-bottom-width:${t * bb}px;`
	};
}

/** A quick fade (rows that cannot fold, like table rows; hover-revealed bits). */
export function fadeQuick(_node: Element, p: { duration?: number; gated?: boolean } = {}): TransitionConfig {
	const duration = motionMs(p.duration ?? MOTION_MS.fast, p.gated ?? true);
	return duration ? { duration, easing: cubicOut, css: (t) => `opacity:${t}` } : { duration: 0 };
}

/**
 * Rise from (or sink back to) the bottom edge with a fade: toasts and the bulk bar. Not gated (a toast after a
 * save is the system answering), only off with reduced motion. `y` is a percentage of the element's own height.
 */
export function rise(_node: Element, p: { duration?: number; y?: number } = {}): TransitionConfig {
	const duration = motionMs(p.duration ?? MOTION_MS.base, false);
	const y = p.y ?? 50;
	return duration ? { duration, easing: cubicOut, css: (t, u) => `opacity:${t};transform:translateY(${u * y}%) scale(${0.97 + 0.03 * t});` } : { duration: 0 };
}

/** animate:flip duration for rows and cards that move: gated like folds, so loads and live updates do not slide. */
export function flipMs(ms: number = MOTION_MS.base): number {
	return motionMs(ms, true);
}

/** A drawer from the left edge (the phone space menu): in from the edge, out the same way. Not gated. */
export function fromLeft(_node: Element, p: { duration?: number } = {}): TransitionConfig {
	const duration = motionMs(p.duration ?? MOTION_MS.slow, false);
	return duration ? { duration, easing: cubicOut, css: (_t, u) => `transform:translateX(${-100 * u}%);` } : { duration: 0 };
}

/**
 * A side panel from the right edge (the item panel): in from the edge, out the same way. Gated, so a panel that is
 * open when a page loads (a shared link) is simply there; opening or closing it with a click slides.
 */
export function fromRight(_node: Element, p: { duration?: number; gated?: boolean; off?: () => boolean } = {}): TransitionConfig {
	const duration = p.off?.() ? 0 : motionMs(p.duration ?? MOTION_MS.slow, p.gated ?? true);
	return duration ? { duration, easing: cubicOut, css: (_t, u) => `transform:translateX(${100 * u}%);` } : { duration: 0 };
}

/**
 * Fades in the new content of a panel whose content was swapped (another item opened in the same panel). The old
 * content is gone at once (no two copies on screen or in the accessibility tree), only the new one fades in, with
 * Web Animations on `opacity`. Returns the number of elements it animated (0 when motion is off).
 */
export function fadeInChildren(host: Element, ms: number, skip = '[role="separator"]'): number {
	if (!ms || typeof (host as HTMLElement).animate !== 'function') return 0;
	let n = 0;
	for (const el of host.children) {
		if (el.matches(skip)) continue;
		(el as HTMLElement).animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: 'cubic-bezier(0,0,.2,1)' });
		n++;
	}
	return n;
}

/** A plain fade that is not gated (backdrops). */
export function fadeAlways(_node: Element, p: { duration?: number } = {}): TransitionConfig {
	const duration = motionMs(p.duration ?? MOTION_MS.slow, false);
	return duration ? { duration, easing: cubicOut, css: (t) => `opacity:${t}` } : { duration: 0 };
}

/** Where the ink bar of a tab list sits, relative to the tab list (pure, unit tested). */
export function inkBox(
	list: { left: number; top: number; clientTop: number; clientLeft: number; scrollLeft: number },
	tab: { left: number; width: number; bottom: number },
	thickness = 2
): { x: number; y: number; w: number } {
	return { x: tab.left - list.left - list.clientLeft + list.scrollLeft, y: tab.bottom - list.top - list.clientTop - thickness, w: tab.width };
}

/**
 * One ink bar per tab list that slides to the current tab (`transform` only, no layout). The current tab is the
 * one with aria-current="page" or aria-selected="true"; its own underline is hidden by the `.has-ink` CSS in
 * app.css. The bar is placed without a transition the first time, so nothing moves when a page opens.
 */
export function tabInk(node: HTMLElement, selector = '[aria-current="page"],[aria-selected="true"]') {
	const ink = document.createElement('span');
	ink.className = 'tab-ink';
	ink.setAttribute('aria-hidden', 'true');
	ink.dataset.testid = 'tab-ink';
	if (getComputedStyle(node).position === 'static') node.style.position = 'relative';
	node.classList.add('has-ink');
	node.appendChild(ink);
	let placed = false;
	const place = () => {
		const cur = node.querySelector<HTMLElement>(selector);
		if (!cur) {
			ink.style.opacity = '0';
			return;
		}
		const r = node.getBoundingClientRect();
		const c = cur.getBoundingClientRect();
		const b = inkBox({ left: r.left, top: r.top, clientTop: node.clientTop, clientLeft: node.clientLeft, scrollLeft: node.scrollLeft }, c);
		if (!placed) ink.style.transition = 'none';
		ink.style.transform = `translate(${b.x}px, ${b.y}px) scaleX(${b.w})`;
		ink.style.opacity = '1';
		if (!placed) {
			void ink.offsetWidth;
			ink.style.transition = '';
			placed = true;
		}
	};
	const mo = new MutationObserver(place);
	mo.observe(node, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-current', 'aria-selected'] });
	const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
	ro?.observe(node);
	place();
	return {
		update: place,
		destroy() {
			mo.disconnect();
			ro?.disconnect();
			ink.remove();
			node.classList.remove('has-ink');
		}
	};
}
