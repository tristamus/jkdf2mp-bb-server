// Checks src/webpush.js: the encryption gives RFC 8291's own example byte for
// byte (its Section 5 and Appendix A), and a VAPID header verifies with the
// public key and names the endpoint's origin.
//
//   node test/webpush.mjs

import assert from "node:assert/strict";
import nodeCrypto from "node:crypto";
import { encrypt, vapidKeys, vapidAuth, b64u, unb64u, goodKeys } from "../src/webpush.js";

let failed = 0, passed = 0;
async function check(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`ok    ${name}`);
    } catch (e) {
        failed++;
        console.log(`FAIL  ${name}\n      ${String(e && e.stack || e).split("\n").join("\n      ")}`);
    }
}

const join = s => s.replace(/\s+/g, "");

await check("the RFC 8291 example comes out byte for byte", async () => {
    const asPublic = unb64u(join("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIg Dll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"));
    const asPrivate = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
    const jwk = { kty: "EC", crv: "P-256", x: b64u(asPublic.slice(1, 33)), y: b64u(asPublic.slice(33)), d: asPrivate, ext: true };
    const pair = {
        privateKey: await crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]),
        publicKey: await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, true, []),
    };
    const sub = { endpoint: "https://push.example.net/x", keys: {
        p256dh: join("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
        auth: "BTBZMqHH6r4Tts7J_aSIgg" } };
    assert.ok(goodKeys(sub.keys));
    const body = await encrypt(sub, "When I grow up, I want to be a watermelon", { salt: unb64u("DGv6ra1nlYgDCS1FRnbzlw"), pair });
    // Section 5's body, and Appendix A's header and ciphertext.
    assert.equal(b64u(body), join(`DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
        mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT
        pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN`));
    assert.equal(b64u(body.slice(0, 86)), join("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z 9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml mlMoZIIgDll6e3vCYLocInmYWAmS6Tlz AC8wEqKK6PBru3jl7A8"));
    assert.equal(b64u(body.slice(86)), join("8pfeW0KbunFT06SuDKoJH9Ql87S1QUrd irN6GcG7sFz1y1sqLgVi1VhjVkHsUoEs bI_0LpXMuGvnzQ"));
});

await check("keys that aren't a P-256 point and 16 bytes are refused", async () => {
    assert.equal(goodKeys({ p256dh: b64u(new Uint8Array(65)), auth: b64u(new Uint8Array(16)) }), false, "not a point (no 0x04)");
    assert.equal(goodKeys({ p256dh: "BCVx", auth: "BTBZMqHH6r4Tts7J_aSIgg" }), false);
    assert.equal(goodKeys({ p256dh: 5, auth: null }), false);
});

await check("a VAPID header is a JWT for the endpoint's origin that the public key verifies", async () => {
    const ec = nodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = ec.privateKey.export({ format: "jwk" });
    const pub = new Uint8Array([4, ...unb64u(jwk.x), ...unb64u(jwk.y)]);
    const keys = await vapidKeys(b64u(pub), jwk.d);
    const now = Date.UTC(2026, 11, 9);
    const h = await vapidAuth(keys, "https://fcm.googleapis.com/fcm/send/abc:def", "https://jediknight.zone", now);
    const m = h.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
    assert.ok(m, h);
    assert.equal(m[4], b64u(pub));
    const head = JSON.parse(Buffer.from(unb64u(m[1])).toString());
    const claims = JSON.parse(Buffer.from(unb64u(m[2])).toString());
    assert.deepEqual(head, { typ: "JWT", alg: "ES256" });
    assert.deepEqual(claims, { aud: "https://fcm.googleapis.com", exp: now / 1000 + 12 * 3600, sub: "https://jediknight.zone" });
    const ok = nodeCrypto.verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key: ec.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(unb64u(m[3])));
    assert.ok(ok, "the signature verifies");
    await assert.rejects(vapidKeys(b64u(pub.slice(1)), jwk.d), /65-byte/);
});

console.log(`\n${failed ? `${failed} failed, ` : ""}${passed} passed`);
process.exit(failed ? 1 : 0);
