import { createApiClient } from '@boardapp/shared/api';
import { createMockFetch } from './mock/fetch';
import { MockServer } from './mock/mockServer';
import { installAttachmentMock } from './attachments/mock';
import { installItemMock } from './item/mock';
import { installSpaceMock } from './settings/mock';
import { installPlatformMock } from './mock/platform';
import { installNavMock } from './shell/mock-nav';
import { installRepoBoardMock } from './repo/mock';
import { installTicketMock } from './tickets/mock';

/**
 * Mock mode: `VITE_MOCK=1` at build or dev time, or `?mock=1` in the URL (remembered for the tab,
 * `?mock=0` turns it off). Everything then talks to an in-memory MockServer instead of `/api`.
 */
const MOCK_DB = 'boardapp-mock-db';

function mockFlag(): boolean {
	if (import.meta.env.VITE_MOCK === '1') return true;
	if (typeof location === 'undefined') return false;
	const q = new URLSearchParams(location.search).get('mock');
	try {
		if (q === '1' || q === 'reset') sessionStorage.setItem('boardapp-mock', '1');
		if (q === 'reset') (sessionStorage.removeItem(MOCK_DB), sessionStorage.removeItem('boardapp-mock-repos'), sessionStorage.removeItem('boardapp-mock-ticket-db'));
		if (q === '0') sessionStorage.removeItem('boardapp-mock');
		return sessionStorage.getItem('boardapp-mock') === '1';
	} catch {
		return q === '1';
	}
}

export const MOCK = mockFlag();
export const mockServer: MockServer | null = MOCK ? new MockServer() : null;
if (mockServer) (installAttachmentMock(mockServer), installItemMock(mockServer));
if (mockServer) installSpaceMock(mockServer);
if (mockServer) installPlatformMock(mockServer);
if (mockServer) installNavMock(mockServer);
if (mockServer) installRepoBoardMock(mockServer);
if (mockServer) installTicketMock(mockServer);

if (mockServer && typeof window !== 'undefined') {
	// Handy in the console: __mock.failNext = 'POST /items/:iid/rank'
	(window as unknown as { __mock: MockServer }).__mock = mockServer;
	try {
		if (sessionStorage.getItem('boardapp-mock-signed-out') === '1') mockServer.signedIn = false;
		if (sessionStorage.getItem('boardapp-mock-chosen-repos') === '1') mockServer.chosenRepos = true;
		if (sessionStorage.getItem('boardapp-mock-tickets') === '1') mockServer.tickets = true;
		const saved = sessionStorage.getItem(MOCK_DB);
		if (saved) mockServer.restore(saved);
	} catch {
		/* storage blocked */
	}
}

const realFetch: typeof fetch = (input, init) => fetch(input, { ...init, credentials: 'include' });

/**
 * Typed API client: `api('GET /spaces/:sid', { params: { sid } })`.
 * Base `/api`, cookies included, `X-Boardapp: 1` on every mutating request (added by the shared client).
 * Errors throw `ApiRequestError` (status, code, message, retryAfter).
 */
export const api = createApiClient(mockServer ? createMockFetch(mockServer, { onMutate: saveMock }) : realFetch, { base: '/api' });

/** Mock data survives reloads within the tab. `?mock=reset` starts again from the seed. */
function saveMock() {
	try {
		if (mockServer) sessionStorage.setItem(MOCK_DB, mockServer.snapshot());
	} catch {
		/* storage full or blocked: the mock just resets on reload */
	}
}

/** Where the sign-in button goes. In mock mode it signs in locally. */
export function signInUrl(next: string, chosenRepos = false): string {
	if (MOCK) return `/spaces?mock=1&signin=1`;
	return `/api/auth/login?next=${encodeURIComponent(next)}${chosenRepos ? '&via=app' : ''}`;
}

export function mockSetSignedIn(v: boolean) {
	if (!mockServer) return;
	mockServer.signedIn = v;
	try {
		if (v) sessionStorage.removeItem('boardapp-mock-signed-out');
		else sessionStorage.setItem('boardapp-mock-signed-out', '1');
	} catch {
		/* storage blocked */
	}
}

export { ApiRequestError } from '@boardapp/shared/api';
export type { RouteBody, RouteKey, RouteQuery, RouteResponse } from '@boardapp/shared/api';
