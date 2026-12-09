import type { SpaceRoom } from './space-room';

/** Worker bindings (wrangler.jsonc) and secrets (.dev.vars locally, `wrangler secret put` in production). */
export interface Env {
	DB: D1Database;
	SPACE_ROOM: DurableObjectNamespace<SpaceRoom>;
	ASSETS: Fetcher;
	APP_URL: string;
	GITHUB_CLIENT_ID: string;
	GITHUB_CLIENT_SECRET: string;
	/** 32 random bytes, base64. Encrypts GitHub tokens (AES-256-GCM). */
	SESSION_KEY: string;
	/** HMAC secret for GitHub webhook signatures. */
	WEBHOOK_SECRET: string;
	/** "1" locally: allows the plain `session` cookie on http://localhost. */
	DEV_MODE?: string;
	/** Web Push sender keys (VAPID). Public: base64url uncompressed P-256 point; private: base64url scalar d. Push is off without them. */
	VAPID_PUBLIC_KEY?: string;
	VAPID_PRIVATE_KEY?: string;
	/** mailto: or https: contact for push services. */
	VAPID_SUBJECT?: string;
}

export interface SessionUser {
	id: string;
	githubId: number;
	login: string;
	name: string | null;
	avatarUrl: string | null;
}

export interface Session {
	id: string; // sha256 of the cookie secret
	user: SessionUser;
	token: string; // decrypted GitHub access token, never sent to the browser
	scopes: string[];
	expiresAt: string;
	lastSeenAt: string;
}

export type AppEnv = {
	Bindings: Env;
	Variables: { session: Session | null };
};

type BoardappEnv = Env;
declare global {
	// Types `env` from 'cloudflare:test' and 'cloudflare:workers'.
	// eslint-disable-next-line @typescript-eslint/no-namespace
	namespace Cloudflare {
		// eslint-disable-next-line @typescript-eslint/no-empty-object-type
		interface Env extends BoardappEnv {}
	}
}
