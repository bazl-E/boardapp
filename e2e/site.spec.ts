// The public website (site/): every page at desktop and phone widths, internal links, help search and FAQ.
// The spec serves site/ itself with a tiny static server on the e2e port + 1; it does not use the app.
import { readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
// The website's one script: repository paths forward to the app's repository boards (this static server does not run it).
import { repoTarget } from '../site/worker.js';

const ROOT = fileURLToPath(new URL('../site/', import.meta.url));
function e2ePort(): number {
	try {
		return Number(readFileSync(new URL('./.port', import.meta.url), 'utf8').trim()) || 0;
	} catch {
		return 0;
	}
}
const PORT = (Number(process.env.E2E_PORT) || e2ePort() || 4174) + 1;
const BASE = `http://127.0.0.1:${PORT}`;
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };

const PAGES = ['/', '/compare.html', '/help/', '/help/getting-started.html', '/help/self-hosting.html', '/help/mcp.html', '/help/security.html', '/help/privacy.html'];

let server: Server;
test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
	server = createServer((req, res) => {
		let p = decodeURIComponent(new URL(req.url ?? '/', BASE).pathname);
		if (p.endsWith('/')) p += 'index.html';
		const file = normalize(join(ROOT, p));
		if (!file.startsWith(ROOT)) return void res.writeHead(403).end();
		try {
			if (!statSync(file).isFile()) throw new Error('not a file');
			res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
		} catch {
			res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
		}
	});
	await new Promise<void>((ok) => server.listen(PORT, '127.0.0.1', ok));
});
test.afterAll(async () => {
	await new Promise<void>((ok) => server.close(() => ok()));
});

/** Opens a page with web fonts stubbed (no network) and collects console errors. */
async function open(page: Page, path: string): Promise<string[]> {
	const errors: string[] = [];
	page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
	page.on('pageerror', (e) => errors.push(String(e)));
	await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
	await page.goto(BASE + path);
	await page.waitForLoadState('load');
	return errors;
}

for (const width of [1280, 375]) {
	for (const path of PAGES) {
		test(`${path} at ${width}px: no console errors and no sideways scroll`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			const errors = await open(page, path);
			// Scroll through so reveal-on-scroll blocks are in their final place.
			await page.evaluate(async () => {
				for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 30)); }
				window.scrollTo(0, 0);
			});
			const over = await page.evaluate(() => ({
				doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
				body: document.body.scrollWidth - window.innerWidth
			}));
			expect(over.doc, 'page scrolls sideways').toBeLessThanOrEqual(0);
			expect(over.body, 'body content is wider than the screen').toBeLessThanOrEqual(0);
			expect(errors).toEqual([]);
		});
	}
}

test('every internal link and anchor resolves', async ({ page, request }) => {
	const seen = new Map<string, Set<string>>();
	const broken: string[] = [];
	const idsOf = async (path: string) => {
		if (!seen.has(path)) {
			await open(page, path);
			seen.set(path, new Set(await page.$$eval('[id]', (els) => els.map((e) => e.id))));
		}
		return seen.get(path)!;
	};
	for (const path of PAGES) {
		await open(page, path);
		const hrefs = await page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')!));
		for (const href of new Set(hrefs)) {
			const u = new URL(href, BASE + path);
			if (u.origin !== BASE) continue;
			const target = u.pathname;
			const res = await request.get(BASE + target);
			// A repository link (/owner/repo) is no file: site/worker.js forwards it to the app's board.
			if (!res.ok() && res.status() === 404 && repoTarget(target)) continue;
			if (!res.ok()) { broken.push(`${path} -> ${href} (${res.status()})`); continue; }
			if (u.hash && u.hash !== '#') {
				const ids = await idsOf(target);
				if (!ids.has(decodeURIComponent(u.hash.slice(1)))) broken.push(`${path} -> ${href} (no such anchor)`);
			}
		}
	}
	expect(broken).toEqual([]);
});

test('repository paths forward to the app board; the site own folders and other paths do not', () => {
	expect(repoTarget('/microsoft/vscode')).toBe('/gh/microsoft/vscode');
	expect(repoTarget('/microsoft/vscode/issues/12')).toBe('/gh/microsoft/vscode/issues/12');
	expect(repoTarget('/microsoft/vscode/pull/9')).toBe('/gh/microsoft/vscode/issues/9');
	expect(repoTarget('/acme/app.git')).toBe('/gh/acme/app');
	expect(repoTarget('/acme/app/tree/main/src')).toBe('/gh/acme/app');
	for (const p of ['/', '/acme', '/help/mcp', '/assets/site.css', '/-bad/repo', '/acme/..', '/settings/profile']) expect(repoTarget(p), p).toBeNull();
});

test('see any repository as a board: the box is on the first screen and takes a link or owner/repo', async ({ page }) => {
	for (const [width, height] of [[1280, 800], [375, 812]] as const) {
		await page.setViewportSize({ width, height });
		await open(page, '/');
		const box = page.getByLabel('See any GitHub repository as a board');
		await expect(box).toHaveCount(1);
		await expect(box, `${width}px`).toBeInViewport({ ratio: 1 });
		await expect(page.getByRole('button', { name: 'Open board' }), `${width}px`).toBeInViewport({ ratio: 1 });
		expect((await box.boundingBox())!.height, `${width}px`).toBeGreaterThanOrEqual(44);
	}
	const cases: [string, string][] = [
		['sveltejs/kit', '/sveltejs/kit'],
		['https://github.com/sveltejs/kit', '/sveltejs/kit'],
		['  github.com/sveltejs/kit/  ', '/sveltejs/kit'],
		['https://www.github.com/sveltejs/kit/issues?q=is%3Aopen', '/sveltejs/kit'],
		['https://github.com/sveltejs/kit/tree/main/packages', '/sveltejs/kit'],
		['https://github.com/sveltejs/kit/issues/12#issuecomment-1', '/sveltejs/kit/issues/12'],
		['https://github.com/sveltejs/kit/pull/9/files', '/sveltejs/kit/issues/9'],
		['https://github.com/sveltejs/kit.git', '/sveltejs/kit'],
		['git@github.com:sveltejs/kit.git', '/sveltejs/kit'],
		['ssh://git@github.com/sveltejs/kit.git', '/sveltejs/kit']
	];
	for (const [typed, to] of cases) {
		await open(page, '/');
		await page.getByLabel('See any GitHub repository as a board').fill(typed);
		await page.keyboard.press('Enter');
		await expect(page, typed).toHaveURL(BASE + to);
	}
	await open(page, '/');
	const box = page.getByLabel('See any GitHub repository as a board');
	for (const typed of ['', 'sveltejs', 'https://gitlab.com/a/b', 'github.com/sveltejs', 'owner/../x', 'javascript:alert(1)//x']) {
		await box.fill(typed);
		await page.getByRole('button', { name: 'Open board' }).click();
		await expect(page.locator('#swap-msg'), typed).toContainText('Paste a repository link');
		await expect(page, typed).toHaveURL(`${BASE}/`);
	}
	await box.fill('a');
	await expect(page.locator('#swap-msg')).toContainText('Public repositories open without signing in');
});

test('the privacy notice is final: no draft wording, an operator, a contact and a date', async ({ page }) => {
	for (const path of PAGES) {
		await open(page, path);
		await expect(page.getByText(/privacy notice \(draft\)/i), path).toHaveCount(0);
	}
	await open(page, '/help/privacy.html');
	const doc = page.locator('main');
	await expect(doc).not.toContainText(/draft|not legal advice|not yet reviewed/i);
	await expect(doc).toContainText('run by Bazi (Pizazoo)');
	await expect(doc).toContainText(/Last updated: \d{1,2} \w+ 20\d\d/);
	await expect(doc.locator('a[href="mailto:support@pizazoo.com"]').first()).toBeVisible();
});

test('the pages the landing and comparison pages link to exist', async ({ request }) => {
	for (const p of ['/help/', '/help/self-hosting.html', '/help/mcp.html']) expect((await request.get(BASE + p)).ok(), p).toBe(true);
});

test('help search filters the FAQ and guides as you type', async ({ page }) => {
	await open(page, '/help/');
	const faqs = page.locator('.faq');
	const total = await faqs.count();
	expect(total).toBeGreaterThanOrEqual(30);
	await page.locator('#help-search').fill('webhook');
	const visible = page.locator('.faq:not([hidden])');
	await expect(visible.first()).toBeVisible();
	const shown = await visible.count();
	expect(shown).toBeGreaterThan(0);
	expect(shown).toBeLessThan(total);
	for (const t of await visible.allTextContents()) expect(t.toLowerCase()).toContain('webhook');
	await expect(page.locator('#search-status')).toContainText('result');
	await expect(page.locator('.card[href="self-hosting.html"]')).toBeVisible();
	await expect(page.locator('.card[href="privacy.html"]')).toBeHidden();
	await page.locator('#help-search').fill('qqzzxx');
	await expect(page.locator('#no-results')).toBeVisible();
	await page.locator('#help-search').fill('');
	await expect(faqs.and(page.locator(':not([hidden])'))).toHaveCount(total);
	await expect(page.locator('#no-results')).toBeHidden();
});

test('an FAQ opens and closes with the keyboard, and opens from its link', async ({ page }) => {
	await open(page, '/help/');
	const item = page.locator('#host-webhooks');
	const btn = item.locator('button');
	const answer = item.locator('.ans .in');
	await expect(btn).toHaveAttribute('aria-expanded', 'false');
	await btn.focus();
	await page.keyboard.press('Enter');
	await expect(btn).toHaveAttribute('aria-expanded', 'true');
	await expect(answer).toBeVisible();
	await expect(page).toHaveURL(/#host-webhooks$/);
	await page.keyboard.press('Space');
	await expect(btn).toHaveAttribute('aria-expanded', 'false');

	await page.goto(`${BASE}/help/#delete-account`);
	await expect(page.locator('#delete-account button')).toHaveAttribute('aria-expanded', 'true');
	await expect(page.locator('#delete-account .ans .in')).toBeVisible();
});

test('the limits section is there for the comparison page link', async ({ page }) => {
	await open(page, '/help/#limits');
	const limits = page.locator('#limits');
	await expect(limits).toBeVisible();
	await expect(limits).toContainText('40 to 100');
	await expect(limits).toContainText('$5');
	for (const word of ['private tickets', 'resolutions', 'comments', 'permission schemes', 'adding people', 'github.com']) {
		await expect(limits).toContainText(new RegExp(word, 'i'));
	}
});

test('doc pages: copy buttons and a table of contents that follows the scroll', async ({ page, context }) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await page.setViewportSize({ width: 1280, height: 900 });
	await open(page, '/help/self-hosting.html');
	const copy = page.locator('.code .copy').first();
	await copy.click();
	await expect(copy).toHaveText('Copied');
	expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('git clone');
	await page.locator('#backups').scrollIntoViewIfNeeded();
	await page.evaluate(() => document.getElementById('backups')!.scrollIntoView({ block: 'start' }));
	await expect(page.locator('.toc a[href="#backups"]')).toHaveAttribute('aria-current', 'true');
});
