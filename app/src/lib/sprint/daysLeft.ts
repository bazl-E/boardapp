// Days left in a sprint for the board and backlog headers, in working days when the space sets them.
import type { SpaceConfig, Sprint } from '@boardapp/shared';
import { workingDaysLeft } from '@boardapp/shared/reports/workdays';
import { sprintEnd, todayIso } from '../board';

export function sprintDaysLeft(sprint: Pick<Sprint, 'startDate' | 'duration'>, config: Pick<SpaceConfig, 'workingDays'>, today = todayIso()): { n: number; text: string } {
	const end = sprintEnd(sprint);
	const wd = config.workingDays;
	if (!wd) {
		const n = Math.ceil((Date.parse(end) - Date.parse(today)) / 86400_000);
		return { n, text: n >= 0 ? `${n} ${n === 1 ? 'day' : 'days'} remaining` : `${-n} ${n === -1 ? 'day' : 'days'} over` };
	}
	// Working days from today to the end, both included, minus today once it has started.
	const from = today < sprint.startDate ? sprint.startDate : today;
	const n = workingDaysLeft(wd, from, end);
	if (n < 0) return { n, text: `${-n} ${n === -1 ? 'day' : 'days'} over` };
	return { n, text: `${n} working ${n === 1 ? 'day' : 'days'} left` };
}
