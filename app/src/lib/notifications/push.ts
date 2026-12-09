import { api, MOCK } from '#lib/api.js';

/** Browser side of Web Push: service worker, subscribe and unsubscribe. */

export type PushState = 'unsupported' | 'denied' | 'off' | 'on';

export function pushSupported(): boolean {
	return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function keyBytes(b64url: string): Uint8Array<ArrayBuffer> {
	const t = b64url.replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
	const out = new Uint8Array(new ArrayBuffer(bin.length));
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

async function registration(): Promise<ServiceWorkerRegistration> {
	return (await navigator.serviceWorker.getRegistration('/')) ?? navigator.serviceWorker.register('/sw.js', { scope: '/' });
}

const MOCK_SUB_KEY = 'boardapp-mock-push';

export async function pushState(): Promise<PushState> {
	if (MOCK) {
		try {
			return sessionStorage.getItem(MOCK_SUB_KEY) ? 'on' : 'off';
		} catch {
			return 'off';
		}
	}
	if (!pushSupported()) return 'unsupported';
	if (Notification.permission === 'denied') return 'denied';
	const reg = await navigator.serviceWorker.getRegistration('/');
	const sub = await reg?.pushManager.getSubscription();
	return sub ? 'on' : 'off';
}

function deviceLabel(): string {
	const ua = navigator.userAgent;
	const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
	const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
	return os ? `${browser} on ${os}` : browser;
}

/** Ask for permission, subscribe this browser and send the subscription to the server. */
export async function enablePush(): Promise<PushState> {
	if (MOCK) {
		// The mock has no push service: store a pretend subscription so the flow can be tried.
		const endpoint = `https://push.example.invalid/mock/${crypto.randomUUID()}`;
		await api('POST /push/subscriptions', { body: { endpoint, keys: { p256dh: 'mock', auth: 'mock' }, deviceLabel: 'Mock browser' } });
		try {
			sessionStorage.setItem(MOCK_SUB_KEY, endpoint);
		} catch {
			/* storage blocked */
		}
		return 'on';
	}
	if (!pushSupported()) return 'unsupported';
	const { publicKey } = await api('GET /push/vapid-key');
	if (!publicKey) throw new Error('Push is not set up on this server yet');
	const perm = await Notification.requestPermission();
	if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
	const reg = await registration();
	await navigator.serviceWorker.ready;
	let sub = await reg.pushManager.getSubscription();
	if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
	const json = sub.toJSON();
	await api('POST /push/subscriptions', { body: { endpoint: sub.endpoint, keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' }, deviceLabel: deviceLabel() } });
	return 'on';
}

/** Unsubscribe this browser here and on the server. */
export async function disablePush(): Promise<PushState> {
	if (MOCK) {
		let endpoint: string | null = null;
		try {
			endpoint = sessionStorage.getItem(MOCK_SUB_KEY);
			sessionStorage.removeItem(MOCK_SUB_KEY);
		} catch {
			/* storage blocked */
		}
		if (endpoint) await api('DELETE /push/subscriptions', { body: { endpoint } });
		return 'off';
	}
	if (!pushSupported()) return 'unsupported';
	const reg = await navigator.serviceWorker.getRegistration('/');
	const sub = await reg?.pushManager.getSubscription();
	if (sub) {
		await api('DELETE /push/subscriptions', { body: { endpoint: sub.endpoint } }).catch(() => undefined);
		await sub.unsubscribe();
	}
	return 'off';
}
