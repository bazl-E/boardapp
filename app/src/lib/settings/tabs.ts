// Which space tabs show, and in which order: board type, agile feature toggles and the "Customise tabs" settings.
import type { SpaceConfig } from '@boardapp/shared';

export const TAB_IDS = ['backlog', 'board', 'list', 'releases', 'components'] as const;
export type TabId = (typeof TAB_IDS)[number];

export const TAB_LABELS: Record<TabId, string> = { backlog: 'Backlog', board: 'Board', list: 'List', releases: 'Releases', components: 'Components' };

/** Feature on unless the config turns it off (older configs have no `features`). */
export const featureOn = (cfg: Pick<SpaceConfig, 'features'> | undefined, f: keyof NonNullable<SpaceConfig['features']>) => cfg?.features?.[f] !== false;

/** Tabs the feature toggles and board type allow, before the user's hide list. */
export function availableTabs(cfg: SpaceConfig | undefined): TabId[] {
	const board = cfg?.boards[0];
	const isKanban = board?.type === 'kanban';
	return TAB_IDS.filter((t) => {
		if (t === 'backlog') return featureOn(cfg, 'backlog') && (!isKanban || !!board?.kanbanBacklog);
		if (t === 'releases') return featureOn(cfg, 'releases');
		if (t === 'components') return featureOn(cfg, 'components');
		return true;
	});
}

/** Visible tabs in display order: the saved order first, then any tab the saved order does not name. The board is never hidden. */
export function visibleTabs(cfg: SpaceConfig | undefined): TabId[] {
	const avail = availableTabs(cfg);
	const hidden = new Set(cfg?.tabs?.hidden ?? []);
	const order = cfg?.tabs?.order ?? [];
	const rank = (t: TabId) => {
		const i = order.indexOf(t);
		return i === -1 ? order.length + TAB_IDS.indexOf(t) : i;
	};
	return avail.filter((t) => t === 'board' || !hidden.has(t)).sort((a, b) => rank(a) - rank(b));
}

/** Scrum boards call the board tab "Active sprint" while sprints are on. */
export function boardTabLabel(cfg: SpaceConfig | undefined): string {
	return cfg?.boards[0]?.type === 'kanban' || !featureOn(cfg, 'sprints') ? 'Board' : 'Active sprint';
}
