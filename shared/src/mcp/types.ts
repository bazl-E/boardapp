import { z } from 'zod';

/** MCP grant scopes (site/help/mcp.html). Each scope includes the ones before it in this list. */
export const MCP_SCOPES = ['read', 'write', 'admin'] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export const MCP_SCOPE_TEXT: Record<McpScope, string> = {
	read: 'Read spaces, boards, items, comments, reports, notifications and saved filters',
	write: 'Create and change items, comments, sprints, links and attachments',
	admin: 'Change space and board settings, workflow, delete and transfer items, automation'
};

/** True when a grant with `granted` may call a tool that needs `needed`. */
export function scopeAllows(granted: readonly string[], needed: McpScope): boolean {
	return granted.includes(needed);
}

/** A connected app as the Connected apps page sees it (no tokens, ever). */
export const McpGrantView = z.object({
	id: z.string(),
	clientName: z.string(),
	redirectUri: z.string(),
	scopes: z.array(z.string()),
	spaces: z.array(z.string()).nullable(),
	createdAt: z.string(),
	lastUsedAt: z.string().nullable(),
	revokedAt: z.string().nullable(),
	/** Where the person approves deletions: on a boardapp page, or in the chat with the assistant. */
	approvals: z.enum(['browser', 'chat'])
});
export type McpGrantView = z.infer<typeof McpGrantView>;

export const McpAuditView = z.object({
	grantId: z.string(),
	clientName: z.string(),
	tool: z.string(),
	summary: z.string(),
	result: z.string(),
	at: z.string()
});
export type McpAuditView = z.infer<typeof McpAuditView>;
