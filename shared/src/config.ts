import { SpaceConfig } from './domain';

/**
 * Codec for the space config block stored in the GitHub Project README:
 *
 *   This project is managed by boardapp. Edit settings in the app, not here.
 *   <!-- boardapp:config
 *   {...json...}
 *   -->
 *
 * `--` can only occur inside JSON strings (never in JSON syntax), so every dash that is
 * followed by another dash is written as the JSON escape `-`. The comment can then
 * never be closed early, and JSON.parse restores the original text.
 */

export const CONFIG_OPEN = '<!-- boardapp:config';
export const CONFIG_CLOSE = '-->';
export const DEFAULT_README_NOTE = 'This project is managed by boardapp. Edit settings in the app, not here.';

const BLOCK_RE = /<!-- boardapp:config\s*\n?([\s\S]*?)\n?-->/;

export class ConfigError extends Error {
	constructor(
		message: string,
		public code: 'missing' | 'invalid_json' | 'invalid_schema' | 'rev_conflict'
	) {
		super(message);
		this.name = 'ConfigError';
	}
}

/** JSON text safe to put inside an HTML comment. */
export function escapeConfigJson(json: string): string {
	return json.replace(/-(?=-)/g, '\\u002d');
}

export function encodeConfigBlock(config: SpaceConfig): string {
	const parsed = SpaceConfig.parse(config);
	return `${CONFIG_OPEN}\n${escapeConfigJson(JSON.stringify(parsed))}\n${CONFIG_CLOSE}`;
}

/** Whether the README contains a config block at all. */
export function hasConfigBlock(readme: string | null | undefined): boolean {
	return !!readme && BLOCK_RE.test(readme);
}

/** Read and validate the config from a README. Throws ConfigError. */
export function decodeConfig(readme: string | null | undefined): SpaceConfig {
	const m = readme ? BLOCK_RE.exec(readme) : null;
	if (!m) throw new ConfigError('No boardapp config block in the Project README', 'missing');
	let raw: unknown;
	try {
		raw = JSON.parse(m[1]!.trim());
	} catch (e) {
		throw new ConfigError(`Config block is not valid JSON: ${(e as Error).message}`, 'invalid_json');
	}
	const r = SpaceConfig.safeParse(raw);
	if (!r.success) throw new ConfigError(`Config block does not match the schema: ${r.error.message}`, 'invalid_schema');
	return r.data;
}

/**
 * Write the config into a README, keeping every bit of human text outside the block.
 * With no existing block, the block goes at the end (after the default note when the README is empty).
 */
export function encodeConfig(readme: string | null | undefined, config: SpaceConfig): string {
	const block = encodeConfigBlock(config);
	const text = readme ?? '';
	if (BLOCK_RE.test(text)) return text.replace(BLOCK_RE, () => block);
	if (text.trim() === '') return `${DEFAULT_README_NOTE}\n${block}\n`;
	return `${text.replace(/\s*$/, '')}\n\n${block}\n`;
}

/** The README without our config block (and without the default note we added), for removing a space from the app. */
export function removeConfigBlock(readme: string | null | undefined): string {
	const text = (readme ?? '').replace(BLOCK_RE, '').replace(DEFAULT_README_NOTE, '');
	return text.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Size guard for the README (REV-30). GitHub's limit for a Project README is not documented
 * (to be measured in the smoke run); this stays well under any plausible limit.
 */
export const MAX_README_CHARS = 60_000;
/** Closed sprints whose metadata (goal, completion time) is kept; older ones fall back to GitHub's data. */
export const KEEP_CLOSED_SPRINTS = 20;

/** Drop metadata of all but the newest KEEP_CLOSED_SPRINTS closed sprints (by completion time). */
export function pruneConfig(config: SpaceConfig, keepClosed = KEEP_CLOSED_SPRINTS): SpaceConfig {
	const closed = Object.entries(config.sprints)
		.filter(([, m]) => m.state === 'closed')
		.sort((a, b) => (b[1].completedAt ?? '').localeCompare(a[1].completedAt ?? ''));
	if (closed.length <= keepClosed) return config;
	const drop = new Set(closed.slice(keepClosed).map(([id]) => id));
	return { ...config, sprints: Object.fromEntries(Object.entries(config.sprints).filter(([id]) => !drop.has(id))) };
}

/** Return a copy with `rev + 1`. */
export function bumpRev(config: SpaceConfig): SpaceConfig {
	return { ...config, rev: config.rev + 1 };
}

/** Throws a rev_conflict ConfigError when the stored rev moved since the caller read it. */
export function assertRev(stored: SpaceConfig, expectedRev: number): void {
	if (stored.rev !== expectedRev)
		throw new ConfigError(`Config changed (rev ${stored.rev}, expected ${expectedRev}); reload and try again`, 'rev_conflict');
}

/** A fresh config for a new space. Field ids and status meta are filled in by space creation. */
export function defaultConfig(input: { key: string; name: string; defaultRepo: string; type: 'scrum' | 'kanban' }): SpaceConfig {
	return {
		v: 1,
		rev: 0,
		key: input.key,
		name: input.name,
		defaultRepo: input.defaultRepo,
		fields: { status: '', priority: '', sprint: '', points: '', due: '' },
		statusMeta: {},
		workflow: { mode: 'free', transitions: [], global: [] },
		workTypes: { mode: 'native', levels: { Epic: 1, Story: 0, Task: 0, Bug: 0, Subtask: -1 } },
		boards: [
			{
				id: 'b1',
				name: `${input.key} board`,
				type: input.type,
				filter: '',
				columns: [],
				swimlanes: { by: 'none' },
				customFilters: [],
				card: { fields: [], colorBy: 'none' },
				estimation: input.type === 'scrum' ? 'points' : 'none',
				kanbanBacklog: false
			}
		],
		sprints: {},
		components: {},
		sharedFilters: [],
		automation: { prOpened: null, prMerged: null }
	};
}
