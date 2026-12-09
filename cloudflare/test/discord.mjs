// Checks JK Zone Bot (src/discord.js): a game's card in Discord (posted
// once a person has been in its room AFTER_MS, then only edited, at most
// once every EVERY_MS and within the channel's minute, folded when its room
// closes, with its match's page), what it shows and that it keeps to
// Discord's limits for messages with components; and the post for a match
// that counts, after its final score screen. Runs the Lobby itself in
// Node.js on test/cfstub.mjs, with Discord stood in for by a fetch that
// answers as its API does, and time moved on by hand.
// Needs Node.js 22.5 or newer.
//
//   node test/discord.mjs
//
// It prints a line for each check and exits 1 if one fails.

import assert from "node:assert/strict";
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
const { Lobby } = await import("../src/lobby.js");
const { gameCard, endedCard, levelIndex, findLevel, md, resultPost, target, avatarRoute, pushLine, UPDATED } = await import("../src/discord.js");

const logged = [];
const realLog = console.log;
console.log = (...a) => {
    const line = a.join(" ");
    if (/^(relay|ladder|discord):/.test(line)) {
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
    discord.reset();
    try {
        await fn();
        passed++;
        console.log(`ok    ${name}`);
    } catch (e) {
        failed++;
        console.log(`FAIL  ${name}\n      ${String(e && e.stack || e).split("\n").join("\n      ")}`);
    }
}

// Discord's API as far as the lobby uses it: posts make messages (by nonce
// once), edits change them, and next answers can be set by hand.
const discord = {
    reset() {
        this.calls = [];
        this.messages = new Map();
        this.nonces = new Map();
        this.answers = [];
        this.nextId = 1300000000000000000n;
    },
    async fetch(url, init) {
        url = String(url);
        assert.ok(url.startsWith("https://discord.com/api/"), `fetch of ${url}`);
        const body = JSON.parse(init.body);
        const call = { method: init.method, url, body, headers: init.headers, at: Date.now() };
        this.calls.push(call);
        const reply = (status, data, headers = {}) => ({
            ok: status >= 200 && status < 300, status,
            headers: new Headers(headers), json: async () => data,
        });
        const forced = this.answers.shift();
        if (forced)
            return forced === "throw" ? Promise.reject(new Error("network")) : reply(...forced);
        if (init.method === "POST") {
            if (body.nonce && body.enforce_nonce && this.nonces.has(body.nonce))
                return reply(200, this.messages.get(this.nonces.get(body.nonce)));
            const id = String(this.nextId++);
            const m = { id, ...body };
            this.messages.set(id, m);
            if (body.nonce)
                this.nonces.set(body.nonce, id);
            return reply(200, m, { "X-RateLimit-Remaining": "4", "X-RateLimit-Reset-After": "1" });
        }
        const id = url.replace(/\?.*$/, "").split("/").pop();
        if (!this.messages.has(id))
            return reply(404, { code: 10008, message: "Unknown Message" });
        Object.assign(this.messages.get(id), body);
        return reply(200, this.messages.get(id));
    },
    posts() {
        return this.calls.filter(c => c.method === "POST");
    },
    edits() {
        return this.calls.filter(c => c.method === "PATCH");
    },
};
globalThis.fetch = (url, init) => discord.fetch(url, init);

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
      };
      var RETAIL_PICTURES = {
        'jk1/m10.jkl': 'rooms/level-jk1-m10.0123abcd.webp',
        'mots/mdm02_freezer.jkl': 'rooms/level-mots-mdm02_freezer.89abcdef.webp',
        'mots/msb1_home.jkl': 'rooms/level-mots-mdm15_homestead.4567cdef.webp'
      };`;

function newEnv(more = {}) {
    return {
        LADDER: new FakeD1(), SITE: "", MOVED_FROM: "", MATCH_LINKS: "https://beta.example.test",
        DISCORD_BOT_TOKEN: "test-token", DISCORD_GAMES_CHANNEL: "1554660174776500224", DISCORD_RESULTS_CHANNEL: "1037451039672111137",
        ASSETS: { fetch: async () => ({ ok: true, text: async () => PAGE }) },
        // The checks of the card itself post it at once; the line first
        // (pushLine) has its own checks, with DISCORD_PUSH_TEXT: "".
        DISCORD_PUSH_TEXT: "0",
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
    // The lobby's look at its games, and what it sends then.
    async turn(ms = 0) {
        skew += ms;
        this.lobby.discord.tick();
        await this.flush();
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
    async alarm() {
        await this.lobby.alarm();
        await this.flush();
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

// A kill everyone saw; the host's report has its scoreboard ([seat, score,
// kills, deaths, suicides, team]), as the game sends it.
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
        all.push(await w.join(n, H, { pk: KEYS[i + 1], password: opts.password }));
    const rules = { mode: opts.mode || 0x10, sl: opts.sl ?? 25, tl: opts.tl || 0 };
    for (const g of all) {
        g.since = Date.now();
        await g.report({ rules });
    }
    // The lobby looks as soon as its status changes.
    await w.turn(0);
    return { H, all, rules };
}

const component = c => [c, ...(c.components || []).flatMap(component), ...(c.accessory ? [c.accessory] : [])];
const parts = body => body.components.flatMap(component);
const textOf = body => parts(body).filter(c => c.type === 10).map(c => c.content).join("\n");
const buttons = body => parts(body).filter(c => c.type === 2);

// Discord's rules for a message with IS_COMPONENTS_V2 (developers/components/
// reference and resources/message in discord-api-docs).
function fitsDiscord(body) {
    assert.equal(body.flags, 1 << 15, "IS_COMPONENTS_V2");
    assert.equal(body.content, undefined, "no content with components v2");
    assert.equal(body.embeds, undefined, "no embeds with components v2");
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    const all = parts(body);
    assert.ok(all.length <= 40, `${all.length} components, 40 at most`);
    assert.ok(textOf(body).length <= 4000, "4000 characters of text at most");
    for (const c of all) {
        if (c.type === 9) {
            assert.ok(c.components.length >= 1 && c.components.length <= 3, "a section has 1 to 3 texts");
            assert.ok(c.components.every(t => t.type === 10));
            assert.ok(c.accessory && [2, 11].includes(c.accessory.type));
        }
        if (c.type === 1)
            assert.ok(c.components.length >= 1 && c.components.length <= 5, "an action row has 1 to 5 buttons");
        if (c.type === 2) {
            assert.equal(c.style, 5, "link buttons only");
            assert.ok(c.label.length <= 80);
            assert.match(c.url, /^https:\/\//);
            assert.ok(c.url.length <= 512);
            assert.equal(c.custom_id, undefined);
        }
        if (c.type === 11)
            assert.match(c.media.url, /^https:\/\//);
        if (c.type === 10)
            assert.ok(!c.content.includes(UPDATED), "the updated time put in");
    }
}

await check("nothing goes to Discord without a token or webhook, and a webhook must be Discord's", async () => {
    const w = await new World(newEnv({ DISCORD_BOT_TOKEN: "" })).start();
    await room(w, ["Raven", "Mara"]);
    await w.turn(MIN);
    assert.equal(discord.calls.length, 0);
    assert.equal(target({ DISCORD_GAMES_WEBHOOK: "https://evil.test/api/webhooks/1/abc" }, "GAMES"), null);
    assert.equal(target({ DISCORD_BOT_TOKEN: "t", DISCORD_GAMES_CHANNEL: "general" }, "GAMES"), null);
    assert.deepEqual(target({ DISCORD: "0", DISCORD_BOT_TOKEN: "t", DISCORD_GAMES_CHANNEL: "123456789" }, "GAMES"), null);
    const hook = "https://discord.com/api/webhooks/123456789012345678/" + "x".repeat(68);
    assert.deepEqual(target({ DISCORD_GAMES_WEBHOOK: hook + "?wait=true", DISCORD_BOT_TOKEN: "t", DISCORD_GAMES_CHANNEL: "123456789" }, "GAMES"),
                     { hook }, "a webhook wins, without its query");
});

await check("a game is posted once a person has been in its room 30 s, as one card with Watch and Join", async () => {
    const w = await new World(newEnv()).start();
    const { H } = await room(w, ["Raven", "Mara", "Kell"]);
    await w.turn(20 * SEC);
    assert.equal(discord.posts().length, 0, "not before 30 s");
    await w.turn(11 * SEC);
    const posts = discord.posts();
    assert.equal(posts.length, 1);
    const p = posts[0];
    assert.equal(p.url, "https://discord.com/api/v10/channels/1554660174776500224/messages");
    assert.equal(p.headers.Authorization, "Bot test-token");
    assert.match(p.headers["User-Agent"], /^DiscordBot \(https:\/\/jediknight\.zone, [0-9]+\)$/);
    assert.ok(p.body.enforce_nonce && p.body.nonce.length <= 25, "a nonce, so a post sent again is the same message");
    fitsDiscord(p.body);
    const t = textOf(p.body);
    assert.match(t, /^-# 🟢 \*\*LIVE\*\* · Jedi Knight · Nar Shaddaa$/m);
    assert.match(t, /^## Nar Shaddaa Loading Terminal$/m);
    assert.match(t, /^t\\_Room · no mod$/m, "the room's name, escaped");
    assert.match(t, /^Free-for-all · first to \*\*25\*\* · no time limit · Max Force rank 4$/m);
    assert.match(t, /👥 \*\*3 \/ 8\*\* playing/);
    assert.match(t, /Counts for the leaderboard( after 2 minutes)? · Episode: Jedi Training · OpenJKDF2 relay · no password · Join needs Jedi Knight on a computer · Watch works on phones · updated <t:[0-9]+:R>/);
    const [watch, join] = buttons(p.body);
    assert.deepEqual([watch.label, watch.url], ["Watch", `https://beta.example.test/#watch-${H.room}`]);
    assert.deepEqual([join.label, join.url], ["Join game", `https://beta.example.test/#join-${H.room}`]);
    const thumb = parts(p.body).find(c => c.type === 11);
    assert.equal(thumb.media.url, "https://beta.example.test/rooms/nar-shaddaa.df7543fa.webp", "a retail level with no picture of its own: the room's");
    assert.ok(logged.some(l => /^discord: room [0-9]+: card [0-9]+ posted$/.test(l)));
});

await check("a retail level with a picture on the page shows it, by game and level file, in any case", async () => {
    const w = await new World(newEnv()).start();
    await room(w, ["Raven", "Mara"], { map: "M10.JKL", title: "Canyon Oasis" });
    await w.turn(31 * SEC);
    const thumb = parts(discord.posts()[0].body).find(c => c.type === 11);
    assert.equal(thumb.media.url, "https://beta.example.test/rooms/level-jk1-m10.0123abcd.webp");
    assert.equal(thumb.description, "Canyon Oasis");
    const { retailKey } = await import("../src/discord.js");
    assert.equal(retailKey({ game: "mots", map: "MSB1_Home.jkl" }), "mots/msb1_home.jkl");
    assert.equal(retailKey({ game: "jk1", map: "m10.jkl" }), "jk1/m10.jkl");
});

await check("a card is edited when what it shows changes, at most once every 5 s, never posted again", async () => {
    const w = await new World(newEnv()).start();
    const { all } = await room(w, ["Raven", "Mara"]);
    await w.turn(31 * SEC);
    assert.equal(discord.posts().length, 1);
    await w.turn(2 * SEC);
    assert.equal(discord.edits().length, 0, "nothing changed");
    await killAll(all, 2, 1);
    await w.turn(1 * SEC);
    assert.equal(discord.edits().length, 0, "not within 5 s of the post");
    await w.turn(3 * SEC);
    const e = discord.edits();
    assert.equal(e.length, 1);
    assert.equal(e[0].url, `https://discord.com/api/v10/channels/1554660174776500224/messages/${discord.posts()[0].body.id || [...discord.messages.keys()][0]}`);
    fitsDiscord(e[0].body);
    assert.match(textOf(e[0].body), /🥇 `\u00a0\u00a01` `\u00a0\u00a01` `\u00a0\u00a0[0-9]` \*\*Raven\*\* ⭐\n🥈 `\u00a0\u00a00` /, "the host has a star; numbers in badges of 3");
    assert.match(textOf(e[0].body), /-# Last kill: Raven killed Mara with a lightsaber · <t:[0-9]+:R>/);
    for (let i = 0; i < 4; i++) {
        await killAll(all, 2, 1);
        await w.turn(1 * SEC);
    }
    assert.equal(discord.edits().length, 1, "kills within 5 s wait");
    await w.turn(2 * SEC);
    assert.equal(discord.edits().length, 2);
    assert.match(textOf(discord.edits()[1].body), /🔥 \*\*Raven\*\* is on a 5-kill streak/);
    await w.turn(30 * SEC);
    assert.equal(discord.edits().length, 2, "nothing more to show");
    assert.equal(discord.posts().length, 1, "one card, ever");
});

await check("rooms with a password, and rooms with only bots, get no card; one alone is waiting", async () => {
    const w = await new World(newEnv()).start();
    await room(w, ["Raven", "Mara"], { password: "sesame" });
    await room(w, ["Bot_Red", "Bot_Blue"]);
    const solo = await w.host("Kell", { pk: KEYS[2] });
    await w.turn(0);
    await w.turn(40 * SEC);
    const posts = discord.posts();
    assert.equal(posts.length, 1, "only the room with a person and no password");
    const t = textOf(posts[0].body);
    assert.match(t, /^-# 🟡 \*\*WAITING FOR PLAYERS\*\* · Jedi Knight · Nar Shaddaa$/m);
    assert.match(t, /👥 \*\*1 \/ 8\*\* here · room for 7 more · opened <t:[0-9]+:R>/);
    assert.deepEqual(buttons(posts[0].body).map(b => b.label), ["Join game", "Watch"], "Join first while it waits");
    assert.ok(buttons(posts[0].body)[0].url.endsWith(`#join-${solo.room}`));
});

await check("a person who leaves before 30 s takes the card with them; a game gone before then is never posted", async () => {
    const w = await new World(newEnv()).start();
    const H = await w.host("Raven", { pk: KEYS[0] });
    await w.turn(0);
    await w.turn(10 * SEC);
    await w.say(H.ws, "leave");
    await w.turn(30 * SEC);
    assert.equal(discord.calls.length, 0);
    assert.equal(w.lobby.discord.cards.size, 0);
});

await check("a room that closes folds its card to one line, then links its match's page once it's saved", async () => {
    const w = await new World(newEnv()).start();
    const { H, all, rules } = await room(w, ["Raven", "Mara", "Kell"]);
    await w.turn(31 * SEC);
    skew += 3 * MIN;
    for (let i = 0; i < 3; i++)
        await killAll(all, 2, 1);
    await killAll(all, 3, 2);
    await H.report({ end: "level", rules });
    for (const g of all.slice(1))
        await g.report({ end: "level" });
    await w.turn(6 * SEC);
    let last = discord.edits().at(-1);
    assert.match(textOf(last.body), /^-# 🏁 \*\*LEVEL OVER\*\* · Jedi Knight · Nar Shaddaa$/m);
    assert.match(textOf(last.body), /🏆 \*\*Raven\*\* won \*\*Nar Shaddaa Loading Terminal\*\*, 3 to 1/);
    assert.match(textOf(last.body), /🏆 [^\n]*\n🏆 `PTS`[^\n]*\n🥇 `\u00a0\u00a03` `[^`]*` `[^`]*` \*\*Raven[^\n]*\n🥈 /, "the final scoreboard is under who won");
    for (const g of [...all].reverse())
        await w.say(g.ws, "leave");
    skew += 16 * SEC;
    await w.alarm();
    await w.turn(6 * SEC);
    last = discord.edits().at(-1);
    fitsDiscord(last.body);
    assert.equal(last.body.components[0].accent_color, 0x4e5058, "grey");
    assert.match(textOf(last.body), /^-# 🏁 \*\*ENDED\*\* · Jedi Knight · Nar Shaddaa\n-# Started <t:[0-9]+:t> · ended <t:[0-9]+:t> · [0-9]+ min$/m);
    assert.match(textOf(last.body), /^🏆 \*\*Raven\*\* won \*\*Nar Shaddaa Loading Terminal\*\*, 3 to 1$/m);
    const match = w.env.LADDER.db.prepare("SELECT MAX(id) AS id FROM matches").get().id;
    assert.ok(match > 0, "the match was saved");
    const page = buttons(last.body);
    assert.deepEqual(page.map(b => [b.label, b.url]), [["Match page", `https://beta.example.test/match/${match}`]]);
    await w.turn(10 * MIN);
    assert.equal(w.lobby.discord.cards.size, 0, "forgotten");
    assert.equal(discord.posts().filter(p => p.url.endsWith("/1554660174776500224/messages")).length, 1);
});

await check("a match that counts is posted to the results channel once its final score screen is in, one that doesn't isn't", async () => {
    const w = await new World(newEnv()).start();
    const { H, all, rules } = await room(w, ["Raven", "Mara", "Kell"]);
    skew += 3 * MIN;
    for (let i = 0; i < 3; i++)
        await killAll(all, 2, 1);
    await H.report({ end: "level", rules });
    for (const g of all.slice(1))
        await g.report({ end: "level" });
    skew += 16 * SEC;
    await w.alarm();
    const match = w.env.LADDER.db.prepare("SELECT MAX(id) AS id FROM matches").get().id;
    assert.ok(match > 0);
    const results = () => discord.posts().filter(p => p.url.endsWith("/1037451039672111137/messages"));
    await w.turn(10 * SEC);
    assert.equal(results().length, 0, "it waits for the score screen");
    await w.turn(11 * SEC);
    assert.equal(results().length, 0, "none yet at 20 s");
    w.env.LADDER.db.prepare(`INSERT INTO match_shots (id, match_id, slot, player_id, taken, secs, final, w, h, bytes, thumb_bytes, added_at)
                             VALUES ('x', ?, 0, 1, 1, 1, 1, 640, 480, 1, 1, 1)`).run(match);
    await w.turn(20 * SEC);
    const r = results();
    assert.equal(r.length, 1);
    assert.equal(r[0].body.content, `🏆 **Raven** won **Nar Shaddaa Loading Terminal** · Jedi Knight · 3 players · 3 min\nhttps://beta.example.test/match/${match}`);
    assert.deepEqual(r[0].body.allowed_mentions, { parse: [] });
    assert.equal(r[0].body.flags, undefined, "a plain message, so Discord shows the page's preview");
    await w.turn(5 * MIN);
    assert.equal(results().length, 1, "once");

    discord.reset();
    const bots = await room(w, ["Raven", "Bot_Red"]);
    skew += 3 * MIN;
    await killAll(bots.all, 2, 1);
    await bots.H.report({ end: "level", rules: bots.rules });
    await bots.all[1].report({ end: "level" });
    skew += 16 * SEC;
    await w.alarm();
    await w.turn(2 * MIN);
    assert.equal(results().length, 0, "a match with a bot doesn't count, so it isn't posted");
});

await check("with no final score screen, a match is posted after 90 s anyway", async () => {
    const w = await new World(newEnv({ DISCORD_GAMES_CHANNEL: "" })).start();
    const { H, all, rules } = await room(w, ["Raven", "Mara"]);
    skew += 3 * MIN;
    await killAll(all, 2, 1);
    await H.report({ end: "level", rules });
    await all[1].report({ end: "level" });
    skew += 16 * SEC;
    await w.alarm();
    for (let i = 0; i < 4; i++)
        await w.turn(20 * SEC);
    assert.equal(discord.posts().length, 0, "not at 80 s");
    await w.turn(11 * SEC);
    assert.equal(discord.posts().length, 1);
    assert.equal(discord.edits().length, 0, "no game cards without their channel");
});

await check("a lobby that restarts goes on editing the same card", async () => {
    const storage = new FakeStorage();
    const env = newEnv();
    const w = await new World(env, storage).start();
    const { all } = await room(w, ["Raven", "Mara"]);
    await w.turn(31 * SEC);
    assert.equal(discord.posts().length, 1);
    const w2 = await new World(env, storage).start(w.ctx.sockets);
    await w2.turn(6 * SEC);
    await killAll(all.map(g => Object.assign(g, { world: w2 })), 2, 1);
    await w2.turn(6 * SEC);
    assert.equal(discord.posts().length, 1, "not posted again");
    assert.ok(discord.edits().length >= 1);
    assert.ok(discord.edits().every(e => e.url.endsWith("/" + [...discord.messages.keys()][0])));
});

await check("a lobby that went to sleep leaves unchanged cards alone and still posts the match it was waiting on", async () => {
    const storage = new FakeStorage();
    const env = newEnv();
    const w = await new World(env, storage).start();
    const { H, all, rules } = await room(w, ["Raven", "Mara", "Kell"]);
    // The 30 s wait goes by the seats, so it holds when the lobby restarts.
    skew += 20 * SEC;
    const w1 = await new World(env, storage).start(w.ctx.sockets);
    await w1.turn(0);
    await w1.turn(11 * SEC);
    assert.equal(discord.posts().length, 1, "posted 30 s after the room opened, restart or not");
    assert.ok(storage.alarm && storage.alarm <= Date.now() + 60 * SEC);
    await w1.turn(6 * SEC);
    const edits = discord.edits().length;
    const w2 = await new World(env, storage).start(w.ctx.sockets);
    await w2.turn(6 * SEC);
    assert.equal(discord.edits().length, edits, "a card that hasn't changed isn't sent again after a restart");

    for (const g of all)
        g.world = w2;
    skew += 3 * MIN;
    for (let i = 0; i < 3; i++)
        await killAll(all, 2, 1);
    await H.report({ end: "level", rules });
    for (const g of all.slice(1))
        await g.report({ end: "level" });
    skew += 16 * SEC;
    await w2.alarm();
    await w2.turn(0);
    const saved = Date.now();
    assert.ok(storage.alarm && storage.alarm <= saved + 21 * SEC, "the lobby's alarm is set for the match's first look");

    // Asleep with no one connected: only the alarm wakes it, after the wait.
    const results = () => discord.posts().filter(p => p.url.endsWith("/1037451039672111137/messages"));
    const w3 = await new World(env, storage).start();
    skew += 95 * SEC;
    await w3.alarm();
    for (let i = 0; i < 5; i++)
        await w3.turn(SEC);
    assert.equal(results().length, 1, "posted once the lobby woke up");
    await w3.turn(2 * MIN);
    assert.equal(results().length, 1, "once");
});

await check("cards posted with another webhook are left behind, and the game gets a card where they go now", async () => {
    const storage = new FakeStorage();
    const hookA = "https://discord.com/api/webhooks/111111111111111111/" + "a".repeat(68);
    const hookB = "https://discord.com/api/webhooks/222222222222222222/" + "b".repeat(68);
    const w = await new World(newEnv({ DISCORD_GAMES_WEBHOOK: hookA }), storage).start();
    const { all } = await room(w, ["Raven", "Mara"]);
    await w.turn(31 * SEC);
    assert.equal(discord.posts().length, 1);
    assert.ok(discord.posts()[0].url.startsWith(hookA));
    const w2 = await new World(newEnv({ DISCORD_GAMES_WEBHOOK: hookB }), storage).start(w.ctx.sockets);
    await w2.turn(0);
    await w2.turn(SEC);
    const posts = discord.posts();
    assert.equal(posts.length, 2, "posted again, with the new webhook");
    assert.ok(posts[1].url.startsWith(hookB));
    await killAll(all.map(g => Object.assign(g, { world: w2 })), 2, 1);
    await w2.turn(6 * SEC);
    assert.ok(discord.edits().length >= 1 && discord.edits().every(e => e.url.startsWith(hookB)), "edits go to the new card only");
    const w3 = await new World(newEnv({ DISCORD_GAMES_WEBHOOK: hookB }), storage).start(w.ctx.sockets);
    await w3.turn(0);
    await w3.turn(6 * SEC);
    assert.equal(discord.posts().length, 2, "same webhook after a restart: the same card");
});

await check("the channel's posts and edits stay under 30 a minute, and Discord's 429 is waited out", async () => {
    const w = await new World(newEnv()).start();
    const rooms = [];
    for (let i = 0; i < 6; i++)
        rooms.push(await room(w, [`P${i}a`, `P${i}b`]));
    for (let s = 0; s < 120; s++) {
        for (const r of rooms)
            await killAll(r.all, 2, 1);
        await w.turn(1 * SEC);
    }
    const times = discord.calls.map(c => c.at);
    for (const t of times)
        assert.ok(times.filter(x => x >= t && x < t + MIN).length <= 30, "30 in any minute at most");
    const perCard = new Map();
    for (const e of discord.edits()) {
        const id = e.url.split("/").pop();
        if (perCard.has(id))
            assert.ok(e.at - perCard.get(id) >= 5 * SEC, "5 s between a card's edits");
        perCard.set(id, e.at);
    }
    assert.equal(discord.posts().length, 6);
    assert.equal(perCard.size, 6, "every card was edited");

    for (let i = 0; i < 12; i++)
        await w.turn(10 * SEC);
    discord.reset();
    discord.answers.push([429, { message: "You are being rate limited.", retry_after: 3.5, global: false }, { "Retry-After": "4" }]);
    await killAll(rooms[0].all, 2, 1);
    await w.turn(6 * SEC);
    assert.equal(discord.calls.length, 1);
    await w.turn(2 * SEC);
    assert.equal(discord.calls.length, 1, "waits out retry_after");
    await w.turn(2 * SEC);
    assert.equal(discord.calls.length, 2);
    assert.ok(logged.some(l => l === "discord: rate limited for 4 s"));
});

await check("a deleted card is left alone, and a refused token turns the channel off", async () => {
    const w = await new World(newEnv()).start();
    const { all } = await room(w, ["Raven", "Mara"]);
    await w.turn(31 * SEC);
    discord.messages.clear();
    await killAll(all, 2, 1);
    await w.turn(6 * SEC);
    await killAll(all, 2, 1);
    await w.turn(6 * SEC);
    assert.equal(discord.edits().length, 1, "after a 404, no more edits");
    assert.equal(discord.posts().length, 1, "and no new card");

    discord.reset();
    discord.answers.push([401, { code: 0, message: "401: Unauthorized" }]);
    await room(w, ["Kell", "Ree"]);
    await w.turn(31 * SEC);
    await room(w, ["Jan", "Ors"]);
    await w.turn(31 * SEC);
    assert.equal(discord.calls.length, 1, "nothing more after a 401");
});

await check("a webhook posts with JK Zone Bot's name and never posts a card twice", async () => {
    const hook = "https://discord.com/api/webhooks/123456789012345678/" + "x".repeat(68);
    const w = await new World(newEnv({ DISCORD_GAMES_WEBHOOK: hook })).start();
    const { all } = await room(w, ["Raven", "Mara"]);
    await w.turn(31 * SEC);
    const [p] = discord.posts();
    assert.equal(p.url, hook + "?wait=true&with_components=true");
    assert.equal(p.body.username, "JK Zone Bot");
    assert.equal(p.body.avatar_url, "https://beta.example.test/discord/jk-zone-bot.png");
    assert.equal(p.headers.Authorization, undefined);
    const pic = avatarRoute(new Request("https://x.test/discord/jk-zone-bot.png"), new URL("https://x.test/discord/jk-zone-bot.png"));
    assert.equal(pic.headers["Content-Type"], "image/png");
    const png = pic.body;
    assert.deepEqual([...png.slice(1, 4)], [80, 78, 71], "the picture is a PNG");
    assert.equal(avatarRoute(new Request("https://x.test/discord/other.png"), new URL("https://x.test/discord/other.png")), null);
    await killAll(all, 2, 1);
    await w.turn(6 * SEC);
    assert.equal(discord.edits()[0].url, `${hook}/messages/${[...discord.messages.keys()][0]}?with_components=true`);

    discord.reset();
    discord.answers.push([502, null]);
    await room(w, ["Kell", "Ree"]);
    await w.turn(31 * SEC);
    await w.turn(60 * SEC);
    assert.equal(discord.posts().length, 1, "a webhook post that may have gone through isn't sent again");
});

await check("a bot's post that got no answer is sent again with the same nonce, so it stays one message", async () => {
    const w = await new World(newEnv()).start();
    discord.answers.push("throw");
    await room(w, ["Raven", "Mara"]);
    await w.turn(31 * SEC);
    await w.turn(11 * SEC);
    const posts = discord.posts();
    assert.equal(posts.length, 2);
    assert.equal(posts[0].body.nonce, posts[1].body.nonce);
    assert.equal(discord.messages.size, 1);
});

await check("team games show the teams; a level from the Level Library has its screenshot", async () => {
    const g = {
        id: 7, name: "Mara's Game", game: "mots", map: "roof.jkl", title: "Coruscant Rooftops", episode: "ROOF_12.GOO", mod: "",
        locked: false, players: 4, max: 8, names: ["Mara", "Kell", "Tristamus", "Ree"], rank: 8, spect: 1, watching: 5,
        live: { mode: 0x1 | 0x10 | 0x8, sl: 50, tl: 20, at: 1796695000000, count: 120,
                sb: [["Mara", 11, 11, 2, 1], ["Tristamus", 10, 10, 3, 3], ["Kell", 8, 8, 4, 1], ["Ree", 3, 3, 9, 3]],
                teams: [0, 24, 0, 19, 0] },
    };
    const components = gameCard(g, { opened: 1796694000000 }, "https://jediknight.zone", "https://jediknight.zone/levels/s/12-1.jpg", n => n);
    const body = { flags: 1 << 15, allowed_mentions: { parse: [] }, components: JSON.parse(JSON.stringify(components).split(UPDATED).join("<t:1:R>")) };
    fitsDiscord(body);
    const t = textOf(body);
    assert.equal(components[0].accent_color, 0x6fb3e0);
    assert.match(t, /^-# 🟢 \*\*LIVE\*\* · Mysteries of the Sith · Sith: Asteroid$/m);
    assert.match(t, /^Teams · first team to \*\*50\*\* · \*\*20\*\* min limit · Max Force rank 8$/m);
    assert.match(t, /^🟥 \*\*Red 24\*\* · 🟦 \*\*Blue 19\*\*\n🏆 `PTS` `\u00a0\u00a0K` `\u00a0\u00a0D` Player\n🟥 `\u00a011` `\u00a011` `\u00a0\u00a02` \*\*Mara\*\* ⭐\n🟥 `\u00a0\u00a08` `\u00a0\u00a08` `\u00a0\u00a04` \*\*Kell\*\*\n🟦 `\u00a010` `\u00a010` `\u00a0\u00a03` \*\*Tristamus\*\*\n🟦 `\u00a0\u00a03` `\u00a0\u00a03` `\u00a0\u00a09` \*\*Ree\*\*\n-# PTS score · K kills · D deaths · ⭐ host$/m,
                 "the team scores, then a row a player by team, numbers lined up in badges of 3");
    assert.match(t, /^⏱️ \*\*Ends <t:1796696200:R>\*\* \(<t:1796696200:t>\) · [0-9]+ of 20 min played$/m);
    assert.match(t, /👀 \*\*5\*\* watching/);
    const index = levelIndex([{ id: 12, sh: 3, g: [{ n: "roof.goo", lv: ["roof.jkl"] }] }, { id: 13, sh: 0, g: [{ n: "other.goo" }] }]);
    assert.equal(findLevel(index, { episode: "ROOF_12.GOO", map: "roof.jkl" }), 12, "saved as <name>_<id>");
    assert.equal(findLevel(index, { episode: "roof.goo", map: "ROOF.JKL" }), 12);
    assert.equal(findLevel(index, { episode: "roof.goo", map: "other.jkl" }), 0, "another level of that GOB");
    assert.equal(findLevel(index, { episode: "other.goo", map: "x.jkl" }), 0, "no screenshot");
});

await check("names can't format, mention or link, and a full game greys out Join", async () => {
    assert.equal(md("**x**_[a](b)@everyone<@1>#1:"), "\\*\\*x\\*\\*\\_\\[a\\]\\(b\\)\\@everyone\\<\\@1\\>\\#1\\:");
    const g = {
        id: 9, name: "discord.gg/abc", game: "jk1", map: "m5.jkl", episode: "JK1MP", mod: "SBX", locked: false,
        players: 2, max: 2, names: ["@everyone", ""], rank: -1, spect: 0,
        live: { mode: 0, sl: 0, tl: 0, at: 1, count: 120, sb: [["@everyone", 2, 2, 0, 0], ["evil.com/x", 1, 1, 0, 0]] },
    };
    const name = n => (n && !/\.(com|gg)\b/.test(n) ? n : "Anonymous");
    const t = textOf({ components: gameCard(g, { opened: 1 }, "https://jediknight.zone", "", name) });
    assert.match(t, /^## Blades of Death$/m, "a retail level's name");
    assert.match(t, /^Untitled game · \*\*SBX\*\*$/m, "a room name that's a link isn't shown");
    assert.match(t, /\\@everyone/);
    assert.match(t, /🥈 `\u00a0\u00a01` `\u00a0\u00a01` `\u00a0\u00a00` \*\*Anonymous\*\*/);
    const b = buttons({ components: gameCard(g, { opened: 1 }, "https://jediknight.zone", "", name) });
    assert.deepEqual(b.map(x => [x.label, !!x.disabled]), [["Watching is off", true], ["Join game · Full", true]]);
    const r = resultPost(5, { title: "Hutt Palace", game: "mots", players: 4, secs: 754, mode: 0x1, rows: [{ team: 3, won: 1, place: 1 }], detail: { teams: [0, 3, 0, 9, 0] } }, "https://jediknight.zone", n => n);
    assert.equal(r.content, "🏆 **Blue team** won **Hutt Palace** · Mysteries of the Sith · 4 players · 13 min\nhttps://jediknight.zone/match/5");
    const ended = endedCard({ game: "jk1", window: "Free Demo Room", opened: 0, endedAt: 31 * MIN, title: "Bespin Mining Station" }, "https://x.test");
    assert.match(textOf({ components: ended }), /^-# 🏁 \*\*ENDED\*\* · Jedi Knight · Free Demo Room\n-# Started <t:0:t> · ended <t:1860:t> · 31 min\n\*\*Bespin Mining Station\*\*$/);
});

await check("a card has every row of the room window's Info: K and D lined up, rules, playlist, episode; 32 players fit", async () => {
    const at = 1796695000000;
    const names = Array.from({ length: 32 }, (_, i) => `LongPlayerName${String(i).padStart(2, "0")}`);
    const g = {
        id: 9, name: "Big Game", game: "jk1", map: "lstg.jkl", title: "Lightsaber Training Grounds", episode: "SBX.GOB", mod: "SBX",
        locked: false, players: 32, max: 32, names, rank: 8, spect: 1, watching: 3,
        live: { mode: 0x8 | 0x10 | 0x800000, sl: 100, tl: 20, at, count: 120, duels: 1,
                sb: names.map((n, i) => [n, 200 - i, 1000 - i, 100 + i, 0]),
                pl: { i: 1, n: 4, next: "Battleground Jedi", loop: false } },
    };
    const early = textOf({ components: gameCard(g, { opened: at }, "https://jediknight.zone", "", n => n, at + 60000) });
    assert.match(early, /^Free-for-all · first to \*\*100\*\* · \*\*20\*\* min limit · Max Force rank 8 · private duels on · roleplay on$/m);
    assert.match(early, /^⏱️ \*\*Ends <t:1796696200:R>\*\* \(<t:1796696200:t>\) · 1 of 20 min played$/m);
    assert.match(early, /^-# Playlist: level 2 of 4 · Up next: Battleground Jedi$/m);
    assert.match(early, /^-# Counts for the leaderboard after 2 minutes · Episode: SBX\\.GOB · OpenJKDF2 relay · no password · /m);
    assert.match(early, /^🥇 `200` `1000` `100` \*\*LongPlayerName00\*\* ⭐$/m, "a 4-digit number keeps its digits");
    assert.match(early, /^▫️ `189` `989` `111` \*\*LongPlayerName11\*\*$/m, "12 rows");
    assert.match(early, /^-# Then LongPlayerName12 188 \(988\/112\) · /m, "then the rest on one small line");
    const later = gameCard(g, { opened: at }, "https://jediknight.zone", "", n => n, at + 5 * 60000);
    assert.match(textOf({ components: later }), /^-# Counts for the leaderboard · Episode/m);
    fitsDiscord({ flags: 1 << 15, allowed_mentions: { parse: [] }, components: JSON.parse(JSON.stringify(later).split(UPDATED).join("<t:1:R>")) });
    const retail = { ...g, episode: "JK1MP.GOB", mod: "", live: { ...g.live, mode: 0, sl: 0, tl: 0, duels: 0, pl: undefined } };
    const t = textOf({ components: gameCard(retail, { opened: at }, "https://jediknight.zone", "", n => n, at) });
    assert.match(t, /^Big Game · no mod\nFree-for-all · no time limit · Max Force rank 8$/m);
    assert.match(t, /^⏱️ \*\*Started <t:1796695000:R>\*\* · no time limit$/m);
    assert.match(t, /Episode: Jedi Training · /);
    assert.doesNotMatch(t, /Playlist/);
});

// A card's first post as a line, for phones' notifications (pushLine).
const LINE = { DISCORD_PUSH_TEXT: "" };

await check("a card is first posted as a line for phones' notifications, then made the card 5 s later: one message", async () => {
    const w = await new World(newEnv(LINE)).start();
    const { all } = await room(w, ["Raven", "Mara", "Kell"]);
    await w.turn(31 * SEC);
    const [p] = discord.posts();
    assert.equal(discord.posts().length, 1);
    assert.equal(p.body.content, "🟢 LIVE · Nar Shaddaa Loading Terminal · Jedi Knight · Free-for-all, first to 25 · 3/8 playing: Raven, Mara, Kell · Watch from your phone");
    assert.equal(p.body.flags, undefined, "a plain message, so the push shows its text");
    assert.equal(p.body.components, undefined);
    assert.deepEqual(p.body.allowed_mentions, { parse: [] });
    assert.ok(p.body.enforce_nonce && p.body.nonce, "a bot's line has a nonce too");
    assert.ok(logged.some(l => /^discord: room [0-9]+: card [0-9]+ posted as a line$/.test(l)));
    await w.turn(3 * SEC);
    assert.equal(discord.edits().length, 0, "not within 5 s of the post");
    await w.turn(3 * SEC);
    const [e] = discord.edits();
    assert.equal(discord.edits().length, 1);
    assert.equal(e.body.flags, 1 << 15, "the edit makes it a card");
    assert.equal(e.body.content, null, "and takes its line away, as Discord wants");
    fitsDiscord({ ...e.body, content: undefined });
    assert.match(textOf(e.body), /^-# 🟢 \*\*LIVE\*\* · Jedi Knight · Nar Shaddaa$/m);
    const id = [...discord.messages.keys()][0];
    assert.ok(e.url.endsWith("/" + id));
    assert.equal(discord.messages.get(id).content, null);
    assert.ok(logged.some(l => /^discord: room [0-9]+: card [0-9]+ is a card now$/.test(l)));
    await w.turn(30 * SEC);
    assert.equal(discord.edits().length, 1, "nothing more to show");
    await killAll(all, 2, 1);
    await w.turn(6 * SEC);
    assert.equal(discord.edits().length, 2);
    assert.ok(!("content" in discord.edits()[1].body), "later edits are the card alone");
    assert.equal(discord.posts().length, 1, "one message, ever");
});

await check("a line says who's hosting a game that waits; names in it can't mention, link or format", async () => {
    const w = await new World(newEnv(LINE)).start();
    await w.host("Kell", { pk: KEYS[2] });
    await w.turn(0);
    await w.turn(31 * SEC);
    assert.equal(discord.posts()[0].body.content,
                 "🟡 Kell is hosting Nar Shaddaa Loading Terminal · Jedi Knight · waiting for players, 1/8 · Join from a computer");
    const name = n => /www\./.test(n) ? "Anonymous" : n;
    const g = { id: 3, game: "mots", map: "mdm04_palace.jkl", episode: "JKM_MP.GOO", mod: "<@&123> `x`", players: 6, max: 0, spect: 0,
                names: ["<@123>", "www.evil.example", "||Mara||", "Kell", "Ree", "Jan"],
                live: { mode: 0x1 | 0x10, sl: 50, tl: 15, at: 0, sb: [] } };
    const line = pushLine(g, name);
    assert.equal(line, "🟢 LIVE · Hutt Palace · Mysteries of the Sith · @&123 x · Teams, first team to 50 · 6 playing: @123, Anonymous, Mara and 3 more");
    assert.doesNotMatch(line, /[<>`|]|www/);
    assert.equal(pushLine({ ...g, live: { ...g.live, over: 1 } }, name), "🏁 Level over on Hutt Palace · Mysteries of the Sith · @&123 x · 6 here");
    const demo = pushLine({ id: 1, game: "jk1", map: "m4.jkl", episode: "JK1MPDEM.GOB", demo: 1, players: 2, max: 4, spect: 1, names: ["A", "B"] }, n => n);
    assert.match(demo, /^🟢 LIVE · Bespin Mining Station · Jedi Knight · /);
    const long = pushLine({ ...g, title: "L".repeat(400) }, name);
    assert.ok(long.length <= 300 && long.endsWith("…"), "cut to 300 characters");
});

await check("a webhook's line goes without components, the card with them; a restart between still makes it the card", async () => {
    const hook = "https://discord.com/api/webhooks/123456789012345678/" + "x".repeat(68);
    const storage = new FakeStorage();
    const env = newEnv({ ...LINE, DISCORD_GAMES_WEBHOOK: hook });
    const w = await new World(env, storage).start();
    await room(w, ["Raven", "Mara"]);
    await w.turn(31 * SEC);
    const [p] = discord.posts();
    assert.equal(p.url, hook + "?wait=true");
    assert.equal(p.body.username, "JK Zone Bot");
    assert.match(p.body.content, /^🟢 LIVE · /);
    const w2 = await new World(env, storage).start(w.ctx.sockets);
    await w2.turn(6 * SEC);
    const [e] = discord.edits();
    assert.equal(e.url, `${hook}/messages/${[...discord.messages.keys()][0]}?with_components=true`);
    assert.equal(e.body.flags, 1 << 15);
    assert.equal(e.body.content, null, "the lobby kept that it was a line");
    assert.equal(discord.posts().length, 1);
});

await check("a line Discord won't make a card stays one message, and the next games' cards are posted as cards", async () => {
    const w = await new World(newEnv(LINE)).start();
    await room(w, ["Raven", "Mara"]);
    await w.turn(31 * SEC);
    discord.answers.push([400, { code: 50035, message: "Invalid Form Body" }]);
    await w.turn(6 * SEC);
    assert.equal(discord.edits().length, 1);
    assert.ok(logged.some(l => /won't make a line a card; cards are posted as cards from now$/.test(l)));
    await w.turn(30 * SEC);
    assert.equal(discord.edits().length, 1, "left as it is");
    await room(w, ["Kell", "Ree"]);
    await w.turn(31 * SEC);
    const posts = discord.posts();
    assert.equal(posts.length, 2, "one message for each game");
    assert.equal(posts[1].body.flags, 1 << 15, "the next game's card is a card at once");
});

console.log(`\n${failed ? `${failed} failed, ` : ""}${passed} passed`);
process.exit(failed ? 1 : 0);
