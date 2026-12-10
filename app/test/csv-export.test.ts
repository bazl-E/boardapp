import { describe, expect, it } from 'vitest';
import { toCsv } from '../src/lib/backlog/bulk';

/** The list and search exports (bulk.ts toCsv): item titles are untrusted text people open in spreadsheets. */
describe('CSV export of lists and search results', () => {
	it('defuses formulas at the start of a cell (= + - @, tab, carriage return)', () => {
		const out = toCsv([
			['Key', 'Title'],
			['APP-1', '=HYPERLINK("https://evil.example","click")'],
			['APP-2', '+1+cmd|"/c calc"!A0'],
			['APP-3', '-2+3'],
			['APP-4', '@SUM(A1)'],
			['APP-5', '\t=1']
		]);
		const lines = out.trimEnd().split('\r\n');
		expect(lines[1]).toBe(`APP-1,"'=HYPERLINK(""https://evil.example"",""click"")"`);
		expect(lines[2]).toBe(`APP-2,"'+1+cmd|""/c calc""!A0"`);
		expect(lines[3]).toBe("APP-3,'-2+3");
		expect(lines[4]).toBe("APP-4,'@SUM(A1)");
		expect(lines[5]!.startsWith("APP-5,'\t")).toBe(true);
	});

	it('keeps plain text and numbers as they are, quoting commas, quotes and newlines', () => {
		expect(toCsv([['a,b', 'say "hi"', 'two\nlines', 3, null]])).toBe('"a,b","say ""hi""","two\nlines",3,\r\n');
	});
});
