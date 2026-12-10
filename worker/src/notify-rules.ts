import { RuleEvent, RuleRecipients, type SpaceNotificationRules } from '@boardapp/shared/notifyRules';
import type { Env } from './env';

/* Per-space notification rules storage (D1). Routes: handlers/space-rules.ts; applied in notify.ts. */

export interface RulesRow {
	rules: string;
	admins: string;
	github_changes?: number | null;
	updated_by: string | null;
	updated_at: string | null;
}

export function parseRules(json: string | null | undefined): SpaceNotificationRules['rules'] {
	try {
		const raw = JSON.parse(json ?? '{}') as Record<string, unknown>;
		const out: SpaceNotificationRules['rules'] = {};
		for (const [k, v] of Object.entries(raw)) {
			const ev = RuleEvent.safeParse(k);
			const r = RuleRecipients.safeParse(v);
			if (ev.success && r.success) out[ev.data] = r.data;
		}
		return out;
	} catch {
		return {};
	}
}

export function parseList(json: string | null | undefined): string[] {
	try {
		const v = JSON.parse(json ?? '[]') as unknown;
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
	} catch {
		return [];
	}
}

/** Rules, the admin snapshot and the github.com toggle for a space (empty and on when none were saved). One D1 read. */
export async function loadRules(env: Env, spaceId: string): Promise<{ rules: SpaceNotificationRules['rules']; admins: string[]; githubChanges: boolean }> {
	const r = await env.DB.prepare('select rules, admins, github_changes from space_notification_rules where space_id = ?1').bind(spaceId).first<RulesRow>();
	return { rules: parseRules(r?.rules), admins: parseList(r?.admins), githubChanges: r?.github_changes !== 0 };
}

