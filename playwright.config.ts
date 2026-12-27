import { readFileSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against the app in mock mode (in-memory API, seed data, no GitHub).
 * Default: a mock build of a snapshot of app/ served by `vite preview` on 4174 (see e2e/serve-mock.sh).
 * E2E_DEV=1: the Vite dev server on 5174 instead (faster start, but reloads when app/ files change).
 * Both ports keep clear of the other workers (5173 for the app dev server, 8787 to 8789 for wrangler).
 * Every test gets a fresh browser context, so a fresh sessionStorage, so a fresh copy of the seed.
 */
const DEV = process.env.E2E_DEV === '1';
// E2E_PORT (or a port number in the gitignored file e2e/.port) lets parallel worktrees test at the same time on
// their own ports.
function portFile(): number {
	try {
		return Number(readFileSync(new URL('./e2e/.port', import.meta.url), 'utf8').trim()) || 0;
	} catch {
		return 0;
	}
}
const PORT = Number(process.env.E2E_PORT) || portFile() || (DEV ? 5174 : 4174);

export default defineConfig({
	testDir: './e2e',
	testMatch: '*.spec.ts',
	testIgnore: 'artifacts/**',
	outputDir: './e2e/artifacts/results',
	timeout: 30_000,
	expect: { timeout: 5_000 },
	fullyParallel: true,
	workers: 2,
	retries: 0,
	reporter: [['list'], ['html', { outputFolder: 'e2e/artifacts/report', open: 'never' }]],
	use: {
		// E2E_CHROME: a Chrome or Chromium already on this machine, instead of the one Playwright downloads.
		launchOptions: process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {},
		baseURL: `http://localhost:${PORT}`,
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
		viewport: { width: 1440, height: 900 }
	},
	projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
	webServer: {
		command: DEV ? `pnpm --filter app exec vite dev --port ${PORT} --strictPort` : 'sh e2e/serve-mock.sh',
		env: { VITE_MOCK: '1', E2E_PORT: String(PORT) },
		url: `http://localhost:${PORT}`,
		reuseExistingServer: false,
		timeout: 120_000
	}
});
