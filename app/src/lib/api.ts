import { createApiClient } from '@boardapp/shared/api';

/**
 * Typed API client: `api('GET /spaces/:sid', { params: { sid } })`.
 * Base `/api`, cookies included, `X-Boardapp: 1` on every mutating request (added by the shared client).
 * Errors throw `ApiRequestError` (status, code, message, retryAfter).
 */
export const api = createApiClient((input, init) => fetch(input, { ...init, credentials: 'include' }), { base: '/api' });

export { ApiRequestError } from '@boardapp/shared/api';
export type { RouteBody, RouteKey, RouteQuery, RouteResponse } from '@boardapp/shared/api';
