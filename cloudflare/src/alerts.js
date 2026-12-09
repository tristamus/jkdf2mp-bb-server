// Game alerts: jediknight.zone's own notifications on phones and computers
// (Web Push), sent when a game in the lobby's rooms gets going, to watch it
// (Antonio, 2026-12-09: "a very nice push notification ... more-so to watch /
// spectate from phones"; his pick: these, and JK Zone Bot's Discord push
// with words, src/discord.js pushLine).
//
// A phone (or computer) turns them on in the page's Game alerts window: its
// browser makes a push subscription with the site's key, and the page sends
// it here with its choices (POST /alerts/subscribe): which games (Jedi
// Knight, Mysteries of the Sith), only games with 2 or more people, quiet at
// night (11 PM to 8 AM where the phone is: its time zone comes with it).
// Subscriptions are kept in the lobby's own storage ("al:s:<id>", the id a
// hash of its address), at most MAX_SUBS.
//
// A game gets an alert for a subscription once (never two for one game):
// the same rooms as JK Zone Bot's cards (no password, a person in it, 30 s
// after the first person came in, AFTER_MS), and only one that can be
// watched. Its text: the level, game, rules, players and scores; its
// picture: the card's (Android shows it); tapping it, or Watch, opens
// /#watch-<room>, which on a phone goes straight into watching. Android
// (and computers) then get the same notification changed quietly as the
// game goes (its tag): the scores at most every EVERY_MS, who won when the
// level's over (with its match's page once that's saved), "Game over" when
// the room closes without that. An iPhone shows a new notification for
// every push, so it only gets the first one. Mute 1 hour on a notification
// (Android) stops a subscription's alerts for an hour.
//
// The site's key pair is the ALERTS_VAPID secret: "<public> <private>", both
// base64url (README.md, "Game alerts"); without it alerts are off: the page
// shows no Game alerts button (/alerts/key answers 404). A new key ends
// every subscription made with the old one.
//
// The page's other files for this (the app manifest the iPhone's Home
// Screen needs, the service worker, the icons) are served here too
// (alertsFiles), on any address.

import { sendPush, vapidKeys, goodKeys, b64u } from "./webpush.js";
import { levelTitle, resultOf, gameName, modeText } from "./discord.js";
import { TEAMS, MODE_TEAMS, botName } from "./ladder.js";
import { linkish } from "./chat.js";
import { ICONS } from "./alerts-icons.js";
import { SW_JS } from "./alerts-sw.js";

const AFTER_MS = 30 * 1000;
const EVERY_MS = 2 * 60 * 1000;
// A level over waits this long for its match's page.
const MATCH_WAIT_MS = 20 * 1000;
const TICK_MS = 1000;
// A picture not read yet is waited for this long at most.
const PICTURE_WAIT_MS = 5000;
const MAX_SUBS = 1000;
// Pushes out at once, and at most in one go (the rest a second later).
const AT_ONCE = 6;
const PER_TURN = 50;
// A subscription that fails this many times in a row (not "gone") is dropped.
const MAX_FAILS = 3;
// New subscriptions from one address: at most this many in 10 minutes.
const NEW_PER_IP = 10;
const TEST_EVERY_MS = 60 * 1000;
const QUIET_FROM = 23, QUIET_TO = 8;
const SUBJECT = "https://jediknight.zone";
// The push services browsers use (Chrome and Android's, Mozilla's, Apple's,
// Microsoft's): no other address is ever sent to.
const PUSH_HOST = /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
const GAMES = ["jk1", "mots"];
const BODY_MAX = 4096;

const MANIFEST = JSON.stringify({
    name: "jediknight.zone",
    short_name: "JK Zone",
    description: "Jedi Knight and Mysteries of the Sith online: play in your browser, watch games live.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#003333",
    theme_color: "#003333",
    icons: [
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
        { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
}, null, 2);

// GET /sw.js, /app.webmanifest, /icons/<name>: null for any other path.
export function alertsFiles(request, url) {
    const p = url.pathname;
    let body, type, cache = "public, max-age=86400";
    if (p === "/sw.js") {
        // Browsers look for a new one at most a day apart anyway; no-cache
        // has them ask each time.
        body = SW_JS;
        type = "text/javascript; charset=utf-8";
        cache = "no-cache";
    } else if (p === "/app.webmanifest") {
        body = MANIFEST;
        type = "application/manifest+json";
    } else if (p.startsWith("/icons/") && Object.prototype.hasOwnProperty.call(ICONS, p.slice(7))) {
        body = Uint8Array.from(atob(ICONS[p.slice(7)]), c => c.charCodeAt(0));
        type = "image/png";
    } else {
        return null;
    }
    if (request.method !== "GET" && request.method !== "HEAD")
        return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    return new Response(request.method === "HEAD" ? null : body, {
        headers: { "Content-Type": type, "Cache-Control": cache, "X-Content-Type-Options": "nosniff" },
    });
}

function json(obj, status = 200) {
    return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

// Text for a notification: one line, no control characters.
function plain(s) {
    return String(s ?? "").replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
}

function shorten(s, n) {
    return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

// Whether a push address is one of the push services'.
export function pushAddress(endpoint) {
    let u;
    try {
        u = new URL(String(endpoint));
    } catch (e) {
        return false;
    }
    return u.protocol === "https:" && !u.port && !u.username && !u.password && PUSH_HOST.test(u.hostname) &&
           String(endpoint).length <= 1024;
}

// Apple's push service: an iPhone or iPad, or Safari on a Mac. Each push
// is a new notification there (no tags), so only the first goes.
export function applePush(endpoint) {
    try {
        return /(^|\.)push\.apple\.com$/.test(new URL(endpoint).hostname);
    } catch (e) {
        return false;
    }
}

function goodZone(tz) {
    if (typeof tz !== "string" || !tz || tz.length > 64)
        return false;
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
    } catch (e) {
        return false;
    }
}

// Whether it's night (QUIET_FROM to QUIET_TO) in a time zone.
export function quietNow(tz, now = Date.now()) {
    if (!goodZone(tz))
        return false;
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(now));
    return h >= QUIET_FROM || h < QUIET_TO;
}

// A subscription's choices as they're kept.
export function choices(o, old = {}) {
    const flag = (v, d) => typeof v === "boolean" ? v : d;
    return {
        jk1: flag(o.jk1, old.jk1 ?? true),
        mots: flag(o.mots, old.mots ?? true),
        two: flag(o.two, old.two ?? true),
        quiet: flag(o.quiet, old.quiet ?? false),
        tz: goodZone(o.tz) ? o.tz : old.tz || "",
    };
}

const people = g => (g.names || []).filter(n => !botName(n)).length;

function minutes(ms) {
    return Math.max(1, Math.round(ms / 60000));
}

// The top of the scoreboard in a line: the teams' scores, else the first
// three players'; their names without either.
function scoresLine(g, v, name) {
    if (v && (v.mode & MODE_TEAMS) && Array.isArray(v.teams) && Array.isArray(v.sb)) {
        const teams = v.teams.map((s, t) => [t, s]).filter(([t]) => t > 0 && t < TEAMS.length && v.sb.some(r => r[4] === t));
        teams.sort((a, b) => b[1] - a[1]);
        if (teams.length)
            return teams.map(([t, s]) => `${TEAMS[t]} ${s}`).join(" · ");
    }
    if (v && Array.isArray(v.sb) && v.sb.length) {
        const top = v.sb.slice(0, 3).map(r => `${name(r[0])} ${r[1]}`).join(" · ");
        return top + (v.sb.length > 3 ? ` · ${v.sb.length - 3} more` : "");
    }
    const names = (g.names || []).slice(0, 3).map(name);
    return names.join(", ") + (g.players > names.length ? ` and ${g.players - names.length} more` : "");
}

// A notification's title and text for a game: kind "start" or "live" (as
// it's played), "over" (its level ended: who won), "end" (its room closed).
export function alertText(g, kind, name, now = Date.now()) {
    const v = g.live || null;
    const title = plain(linkish(levelTitle(g)) ? "a level" : levelTitle(g)) || "a level";
    const game = gameName(g.game) + (g.mod && !linkish(g.mod) ? ` · ${plain(g.mod)}` : "");
    const count = `${g.players}${g.max ? `/${g.max}` : ""}`;
    let t, lines;
    if (kind === "over" && v && v.over) {
        const r = resultOf(v, title, name);
        const mins = v.at ? `${minutes(v.over - v.at)} min` : "";
        let first;
        if (!r || r.tie) {
            t = r ? `${title} ended tied at ${r.score}` : `Level over: ${title}`;
            first = [game, mins];
        } else {
            t = `${r.who} won ${title}`;
            first = [r.second !== null ? `${r.score} to ${r.second}` : `${r.score} points`, mins, game];
        }
        lines = [first.filter(Boolean).join(" · "), scoresLine(g, v, name)];
        if (v.pl && v.pl.next && !linkish(v.pl.next))
            lines.push(`Up next: ${plain(v.pl.next)}`);
    } else if (kind === "end") {
        t = `Game over: ${title}`;
        lines = [`${game}${g.opened ? ` · ${minutes(now - g.opened)} min` : ""}`];
        const s = v ? scoresLine(g, v, name) : "";
        if (s)
            lines.push(s);
    } else if (g.players <= 1) {
        t = `${name((g.names || [])[0]) || "Someone"} is hosting ${title}`;
        lines = [`${game} · waiting for players, ${count}`];
    } else {
        t = `Live now: ${title}`;
        let rules = modeText(g, v);
        if (v && v.sl)
            rules += `, ${v.mode & MODE_TEAMS ? "first team to" : "first to"} ${v.sl}`;
        lines = [`${game} · ${rules} · ${count} playing`];
        let s = scoresLine(g, v, name);
        if (kind === "live" && v && v.tl && v.at && !v.over)
            s = `${Math.min(v.tl, Math.max(0, Math.floor((now - v.at) / 60000)))} of ${v.tl} min played · ${s}`;
        lines.push(s);
    }
    return { t: shorten(plain(t), 120), b: shorten(lines.filter(Boolean).map(plain).join("\n"), 400) };
}

// A subscription's id: a hash of its address.
async function subId(endpoint) {
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(endpoint))));
    return b64u(h.slice(0, 16));
}

export class GameAlerts {
    constructor(lobby) {
        this.lobby = lobby;
        const env = lobby.env || {};
        const [pub, priv] = String(env.ALERTS_VAPID || "").trim().split(/\s+/);
        this.pub = pub || "";
        this.priv = priv || "";
        // Which key a subscription was made with: its public key's start.
        this.tag = this.pub.slice(0, 12);
        this.keys = null;
        this.subject = SUBJECT;
        const num = (v, d) => Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d;
        this.afterMs = num(env.ALERTS_AFTER_MS, AFTER_MS);
        this.everyMs = num(env.ALERTS_EVERY_MS, EVERY_MS);
        this.max = num(env.ALERTS_MAX, MAX_SUBS);
        // id -> {id, ep, p256dh, auth, jk1, mots, two, quiet, tz, mute, at,
        // seen, fails, k (the key's tag)}.
        this.subs = new Map();
        // room -> {room, first, opened, sent (ids), at (last refresh), key
        // (what it last said), over (the level over it said), overAt,
        // match, kind (what it last said), wait (picture since)}.
        this.games = new Map();
        // Pushes waiting: {id, room, kind, text, ttl, urgency, topic}.
        this.queue = [];
        this.out = 0;
        this.timer = null;
        this.timerAt = 0;
        this.lastTick = 0;
        this.newFrom = new Map();
        this.ready = false;
    }

    on() {
        return !!(this.pub && this.priv) && this.keys !== false;
    }

    async restore() {
        if (!this.on())
            return;
        try {
            this.keys = await vapidKeys(this.pub, this.priv);
        } catch (e) {
            this.keys = false;
            console.log(`alerts: off, ALERTS_VAPID isn't a key pair (${e.message})`);
            return;
        }
        const storage = this.lobby.ctx.storage;
        for (const [key, s] of await storage.list({ prefix: "al:s:" })) {
            // Made with another key: it can't be sent to any more.
            if (s.k !== this.tag) {
                storage.delete(key);
                continue;
            }
            this.subs.set(s.id, s);
        }
        for (const [key, st] of await storage.list({ prefix: "al:g:" })) {
            st.sent = new Set(st.sent || []);
            this.games.set(st.room, st);
            if (!this.lobby.rooms.has(st.room))
                this.roomEnded(st.room);
        }
        this.ready = true;
        console.log(`alerts: on, ${this.subs.size} subscriptions`);
        this.changed();
    }

    changed() {
        if (!this.ready || (!this.subs.size && !this.games.size && !this.queue.length))
            return;
        this.later(Math.max(Date.now(), this.lastTick + TICK_MS));
    }

    alarm() {
        this.changed();
    }

    later(at) {
        if (this.timer && this.timerAt <= at)
            return;
        if (this.timer)
            clearTimeout(this.timer);
        this.timerAt = at;
        this.timer = setTimeout(() => {
            this.timer = null;
            try {
                this.turn();
            } catch (e) {
                console.log(`alerts: ${e && e.stack || e}`);
            }
        }, Math.max(0, at - Date.now()));
    }

    // The lobby's alarm, for what's due even if nothing happens in the
    // lobby by then (it sleeps, and a timer with it).
    wake(at) {
        if (typeof this.lobby.sweepLater === "function")
            this.lobby.sweepLater(Math.max(at, Date.now() + 1000));
    }

    name(n) {
        const s = plain(n);
        return s && !linkish(s) ? s : "Anonymous";
    }

    saveGame(st) {
        const { room, first, opened, at, over, match, kind, title, game } = st;
        this.lobby.ctx.storage.put("al:g:" + room, { room, first, opened, at, over, match, kind, title, game, sent: [...st.sent] });
    }

    // What a game's notification says as it's played, but the clock: a
    // refresh goes when this changes.
    liveKey(g, now) {
        return alertText(g, "live", n => this.name(n), now).b.replace(/^\d+ of \d+ min played · /m, "");
    }

    saveSub(s) {
        this.lobby.ctx.storage.put("al:s:" + s.id, s);
    }

    dropSub(id, why) {
        if (!this.subs.delete(id))
            return;
        this.lobby.ctx.storage.delete("al:s:" + id);
        console.log(`alerts: a subscription dropped (${why}), ${this.subs.size} left`);
    }

    // Whether a subscription wants a start alert for a game now.
    wants(s, g, n, now) {
        return s.k === this.tag && !!s[g.game] && n >= (s.two ? 2 : 1) && !(s.mute > now) && !(s.quiet && quietNow(s.tz, now));
    }

    // When the first person still in the room came in.
    personSince(g, now) {
        const room = this.lobby.rooms.get(g.id);
        let at = now;
        if (room && typeof this.lobby.seated === "function") {
            this.lobby.seated(room).forEach(([, , seat], i) => {
                if (i < g.names.length && !botName(g.names[i]) && seat && seat.at)
                    at = Math.min(at, seat.at);
            });
        }
        return at;
    }

    picture(g) {
        const d = this.lobby.discord;
        if (!d || typeof d.picture !== "function")
            return { ready: true, path: "" };
        const ready = typeof d.pictureReady === "function" ? d.pictureReady(g) : true;
        const pic = d.picture(g) || "";
        // As a path on the site the notification came from.
        return { ready, path: pic.replace(/^https?:\/\/[^/]+(?=\/)/, "") };
    }

    payload(st, g, kind, now) {
        const { t, b } = alertText(g || st.g, kind, n => this.name(n), now);
        // u: tapping the alert, the live scores (the viewing page); w: its
        // Watch button, into the game watching (Antonio, 2026-12-09).
        const out = { k: kind, t, b, g: `game-${st.room}`, u: `/#watch-${st.room}`, w: `/#watch-${st.room}-game`, ts: now };
        if (st.pic)
            out.i = st.pic;
        if (st.match && (kind === "over" || kind === "end"))
            out.m = `/match/${st.match}`;
        if (kind === "end" || kind === "over") {
            out.u = out.m || "/";
            delete out.w;
        }
        return out;
    }

    // Queues a push for subscriptions.
    push(ids, st, body, kind) {
        const text = JSON.stringify(body);
        const start = kind === "start";
        for (const id of ids)
            this.queue.push({ id, room: st.room, kind, text, ttl: start ? 900 : kind === "live" ? 150 : 1800,
                              urgency: start ? "high" : "normal", topic: start ? "" : `g${st.room}` });
    }

    turn() {
        const now = Date.now();
        this.lastTick = now;
        let next = 0;
        const soon = t => {
            if (Number.isFinite(t))
                next = next ? Math.min(next, t) : t;
        };
        const status = this.subs.size || this.games.size ? JSON.parse(this.lobby.status()) : { games: [] };
        for (const g of status.games) {
            const n = people(g);
            let st = this.games.get(g.id);
            const can = !g.locked && n > 0 && !!g.spect;
            if (!st) {
                if (!can || !this.subs.size)
                    continue;
                const room = this.lobby.rooms.get(g.id);
                const seat = room && room.seats && room.seats.get(1);
                st = { room: g.id, first: this.personSince(g, now), opened: (seat && seat.at) || now, sent: new Set(),
                       at: 0, over: 0, match: 0, kind: "" };
                this.games.set(g.id, st);
            }
            g.opened = st.opened;
            st.g = g;
            st.title = levelTitle(g);
            st.game = g.game;
            if (!can) {
                // Never alerted: it waits for a person (and no password) again.
                if (!st.sent.size)
                    this.games.delete(g.id);
                continue;
            }
            const v = g.live || null;
            const pic = this.picture(g);
            if (!pic.ready && now - (st.wait || (st.wait = now)) < PICTURE_WAIT_MS) {
                soon(now + 500);
                continue;
            }
            st.pic = pic.path;

            // Who gets its first alert now.
            const due = st.first + this.afterMs;
            if (due > now) {
                soon(due);
                this.wake(due);
            } else if (!(v && v.over)) {
                const ids = [];
                for (const s of this.subs.values())
                    if (!st.sent.has(s.id) && this.wants(s, g, n, now))
                        ids.push(s.id);
                if (ids.length) {
                    this.push(ids, st, this.payload(st, g, "start", now), "start");
                    ids.forEach(id => st.sent.add(id));
                    st.at = now;
                    st.kind = "start";
                    st.key = this.liveKey(g, now);
                    this.saveGame(st);
                }
            }
            if (!st.sent.size)
                continue;

            // The level is over: who won, once its match's page is known (or
            // MATCH_WAIT_MS on).
            if (v && v.over && st.over !== v.over) {
                if (!st.overAt)
                    st.overAt = now;
                if (!st.match && now - st.overAt < MATCH_WAIT_MS) {
                    soon(st.overAt + MATCH_WAIT_MS);
                    this.wake(st.overAt + MATCH_WAIT_MS);
                    continue;
                }
                st.over = v.over;
                st.overAt = 0;
                this.refresh(st, g, "over", now);
                this.saveGame(st);
                continue;
            }
            // Played on: the scores, at most every everyMs. Between levels
            // (no match) it keeps saying who won.
            if (v && !v.over) {
                st.overAt = 0;
                const key = this.liveKey(g, now);
                if (key !== st.key) {
                    if (now - st.at >= this.everyMs) {
                        st.key = key;
                        this.refresh(st, g, "live", now);
                    } else {
                        soon(st.at + this.everyMs);
                    }
                }
            }
        }

        // Rooms gone from the status but kept (over 64 rooms, or closed).
        for (const st of this.games.values()) {
            if (!this.lobby.rooms.has(st.room))
                this.roomEnded(st.room);
        }

        this.pump();
        if (this.queue.length) {
            soon(now + 1000);
            this.wake(now + 1000);
        }
        if (next)
            this.later(Math.max(next, now + 200));
    }

    // The game's notification changed quietly: Android and computers only.
    refresh(st, g, kind, now) {
        const ids = [...st.sent].filter(id => {
            const s = this.subs.get(id);
            return s && !applePush(s.ep) && !(s.mute > now);
        });
        st.at = now;
        st.kind = kind;
        if (ids.length)
            this.push(ids, st, this.payload(st, g, kind, now), kind);
    }

    // A room closed (Lobby.endRoom): its notification says so, unless it
    // already says who won.
    roomEnded(roomId) {
        const st = this.games.get(roomId);
        if (!st)
            return;
        this.games.delete(roomId);
        this.lobby.ctx.storage.delete("al:g:" + roomId);
        if (!st.sent.size || !this.on())
            return;
        const g = st.g;
        const v = g && g.live;
        if (g && v && v.over && st.over !== v.over) {
            // Its level's result hadn't gone yet.
            st.over = v.over;
            this.refresh(st, g, "over", Date.now());
        } else if (st.kind !== "over") {
            const title = st.title || "a level";
            this.refresh(st, g || { id: roomId, game: st.game || "jk1", map: title, title, players: 0, names: [], opened: st.opened },
                         "end", Date.now());
        }
        this.pump();
        if (this.queue.length) {
            this.later(Date.now() + 1000);
            this.wake(Date.now() + 1000);
        }
    }

    // A match is saved (Ladder.saveAll): its room's result links its page.
    matchSaved(roomId, id, rec) {
        const st = roomId ? this.games.get(roomId) : null;
        if (!st || !rec || rec.locked)
            return;
        st.match = id;
        this.saveGame(st);
        this.changed();
    }

    // Sends what's queued, AT_ONCE at a time and PER_TURN in one go.
    pump() {
        if (!this.keys)
            return;
        let n = 0;
        while (this.out < AT_ONCE && this.queue.length && n < PER_TURN) {
            const job = this.queue.shift();
            const s = this.subs.get(job.id);
            if (!s)
                continue;
            n++;
            this.out++;
            this.send(s, job).finally(() => {
                this.out--;
                if (this.queue.length)
                    this.later(Date.now() + (n >= PER_TURN ? 1000 : 0));
            });
        }
    }

    async send(s, job) {
        let r;
        try {
            r = await sendPush(this.keys, this.subject, { endpoint: s.ep, keys: { p256dh: s.p256dh, auth: s.auth } }, job.text,
                               { ttl: job.ttl, urgency: job.urgency, topic: job.topic });
        } catch (e) {
            r = { status: 0, gone: false, error: String(e && e.message || e) };
        }
        if (r.gone) {
            this.dropSub(s.id, `${r.status}`);
            return r;
        }
        if (r.status >= 200 && r.status < 300) {
            if (s.fails) {
                s.fails = 0;
                this.saveSub(s);
            }
            return r;
        }
        console.log(`alerts: push ${job.kind} for room ${job.room}: ${r.status || r.error}`);
        // Its key no longer fits (401, 403), a bad request: a few in a row
        // and it's dropped. Busy services (429, 5xx, none) aren't counted.
        if (r.status >= 400 && r.status < 500 && r.status !== 429) {
            s.fails = (s.fails || 0) + 1;
            if (s.fails >= MAX_FAILS)
                this.dropSub(s.id, `${r.status} ${s.fails} times`);
            else
                this.saveSub(s);
        }
        return r;
    }

    // /alerts/...: key (GET), subscribe, me, mute, test, unsubscribe (POST,
    // JSON with the subscription's endpoint).
    async route(request, url) {
        const path = url.pathname.slice("/alerts/".length);
        if (path === "key") {
            if (request.method !== "GET" && request.method !== "HEAD")
                return json({ error: "GET" }, 405);
            return this.on() && this.ready ? json({ key: this.pub }) : json({ error: "off" }, 404);
        }
        if (!["subscribe", "me", "mute", "test", "unsubscribe"].includes(path))
            return json({ error: "not found" }, 404);
        if (!this.on() || !this.ready)
            return json({ error: "off" }, 404);
        if (request.method !== "POST")
            return json({ error: "POST" }, 405);
        const origin = request.headers.get("Origin");
        if (origin && origin !== url.origin)
            return json({ error: "origin" }, 403);
        const text = await request.text();
        if (text.length > BODY_MAX)
            return json({ error: "too long" }, 413);
        let body;
        try {
            body = JSON.parse(text);
        } catch (e) {
            return json({ error: "json" }, 400);
        }
        if (!body || typeof body !== "object")
            return json({ error: "json" }, 400);
        const now = Date.now();

        if (path === "subscribe") {
            const sub = body.sub || {};
            if (!pushAddress(sub.endpoint) || !sub.keys || !goodKeys(sub.keys))
                return json({ error: "subscription" }, 400);
            const id = await subId(sub.endpoint);
            let old = this.subs.get(id);
            let from = old;
            if (!old && body.old && pushAddress(body.old)) {
                // Renewed by the browser: the old one's choices.
                const oid = await subId(body.old);
                from = this.subs.get(oid);
                if (from)
                    this.dropSub(oid, "renewed");
            }
            if (!old && !from) {
                if (this.subs.size >= this.max)
                    return json({ error: "full" }, 503);
                const ip = request.headers.get("CF-Connecting-IP") || "";
                const times = (this.newFrom.get(ip) || []).filter(t => now - t < 600000);
                if (times.length >= NEW_PER_IP)
                    return json({ error: "slow down" }, 429);
                times.push(now);
                this.newFrom.set(ip, times);
                if (this.newFrom.size > 500)
                    this.newFrom.clear();
            }
            const keep = body.keep && from ? from : choices(body, from || {});
            const s = { id, ep: String(sub.endpoint), p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth),
                        jk1: !!keep.jk1, mots: !!keep.mots, two: !!keep.two, quiet: !!keep.quiet, tz: keep.tz || "",
                        mute: from ? from.mute || 0 : 0, at: from ? from.at || now : now, seen: now, fails: 0, k: this.tag };
            if (!s.jk1 && !s.mots) {
                // Neither game: as good as off.
                this.dropSub(id, "no games");
                return json({ ok: true, off: true });
            }
            const known = !!old;
            this.subs.set(id, s);
            this.saveSub(s);
            if (!known)
                console.log(`alerts: a subscription added (${new URL(s.ep).hostname}), ${this.subs.size} in all`);
            this.changed();
            return json({ ok: true, choices: this.shown(s) });
        }

        if (!pushAddress(body.endpoint))
            return json({ error: "endpoint" }, 400);
        const id = await subId(body.endpoint);
        const s = this.subs.get(id);
        if (path === "unsubscribe") {
            this.dropSub(id, "turned off");
            return json({ ok: true });
        }
        if (!s)
            return json({ error: "unknown" }, 404);
        if (path === "me")
            return json({ ok: true, choices: this.shown(s) });
        if (path === "mute") {
            const hours = Math.min(24, Math.max(0, Number(body.hours) || 0));
            s.mute = hours ? now + hours * 3600000 : 0;
            this.saveSub(s);
            return json({ ok: true, until: s.mute });
        }
        // test: one notification now. Its text says plainly what it is: Chrome
        // on Android runs a model on a notification's title, body and button
        // text and flags what reads like bait ("Possible spam"), and a vague
        // "Tap it to watch" with no game behind it was flagged (2026-12-09).
        if (now - (s.testAt || 0) < TEST_EVERY_MS)
            return json({ error: "slow down" }, 429);
        s.testAt = now;
        const r = await this.send(s, { kind: "test", room: 0, ttl: 300, urgency: "high", topic: "",
                                       text: JSON.stringify({ k: "test", t: "Game alerts are on",
                                                              b: "When a game starts in the jediknight.zone rooms, its alert will show here.",
                                                              g: "test", u: "/", ts: now }) });
        return json({ ok: r.status >= 200 && r.status < 300, status: r.status }, r.status >= 200 && r.status < 300 ? 200 : 502);
    }

    shown(s) {
        return { jk1: s.jk1, mots: s.mots, two: s.two, quiet: s.quiet, muted: s.mute > Date.now() ? s.mute : 0 };
    }
}
