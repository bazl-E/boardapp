import { describe, expect, it } from 'vitest';
import { b64urlDecode, b64urlEncode, buildPushRequest, encryptPayload, vapidJwt } from '../src/webpush';

// RFC 8291 section 5 and appendix A.
const RFC = {
	plaintext: 'When I grow up, I want to be a watermelon',
	asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
	asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
	uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
	salt: 'DGv6ra1nlYgDCS1FRnbzlw',
	auth: 'BTBZMqHH6r4Tts7J_aSIgg',
	result:
		'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
		'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
		'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
};

describe('Web Push encryption (RFC 8291)', () => {
	it('reproduces the published example byte for byte', async () => {
		const out = await encryptPayload(new TextEncoder().encode(RFC.plaintext), RFC.uaPublic, RFC.auth, {
			salt: b64urlDecode(RFC.salt),
			ephemeral: { publicRaw: b64urlDecode(RFC.asPublic), privateD: b64urlDecode(RFC.asPrivate) }
		});
		expect(out.length).toBe(144); // section 5 says Content-Length 145, but its own body decodes to 144 octets (86 header + 58)
		expect(b64urlEncode(out)).toBe(RFC.result);
	});

	it('uses a fresh salt and key each time', async () => {
		const a = await encryptPayload(new TextEncoder().encode('hi'), RFC.uaPublic, RFC.auth);
		const b = await encryptPayload(new TextEncoder().encode('hi'), RFC.uaPublic, RFC.auth);
		expect(b64urlEncode(a)).not.toBe(b64urlEncode(b));
		expect(a[20]).toBe(65); // key id length
		expect(new DataView(a.buffer).getUint32(16)).toBe(4096);
	});

	it('refuses a payload larger than one record', async () => {
		await expect(encryptPayload(new Uint8Array(5000), RFC.uaPublic, RFC.auth)).rejects.toThrow(/too large/);
	});
});

async function newVapid() {
	const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
	const pub = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
	const jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey;
	return { keys: { publicKey: b64urlEncode(pub), privateKey: jwk.d!, subject: 'mailto:support@pizazoo.com' }, verifyKey: pair.publicKey };
}

describe('VAPID (RFC 8292)', () => {
	it('signs an ES256 JWT the public key verifies, with aud, exp and sub', async () => {
		const { keys } = await newVapid();
		const now = Date.UTC(2026, 11, 9, 8, 0, 0);
		const jwt = await vapidJwt('https://push.example.net', keys, now);
		const [h, c, s] = jwt.split('.');
		expect(JSON.parse(new TextDecoder().decode(b64urlDecode(h!)))).toEqual({ typ: 'JWT', alg: 'ES256' });
		expect(JSON.parse(new TextDecoder().decode(b64urlDecode(c!)))).toEqual({ aud: 'https://push.example.net', exp: now / 1000 + 12 * 3600, sub: 'mailto:support@pizazoo.com' });
		// Verify with a key imported from the public key alone, as a push service would.
		const pub = await crypto.subtle.importKey('raw', b64urlDecode(keys.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
		const sig = b64urlDecode(s!);
		expect(sig.length).toBe(64);
		expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, sig, new TextEncoder().encode(`${h}.${c}`))).toBe(true);
	});

	it('builds the push request with vapid auth and aes128gcm body', async () => {
		const { keys } = await newVapid();
		const req = await buildPushRequest({ endpoint: 'https://push.example.net/push/abc', p256dh: RFC.uaPublic, auth: RFC.auth }, { title: 'APP-1', body: 'hello', url: '/s/APP/item/1' }, keys);
		expect(req.method).toBe('POST');
		expect(req.headers.get('content-encoding')).toBe('aes128gcm');
		expect(req.headers.get('ttl')).toBe('86400');
		expect(req.headers.get('authorization')).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${keys.publicKey}$`));
		const body = new Uint8Array(await req.arrayBuffer());
		expect(body[20]).toBe(65);
	});
});
