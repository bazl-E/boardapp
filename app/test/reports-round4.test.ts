import { describe, expect, it } from 'vitest';
import { axisFont, charsFit, fitLabel, labelStep } from '../src/lib/reports/axis';
import { sprintDaysLeft } from '../src/lib/sprint/daysLeft';

const sprint = { startDate: '2026-12-01', duration: 14 }; // Tue 1 to Mon 14 December 2026
const WEEK = { weekdays: [1, 2, 3, 4, 5], nonWorking: ['2026-12-08'] };

describe('sprint days left', () => {
	it('counts calendar days without working days', () => {
		expect(sprintDaysLeft(sprint, {}, '2026-12-10').text).toBe('4 days remaining');
		expect(sprintDaysLeft(sprint, {}, '2026-12-13').text).toBe('1 day remaining');
		expect(sprintDaysLeft(sprint, {}, '2026-12-16').text).toBe('2 days over');
	});
	it('counts working days, today included, when the space sets them', () => {
		expect(sprintDaysLeft(sprint, { workingDays: WEEK }, '2026-12-10').text).toBe('3 working days left'); // Thu, Fri, Mon
		expect(sprintDaysLeft(sprint, { workingDays: WEEK }, '2026-12-14').text).toBe('1 working day left');
		expect(sprintDaysLeft(sprint, { workingDays: WEEK }, '2026-11-20').n).toBe(9); // before the start: the whole sprint
		expect(sprintDaysLeft(sprint, { workingDays: WEEK }, '2026-12-15').text).toBe('1 day over');
	});
});

describe('readable chart text', () => {
	it('sizes text in viewBox units so it renders at about 12.5px', () => {
		expect(axisFont(320, 640)).toBe(25);
		expect(axisFont(640, 640)).toBe(12.5);
		expect(axisFont(1280, 640)).toBe(6.3);
		expect(axisFont(0, 640)).toBe(12.5);
		// Never above 3x (a chart squeezed to almost nothing).
		expect(axisFont(10, 640)).toBe(37.5);
	});
	it('cuts long labels and says so', () => {
		expect(fitLabel('Short', 10)).toEqual({ text: 'Short', cut: false });
		expect(fitLabel('A very long assignee name', 10)).toEqual({ text: 'A very lo…', cut: true });
		expect(charsFit(120, 12.5)).toBe(16);
	});
	it('thins x labels so they never overlap', () => {
		expect(labelStep(7, 600, 12.5)).toBe(1);
		expect(labelStep(90, 600, 12.5)).toBeGreaterThan(5);
		expect(labelStep(30, 280, 25)).toBeGreaterThanOrEqual(10);
	});
});
