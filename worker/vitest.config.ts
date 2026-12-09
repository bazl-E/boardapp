import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [
		cloudflareTest(async () => {
			const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'));
			return {
				wrangler: { configPath: '../wrangler.jsonc' },
				miniflare: {
					// The pool's bundled workerd lags wrangler's; it supports dates up to 2026-08-22.
					compatibilityDate: '2026-08-22',
					bindings: {
						TEST_MIGRATIONS: migrations,
						SESSION_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
						WEBHOOK_SECRET: 'test',
						GITHUB_CLIENT_ID: 'test',
						GITHUB_CLIENT_SECRET: 'test',
						DEV_MODE: '1'
					}
				}
			};
		})
	],
	test: {
		setupFiles: ['./test/apply-migrations.ts']
	}
});
