import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

/** The main config on port 4184 with its own app snapshot (e2e/serve-mock-home.sh), for runs next to the main one. */
export default defineConfig({
	...base,
	outputDir: './e2e/artifacts/results-home',
	reporter: [['list']],
	use: { ...base.use, baseURL: 'http://localhost:4184' },
	// The installed Google Chrome, so no Playwright browser download is needed (metered connection).
	projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chrome', viewport: { width: 1440, height: 900 } } }],
	webServer: { ...(base.webServer as object), command: 'sh e2e/serve-mock-home.sh', url: 'http://localhost:4184', reuseExistingServer: false, timeout: 120_000 }
});
