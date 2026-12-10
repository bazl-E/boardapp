// Work type icons chosen in the Fields settings (space config `typeIcons`). The space layout publishes the open
// space's choices here so every TypeIcon (cards, rows, pickers) can use them without the space context.
import type { TypeIconId } from '@boardapp/shared';

export const typeIcons = $state<{ map: Record<string, TypeIconId> }>({ map: {} });

export function setTypeIcons(map: Record<string, TypeIconId> | undefined): void {
	typeIcons.map = map ?? {};
}

export { builtInIcon, iconFor, TYPE_ICON_LABELS } from './typeIconNames';
