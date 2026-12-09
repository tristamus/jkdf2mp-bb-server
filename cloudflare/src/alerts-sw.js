// The site's service worker (/sw.js, served by src/alerts.js): only for game
// alerts. It shows each push as a notification and opens the game it's
// about when it's tapped. It has no fetch handler, so it never stands
// between the page and its files: the game loads as it does without it.
//
// A push's text is JSON (src/alerts.js, alertPayload):
//   { k: "start" | "live" | "over" | "end" | "test",
//     t: title, b: text (lines), g: tag (one notification per game: a
//     later push with its tag takes its place), u: the address a tap opens
//     (/#watch-<room>, the live scores), w: the address its Watch button
//     opens (/#watch-<room>-game, into the game watching), i: a picture
//     (Android shows it), m: the match's page (a "Match page" button),
//     ts: when }
// A start (and a test) makes a sound; the rest change the game's
// notification quietly (Android; an iPhone only ever gets the start).
//
// Kept as text (the bundler would add its own helpers to a function's
// source); tests run it with a stand-in for self (serviceWorker).

const SW_BODY = String.raw`
    const ORIGIN = self.location.origin;

    function show(d) {
        const loud = d.k === "start" || d.k === "test";
        const opts = {
            body: String(d.b || ""),
            icon: "/icons/icon-192.png",
            badge: "/icons/badge-ojk-96.png",
            tag: String(d.g || "jkzone"),
            renotify: loud,
            silent: !loud,
            timestamp: Number(d.ts) || Date.now(),
            data: { u: String(d.u || "/"), w: String(d.w || ""), m: String(d.m || "") },
        };
        if (d.i)
            opts.image = String(d.i);
        // Android shows up to two buttons; an iPhone shows none.
        if (d.k === "start" || d.k === "live")
            opts.actions = [{ action: "watch", title: "Watch" }, { action: "mute", title: "Mute 1 hour" }];
        else if (d.m)
            opts.actions = [{ action: "match", title: "Match page" }];
        return self.registration.showNotification(String(d.t || "jediknight.zone"), opts);
    }

    function post(path, body) {
        return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    }

    self.addEventListener("install", () => self.skipWaiting());

    self.addEventListener("push", e => {
        let d = {};
        try {
            d = e.data ? e.data.json() : {};
        } catch (err) {
            d = { t: "jediknight.zone", b: e.data ? e.data.text() : "" };
        }
        // Every push shows a notification (browsers ask for that).
        e.waitUntil(show(d || {}));
    });

    self.addEventListener("notificationclick", e => {
        const n = e.notification;
        const d = n.data || {};
        n.close();
        if (e.action === "mute") {
            e.waitUntil(self.registration.pushManager.getSubscription()
                .then(s => s && post("/alerts/mute", { endpoint: s.endpoint, hours: 1 }))
                .catch(() => {}));
            return;
        }
        // Always a new window: a tab already open may be in a game.
        const to = e.action === "match" && d.m ? d.m : e.action === "watch" && d.w ? d.w : d.u || "/";
        let url;
        try {
            url = new URL(to, ORIGIN);
        } catch (err) {
            url = new URL("/", ORIGIN);
        }
        if (url.origin !== ORIGIN)
            url = new URL("/", ORIGIN);
        e.waitUntil(self.clients.openWindow(url.href));
    });

    // The browser renewed the subscription: the lobby is told the new one,
    // with the old one's choices.
    self.addEventListener("pushsubscriptionchange", e => {
        e.waitUntil((async () => {
            const old = e.oldSubscription ? e.oldSubscription.endpoint : "";
            let sub = e.newSubscription;
            if (!sub) {
                const res = await fetch("/alerts/key");
                if (!res.ok)
                    return;
                const { key } = await res.json();
                sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
            }
            await post("/alerts/subscribe", { sub: sub.toJSON(), old, keep: true });
        })().catch(() => {}));
    });
`;

export const SW_JS = `"use strict";\n(function (self) {${SW_BODY}})(self);\n`;

// For tests: runs it with a stand-in for self.
export function serviceWorker(self) {
    return new Function("self", `"use strict";${SW_BODY}`)(self);
}
