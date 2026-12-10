// Which space tabs show, and in which order: board type, agile feature toggles and the "Customise tabs" settings
// (order, hidden, optional tabs added, the tab the space opens on, and renamed tabs).
import type { SpaceConfig } from '@boardapp/shared';

export const TAB_IDS = ['summary', 'backlog', 'board', 'list', 'releases', 'components', 'archived', 'attachments'] as const;
export type TabId = (typeof TAB_IDS)[number];
/** Tabs a space shows only after an admin adds them. */
export const OPTIONAL_TABS: readonly TabId[] = ['archived', 'attachments'];

export const TAB_LABELS: Record<TabId, string> = {
	summary: 'Summary',
	backlog: 'Backlog',
	board: 'Board',
	list: 'List',
	releases: 'Releases',
	components: 'Components',
	archived: 'Archived items',
	attachments: 'Attachments'
};
/** Longest tab name an admin can give. */
export const TAB_LABEL_MAX = 30;

export const isTabId = (t: string): t is TabId => (TAB_IDS as readonly string[]).includes(t);

/** Feature on unless the config turns it off (older configs have no `features`). */
export const featureOn = (cfg: Pick<SpaceConfig, 'features'> | undefined, f: keyof NonNullable<SpaceConfig['features']>) => cfg?.features?.[f] !== false;

/** Tabs the feature toggles, board type and added optional tabs allow, before the hide list. */
export function availableTabs(cfg: SpaceConfig | undefined): TabId[] {
	const board = cfg?.boards[0];
	const isKanban = board?.type === 'kanban';
	const added = new Set(cfg?.tabs?.added ?? []);
	return TAB_IDS.filter((t) => {
		if (t === 'backlog') return featureOn(cfg, 'backlog') && (!isKanban || !!board?.kanbanBacklog);
		if (t === 'releases') return featureOn(cfg, 'releases');
		if (t === 'components') return featureOn(cfg, 'components');
		if (OPTIONAL_TABS.includes(t)) return added.has(t);
		return true;
	});
}

/**
 * Visible tabs in display order: the saved order first, then any tab the saved order does not name. Summary comes
 * first while the saved order does not name it (spaces saved before it existed). The board is never hidden.
 */
export function visibleTabs(cfg: SpaceConfig | undefined): TabId[] {
	const avail = availableTabs(cfg);
	const hidden = new Set(cfg?.tabs?.hidden ?? []);
	const order = cfg?.tabs?.order ?? [];
	const rank = (t: TabId) => {
		const i = order.indexOf(t);
		if (i === -1 && t === 'summary') return -1;
		return i === -1 ? order.length + TAB_IDS.indexOf(t) : i;
	};
	return avail.filter((t) => t === 'board' || !hidden.has(t)).sort((a, b) => rank(a) - rank(b));
}

/** Scrum boards call the board tab "Active sprint" while sprints are on. */
export function boardTabLabel(cfg: SpaceConfig | undefined): string {
	return cfg?.boards[0]?.type === 'kanban' || !featureOn(cfg, 'sprints') ? 'Board' : 'Active sprint';
}

/** A tab's name: the admin's name for it, else the built-in one. */
export function tabLabel(cfg: SpaceConfig | undefined, t: TabId): string {
	const own = cfg?.tabs?.labels?.[t]?.trim();
	if (own) return own;
	return t === 'board' ? boardTabLabel(cfg) : TAB_LABELS[t];
}

/** The tab a space opens on: the chosen default when it is visible, else the board. */
export function defaultTab(cfg: SpaceConfig | undefined): TabId {
	const d = cfg?.tabs?.default;
	return d && isTabId(d) && visibleTabs(cfg).includes(d) ? d : 'board';
}

/** Renamed tabs to save: only names that differ from the built-in one, trimmed and cut to the limit. */
export function cleanLabels(labels: Record<string, string>, cfg: SpaceConfig | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [t, v] of Object.entries(labels)) {
		if (!isTabId(t)) continue;
		const name = v.trim().slice(0, TAB_LABEL_MAX);
		const builtIn = t === 'board' ? boardTabLabel(cfg) : TAB_LABELS[t];
		if (name && name !== builtIn) out[t] = name;
	}
	return out;
}
