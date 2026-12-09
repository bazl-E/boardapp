import { defineConfig } from 'vitest/config';

// Unit tests for the app's plain TypeScript modules (no Svelte compilation needed).
export default defineConfig({
	test: { include: ['test/**/*.test.ts'], environment: 'node' }
});
