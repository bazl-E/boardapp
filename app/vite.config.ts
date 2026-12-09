import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	server: {
		port: 5173,
		// Fast UI work: `pnpm dev:ui` on :5173 while `wrangler dev` serves the API on :8787.
		proxy: {
			'/api': { target: 'http://localhost:8787', changeOrigin: false, ws: true }
		}
	}
});
