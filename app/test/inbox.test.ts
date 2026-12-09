import { describe, expect, it } from 'vitest';
import type { NotificationKind } from '@boardapp/shared';
import { emptyInboxText, filterInbox, isDirect, unreadByTab } from '../src/lib/notifications/inbox';

const n = (id: string, kind: NotificationKind, read = false) => ({ id, kind, readAt: read ? '2026-12-09T00:00:00Z' : null });
const items = [n('1', 'mentioned'), n('2', 'assigned'), n('3', 'status_changed'), n('4', 'commented', true), n('5', 'unassigned', true), n('6', 'sprint_started')];
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe('inbox filters', () => {
	it('direct is assigned, unassigned and mentioned', () => {
		expect(isDirect({ kind: 'mentioned' })).toBe(true);
		expect(isDirect({ kind: 'commented' })).toBe(false);
	});

	it('tabs split direct and watching, all keeps everything', () => {
		expect(ids(filterInbox(items, 'all', false))).toEqual(['1', '2', '3', '4', '5', '6']);
		expect(ids(filterInbox(items, 'direct', false))).toEqual(['1', '2', '5']);
		expect(ids(filterInbox(items, 'watching', false))).toEqual(['3', '4', '6']);
	});

	it('only unread hides read rows in every tab', () => {
		expect(ids(filterInbox(items, 'all', true))).toEqual(['1', '2', '3', '6']);
		expect(ids(filterInbox(items, 'direct', true))).toEqual(['1', '2']);
		expect(ids(filterInbox(items, 'watching', true))).toEqual(['3', '6']);
	});

	it('counts unread per tab and words empty states', () => {
		expect(unreadByTab(items)).toEqual({ all: 4, direct: 2, watching: 2 });
		expect(emptyInboxText('direct', false)).toContain('assigned or mentioned');
		expect(emptyInboxText('watching', true)).toBe('Nothing unread in Watching.');
	});
});
