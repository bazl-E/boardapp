/* boardapp service worker: shows Web Push notifications and opens the item on click. No caching. */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
	let data = {};
	try {
		data = event.data ? event.data.json() : {};
	} catch {
		data = { body: event.data ? event.data.text() : '' };
	}
	const title = data.title || 'boardapp';
	event.waitUntil(
		self.registration.showNotification(title, {
			body: data.body || '',
			tag: data.tag,
			renotify: !!data.tag,
			icon: '/favicon.svg',
			badge: '/favicon.svg',
			data: { url: data.url || '/' }
		})
	);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
	event.waitUntil(
		(async () => {
			const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
			// Reuse an open tab of the app: focus it and go to the item.
			for (const tab of tabs) {
				if (new URL(tab.url).origin === self.location.origin && 'focus' in tab) {
					await tab.focus();
					if ('navigate' in tab) await tab.navigate(target).catch(() => undefined);
					return;
				}
			}
			await self.clients.openWindow(target);
		})()
	);
});
