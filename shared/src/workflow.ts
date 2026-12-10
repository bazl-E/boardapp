import type { SpaceConfig } from './domain';
import { requiredMessage, type RequirableField } from './fieldRules';

export type WorkflowRules = { mode: 'free' | 'restricted'; transitions: { from: string; to: string; name?: string }[]; global: string[] };

/** The workflow that applies to a work type: its own entry in `workflow.byType` (case-insensitive), else the space workflow. */
export function workflowFor(config: Pick<SpaceConfig, 'workflow'>, workTypeName?: string | null): WorkflowRules {
	const wf = config.workflow;
	if (workTypeName && wf.byType) {
		const want = workTypeName.toLowerCase();
		for (const [name, rules] of Object.entries(wf.byType)) if (name.toLowerCase() === want) return rules;
	}
	return wf;
}

/**
 * Status ids an item may move to from `fromStatusId`.
 * Free mode returns 'all'. Restricted mode: the current status (no-op), every global target, and every
 * transition whose `from` is the current status or '*'. An item with no status may go anywhere.
 */
export function allowedTargets(
	config: Pick<SpaceConfig, 'workflow'>,
	workTypeName: string | null | undefined,
	fromStatusId: string | null | undefined
): Set<string> | 'all' {
	const rules = workflowFor(config, workTypeName);
	if (rules.mode !== 'restricted' || !fromStatusId) return 'all';
	const out = new Set<string>([fromStatusId, ...rules.global]);
	for (const t of rules.transitions) if (t.from === fromStatusId || t.from === '*') out.add(t.to);
	return out;
}

export function isMoveAllowed(
	config: Pick<SpaceConfig, 'workflow'>,
	workTypeName: string | null | undefined,
	fromStatusId: string | null | undefined,
	toStatusId: string
): boolean {
	const allowed = allowedTargets(config, workTypeName, fromStatusId);
	return allowed === 'all' || allowed.has(toStatusId);
}

/** Drop transitions and global targets that point at status ids that no longer exist. */
export function pruneWorkflow<T extends WorkflowRules>(rules: T, validStatusIds: Set<string>): T {
	return {
		...rules,
		transitions: rules.transitions.filter((t) => (t.from === '*' || validStatusIds.has(t.from)) && validStatusIds.has(t.to)),
		global: rules.global.filter((x) => validStatusIds.has(x))
	};
}

/* ---------- transition rules (who may move, required fields, assign on move) ---------- */

/** Fields a transition can require: the transition screen asks for them before the move. */
export type RuleField = 'resolution' | 'assignee' | 'comment';
export const RULE_FIELDS: { id: RuleField; label: string }[] = [
	{ id: 'resolution', label: 'Resolution' },
	{ id: 'assignee', label: 'Assignee' },
	{ id: 'comment', label: 'Comment' }
];
/** GitHub repo roles that can write. */
export type RepoRole = 'admin' | 'maintain' | 'write';
export const REPO_ROLES: RepoRole[] = ['admin', 'maintain', 'write'];

export interface TransitionRule {
	id: string;
	/** Status id, or '*' for any status. */
	from: string;
	to: string;
	/** Work type names the rule applies to (case-insensitive); empty or absent means every type. */
	types?: string[];
	require?: RuleField[];
	/** Assign on move: the person who moves it, the reporter, or a named login. */
	assign?: { kind: 'mover' | 'reporter' | 'user'; login?: string } | null;
	/** Who may make this move: a repo role in `roles` or a login in `users`. Absent means anyone who can write. */
	allow?: { roles: RepoRole[]; users: string[] } | null;
}

/** What the mover gave on the transition screen. */
export interface TransitionInput {
	resolution?: 'completed' | 'not_planned';
	comment?: string;
	assignee?: string;
}

type RulesConfig = { workflow: { rules?: TransitionRule[] } };
const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Rules that apply to a move of an item of `typeName` from `from` to `to`. */
export function rulesFor(config: RulesConfig, typeName: string | null | undefined, from: string | null | undefined, to: string): TransitionRule[] {
	return (config.workflow.rules ?? []).filter(
		(r) => r.to === to && (r.from === '*' || r.from === from) && (!r.types?.length || (!!typeName && r.types.some((t) => sameText(t, typeName))))
	);
}

/** GitHub `viewerPermission` (ADMIN, MAINTAIN, WRITE, TRIAGE, READ) as a rule role, or null when it cannot write. */
export function repoRole(perm: string | null | undefined): RepoRole | null {
	const p = (perm ?? '').toLowerCase();
	return p === 'admin' || p === 'maintain' || p === 'write' ? p : null;
}

/** Whether `login` with `role` passes every rule's "who can move" list. */
export function mayMove(rules: TransitionRule[], role: RepoRole | null, login: string): boolean {
	return rules.every((r) => !r.allow || (!!role && r.allow.roles.includes(role)) || r.allow.users.some((u) => sameText(u, login)));
}

/** The login the move assigns (first rule with an assign setting), or null. */
export function assignOnMove(rules: TransitionRule[], mover: string, reporter: string | null | undefined): string | null {
	const a = rules.find((r) => r.assign)?.assign;
	if (!a) return null;
	if (a.kind === 'mover') return mover || null;
	if (a.kind === 'reporter') return reporter || null;
	return a.login?.trim() || null;
}

/**
 * Fields the transition screen asks for. Resolution only counts when the target is a done status (it is the
 * GitHub close reason); an assignee is not asked when the item has one or the rule assigns someone on the move.
 */
export function requiredFields(rules: TransitionRule[], opts: { toDone: boolean; hasAssignee: boolean; autoAssign: string | null }): RuleField[] {
	const want = new Set(rules.flatMap((r) => r.require ?? []));
	if (!opts.toDone) want.delete('resolution');
	if (opts.hasAssignee || opts.autoAssign) want.delete('assignee');
	return RULE_FIELDS.map((f) => f.id).filter((f) => want.has(f));
}

/** Required fields the input leaves empty. */
export function missingFields(required: RuleField[], input: TransitionInput | null | undefined): RuleField[] {
	return required.filter((f) => !String(input?.[f] ?? '').trim());
}

export type MoveCheck =
	| { ok: true; rules: TransitionRule[]; assign: string | null }
	| { ok: false; code: 'workflow_forbidden' | 'workflow_fields'; message: string; missing: RuleField[] }
	| { ok: false; code: 'required_fields'; message: string; missing: RuleField[]; required: RequirableField[] };

export interface MoveFacts {
	type: string | null | undefined;
	from: string | null | undefined;
	to: string;
	fromName: string;
	toName: string;
	toDone: boolean;
	role: RepoRole | null;
	login: string;
	reporter: string | null | undefined;
	hasAssignee: boolean;
	input?: TransitionInput | null;
	/** Required layout fields (shared/fieldRules.ts `missingOnItem`) the item leaves empty; they block moves to a done status. */
	missingRequired?: RequirableField[];
}

const listText = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Who a rule set lets move, in words ("admin role and sam-ortiz"). */
export function allowedText(rules: TransitionRule[]): string {
	const who = [...new Set(rules.flatMap((r) => (r.allow ? [...r.allow.roles.map((x) => `${x} role`), ...r.allow.users] : [])))];
	return listText(who) || 'nobody';
}

/** Every rule check for one move (the allowed-targets check is separate: `isMoveAllowed`). */
export function checkMove(config: RulesConfig, m: MoveFacts): MoveCheck {
	if (m.toDone && m.missingRequired?.length)
		return { ok: false, code: 'required_fields', message: `${requiredMessage(m.missingRequired, m.type)}. Fill them in before moving to "${m.toName}".`, missing: [], required: m.missingRequired };
	const rules = rulesFor(config, m.type, m.from, m.to);
	if (!rules.length) return { ok: true, rules, assign: null };
	if (!mayMove(rules, m.role, m.login))
		return { ok: false, code: 'workflow_forbidden', message: `Only ${allowedText(rules)} can move items from "${m.fromName}" to "${m.toName}"`, missing: [] };
	const auto = assignOnMove(rules, m.login, m.reporter);
	const missing = missingFields(requiredFields(rules, { toDone: m.toDone, hasAssignee: m.hasAssignee, autoAssign: auto }), m.input);
	if (missing.length) {
		const names = missing.map((f) => {
			const label = RULE_FIELDS.find((x) => x.id === f)!.label.toLowerCase();
			return `${/^[aeiou]/.test(label) ? 'an' : 'a'} ${label}`;
		});
		const them = missing.length > 1 ? 'them' : 'it';
		return { ok: false, code: 'workflow_fields', message: `Moving to "${m.toName}" needs ${listText(names)}. Open the item to add ${them}.`, missing };
	}
	return { ok: true, rules, assign: m.input?.assignee?.trim() || auto };
}

/** Drop rules whose statuses no longer exist (like `pruneWorkflow`). */
export function pruneRules(rules: TransitionRule[] | undefined, validStatusIds: Set<string>): TransitionRule[] | undefined {
	return rules?.filter((r) => (r.from === '*' || validStatusIds.has(r.from)) && validStatusIds.has(r.to));
}
