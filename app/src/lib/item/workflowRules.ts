import type { TransitionRule } from '@boardapp/shared/workflow';

/** Settings helpers for the workflow Rules section. Pure logic, unit tested. */

let n = 0;
export function blankRule(to: string): TransitionRule {
	n += 1;
	return { id: `r${Date.now().toString(36)}${n}`, from: '*', to, require: [], assign: null, allow: null };
}

/** Logins from free text: split on commas and spaces, drop a leading @, keep valid GitHub logins once. */
export function parseLogins(text: string): string[] {
	const out: string[] = [];
	for (const raw of text.split(/[\s,]+/)) {
		const l = raw.replace(/^@/, '').trim();
		if (/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(l) && !out.some((x) => x.toLowerCase() === l.toLowerCase())) out.push(l);
	}
	return out;
}

/**
 * What gets saved: rules with a target, empty parts left out, a "named person" assignment without a login dropped,
 * and a rule that does nothing (no fields, no assignment, no limit) removed.
 */
export function cleanRules(rules: TransitionRule[]): TransitionRule[] {
	return rules
		.filter((r) => r.to && r.from !== r.to)
		.map((r) => {
			const out: TransitionRule = { id: r.id, from: r.from, to: r.to };
			if (r.types?.length) out.types = r.types;
			if (r.require?.length) out.require = r.require;
			if (r.assign && (r.assign.kind !== 'user' || r.assign.login)) out.assign = r.assign.kind === 'user' ? { kind: 'user', login: r.assign.login } : { kind: r.assign.kind };
			if (r.allow) out.allow = { roles: r.allow.roles, users: r.allow.users };
			return out;
		})
		.filter((r) => r.require || r.assign || r.allow);
}
