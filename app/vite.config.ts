import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// SvelteKit 3: the project config (formerly svelte.config.js) is passed to the sveltekit() plugin.
export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			preprocess: vitePreprocess(),
			compilerOptions: { runes: true },
			// Single-page app: the Worker serves app/build and falls back to index.html.
			adapter: adapter({ pages: 'build', assets: 'build', fallback: 'index.html', strict: false }),
			// REV-11: the page policy as a meta tag, with a hash for SvelteKit's inline bootstrap script. Keep in step
			// with worker/src/headers.ts appCsp(); frame-ancestors only works as a header, so it is in static/_headers.
			csp: {
				mode: 'hash',
				directives: {
					'default-src': ['self'],
					'script-src': ['self'],
					'style-src': ['self', 'unsafe-inline'],
					'img-src': [
						'self',
						'data:',
						'blob:',
						'https://avatars.githubusercontent.com',
						'https://private-user-images.githubusercontent.com',
						'https://user-images.githubusercontent.com',
						'https://*.githubusercontent.com',
						'https://github.com'
					],
					'media-src': ['self', 'blob:'],
					'font-src': ['self'],
					'connect-src': ['self'],
					'worker-src': ['self'],
					'manifest-src': ['self'],
					'frame-src': ['none'],
					'object-src': ['none'],
					'base-uri': ['none'],
					'form-action': ['self', 'https://github.com']
				}
			}
		})
	],
	server: {
		port: 5173,
		// Fast UI work: `pnpm dev:ui` on :5173 while `wrangler dev` serves the API on :8787.
		proxy: {
			'/api': { target: 'http://localhost:8787', changeOrigin: false, ws: true }
		}
	}
});
