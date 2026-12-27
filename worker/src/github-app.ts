import type { Env } from './env';

/**
 * The two ways to sign in with GitHub:
 * - `oauth`: the OAuth app. GitHub grants it everything the person can reach.
 * - `app`: an optional GitHub App. GitHub lets the person install it on chosen repositories, and its tokens reach
 *   only those (and what is public). Off until GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET and GITHUB_APP_SLUG are
 *   all set. GitHub has no permission that lets a GitHub App reach the Projects of a personal account, so spaces
 *   there need the OAuth sign-in.
 */
export type SignInVia = 'oauth' | 'app';

export interface GitHubClient {
	id: string;
	secret: string;
}

export function githubAppOn(env: Env): boolean {
	return !!(env.GITHUB_APP_CLIENT_ID && env.GITHUB_APP_CLIENT_SECRET && env.GITHUB_APP_SLUG && /^[a-z0-9-]{1,100}$/i.test(env.GITHUB_APP_SLUG));
}

/** The credentials a token of this kind was made with, or null when the GitHub App is not set up (any more). */
export function clientFor(env: Env, via: SignInVia): GitHubClient | null {
	if (via === 'oauth') return { id: env.GITHUB_CLIENT_ID, secret: env.GITHUB_CLIENT_SECRET };
	return githubAppOn(env) ? { id: env.GITHUB_APP_CLIENT_ID!, secret: env.GITHUB_APP_CLIENT_SECRET! } : null;
}

export const viaOf = (v: string | null | undefined): SignInVia => (v === 'app' ? 'app' : 'oauth');

/** GitHub's page to install the app, or to change which repositories it may reach. */
export const installUrl = (env: Env): string | null => (githubAppOn(env) ? `https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new` : null);
