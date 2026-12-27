import type { SpaceRoom } from './space-room';

/** Worker bindings (wrangler.jsonc) and secrets (.dev.vars locally, `wrangler secret put` in production). */
export interface Env {
	DB: D1Database;
	SPACE_ROOM: DurableObjectNamespace<SpaceRoom>;
	ASSETS: Fetcher;
	APP_URL: string;
	GITHUB_CLIENT_ID: string;
	GITHUB_CLIENT_SECRET: string;
	/** Optional GitHub App for signing in with chosen repositories only (github-app.ts). Off unless all three are set. */
	GITHUB_APP_CLIENT_ID?: string;
	GITHUB_APP_CLIENT_SECRET?: string;
	/** The app's name in its address: github.com/apps/<slug>. */
	GITHUB_APP_SLUG?: string;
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
	/** Email provider: `log` (development: kept in D1, shown at /dev/mail, needs DEV_MODE) or `resend`. Unset = email off. */
	MAIL_PROVIDER?: string;
	/** Resend API key (secret). Without it the `resend` provider is off. */
	RESEND_API_KEY?: string;
	/** Brevo (MAIL_PROVIDER=brevo): an API key from Brevo, SMTP & API, API keys. */
	BREVO_API_KEY?: string;
	/** Sender, e.g. `boardapp <notifications@example.com>` (a domain verified at Resend). */
	MAIL_FROM?: string;
	/** `on` turns customer tickets on (handlers/tickets.ts). Anything else, or unset: off, and their routes answer 404. */
	TICKETS?: string;
	/**
	 * Optional Workers Rate Limiting bindings (free, see the self-hosting guide, "Rate limits"). Without them the Worker counts
	 * requests per isolate in memory (ratelimit.ts).
	 */
	RATE_LIMIT_SESSION?: RateLimitBinding;
	RATE_LIMIT_IP?: RateLimitBinding;
	RATE_LIMIT_SIGNIN?: RateLimitBinding;
}

/** The Workers Rate Limiting binding (`ratelimits` in wrangler.jsonc). */
export interface RateLimitBinding {
	limit(o: { key: string }): Promise<{ success: boolean }>;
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
	/** The GitHub app the token came from (github-app.ts). */
	via: 'oauth' | 'app';
	expiresAt: string;
	lastSeenAt: string;
	/** Sign-in time (30-day absolute limit). */
	createdAt?: string;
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
