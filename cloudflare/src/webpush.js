// Web Push from the Worker, with nothing but Web Crypto: a message for one
// browser's push subscription, encrypted for it (RFC 8291, aes128gcm, one
// record) and signed with the site's key (VAPID, RFC 8292). The browser's
// push service (Google's for Chrome on Android, Apple's, Mozilla's,
// Microsoft's) passes it on; it costs nothing.
//
// A subscription is what the page's pushManager.subscribe gave:
// { endpoint, keys: { p256dh, auth } }, both keys base64url. The site's key
// pair: the public key (65 bytes, 0x04 || x || y) the page subscribes with,
// as base64url, and its private part d (32 bytes, base64url).

const enc = new TextEncoder();

export function b64u(bytes) {
    let s = "";
    for (const b of bytes)
        s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function unb64u(text) {
    const s = String(text).replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(s + "=".repeat((4 - s.length % 4) % 4));
    return Uint8Array.from(bin, c => c.charCodeAt(0));
}

function concat(...parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
}

async function hkdf(salt, ikm, info, bytes) {
    const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

// A subscription's keys as they must be: a P-256 point and 16 bytes.
export function goodKeys(keys) {
    try {
        const p = unb64u(keys.p256dh), a = unb64u(keys.auth);
        return p.length === 65 && p[0] === 4 && a.length === 16;
    } catch (e) {
        return false;
    }
}

// The body for a subscription: salt, record size, the sender's one-time
// public key, then the text and its end mark (2), encrypted. salt and the
// one-time key pair can be given (the RFC's example); otherwise new ones.
export async function encrypt(sub, text, { salt, pair } = {}) {
    const ua = unb64u(sub.keys.p256dh);
    const auth = unb64u(sub.keys.auth);
    salt = salt || crypto.getRandomValues(new Uint8Array(16));
    pair = pair || await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const as = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    const uaKey = await crypto.subtle.importKey("raw", ua, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, pair.privateKey, 256));
    const ikm = await hkdf(auth, shared, concat(enc.encode("WebPush: info\0"), ua, as), 32);
    const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
    const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
    const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
    const plain = concat(typeof text === "string" ? enc.encode(text) : text, new Uint8Array([2]));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, plain));
    const head = new Uint8Array(21);
    head.set(salt, 0);
    new DataView(head.buffer).setUint32(16, 4096);
    head[20] = as.length;
    return concat(head, as, sealed);
}

// The VAPID key pair as Web Crypto keys, from the two base64url texts.
export async function vapidKeys(publicKey, privateKey) {
    const pub = unb64u(publicKey);
    const d = unb64u(privateKey);
    if (pub.length !== 65 || pub[0] !== 4 || d.length !== 32)
        throw new Error("VAPID keys: a 65-byte public key and a 32-byte private key, base64url");
    const jwk = { kty: "EC", crv: "P-256", x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33)), d: b64u(d), ext: true };
    const sign = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    return { publicKey: b64u(pub), sign };
}

// The Authorization header for an endpoint: a JWT for its origin, good for
// 12 hours, signed ES256 (Web Crypto gives r || s, as a JWT has it).
export async function vapidAuth(keys, endpoint, subject, now = Date.now()) {
    const aud = new URL(endpoint).origin;
    const part = o => b64u(enc.encode(JSON.stringify(o)));
    const unsigned = part({ typ: "JWT", alg: "ES256" }) + "." + part({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject });
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.sign, enc.encode(unsigned)));
    return `vapid t=${unsigned}.${b64u(sig)}, k=${keys.publicKey}`;
}

// One push: {status, gone (the subscription is no more: forget it)}.
// ttl in seconds; topic (32 URL-safe characters at most) makes the push
// service drop an older message with it that's still waiting.
export async function sendPush(keys, subject, sub, text, { ttl = 600, urgency = "normal", topic = "", timeoutMs = 10000 } = {}) {
    const body = await encrypt(sub, text);
    const headers = {
        "Content-Type": "application/octet-stream",
        "Content-Encoding": "aes128gcm",
        "TTL": String(Math.max(0, Math.round(ttl))),
        "Urgency": urgency,
        "Authorization": await vapidAuth(keys, sub.endpoint, subject),
    };
    if (topic)
        headers.Topic = topic;
    let res;
    try {
        res = await fetch(sub.endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
        return { status: 0, gone: false, error: String(e && e.message || e) };
    }
    return { status: res.status, gone: res.status === 404 || res.status === 410 };
}
