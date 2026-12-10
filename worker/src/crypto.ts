/** Small Web Crypto helpers: AES-256-GCM for tokens, SHA-256 and HMAC, base64 and hex. */

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64encode(bytes: Uint8Array): string {
	let s = '';
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s);
}
export function b64decode(s: string): Uint8Array {
	const bin = atob(s);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}
export function b64url(bytes: Uint8Array): string {
	return b64encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function hex(bytes: ArrayBuffer | Uint8Array): string {
	return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomBytes(n: number): Uint8Array {
	return crypto.getRandomValues(new Uint8Array(n));
}
/** Random URL-safe secret (default 32 bytes). */
export function randomToken(n = 32): string {
	return b64url(randomBytes(n));
}

export async function sha256Hex(text: string): Promise<string> {
	return hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}
export async function sha256B64url(text: string): Promise<string> {
	return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text))));
}

const keyCache = new Map<string, Promise<CryptoKey>>();
function aesKey(sessionKeyB64: string): Promise<CryptoKey> {
	let k = keyCache.get(sessionKeyB64);
	if (!k) {
		const raw = b64decode(sessionKeyB64);
		if (raw.length !== 32) throw new Error('SESSION_KEY must be 32 bytes, base64');
		k = crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
		keyCache.set(sessionKeyB64, k);
	}
	return k;
}

/**
 * AES-256-GCM. Output: base64(iv[12] || ciphertext+tag). `purpose` (optional) is bound as additional data, so a value
 * made for one use (say the sign-in state cookie) cannot be replayed as another (the MCP consent cookie): decrypting
 * with a different purpose fails. Stored tokens use no purpose (existing rows stay readable).
 */
export async function encryptString(plain: string, sessionKeyB64: string, purpose?: string): Promise<string> {
	const iv = randomBytes(12);
	const ct = new Uint8Array(await crypto.subtle.encrypt(gcm(iv, purpose), await aesKey(sessionKeyB64), enc.encode(plain)));
	const out = new Uint8Array(iv.length + ct.length);
	out.set(iv);
	out.set(ct, iv.length);
	return b64encode(out);
}

function gcm(iv: Uint8Array, purpose?: string): { name: string; iv: Uint8Array; additionalData?: Uint8Array } {
	return purpose ? { name: 'AES-GCM', iv, additionalData: enc.encode(`boardapp:${purpose}`) } : { name: 'AES-GCM', iv };
}

export async function decryptString(cipherB64: string, sessionKeyB64: string, purpose?: string): Promise<string> {
	const data = b64decode(cipherB64);
	const iv = data.slice(0, 12);
	const ct = data.slice(12);
	const pt = await crypto.subtle.decrypt(gcm(iv, purpose), await aesKey(sessionKeyB64), ct);
	return dec.decode(pt);
}

/** GitHub webhook signature check (`X-Hub-Signature-256: sha256=<hex>`), constant time. */
export async function verifyHmacSha256(secret: string, body: ArrayBuffer | string, signatureHeader: string | null | undefined): Promise<boolean> {
	if (!signatureHeader?.startsWith('sha256=')) return false;
	const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const mac = hex(await crypto.subtle.sign('HMAC', key, typeof body === 'string' ? enc.encode(body) : body));
	const given = signatureHeader.slice(7);
	if (given.length !== mac.length) return false;
	let diff = 0;
	for (let i = 0; i < mac.length; i++) diff |= mac.charCodeAt(i) ^ given.charCodeAt(i);
	return diff === 0;
}
