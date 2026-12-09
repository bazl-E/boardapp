/**
 * Web Push with Web Crypto only (the Node `web-push` package does not run on Workers).
 * - Payload encryption: RFC 8291 (aes128gcm content coding from RFC 8188, one record).
 * - Sender identity: VAPID, RFC 8292 (ES256 JWT in `Authorization: vapid t=..., k=...`).
 */

export function b64urlEncode(bytes: ArrayBuffer | Uint8Array): string {
	const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	let s = '';
	for (const b of u) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(s: string): Uint8Array {
	const t = s.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

const enc = new TextEncoder();

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
	const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
	return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

/** JWK for a P-256 key from its uncompressed public point (0x04 || x || y) and optional private scalar d. */
function p256Jwk(publicRaw: Uint8Array, d?: Uint8Array): JsonWebKey {
	if (publicRaw.length !== 65 || publicRaw[0] !== 4) throw new Error('Expected an uncompressed P-256 public key (65 bytes)');
	const jwk: JsonWebKey = { kty: 'EC', crv: 'P-256', x: b64urlEncode(publicRaw.slice(1, 33)), y: b64urlEncode(publicRaw.slice(33, 65)), ext: true };
	if (d) jwk.d = b64urlEncode(d);
	return jwk;
}

export interface EphemeralKeys {
	publicRaw: Uint8Array;
	privateKey: CryptoKey;
}

export interface EncryptOptions {
	/** Tests only: fixed salt and sender key pair to reproduce RFC 8291's example. */
	salt?: Uint8Array;
	ephemeral?: { publicRaw: Uint8Array; privateD: Uint8Array };
	recordSize?: number;
}

/**
 * Encrypt a push payload for one subscription (RFC 8291 section 3.4).
 * `p256dh` and `auth` are the subscription's base64url keys.
 */
export async function encryptPayload(plaintext: Uint8Array, p256dh: string, auth: string, opts: EncryptOptions = {}): Promise<Uint8Array> {
	const uaPublic = b64urlDecode(p256dh);
	const authSecret = b64urlDecode(auth);
	const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
	const rs = opts.recordSize ?? 4096;

	let asPublic: Uint8Array;
	let asPrivate: CryptoKey;
	if (opts.ephemeral) {
		asPublic = opts.ephemeral.publicRaw;
		asPrivate = await crypto.subtle.importKey('jwk', p256Jwk(asPublic, opts.ephemeral.privateD), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
	} else {
		const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
		asPublic = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
		asPrivate = pair.privateKey;
	}

	const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
	const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm, asPrivate, 256));

	const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic);
	const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
	const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
	const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

	// One record: plaintext, then the 0x02 delimiter for the last record (no extra padding).
	if (plaintext.length + 1 + 16 > rs) throw new Error('Payload too large for one record');
	const padded = concat(plaintext, new Uint8Array([2]));
	const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
	const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, padded));

	const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
	header.set(salt, 0);
	new DataView(header.buffer).setUint32(16, rs);
	header[20] = asPublic.length;
	header.set(asPublic, 21);
	return concat(header, ciphertext);
}

/* ---------------- VAPID ---------------- */

export interface VapidKeys {
	publicKey: string; // base64url uncompressed point (what the browser's applicationServerKey takes)
	privateKey: string; // base64url 32-byte scalar d
	subject: string; // mailto: or https:
}

/** ES256 JWT for the push service's origin, valid 12 hours (RFC 8292 caps it at 24). */
export async function vapidJwt(audience: string, keys: VapidKeys, now = Date.now()): Promise<string> {
	const header = b64urlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
	const claims = b64urlEncode(enc.encode(JSON.stringify({ aud: audience, exp: Math.floor(now / 1000) + 12 * 3600, sub: keys.subject })));
	const signingKey = await crypto.subtle.importKey('jwk', p256Jwk(b64urlDecode(keys.publicKey), b64urlDecode(keys.privateKey)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
	// Web Crypto returns the raw r || s form JWS wants.
	const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signingKey, enc.encode(`${header}.${claims}`));
	return `${header}.${claims}.${b64urlEncode(sig)}`;
}

export interface PushTarget {
	endpoint: string;
	p256dh: string;
	auth: string;
}

export interface PushPayload {
	title: string;
	body: string;
	url: string;
	tag?: string;
}

/** Build the request a push service expects. Split out so tests can inspect it without sending. */
export async function buildPushRequest(sub: PushTarget, payload: PushPayload, keys: VapidKeys, ttl = 86400): Promise<Request> {
	const body = await encryptPayload(enc.encode(JSON.stringify(payload)), sub.p256dh, sub.auth);
	const jwt = await vapidJwt(new URL(sub.endpoint).origin, keys);
	return new Request(sub.endpoint, {
		method: 'POST',
		headers: {
			authorization: `vapid t=${jwt}, k=${keys.publicKey}`,
			'content-encoding': 'aes128gcm',
			'content-type': 'application/octet-stream',
			ttl: String(ttl),
			urgency: 'normal'
		},
		body
	});
}

/** Send one push. Returns the push service's status (201 on success; 404 or 410 means the subscription is gone). */
export async function sendPush(sub: PushTarget, payload: PushPayload, keys: VapidKeys): Promise<number> {
	const res = await fetch(await buildPushRequest(sub, payload, keys));
	return res.status;
}
