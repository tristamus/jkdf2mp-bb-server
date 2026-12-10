// The site's own pages for people who arrive from a search engine or a link
// (asked 2026-12-10): how to play online, Mysteries of the Sith, the free demo
// and about the site, in the match record's frame (src/ladder-pages.js,
// page()); and robots.txt and sitemap.xml. Unlike the match record's pages
// these are for search engines to keep: nothing on them is a player's.
//
// The landing page (packaging/wasm/index.html in OpenJKDF2) links to them and
// names the same share card for link previews (SHARE_CARD, a room picture the
// kit serves from rooms/).

import { page } from "./ladder-pages.js";

// The 1200x630 picture Discord, Reddit, Steam and the like show with a link.
export const SHARE_CARD = "/rooms/share-card.3009069e.jpg";

// The pages, in the gold bar's order, and what's in the sitemap with them.
export const SITE_PAGES = ["/play-online", "/mots", "/demo", "/about"];

const NAV = [["/#rooms", "Game Rooms"], ["/play-online", "Play Online"], ["/mots", "Mysteries of the Sith"],
             ["/demo", "Free Demo"], ["/about", "About"]];

const STYLE = `
.site-text { padding: 14px 16px 18px; }
.site-text h2 { margin: 20px 0 6px; font: bold 16px Verdana, Geneva, sans-serif; color: var(--gold); }
.site-text h2:first-child { margin-top: 0; }
.site-text p, .site-text li { max-width: 72ch; font: 14px/1.5 Arial, Helvetica, sans-serif; }
.site-text p { margin: 0 0 10px; }
.site-text ul, .site-text ol { margin: 0 0 10px; padding-left: 22px; }
.site-text li { margin-bottom: 4px; }
.site-text .lead { font-size: 15px; }
.site-text code { font: 13px Consolas, "Courier New", monospace; color: var(--gold); }
.site-text a.go { display: inline-block; margin: 4px 10px 12px 0; padding: 6px 16px; border: 2px outset #ffe7a8;
  background: linear-gradient(#ffe7a8, #ffcc66 55%, #e8a93a); color: #1a1a00; font: bold 15px Verdana, Geneva, sans-serif;
  text-decoration: none; text-shadow: 0 1px 0 #fff3cf; }
.site-text a.go:hover { background: linear-gradient(#fff1c9, #ffd780 55%, #f0b549); color: #1a1a00; }
.site-text .scroll { overflow-x: auto; margin: 0 0 12px; }
.site-text table.ways { border-collapse: collapse; min-width: 640px; font: 13px/1.4 Arial, Helvetica, sans-serif; }
.site-text table.ways th, .site-text table.ways td { padding: 6px 8px; border: 1px solid var(--card-edge); text-align: left;
  vertical-align: top; }
.site-text table.ways thead th { background-color: var(--head); color: var(--gold); }
.site-text table.ways tbody th { background-color: var(--card); color: var(--muted); white-space: nowrap; }
.site-text table.ways td.here { background-color: rgba(255, 204, 102, 0.08); }
.site-text .fine { color: var(--muted); font-size: 12px; }
`;

// Each page: its address, the browser tab's title, the window's title, what
// search engines and link previews show, and the text.
const PAGES = {
    "/play-online": {
        title: "How to Play Jedi Knight: Dark Forces II Multiplayer Online | jediknight.zone",
        heading: "How to play Jedi Knight multiplayer online",
        og: "How to play Jedi Knight and Mysteries of the Sith multiplayer online",
        description: "How to play Jedi Knight: Dark Forces II and Mysteries of the Sith online today: in your browser with " +
                     "no setup, over a virtual LAN like RadminVPN, or over TCP/IP.",
        body: `
<p class="lead">Jedi Knight: Dark Forces II (1997) and its expansion Mysteries of the Sith (1998) still have players
online. The online lobbies people used back then are gone, so today there are three ways to play together. The
easiest is right here, in your browser.</p>
<a class="go" href="/">Open the game rooms</a>

<h2>The three ways to play online</h2>
<div class="scroll">
<table class="ways">
<thead><tr><th scope="col"></th><th scope="col">In your browser, on jediknight.zone</th>
<th scope="col">Virtual LAN (for example RadminVPN with an IPX wrapper)</th><th scope="col">The game's own TCP/IP</th></tr></thead>
<tbody>
<tr><th scope="row">What you install</th><td class="here">Nothing but the game. A current Chrome, Edge or Firefox on a computer runs it</td>
<td>The game, a virtual LAN program and an IPX wrapper</td><td>The game</td></tr>
<tr><th scope="row">Network setup</th><td class="here">None. The lobby connects your browsers, and relays a game when a direct link can't be made</td>
<td>Every player joins the same virtual network</td><td>The host usually has to open ports on their router</td></tr>
<tr><th scope="row">Finding players</th><td class="here">Game rooms with the games going on now, phone alerts when one starts, and a Discord</td>
<td>Whoever is on your virtual network</td><td>Share your IP address with the others</td></tr>
<tr><th scope="row">Custom levels and mods</th><td class="here">The host's level and mods download as you join. Over 2,700 levels and 1,100 mods to browse in the game</td>
<td>Every player installs the same files</td><td>Every player installs the same files</td></tr>
<tr><th scope="row">Mysteries of the Sith</th><td class="here">Yes, in its own rooms</td><td>Yes</td><td>Yes</td></tr>
</tbody>
</table>
</div>

<h2>Play in your browser in four steps</h2>
<ol>
<li>Install Jedi Knight: Dark Forces II (or Mysteries of the Sith) on your computer, from Steam or GOG for example.
In Steam, right-click the game, then Manage, Browse local files to find its folder.</li>
<li>Open <a href="/">jediknight.zone</a> and click <b>Play JKDF2</b> or a room.</li>
<li>Pick the game folder: the one with <code>episode</code> and <code>resource</code> inside. You only do this once:
the browser keeps the files the game needs.</li>
<li>In the game, choose Multiplayer, then host a match or join one.</li>
</ol>
<p>No copy of the game? <a href="/demo">Play the free demo</a>, no game needed.</p>

<h2>Do I need RadminVPN, Hamachi or an IPX wrapper?</h2>
<p>Not here. The game rooms connect players' browsers to each other, and when a network blocks a direct link, the
lobby relays the game. There's no port to open and nothing to install. You need those tools only to play the
original Windows game over a virtual LAN.</p>

<h2>Do the Steam and GOG versions work?</h2>
<p>Yes. Jedi Knight: Dark Forces II and Mysteries of the Sith from Steam or GOG both work, as do copies installed from
the original CDs. Each room asks for its own game's folder.</p>

<h2>Is it free?</h2>
<p>Yes: no account, no ads and nothing to buy here. You need your own copy of the game, except for the free demo.</p>

<h2>Is my game uploaded?</h2>
<p>No. The tab reads your game folder on your computer. Only custom levels and mods you host are sent, to players
who join without them. The original game files are never sent: every player has their own.</p>

<h2>Can I play on a phone?</h2>
<p>You can watch live matches from a phone. Playing needs the game files, a keyboard and a mouse, so a computer is
the way to play.</p>
`,
    },
    "/mots": {
        title: "Mysteries of the Sith Multiplayer Online in Your Browser | jediknight.zone",
        heading: "Mysteries of the Sith multiplayer",
        og: "Play Mysteries of the Sith multiplayer online, right in your browser",
        description: "Play Jedi Knight: Mysteries of the Sith online in your browser: Sith game rooms, saber duels, nearly " +
                     "400 levels and 96 mods, no port forwarding.",
        body: `
<p class="lead">Mysteries of the Sith, the 1998 expansion to Jedi Knight: Dark Forces II, runs right in your browser
here, with its own game rooms. Bring your copy of the game: nothing else to install, and no port forwarding.</p>
<a class="go" href="/#rooms">Open the Sith rooms</a>

<h2>How to play</h2>
<ol>
<li>Install Mysteries of the Sith on your computer, from Steam or GOG for example.</li>
<li>Open <a href="/#rooms">the game rooms</a> and pick a Sith room (Sith: Asteroid or Sith: Altyr 5), or click
<b>Play JKDF2</b>, which starts either game.</li>
<li>Pick your Mysteries of the Sith folder: the one with <code>episode</code> and <code>resource</code> inside. The
browser keeps the files the game needs, about 500 MB, so you only do this once.</li>
<li>In the game, choose Multiplayer, then host a match or join one.</li>
</ol>

<h2>What you can play</h2>
<ul>
<li><b>Nearly 400 Mysteries of the Sith levels and 96 mods</b> from Massassi and jkdf2.net, to browse and play from
inside the game. Join a game with a level or mod you don't have and it downloads as you join.</li>
<li><b>Saber duels</b> on the game's own Sith Lightsaber Training levels (Tatooine Homestead, Cloud City Gantry,
Imperial Throne Room and Tibanna Mining Outpost), where everyone fights with lightsabers only. Host one from the Host
screen, or put them in a playlist with deathmatch and Kill the Fool levels: the game turns saber only on and off level
by level.</li>
<li><b>Your own mods</b> in the game folder: players who join you get them.</li>
<li><b>The MotS Remastered fan pack</b>: if its <code>JKMRemasteredAssets.goo</code> is in your <code>Mods</code>
folder, it loads for you. Players in a game need the same version of the pack as the host.</li>
</ul>

<h2>Watch and keep score</h2>
<p>Click <b>Watch</b> on a game in the rooms to follow a player or fly a free camera, from a computer or a phone.
Every match played in the rooms counts in the
<a href="/players?game=mots">Mysteries of the Sith standings</a>, with a page for each match and each player.</p>

<p>Looking for Jedi Knight: Dark Forces II instead? <a href="/play-online">How to play Jedi Knight online</a>.</p>
`,
    },
    "/demo": {
        title: "Play the Free Jedi Knight Demo Online in Your Browser | jediknight.zone",
        heading: "The free Jedi Knight demo",
        og: "Play the free Jedi Knight multiplayer demo in your browser",
        description: "No copy of Jedi Knight: Dark Forces II? Play the free multiplayer demo's Bespin level with other " +
                     "people in your browser. About 17 MB, no install.",
        body: `
<p class="lead">Don't have Jedi Knight: Dark Forces II? The Free Demo Room runs the free 1997 Jedi Knight
multiplayer demo's level, Bespin Mining Station, right in your browser. Host a match or join one with anyone else
in the room.</p>
<a class="go" href="/#demo-room">Go to the Free Demo Room</a>

<h2>How it works</h2>
<ol>
<li>Open the <a href="/#demo-room">Free Demo Room</a> on the home page and click <b>Play the Free Demo</b>.</li>
<li>The demo's files download once, about 17 MB. No game folder is needed.</li>
<li>In the game, choose Multiplayer, then host a match on Bespin or join one.</li>
</ol>

<h2>What's in it</h2>
<ul>
<li>The demo's multiplayer level, Bespin Mining Station, with the game's sabers, weapons and Force powers.</li>
<li>Your character, controls and display settings, saved in this browser, and screenshots with F8 or F12.</li>
<li>Demo games are played with other demo players. Games with the full game's levels, custom levels and mods need
the full game.</li>
</ul>
<p>Already have Jedi Knight or Mysteries of the Sith? <a href="/play-online">Here's how to play online</a>.</p>
`,
    },
    "/about": {
        title: "About jediknight.zone: Jedi Knight Multiplayer in Your Browser",
        heading: "About jediknight.zone",
        og: "About jediknight.zone",
        description: "jediknight.zone is a free fan project for playing Jedi Knight: Dark Forces II and Mysteries of the Sith " +
                     "multiplayer in a browser, built on OpenJKDF2.",
        body: `
<p class="lead">jediknight.zone is a free fan project for playing Star Wars Jedi Knight: Dark Forces II and Mysteries
of the Sith multiplayer in a web browser. Its look follows the old Internet Gaming Zone, where many people played
these games online.</p>

<h2>How it's made</h2>
<ul>
<li>The game runs on <a href="https://github.com/shinyquagsire23/OpenJKDF2">OpenJKDF2</a>, an open-source
reimplementation of the Jedi Knight engine by shinyquagsire23 and its contributors.
<a href="https://github.com/tristamus/OpenJKDF2">This site's fork</a> adds browser multiplayer, the game rooms,
watching live matches and the Level and Mod Libraries.</li>
<li>The lobby that lists games and connects players runs on Cloudflare.
<a href="https://github.com/tristamus/jkdf2mp-bb-server">Its source</a> is public too.</li>
<li>The Level and Mod Libraries come from <a href="https://www.massassi.net/">Massassi</a> and
<a href="https://www.jkdf2.net/">jkdf2.net</a>, with their permission.</li>
</ul>

<h2>Your files and your privacy</h2>
<ul>
<li>Your game stays on your computer. The tab reads your game folder; nothing from it is uploaded, except custom
levels and mods you host, which go to players who join without them.</li>
<li>There are no accounts. Matches played in the rooms are recorded with the names players use in the game, unless
they choose to appear as Anonymous.</li>
</ul>

<h2>Free, with no ads</h2>
<p>The site costs about $126 a year to run, for Cloudflare and the address. Donations go straight to those bills,
and the game stays free either way: see Keep the Lobby Running on the <a href="/#support">home page</a>.</p>

<h2>Contact</h2>
<p>Find the players and the people behind the site in the
<a href="https://discord.gg/gdjhdcHgyX">Jedi Knight Dark Forces II Discord</a>.</p>

<p class="fine">jediknight.zone is not affiliated with or endorsed by Lucasfilm or Disney. Star Wars and Jedi Knight
are trademarks of Lucasfilm Ltd. You need your own copy of the game to play, except for the free demo.</p>
`,
    },
};

// GET (or HEAD) /robots.txt, /sitemap.xml and the pages above; null for any
// other path or method. origin: the site's address (SITE), or this request's
// where there's none (beta, wrangler dev).
export function siteRoute(request, env, url) {
    if (request.method !== "GET" && request.method !== "HEAD")
        return null;
    const origin = env.SITE || url.origin;
    // Beta (NOINDEX) lets search engines in too, since they only see its
    // noindex by fetching a page, but names no sitemap and has none.
    const copy = env.NOINDEX === "1";
    if (url.pathname === "/robots.txt")
        return text("text/plain; charset=utf-8", "User-agent: *\nAllow: /\n" +
                    (copy ? "" : `\nSitemap: ${origin}/sitemap.xml\n`));
    if (url.pathname === "/sitemap.xml")
        return copy ? null : text("application/xml; charset=utf-8", sitemap(origin));
    const p = PAGES[url.pathname];
    if (!p)
        return null;
    const nav = NAV.map(([href, label]) =>
        `\n    <a href="${href}"${href === url.pathname ? ' aria-current="page"' : ""}>${label}</a>`).join("");
    return page(200, p.title, p.heading, `
        <div class="ladder-main full site-text">${p.body}</div>`, {
        index: true,
        canonical: origin + url.pathname,
        ogTitle: p.og,
        description: p.description,
        image: origin + SHARE_CARD,
        siteName: "jediknight.zone",
        brandSub: "Game Rooms",
        bannerSmall: "Bring your own copy of the game. Nothing to install.",
        nav,
        style: STYLE,
        cache: "public, max-age=300",
    });
}

export function sitemap(origin) {
    const urls = ["/"].concat(SITE_PAGES).map(path => `  <url><loc>${origin}${path}</loc></url>`).join("\n");
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

function text(type, body) {
    return new Response(body, {
        headers: { "Content-Type": type, "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" },
    });
}

// Beta (NOINDEX = "1" in wrangler.toml) is a copy of the site for testing:
// every answer there says noindex, so search engines keep only the site. Not
// the WebSocket handover (101), whose headers can't be changed.
export function keptOutOfSearch(res) {
    if (res.status === 101 || res.webSocket)
        return res;
    const out = new Response(res.body, res);
    out.headers.set("X-Robots-Tag", "noindex");
    return out;
}
