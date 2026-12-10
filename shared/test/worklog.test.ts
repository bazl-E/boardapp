import { describe, expect, it } from 'vitest';
import {
	cleanNote,
	formatDuration,
	fromHours,
	isWorklogBody,
	parseDuration,
	parseWorklog,
	recount,
	shortDate,
	timeBar,
	timeFieldKey,
	timeReport,
	timeReportCsv,
	toHours,
	totalsMatch,
	worklogBody,
	type ReportWorklog
} from '../src/worklog';

describe('durations', () => {
	it('parses w d h m in any order, with or without spaces', () => {
		expect(parseDuration('2h 30m')).toBe(150);
		expect(parseDuration('2h30m')).toBe(150);
		expect(parseDuration('30m 2h')).toBe(150);
		expect(parseDuration('1w 2d 3h 30m')).toBe(5 * 480 + 2 * 480 + 180 + 30);
		expect(parseDuration('1d')).toBe(480);
		expect(parseDuration(' 1.5h ')).toBe(90);
		expect(parseDuration('3')).toBe(180); // a bare number is hours
		expect(parseDuration('0.5')).toBe(30);
		expect(parseDuration('2H 5M')).toBe(125);
	});

	it('refuses what is not a duration', () => {
		for (const bad of ['', '   ', 'abc', '2x', '2h foo', 'h', '2h 3h', '0m', '0', '-2h', '20s', '1000w']) expect(parseDuration(bad), bad).toBeNull();
	});

	it('formats minutes back, largest units first', () => {
		expect(formatDuration(150)).toBe('2h 30m');
		expect(formatDuration(5 * 480 + 2 * 480 + 180 + 30)).toBe('1w 2d 3h 30m');
		expect(formatDuration(480)).toBe('1d');
		expect(formatDuration(0)).toBe('0m');
		expect(formatDuration(-5)).toBe('0m');
		for (const m of [1, 59, 61, 479, 481, 2401, 9999]) expect(parseDuration(formatDuration(m))).toBe(m);
	});

	it('converts minutes to field hours with two decimals', () => {
		expect(toHours(150)).toBe(2.5);
		expect(toHours(20)).toBe(0.33);
		expect(fromHours(2.5)).toBe(150);
		expect(fromHours(0.33)).toBe(20);
	});
});

describe('the comment marker', () => {
	it('writes the marker and a human line, and reads both back', () => {
		const body = worklogBody({ m: 150, d: '2026-12-10', a: 'alex-dev' }, 'Fixed the login: part 1', 2026);
		expect(body).toBe('<!-- boardapp:worklog {"m":150,"d":"2026-12-10","a":"alex-dev"} -->\nLogged 2h 30m on 10 Dec: Fixed the login: part 1');
		expect(isWorklogBody(body)).toBe(true);
		expect(parseWorklog(body)).toEqual({ meta: { m: 150, d: '2026-12-10', a: 'alex-dev' }, note: 'Fixed the login: part 1' });
	});

	it('keeps a set remaining time and says so in the human line', () => {
		const body = worklogBody({ m: 60, d: '2025-01-02', r: 480, a: 'sam' }, '', 2026);
		expect(body).toContain('Logged 1h on 2 Jan 2025 (remaining set to 1d)');
		expect(parseWorklog(body)).toEqual({ meta: { m: 60, d: '2025-01-02', r: 480, a: 'sam' }, note: '' });
	});

	it('a note cannot fake or end a marker, and stays one line', () => {
		expect(cleanNote('a <!-- boardapp:worklog {"m":9} --> b\n\nc')).toBe('a boardapp:worklog {"m":9} b c');
		const body = worklogBody({ m: 5, d: '2026-12-10', a: 'x' }, 'x --> <!-- y');
		expect(body.match(/-->/g)).toHaveLength(1);
	});

	it('ordinary comments and broken markers are not entries', () => {
		expect(parseWorklog('Just a comment')).toBeNull();
		expect(parseWorklog('text\n<!-- boardapp:worklog {"m":5,"d":"2026-12-10","a":"x"} -->')).toBeNull(); // the marker must come first
		expect(parseWorklog('<!-- boardapp:worklog {not json} -->\nLogged')).toBeNull();
		expect(parseWorklog('<!-- boardapp:worklog {"m":0,"d":"2026-12-10"} -->')).toBeNull();
		expect(parseWorklog('<!-- boardapp:worklog {"m":5,"d":"10 Dec"} -->')).toBeNull();
		expect(parseWorklog('<!-- boardapp:worklog {"m":5,"d":"2026-12-10","r":-1} -->')).toBeNull();
		expect(parseWorklog('<!-- boardapp:reply C_1 -->\nhello')).toBeNull();
	});

	it('short dates add the year only when it differs', () => {
		expect(shortDate('2026-12-10', 2026)).toBe('10 Dec');
		expect(shortDate('2025-03-01', 2026)).toBe('1 Mar 2025');
		expect(shortDate('2025-03-01')).toBe('1 Mar');
	});
});

describe('recount', () => {
	const e = (minutes: number, at: string, remaining: number | null = null) => ({ minutes, remaining, createdAt: `2026-12-${at}T00:00:00Z` });

	it('sums time spent and counts remaining down from the estimate, never below zero', () => {
		expect(recount([e(60, '01'), e(120, '02')], 240)).toEqual({ spent: 180, remaining: 60 });
		expect(recount([e(300, '01')], 240)).toEqual({ spent: 300, remaining: 0 });
	});

	it('a set remaining time restarts the count, in logging order whatever the input order', () => {
		expect(recount([e(30, '03'), e(60, '01'), e(60, '02', 600)], 240)).toEqual({ spent: 150, remaining: 570 });
	});

	it('remaining is unknown without an estimate or a set value', () => {
		expect(recount([e(60, '01')], null)).toEqual({ spent: 60, remaining: null });
		expect(recount([], null)).toEqual({ spent: 0, remaining: null });
		expect(recount([], 240)).toEqual({ spent: 0, remaining: 240 });
	});

	it('deleting an entry gives back its time (the count is from the entries)', () => {
		const all = [e(60, '01'), e(90, '02')];
		expect(recount(all, 480).remaining).toBe(330);
		expect(recount(all.slice(1), 480).remaining).toBe(390);
	});

	it('compares stored hours with counted minutes', () => {
		expect(totalsMatch({ spent: 2.5, remaining: 1 }, { spent: 150, remaining: 60 })).toBe(true);
		expect(totalsMatch({ spent: 0.33, remaining: null }, { spent: 20, remaining: null })).toBe(true);
		expect(totalsMatch({ spent: null, remaining: null }, { spent: 0, remaining: null })).toBe(true);
		expect(totalsMatch({ spent: 2, remaining: 1 }, { spent: 150, remaining: 60 })).toBe(false);
		expect(totalsMatch({ spent: 2.5, remaining: null }, { spent: 150, remaining: 60 })).toBe(false);
	});
});

describe('time bar and fields', () => {
	it('splits the bar into logged and remaining, and flags work over the estimate', () => {
		expect(timeBar({ estimate: 480, spent: 120, remaining: 360 })).toEqual({ logged: 0.25, left: 0.75, over: false });
		expect(timeBar({ estimate: 240, spent: 240, remaining: 240 })).toEqual({ logged: 0.5, left: 0.5, over: true });
		expect(timeBar({ estimate: null, spent: null, remaining: null })).toEqual({ logged: 0, left: 0, over: false });
	});

	it('recognises the time fields by name, NUMBER fields only', () => {
		expect(timeFieldKey({ name: 'Original estimate', dataType: 'NUMBER' })).toBe('estimate');
		expect(timeFieldKey({ name: ' time SPENT ', dataType: 'NUMBER' })).toBe('spent');
		expect(timeFieldKey({ name: 'Remaining', dataType: 'TEXT' })).toBeNull();
		expect(timeFieldKey({ name: 'Cost', dataType: 'NUMBER' })).toBeNull();
	});
});

describe('time report', () => {
	const r = (login: string, sprintId: string | null, minutes: number, key = 'APP-1'): ReportWorklog => ({ itemId: 'I', key, title: '=SUM(A1)', sprintId, login, minutes, started: '2026-12-01' });
	const names = (id: string | null) => (id === 's1' ? 'Sprint 1' : id === 's2' ? 'Sprint 2' : 'No sprint');

	it('groups by person and by sprint, most time first', () => {
		const t = timeReport([r('ana', 's1', 60), r('bo', 's1', 120), r('ana', 's2', 90), r('ana', null, 30)], names);
		expect(t.people.map((p) => [p.label, p.minutes, p.entries])).toEqual([
			['ana', 180, 3],
			['bo', 120, 1]
		]);
		expect(t.sprints.map((p) => [p.label, p.minutes])).toEqual([
			['Sprint 1', 180],
			['Sprint 2', 90],
			['No sprint', 30]
		]);
		expect(t.cell('ana', 's2')).toBe(90);
		expect(t.cell('bo', '')).toBe(0);
		expect(t.total).toBe(300);
	});

	it('exports CSV with hours and defused formulas', () => {
		const csv = timeReportCsv([r('bo', 's1', 90, 'APP-2'), r('ana', null, 30)], names);
		const lines = csv.trim().split('\r\n');
		expect(lines[0]).toBe('Person,Sprint,Key,Summary,Date started,Hours');
		expect(lines[1]).toBe("ana,No sprint,APP-1,'=SUM(A1),2026-12-01,0.5");
		expect(lines[2]).toBe("bo,Sprint 1,APP-2,'=SUM(A1),2026-12-01,1.5");
	});
});
