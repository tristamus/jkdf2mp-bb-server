// Checks game alerts (src/alerts.js, src/alerts-sw.js): subscriptions
// (only push services' addresses, good keys, the page's own origin, a
// cap), who gets a game's first alert and when (30 s after a person, 2 or
// more people, the game, quiet at night, Mute 1 hour), only one per game,
// the quiet changes after it on Android and none on an iPhone, who won,
// "Game over", dropping subscriptions the push service says are gone, the
// test alert, a lobby that restarts, and the service worker. Runs the Lobby
// in Node.js on test/cfstub.mjs with push services stood in for by a fetch
// that decrypts each push with the subscription's own keys, as a browser
// does (RFC 8291), and time moved on by hand.
//
//   node test/alerts.mjs
//
// It prints a line for each check and exits 1 if one fails.

import assert from "node:assert/strict";
import nodeCrypto from "node:crypto";
import vm from "node:vm";
import { register } from "node:module";
import { DatabaseSync } from "node:sqlite";

const stubUrl = new URL("./cfstub.mjs", import.meta.url).href;
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, next) {
    if (specifier === "cloudflare:workers")
        return { url: ${JSON.stringify(stubUrl)}, shortCircuit: true };
    const r = await next(specifier, context);
    return r.url.endsWith(".js") ? { ...r, format: "module" } : r;
}`));
const { FakeStorage, FakeCtx } = await import("./cfstub.mjs");
const lobbyModule = await import("../src/lobby.js");
const { Lobby } = lobbyModule;
const { alertText, alertsFiles, pushAddress, applePush, quietNow, choices } = await import("../src/alerts.js");
const { serviceWorker, SW_JS } = await import("../src/alerts-sw.js");
const { b64u } = await import("../src/webpush.js");

const logged = [];
const realLog = console.log;
console.log = (...a) => {
    const line = a.join(" ");
    if (/^(relay|ladder|discord|alerts):/.test(line)) {
        logged.push(line);
        if (process.env.VERBOSE)
            realLog(line);
    } else {
        realLog(...a);
    }
};

const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;
const SEC = 1000, MIN = 60 * SEC;

let failed = 0, passed = 0;
async function check(name, fn) {
    logged.length = 0;
    pushes.reset();
    try {
        await fn();
        passed++;
        console.log(`ok    ${name}`);
    } catch (e) {
        failed++;
        console.log(`FAIL  ${name}\n      ${String(e && e.stack || e).split("\n").join("\n      ")}`);
    }
}

// A browser's push subscription: its key pair and secret, as
// pushManager.subscribe makes them.
let subN = 0;
function newSub(kind = "fcm") {
    const ecdh = nodeCrypto.createECDH("prime256v1");
    ecdh.generateKeys();
    const pub = ecdh.getPublicKey();
    const auth = nodeCrypto.randomBytes(16);
    const base = kind === "apple" ? "https://web.push.apple.com/Q" : kind === "mozilla" ? "https://updates.push.services.mozilla.com/wpush/v2/g" :
                 "https://fcm.googleapis.com/fcm/send/c";
    const endpoint = `${base}${++subN}x${nodeCrypto.randomBytes(12).toString("hex")}`;
    return { ecdh, pub, auth, endpoint, json: { endpoint, expirationTime: null, keys: { p256dh: b64u(pub), auth: b64u(auth) } } };
}

// A push's body as the browser reads it (RFC 8291).
function decrypt(sub, body) {
    const b = Buffer.from(body);
    const salt = b.subarray(0, 16);
    assert.equal(b.readUInt32BE(16), 4096, "record size");
    const n = b[20];
    const as = b.subarray(21, 21 + n);
    const ct = b.subarray(21 + n);
    const hk = (s, ikm, info, len) => Buffer.from(nodeCrypto.hkdfSync("sha256", ikm, s, info, len));
    const shared = sub.ecdh.computeSecret(as);
    const ikm = hk(sub.auth, shared, Buffer.concat([Buffer.from("WebPush: info\0"), sub.pub, as]), 32);
    const cek = hk(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
    const nonce = hk(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
    const d = nodeCrypto.createDecipheriv("aes-128-gcm", cek, nonce);
    d.setAuthTag(ct.subarray(ct.length - 16));
    const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
    let end = plain.length - 1;
    while (end >= 0 && plain[end] === 0)
        end--;
    assert.equal(plain[end], 2, "one record, the last");
    return JSON.parse(plain.subarray(0, end).toString("utf8"));
}

// The push services: every push is kept; answers can be set by hand.
const pushes = {
    reset() {
        this.calls = [];
        this.answers = [];
        this.answerFor = new Map();
    },
    async fetch(url, init) {
        url = String(url);
        assert.ok(pushAddress(url), `a push to ${url}`);
        assert.equal(init.method, "POST");
        this.calls.push({ url, headers: init.headers, body: init.body, at: Date.now() });
        // Answers for one subscription (pushes go out side by side), else
        // the next of answers.
        const mine = this.answerFor.get(url);
        const status = (mine && mine.length ? mine.shift() : this.answers.shift()) || 201;
        return { ok: status >= 200 && status < 300, status };
    },
    to(sub) {
        return this.calls.filter(c => c.url === sub.endpoint).map(c => ({ ...c, msg: decrypt(sub, c.body) }));
    },
};
pushes.reset();
globalThis.fetch = (url, init) => pushes.fetch(url, init);

// D1 as the lobby uses it (as test/ladder.mjs has it).
class FakeD1 {
    constructor() {
        this.db = new DatabaseSync(":memory:");
    }
    prepare(sql) {
        return new FakeStatement(this, sql, []);
    }
    async batch(statements) {
        this.db.exec("BEGIN");
        try {
            const out = statements.map(s => s.now());
            this.db.exec("COMMIT");
            return out;
        } catch (e) {
            this.db.exec("ROLLBACK");
            throw e;
        }
    }
}
class FakeStatement {
    constructor(d1, sql, args) {
        Object.assign(this, { d1, sql, args });
    }
    bind(...args) {
        return new FakeStatement(this.d1, this.sql, args);
    }
    now() {
        const st = this.d1.db.prepare(this.sql);
        if (/^\s*(SELECT|WITH)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql))
            return { success: true, results: st.all(...this.args).map(r => ({ ...r })) };
        st.run(...this.args);
        return { success: true, results: [] };
    }
    async first() {
        return this.now().results[0] ?? null;
    }
    async all() {
        return this.now();
    }
    async run() {
        return this.now();
    }
}

function entry({ name = "t_Room", episode = "JK1MP", map = "m2.jkl", password = "", maxRank = 4 } = {}) {
    const b = Buffer.alloc(240);
    b.writeUInt32LE(0x4a4b4852, 8);
    b.writeInt32LE(8, 16);
    b.write(name, 24, "utf16le");
    b.write(episode, 88, "latin1");
    b.write(map, 120, "latin1");
    b.write(password, 152, "utf16le");
    b.writeInt32LE(password ? 0x400 | 0x8 : 0x8, 216);
    b.writeInt32LE(10, 224);
    b.writeInt32LE(maxRank, 236);
    return b.toString("hex");
}
const b64 = text => Buffer.from(text, "utf8").toString("base64");
const hexPw = text => Buffer.from(text, "utf16le").toString("hex");
const KEYS = ["a", "b", "c", "d", "e", "f"].map(c => c.repeat(32));

const PAGE = `var ROOM_PICTURES = {
        'nar-shaddaa': 'rooms/nar-shaddaa.df7543fa.webp',
        'sith-asteroid': 'rooms/sith-asteroid.b6474833.jpg',
        'bespin-demo': 'rooms/bespin-demo.8b363cd3.webp'
      };`;

// The site's key pair, as ALERTS_VAPID has it.
function vapid() {
    const ec = nodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = ec.privateKey.export({ format: "jwk" });
    const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
    return { text: `${b64u(pub)} ${jwk.d}`, pub: b64u(pub), publicKey: ec.publicKey };
}
const VAPID = vapid();
const SITE = "https://beta.example.test";

function newEnv(more = {}) {
    return {
        LADDER: new FakeD1(), SITE: "", MOVED_FROM: "", MATCH_LINKS: SITE,
        ASSETS: { fetch: async () => ({ ok: true, text: async () => PAGE }) },
        ALERTS_VAPID: VAPID.text,
        ...more,
    };
}

class World {
    constructor(env, storage = new FakeStorage()) {
        this.env = env;
        this.storage = storage;
    }
    async start(sockets = []) {
        this.ctx = new FakeCtx(this.storage, sockets);
        this.lobby = new Lobby(this.ctx, this.env);
        // Turns are taken by hand (turn), not by the timer.
        this.lobby.discord.later = () => {};
        this.lobby.alerts.later = () => {};
        await this.ctx.ready;
        await this.flush();
        return this;
    }
    async connect() {
        await this.lobby.fetch(new Request("https://lobby.test/relay?net=0&pw=1"));
        const ws = this.ctx.sockets.at(-1);
        ws.take();
        return ws;
    }
    say(ws, line) {
        return this.lobby.webSocketMessage(ws, line);
    }
    async flush() {
        for (let i = 0; i < 20; i++)
            await new Promise(r => setImmediate(r));
        await this.lobby.ladder.queue;
    }
    // The alerts' look at the games, and the pushes it sends then.
    async turn(ms = 0) {
        skew += ms;
        this.lobby.alerts.turn();
        await this.sent();
        for (let i = 0; i < 20 && this.lobby.alerts.queue.length; i++) {
            this.lobby.alerts.pump();
            await this.sent();
        }
    }
    // Until the pushes out are answered (their encryption takes real time).
    async sent() {
        await this.flush();
        for (let i = 0; i < 400 && this.lobby.alerts.out; i++)
            await new Promise(r => setTimeout(r, 5));
        await this.flush();
    }
    async api(path, body, { origin = SITE, method = "POST" } = {}) {
        const headers = { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7" };
        if (origin)
            headers.Origin = origin;
        const res = await this.lobby.fetch(new Request(SITE + path, { method, headers, body: method === "GET" ? undefined : JSON.stringify(body) }));
        await this.flush();
        return { status: res.status, body: JSON.parse(res.body) };
    }
    async subscribe(sub, prefs = {}) {
        const r = await this.api("/alerts/subscribe", { sub: sub.json, tz: "UTC", ...prefs });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        return r.body;
    }
    async host(name, opts = {}) {
        const ws = await this.connect();
        await this.say(ws, `hello ${opts.game || "jk1"} ${b64(name)}`);
        await this.say(ws, "host " + entry(opts));
        const out = ws.take();
        assert.match(out[0] || "", /^hosted \d+$/, `host: ${out}`);
        return new Game(this, ws, Number(out[0].split(" ")[1]), 1, opts);
    }
    async join(name, host, opts = {}) {
        const ws = await this.connect();
        await this.say(ws, `hello ${opts.game || "jk1"} ${b64(name)}`);
        await this.say(ws, `join ${host.room}` + (opts.password ? " " + hexPw(opts.password) : ""));
        const seat = ws.take().find(l => l.startsWith("seat "));
        assert.ok(seat, `${name} got no seat`);
        return new Game(this, ws, host.room, Number(seat.split(" ")[2]), { ...host.opts, ...opts });
    }
}

class Game {
    constructor(world, ws, room, id, opts) {
        Object.assign(this, { world, ws, room, id, opts, n: 0, lv: 1, since: Date.now(), pk: opts.pk ?? null });
    }
    report(more = {}) {
        const r = {
            v: 1, lv: this.lv, map: this.opts.map || "m2.jkl", title: this.opts.title || "Nar Shaddaa Loading Terminal",
            t: Date.now() - this.since, build: "abc1234", ev: [], ...more,
        };
        if (this.pk)
            r.pk = this.pk;
        return this.world.say(this.ws, "match " + b64(JSON.stringify(r)));
    }
    saw(kills, more = {}) {
        return this.report({ ev: kills.map(([victim, killer, kind = 0, ago = 0]) => [++this.n, ago, victim, killer, kind]), ...more });
    }
}

// A kill everyone saw; the host's report has its scoreboard.
async function killAll(games, victim, killer, kind = 1) {
    const H = games[0];
    H.tally = H.tally || new Map(games.map(g => [g.id, [g.id, 0, 0, 0, 0, 0]]));
    const k = H.tally.get(killer), v = H.tally.get(victim);
    if (k && killer !== victim) {
        k[1]++;
        k[2]++;
    }
    v[3]++;
    for (const g of games)
        await g.saw([[victim, killer, g.id === victim ? kind : 0]], g === H ? { sb: [...H.tally.values()] } : {});
}

// A room of players (names, the host first) whose games report a match.
async function room(w, names, opts = {}) {
    const H = await w.host(names[0], { pk: KEYS[0], ...opts });
    const all = [H];
    for (const [i, n] of names.slice(1).entries())
        all.push(await w.join(n, H, { pk: KEYS[i + 1], password: opts.password, game: opts.game }));
    const rules = { mode: opts.mode || 0x10, sl: opts.sl ?? 25, tl: opts.tl || 0 };
    for (const g of all) {
        g.since = Date.now();
        await g.report({ rules });
    }
    await w.turn(0);
    return { H, all, rules };
}

// A time zone where it's night now, and one where it's day.
function zones() {
    let night = "", day = "";
    for (let h = -14; h <= 12; h++) {
        const tz = h === 0 ? "Etc/GMT" : `Etc/GMT${h > 0 ? "+" : "-"}${Math.abs(h)}`;
        if (quietNow(tz, Date.now()))
            night = night || tz;
        else
            day = day || tz;
    }
    return { night, day };
}

await check("the service worker, app manifest and icons are served; nothing else", async () => {
    const get = p => alertsFiles(new Request("https://x.test" + p), new URL("https://x.test" + p));
    const sw = get("/sw.js");
    assert.equal(sw.headers["Content-Type"], "text/javascript; charset=utf-8");
    assert.equal(sw.headers["Cache-Control"], "no-cache");
    new vm.Script(sw.body);
    assert.match(sw.body, /showNotification/);
    assert.doesNotMatch(sw.body, /addEventListener\("fetch"/, "no fetch handler: it never stands between the page and its files");
    const m = JSON.parse(get("/app.webmanifest").body);
    assert.equal(m.display, "standalone", "an iPhone's Home Screen app needs it for alerts");
    assert.deepEqual(m.icons.map(i => i.sizes), ["192x192", "512x512", "512x512"]);
    for (const i of m.icons) {
        const png = get(i.src);
        assert.equal(png.headers["Content-Type"], "image/png");
        assert.deepEqual([...png.body.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    }
    assert.ok(get("/icons/apple-touch-icon.png") && get("/icons/badge-96.png") && get("/icons/badge-ojk-96.png"));
    assert.equal(get("/icons/nope.png"), null);
    assert.equal(get("/icons/"), null);
    assert.equal(get("/sw.jsx"), null);
    const post = alertsFiles(new Request("https://x.test/sw.js", { method: "POST" }), new URL("https://x.test/sw.js"));
    assert.equal(post.status, 405);
    // Through the Worker: served before the page's files.
    const res = await lobbyModule.default.fetch(new Request("https://x.test/app.webmanifest"), newEnv(), {});
    assert.equal(res.headers["Content-Type"], "application/manifest+json");
});

await check("only push services' addresses with good keys, from the site's own pages, are taken", async () => {
    const w = await new World(newEnv()).start();
    assert.deepEqual((await w.api("/alerts/key", null, { method: "GET" })).body, { key: VAPID.pub });
    const s = newSub();
    const bad = { ...s.json, endpoint: "https://evil.example/push/1" };
    assert.equal((await w.api("/alerts/subscribe", { sub: bad })).status, 400, "not a push service");
    assert.equal((await w.api("/alerts/subscribe", { sub: { ...s.json, endpoint: "http://fcm.googleapis.com/fcm/send/x" } })).status, 400);
    assert.equal((await w.api("/alerts/subscribe", { sub: { ...s.json, endpoint: "https://fcm.googleapis.com:8443/x" } })).status, 400);
    assert.equal((await w.api("/alerts/subscribe", { sub: { ...s.json, keys: { p256dh: "AAAA", auth: s.json.keys.auth } } })).status, 400);
    assert.equal((await w.api("/alerts/subscribe", { sub: s.json }, { origin: "https://other.example" })).status, 403);
    assert.equal((await w.api("/alerts/subscribe", { sub: s.json }, { method: "PUT" })).status, 405);
    assert.equal((await w.api("/alerts/nope", {})).status, 404);
    const ok = await w.subscribe(s);
    assert.deepEqual(ok.choices, { jk1: true, mots: true, two: true, quiet: false, muted: 0 }, "the panel's defaults");
    await w.subscribe(s, { two: false, mots: false });
    assert.equal(w.lobby.alerts.subs.size, 1, "the same browser again is the same subscription");
    assert.deepEqual((await w.api("/alerts/me", { endpoint: s.endpoint })).body.choices, { jk1: true, mots: false, two: false, quiet: false, muted: 0 });
    assert.equal((await w.api("/alerts/subscribe", { sub: s.json, jk1: false, mots: false })).body.off, true, "neither game: off");
    assert.equal(w.lobby.alerts.subs.size, 0);
    assert.equal((await w.api("/alerts/me", { endpoint: s.endpoint })).status, 404);
    for (const k of ["fcm", "apple", "mozilla"])
        await w.subscribe(newSub(k));
    assert.ok(pushAddress("https://wns2-bl2p.notify.windows.com/w/?token=abc"), "Edge's");
    assert.equal(pushAddress("https://notify.windows.com.evil.example/x"), false);
    assert.equal(pushAddress("https://fcm.googleapis.com.evil.example/x"), false);
    assert.ok(applePush("https://web.push.apple.com/abc") && !applePush("https://fcm.googleapis.com/fcm/send/x"));
    // New ones from one address: 10 in 10 minutes.
    let refused = 0;
    for (let i = 0; i < 12; i++)
        refused += (await w.api("/alerts/subscribe", { sub: newSub().json })).status === 429;
    assert.equal(refused, 6, "4 before + 6 more, then refused");
    // Without the key: off, and the page shows no Game alerts button.
    const off = await new World(newEnv({ ALERTS_VAPID: "" })).start();
    assert.equal((await off.api("/alerts/key", null, { method: "GET" })).status, 404);
    assert.equal((await off.api("/alerts/subscribe", { sub: newSub().json })).status, 404);
    const broken = await new World(newEnv({ ALERTS_VAPID: "abc def" })).start();
    assert.equal((await broken.api("/alerts/key", null, { method: "GET" })).status, 404);
    assert.ok(logged.some(l => /^alerts: off, ALERTS_VAPID isn't a key pair/.test(l)));
});

await check("a game's first alert: 30 s after a person, with 2 or more people unless asked for 1, once for each phone", async () => {
    const w = await new World(newEnv()).start();
    const two = newSub(), one = newSub(), apple = newSub("apple");
    await w.subscribe(two);
    await w.subscribe(one, { two: false });
    await w.subscribe(apple);
    const H = await w.host("Raven", { pk: KEYS[0] });
    await w.turn(0);
    await w.turn(20 * SEC);
    assert.equal(pushes.calls.length, 0, "not within 30 s");
    await w.turn(11 * SEC);
    assert.equal(pushes.calls.length, 1, "only the one that wants games of 1");
    const [first] = pushes.to(one);
    assert.equal(first.msg.k, "start");
    assert.equal(first.msg.t, "Raven is hosting Nar Shaddaa Loading Terminal");
    assert.equal(first.msg.b, "Jedi Knight · waiting for players, 1/8");
    assert.equal(first.msg.g, `game-${H.room}`);
    assert.equal(first.msg.u, `/#watch-${H.room}`, "tapping it: the live scores");
    assert.equal(first.msg.w, `/#watch-${H.room}-game`, "its Watch: into the game");
    assert.equal(first.msg.i, "/rooms/nar-shaddaa.df7543fa.webp", "the card's picture, on the site the alert came from");
    assert.equal(first.headers.Urgency, "high");
    assert.equal(first.headers.TTL, "900");
    assert.equal(first.headers.Topic, undefined, "a start never takes the place of another push");
    assert.match(first.headers.Authorization, new RegExp(`^vapid t=[^ ]+, k=${VAPID.pub}$`));
    assert.equal(first.headers["Content-Encoding"], "aes128gcm");
    const Mara = await w.join("Mara", H, { pk: KEYS[1] });
    for (const g of [H, Mara]) {
        g.since = Date.now();
        await g.report({ rules: { mode: 0x10, sl: 25, tl: 0 } });
    }
    await w.turn(1 * SEC);
    assert.equal(pushes.to(one).length, 1, "never a second alert for one game");
    const [t] = pushes.to(two), [a] = pushes.to(apple);
    assert.equal(t.msg.t, "Live now: Nar Shaddaa Loading Terminal");
    assert.equal(t.msg.b, "Jedi Knight · Free-for-all, first to 25 · 2/8 playing\nRaven, Mara", "names until there's a scoreboard");
    assert.equal(a.msg.t, t.msg.t, "an iPhone gets the same first alert");
    await w.turn(10 * SEC);
    await w.turn(10 * SEC);
    assert.equal(pushes.calls.length, 3, "one each");
});

await check("password rooms, bot rooms, rooms that can't be watched, other games, muted and quiet phones get nothing", async () => {
    const w = await new World(newEnv()).start();
    const { night, day } = zones();
    assert.ok(night && day, "zones");
    const any = newSub(), motsOnly = newSub(), sleepy = newSub(), awake = newSub(), muted = newSub();
    await w.subscribe(any);
    await w.subscribe(motsOnly, { jk1: false });
    await w.subscribe(sleepy, { quiet: true, tz: night });
    await w.subscribe(awake, { quiet: true, tz: day });
    await w.subscribe(muted);
    const m = await w.api("/alerts/mute", { endpoint: muted.endpoint, hours: 1 });
    assert.ok(m.body.until > Date.now() + 59 * MIN);
    await room(w, ["Raven", "Mara"], { password: "sesame" });
    await room(w, ["Bot_Red", "Bot_Blue"]);
    await w.turn(31 * SEC);
    assert.equal(pushes.calls.length, 0, "no password rooms, no bot rooms");
    const { H } = await room(w, ["Kell", "Jan"]);
    await w.turn(31 * SEC);
    assert.equal(pushes.to(any).length, 1);
    assert.equal(pushes.to(awake).length, 1, "day where it is");
    assert.equal(pushes.to(sleepy).length, 0, "night where it is");
    assert.equal(pushes.to(motsOnly).length, 0, "a Jedi Knight game");
    assert.equal(pushes.to(muted).length, 0, "muted for an hour");
    await w.api("/alerts/mute", { endpoint: muted.endpoint, hours: 0 });
    await w.turn(1 * SEC);
    assert.equal(pushes.to(muted).length, 1, "unmuted: the game is still on");
    const mots = await room(w, ["Rahn", "Mara"], { game: "mots", episode: "JKM_MP" });
    await w.turn(31 * SEC);
    assert.equal(pushes.to(motsOnly).length, 1, "a Mysteries of the Sith game");
    assert.match(pushes.to(motsOnly)[0].msg.b, /^Mysteries of the Sith · /);
    assert.ok(H && mots);
});

await check("Android gets the same notification changed quietly as it goes, then who won; an iPhone only the first", async () => {
    const w = await new World(newEnv()).start();
    const droid = newSub(), apple = newSub("apple");
    await w.subscribe(droid);
    await w.subscribe(apple);
    const { H, all, rules } = await room(w, ["Raven", "Mara", "Kell"], { tl: 20, mode: 0x10 | 0x8 });
    await w.turn(31 * SEC);
    assert.equal(pushes.calls.length, 2);
    await killAll(all, 2, 1);
    await w.turn(30 * SEC);
    assert.equal(pushes.calls.length, 2, "not 2 minutes since the last");
    skew += 90 * SEC;
    await killAll(all, 3, 1);
    await w.turn(1 * SEC);
    const live = pushes.to(droid).slice(1);
    assert.equal(live.length, 1, "one quiet change");
    assert.equal(live[0].msg.k, "live");
    assert.equal(live[0].msg.g, `game-${H.room}`, "the same tag: it takes the first's place");
    assert.match(live[0].msg.b, /^Jedi Knight · Free-for-all, first to 25 · 3\/8 playing\n2 of 20 min played · Raven 2 · Mara 0 · Kell 0$/);
    assert.equal(live[0].headers.Urgency, "normal");
    assert.equal(live[0].headers.Topic, `g${H.room}`, "an older change still waiting is dropped");
    await w.turn(3 * MIN);
    assert.equal(pushes.to(droid).length, 2, "nothing new to say: nothing sent");
    await killAll(all, 1, 3);
    await H.report({ end: "level", rules });
    for (const g of all.slice(1))
        await g.report({ end: "level" });
    await w.turn(1 * SEC);
    assert.equal(pushes.to(droid).length, 2, "waits a little for its match's page");
    w.lobby.alerts.matchSaved(H.room, 77, { counted: 1 });
    await w.turn(1 * SEC);
    const over = pushes.to(droid).at(-1);
    assert.equal(over.msg.k, "over");
    assert.equal(over.msg.t, "Raven won Nar Shaddaa Loading Terminal");
    assert.match(over.msg.b, /^2 to 1 · [0-9]+ min · Jedi Knight\nRaven 2 · Kell 1 · Mara 0$/);
    assert.equal(over.msg.m, "/match/77");
    assert.equal(over.msg.u, "/match/77", "a tap opens the match's page");
    assert.equal(over.msg.w, undefined, "no Watch once it's over");
    assert.equal(pushes.to(apple).length, 1, "an iPhone: the first only");
    // Its room closes: it already says who won.
    for (const g of [...all].reverse())
        await w.say(g.ws, "leave");
    await w.turn(1 * SEC);
    assert.equal(pushes.to(droid).length, 3);
    assert.equal(w.lobby.alerts.games.size, 0, "forgotten");
    assert.equal([...w.storage.m.keys()].filter(k => k.startsWith("al:g:")).length, 0);
});

await check("a level over with no match page says who won after 20 s; a room that closes while live says Game over", async () => {
    const w = await new World(newEnv()).start();
    const droid = newSub();
    await w.subscribe(droid);
    const a = await room(w, ["Raven", "Mara"]);
    const b = await room(w, ["Kell", "Jan"]);
    await w.turn(31 * SEC);
    skew += 3 * MIN;
    await killAll(a.all, 2, 1);
    await a.H.report({ end: "level", rules: a.rules });
    await a.all[1].report({ end: "level" });
    await w.turn(0);
    await w.turn(10 * SEC);
    assert.equal(pushes.to(droid).length, 2);
    await w.turn(9 * SEC);
    assert.equal(pushes.to(droid).length, 2, "19 s: still waiting for its match's page");
    await w.turn(2 * SEC);
    const over = pushes.to(droid).at(-1);
    assert.equal(over.msg.t, "Raven won Nar Shaddaa Loading Terminal");
    assert.equal(over.msg.m, undefined);
    assert.equal(over.msg.u, "/");
    for (const g of [...b.all].reverse())
        await w.say(g.ws, "leave");
    await w.turn(1 * SEC);
    const end = pushes.to(droid).at(-1);
    assert.equal(end.msg.k, "end");
    assert.equal(end.msg.g, `game-${b.H.room}`);
    assert.match(end.msg.t, /^Game over: Nar Shaddaa Loading Terminal$/);
    assert.match(end.msg.b, /^Jedi Knight · [0-9]+ min\nKell, Jan$/);
    assert.equal(end.headers.TTL, "1800");
});

await check("a subscription the push service says is gone is dropped; one refused 3 times too", async () => {
    const w = await new World(newEnv()).start();
    const gone = newSub(), refused = newSub(), fine = newSub();
    await w.subscribe(gone);
    await w.subscribe(refused);
    await w.subscribe(fine);
    pushes.answerFor.set(gone.endpoint, [410]);
    pushes.answerFor.set(refused.endpoint, [403, 403, 403]);
    await room(w, ["Raven", "Mara"]);
    await w.turn(31 * SEC);
    assert.equal(w.lobby.alerts.subs.size, 2, "410: gone");
    assert.equal(w.lobby.alerts.subs.get([...w.lobby.alerts.subs.keys()].find(id => w.lobby.alerts.subs.get(id).ep === refused.endpoint)).fails, 1);
    assert.equal([...w.storage.m.keys()].filter(k => k.startsWith("al:s:")).length, 2);
    for (let i = 0; i < 2; i++) {
        await room(w, ["Kell" + i, "Jan" + i]);
        await w.turn(31 * SEC);
    }
    assert.deepEqual([...w.lobby.alerts.subs.values()].map(s => s.ep), [fine.endpoint], "403 three times in a row: dropped");
    assert.equal(pushes.to(fine).length, 3);
});

await check("a test alert goes at once, at most once a minute, and says plainly what it is", async () => {
    const w = await new World(newEnv()).start();
    const s = newSub();
    await w.subscribe(s);
    const r = await w.api("/alerts/test", { endpoint: s.endpoint });
    assert.deepEqual(r.body, { ok: true, status: 201 });
    const [p] = pushes.to(s);
    assert.equal(p.msg.k, "test");
    assert.equal(p.msg.t, "Game alerts are on");
    // No promise of a game to watch: Chrome flagged that as possible spam.
    assert.ok(!/tap|watch/i.test(p.msg.b), p.msg.b);
    assert.equal((await w.api("/alerts/test", { endpoint: s.endpoint })).status, 429);
    skew += 30 * SEC;
    assert.equal((await w.api("/alerts/test", { endpoint: s.endpoint })).status, 429);
    skew += 31 * SEC;
    pushes.answers = [410];
    const g = await w.api("/alerts/test", { endpoint: s.endpoint });
    assert.equal(g.status, 502);
    assert.equal(w.lobby.alerts.subs.size, 0, "gone");
    assert.equal((await w.api("/alerts/test", { endpoint: newSub().endpoint })).status, 404);
    assert.equal((await w.api("/alerts/unsubscribe", { endpoint: s.endpoint })).body.ok, true);
});

await check("a lobby that restarts sends no second alert, and a game that closed meanwhile says Game over", async () => {
    const storage = new FakeStorage();
    const w = await new World(newEnv(), storage).start();
    const s = newSub();
    await w.subscribe(s);
    const a = await room(w, ["Raven", "Mara"]);
    await room(w, ["Kell", "Jan"]);
    await w.turn(31 * SEC);
    assert.equal(pushes.to(s).length, 2);
    // Room a's game goes while the lobby is away: it comes back without it.
    storage.m.delete("room:" + a.H.room);
    storage.m.delete("seats:" + a.H.room);
    const sockets = w.ctx.sockets.filter(ws => ![a.H.ws, a.all[1].ws].includes(ws));
    const w2 = await new World(w.env, storage).start(sockets);
    await w2.turn(0);
    await w2.turn(10 * SEC);
    const all = pushes.to(s);
    assert.equal(all.length, 3, JSON.stringify(all.map(p => p.msg.k)));
    assert.equal(all[2].msg.k, "end");
    assert.equal(all[2].msg.g, `game-${a.H.room}`);
    assert.equal(all[2].msg.t, "Game over: Nar Shaddaa Loading Terminal");
    assert.equal(w2.lobby.alerts.subs.size, 1);
    // A new key: every subscription made with the old one is gone.
    const w3 = await new World(newEnv({ ALERTS_VAPID: vapid().text, LADDER: w.env.LADDER }), storage).start(sockets);
    assert.equal(w3.lobby.alerts.subs.size, 0);
});

await check("the words: levels and names that are links, teams, ties, a playlist's next level", async () => {
    const name = n => (/\.(com|net)\b/.test(n) ? "Anonymous" : n);
    const g = { id: 4, game: "mots", map: "m1.jkl", title: "join evil.com now", episode: "JKM_MP.GOB", mod: "x.com", players: 4, max: 8,
                names: ["Raven", "Mara", "Kell", "Jan"],
                live: { mode: 0x1 | 0x10, sl: 10, at: 0, sb: [["Raven", 5, 5, 1, 1], ["Mara", 4, 4, 2, 2], ["Kell", 3, 3, 3, 1], ["Jan", 1, 1, 4, 2]],
                        teams: [0, 8, 5, 0, 0] } };
    const live = alertText(g, "start", name, 60000);
    assert.equal(live.t, "Live now: a level");
    assert.equal(live.b, "Mysteries of the Sith · Teams, first team to 10 · 4/8 playing\nRed 8 · Gold 5");
    const over = alertText({ ...g, title: "Hutt Palace", live: { ...g.live, at: 1000, over: 1000 + 13 * 60000, pl: { i: 0, n: 2, next: "Lava Pit" } } }, "over", name);
    assert.equal(over.t, "Red team won Hutt Palace");
    assert.equal(over.b, "8 to 5 · 13 min · Mysteries of the Sith\nRed 8 · Gold 5\nUp next: Lava Pit");
    const tie = alertText({ ...g, title: "Hutt Palace", live: { mode: 0x10, at: 0, over: 60000, sb: [["A", 3, 3, 0, 0], ["B", 3, 3, 0, 0]] } }, "over", name);
    assert.equal(tie.t, "Hutt Palace ended tied at 3");
    const noBoard = alertText({ ...g, title: "Hutt Palace", live: null, names: ["Raven", "Mara", "Kell", "Jan", "Rahn"], players: 5 }, "start", name);
    assert.equal(noBoard.b, "Mysteries of the Sith · Free-for-all · 5/8 playing\nRaven, Mara, Kell and 2 more");
    const long = alertText({ ...g, title: "L".repeat(300), live: null }, "start", name);
    assert.ok(long.t.length <= 120 && long.t.endsWith("…"));
    assert.deepEqual(choices({ jk1: "yes", tz: "Not/AZone" }, { jk1: false, tz: "UTC" }), { jk1: false, mots: true, two: true, quiet: false, tz: "UTC" });
});

await check("the service worker shows each push, opens the game, mutes, and renews a subscription", async () => {
    const shown = [], opened = [], posted = [], listeners = {};
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/z1", toJSON() { return { endpoint: "https://fcm.googleapis.com/fcm/send/z2", keys: {} }; } };
    const self = {
        location: { origin: "https://jediknight.zone" },
        addEventListener: (type, fn) => { listeners[type] = fn; },
        skipWaiting() {},
        registration: {
            showNotification: async (title, opts) => shown.push([title, opts]),
            pushManager: { getSubscription: async () => sub, subscribe: async () => sub },
        },
        clients: { openWindow: async url => opened.push(url) },
    };
    const saved = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        posted.push([url, init && init.body]);
        return { ok: true, json: async () => ({ key: "K" }) };
    };
    try {
        serviceWorker(self);
        assert.deepEqual(Object.keys(listeners).sort(), ["install", "notificationclick", "push", "pushsubscriptionchange"]);
        const run = async (type, e) => {
            let p = Promise.resolve();
            listeners[type]({ ...e, waitUntil: x => { p = x; } });
            await p;
        };
        await run("push", { data: { json: () => ({ k: "start", t: "Live now: X", b: "a\nb", g: "game-4", u: "/#watch-4", i: "/rooms/x.webp", ts: 5 }) } });
        let [t, o] = shown.at(-1);
        assert.equal(t, "Live now: X");
        assert.deepEqual({ ...o, data: undefined }, { body: "a\nb", icon: "/icons/icon-192.png", badge: "/icons/badge-ojk-96.png", tag: "game-4",
            renotify: true, silent: false, timestamp: 5, image: "/rooms/x.webp", data: undefined,
            actions: [{ action: "watch", title: "Watch" }, { action: "mute", title: "Mute 1 hour" }] });
        await run("push", { data: { json: () => ({ k: "over", t: "R won X", b: "", g: "game-4", u: "/match/7", m: "/match/7" }) } });
        [t, o] = shown.at(-1);
        assert.equal(o.silent, true);
        assert.equal(o.renotify, false);
        assert.deepEqual(o.actions, [{ action: "match", title: "Match page" }]);
        await run("push", { data: { json: () => { throw new Error("not json"); }, text: () => "hello" } });
        assert.equal(shown.at(-1)[1].body, "hello", "every push shows something");
        const note = data => ({ data, close() { this.closed = true; } });
        await run("notificationclick", { action: "", notification: note({ u: "/#watch-4", w: "/#watch-4-game" }) });
        assert.equal(opened.at(-1), "https://jediknight.zone/#watch-4", "tapping it: the live scores");
        await run("notificationclick", { action: "watch", notification: note({ u: "/#watch-4", w: "/#watch-4-game" }) });
        assert.equal(opened.at(-1), "https://jediknight.zone/#watch-4-game", "Watch: into the game");
        await run("notificationclick", { action: "watch", notification: note({ u: "/#watch-4" }) });
        assert.equal(opened.at(-1), "https://jediknight.zone/#watch-4", "an older alert's Watch: the live scores");
        await run("notificationclick", { action: "watch", notification: note({ u: "/", w: "https://evil.example/x" }) });
        assert.equal(opened.at(-1), "https://jediknight.zone/", "only the site's own pages");
        await run("notificationclick", { action: "watch", notification: note({ u: "https://evil.example/x" }) });
        assert.equal(opened.at(-1), "https://jediknight.zone/", "only the site's own pages");
        await run("notificationclick", { action: "match", notification: note({ u: "/", m: "/match/7" }) });
        assert.equal(opened.at(-1), "https://jediknight.zone/match/7");
        const n = opened.length;
        await run("notificationclick", { action: "mute", notification: note({ u: "/#watch-4" }) });
        assert.equal(opened.length, n, "Mute opens nothing");
        assert.deepEqual(posted.at(-1), ["/alerts/mute", JSON.stringify({ endpoint: sub.endpoint, hours: 1 })]);
        await run("pushsubscriptionchange", { oldSubscription: { endpoint: "https://fcm.googleapis.com/fcm/send/z0" } });
        assert.equal(posted.at(-1)[0], "/alerts/subscribe");
        assert.deepEqual(JSON.parse(posted.at(-1)[1]), { sub: sub.toJSON(), old: "https://fcm.googleapis.com/fcm/send/z0", keep: true });
    } finally {
        globalThis.fetch = saved;
    }
    assert.match(SW_JS, /^"use strict";\n\(function \(self\) \{\n    const ORIGIN = self.location.origin;/);
});

await check("a browser's renewed subscription keeps its choices and replaces the old one", async () => {
    const w = await new World(newEnv()).start();
    const old = newSub(), renewed = newSub();
    await w.subscribe(old, { two: false, mots: false, quiet: true, tz: "Europe/Berlin" });
    const r = await w.api("/alerts/subscribe", { sub: renewed.json, old: old.endpoint, keep: true });
    assert.deepEqual(r.body.choices, { jk1: true, mots: false, two: false, quiet: true, muted: 0 });
    assert.equal(w.lobby.alerts.subs.size, 1);
    assert.equal([...w.lobby.alerts.subs.values()][0].tz, "Europe/Berlin");
});

console.log(`\n${failed ? `${failed} failed, ` : ""}${passed} passed`);
process.exit(failed ? 1 : 0);
