import type { McpAuditView, McpGrantView } from '@boardapp/shared/mcp/types';
import { MOCK } from '#lib/api.js';

/**
 * Connected apps (AI assistants connected over MCP, site/help/mcp.html). These calls are outside the
 * typed route contract: `GET /api/mcp/grants`, `POST /api/mcp/grants/:id/revoke` and `POST /api/mcp/grants/:id/approvals`.
 */
export interface ConnectedApps {
	grants: McpGrantView[];
	audit: McpAuditView[];
}

const now = Date.now();
const iso = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();
let mockData: ConnectedApps = {
	grants: [
		{ id: 'g1', clientName: 'Claude Code', redirectUri: 'http://localhost:53682/callback', scopes: ['read', 'write'], spaces: null, createdAt: iso(60 * 26), lastUsedAt: iso(4), revokedAt: null, approvals: 'browser' },
		{ id: 'g2', clientName: 'Report helper', redirectUri: 'https://helper.example/oauth/callback', scopes: ['read'], spaces: ['sp-web'], createdAt: iso(60 * 24 * 9), lastUsedAt: null, revokedAt: null, approvals: 'browser' }
	],
	audit: [
		{ grantId: 'g1', clientName: 'Claude Code', tool: 'update_item', summary: 'iid=I_12 sid=sp-web; fields: title', result: 'ok', at: iso(4) },
		{ grantId: 'g1', clientName: 'Claude Code', tool: 'delete_item', summary: 'iid=I_9 sid=sp-web', result: 'preview', at: iso(6) },
		{ grantId: 'g1', clientName: 'Claude Code', tool: 'list_items', summary: 'sid=sp-web', result: 'ok', at: iso(7) }
	]
};

async function send(path: string, init: RequestInit = {}): Promise<Response> {
	const res = await fetch(path, { ...init, credentials: 'include', headers: { ...(init.method && init.method !== 'GET' ? { 'x-boardapp': '1' } : {}), ...init.headers } });
	if (!res.ok) {
		const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
		throw new Error(j?.error?.message ?? `Request failed (${res.status})`);
	}
	return res;
}

export async function loadConnectedApps(): Promise<ConnectedApps> {
	if (MOCK) return structuredClone(mockData);
	return (await (await send('/api/mcp/grants')).json()) as ConnectedApps;
}

export async function revokeConnectedApp(id: string): Promise<void> {
	if (MOCK) {
		mockData = { ...mockData, grants: mockData.grants.map((g) => (g.id === id ? { ...g, revokedAt: new Date().toISOString() } : g)) };
		return;
	}
	await send(`/api/mcp/grants/${encodeURIComponent(id)}/revoke`, { method: 'POST' });
}

/** Where the person approves this app's deletions: on a boardapp page, or in the chat. */
export async function setApprovals(id: string, mode: McpGrantView['approvals']): Promise<void> {
	if (MOCK) {
		mockData = { ...mockData, grants: mockData.grants.map((g) => (g.id === id ? { ...g, approvals: mode } : g)) };
		return;
	}
	await send(`/api/mcp/grants/${encodeURIComponent(id)}/approvals`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode }) });
}
