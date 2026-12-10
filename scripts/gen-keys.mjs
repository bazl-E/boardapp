#!/usr/bin/env node
// Generates production secrets in the formats the Worker expects. Output goes to stdout so it can be piped
// straight into `wrangler secret put` without showing on screen (see site/help/self-hosting.html, "Web push keys").
//
//   node scripts/gen-keys.mjs session   SESSION_KEY: 32 random bytes, base64 (AES-256-GCM key)
//   node scripts/gen-keys.mjs webhook   WEBHOOK_SECRET: 32 random bytes, hex
//   node scripts/gen-keys.mjs vapid     two lines: VAPID public key (base64url, uncompressed P-256 point),
//                                       then the private key (base64url scalar d)
import { webcrypto as crypto } from 'node:crypto';

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const kind = process.argv[2];

if (kind === 'session') {
	process.stdout.write(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'));
} else if (kind === 'webhook') {
	process.stdout.write(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex'));
} else if (kind === 'vapid') {
	const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
	const publicRaw = await crypto.subtle.exportKey('raw', pair.publicKey);
	const { d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
	process.stdout.write(`${b64url(publicRaw)}\n${d}\n`);
} else {
	console.error('usage: node scripts/gen-keys.mjs session|webhook|vapid');
	process.exit(2);
}
