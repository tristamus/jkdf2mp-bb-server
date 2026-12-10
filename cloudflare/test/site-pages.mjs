// Checks the site's own pages for search engines (src/site-pages.js, and the
// router and beta's NOINDEX in src/lobby.js): robots.txt and sitemap.xml, the
// pages search engines may keep, the match record's pages they may not, and
// beta saying noindex on everything. No ports. Needs Node.js 22 or newer.
//
//   node test/site-pages.mjs
import assert from "node:assert/strict";
import { register } from "node:module";

// cloudflare:workers is only needed for lobby.js's Durable Object class.
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, next) {
    if (specifier === "cloudflare:workers")
        return { url: "data:text/javascript,export class DurableObject {}", shortCircuit: true };
    const r = await next(specifier, context);
    return r.url.endsWith(".js") ? { ...r, format: "module" } : r;
}`));
const { siteRoute, sitemap, keptOutOfSearch, SITE_PAGES, SHARE_CARD } = await import("../src/site-pages.js");
const { page } = await import("../src/ladder-pages.js");
const lobby = (await import("../src/lobby.js")).default;

let failed = 0;
async function check(name, fn) {
    try {
        await fn();
        console.log("ok   " + name);
    } catch (e) {
        failed++;
        console.log("FAIL " + name + "\n     " + (e && e.stack || e));
    }
}

// A stand-in for the static files: only the landing page and a room picture.
const assets = {
    async fetch(request) {
        const p = new URL(request.url).pathname;
        if (p === "/" || p === "/index.html")
            return new Response("<!doctype html><title>home</title>", { headers: { "Content-Type": "text/html" } });
        if (p === SHARE_CARD)
            return new Response("jpeg", { headers: { "Content-Type": "image/jpeg" } });
        return new Response("not found", { status: 404 });
    },
};
const LIVE = { ASSETS: assets, SITE: "https://jediknight.zone", MOVED_FROM: "https://jkdf2mp.jkdf2mp-lobby.workers.dev",
               MOVED_STATUS: "301" };
const BETA = { ASSETS: assets, SITE: "", MOVED_FROM: "", MOVED_STATUS: "302", NOINDEX: "1" };
const get = (env, url, init) => lobby.fetch(new Request(url, init), env, {});

await check("live robots.txt lets everything in and names the sitemap", async () => {
    const r = await get(LIVE, "https://jediknight.zone/robots.txt");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("Content-Type"), /^text\/plain/);
    assert.equal(r.headers.get("X-Robots-Tag"), null);
    const t = await r.text();
    assert.match(t, /^User-agent: \*\nAllow: \/\n/);
    assert.doesNotMatch(t, /Disallow/);
    assert.match(t, /\nSitemap: https:\/\/jediknight\.zone\/sitemap\.xml\n$/);
});

await check("live sitemap.xml lists the home page and the site's pages on SITE", async () => {
    const r = await get(LIVE, "https://jediknight.zone/sitemap.xml");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("Content-Type"), /^application\/xml/);
    const t = await r.text();
    assert.match(t, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
    const locs = [...t.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
    assert.deepEqual(locs, ["https://jediknight.zone/", ...SITE_PAGES.map(p => "https://jediknight.zone" + p)]);
    assert.equal(sitemap("https://x.test"), sitemap("https://x.test"));
});

for (const path of SITE_PAGES) {
    await check(`live ${path} may be kept, names its address and has a description and share card`, async () => {
        const r = await get(LIVE, "https://jediknight.zone" + path);
        assert.equal(r.status, 200);
        assert.equal(r.headers.get("X-Robots-Tag"), null);
        assert.equal(r.headers.get("Cache-Control"), "public, max-age=300");
        const t = await r.text();
        assert.doesNotMatch(t, /<meta name="robots"/);
        assert.ok(t.includes(`<link rel="canonical" href="https://jediknight.zone${path}">`));
        const desc = t.match(/<meta name="description" content="([^"]+)">/);
        assert.ok(desc && desc[1].length >= 70 && desc[1].length <= 165, "description " + (desc && desc[1].length));
        const title = t.match(/<title>([^<]+)<\/title>/)[1];
        assert.ok(title.length <= 90, "title " + title.length);
        assert.ok(t.includes(`<meta property="og:image" content="https://jediknight.zone${SHARE_CARD}">`));
        assert.ok(t.includes(`<a href="${path}" aria-current="page">`));
        assert.equal((t.match(/<h1/g) || []).length <= 1, true);
    });
}

await check("www and the old address still go to jediknight.zone first", async () => {
    const r = await get(LIVE, "https://www.jediknight.zone/play-online");
    assert.equal(r.status, 301);
    assert.equal(r.headers.get("Location"), "https://jediknight.zone/play-online");
    const old = await get(LIVE, "https://jkdf2mp.jkdf2mp-lobby.workers.dev/sitemap.xml");
    assert.equal(old.status, 301);
    assert.equal(old.headers.get("Location"), "https://jediknight.zone/sitemap.xml?moved");
});

await check("only GET and HEAD: a POST to a page falls through", async () => {
    assert.equal(siteRoute(new Request("https://jediknight.zone/mots", { method: "POST" }), LIVE,
                           new URL("https://jediknight.zone/mots")), null);
    const head = await get(LIVE, "https://jediknight.zone/mots", { method: "HEAD" });
    assert.equal(head.status, 200);
});

await check("other paths aren't the site pages' (the landing page, a missing file)", async () => {
    assert.equal(siteRoute(new Request("https://jediknight.zone/"), LIVE, new URL("https://jediknight.zone/")), null);
    assert.equal(siteRoute(new Request("https://jediknight.zone/MOTS"), LIVE, new URL("https://jediknight.zone/MOTS")), null);
    const home = await get(LIVE, "https://jediknight.zone/");
    assert.equal(home.status, 200);
    assert.equal(home.headers.get("X-Robots-Tag"), null);
    const missing = await get(LIVE, "https://jediknight.zone/nope");
    assert.equal(missing.status, 404);
});

await check("the match record's pages still say noindex (players' names)", async () => {
    const r = page(200, "Match", "Match", "<p>x</p>");
    assert.equal(r.headers.get("X-Robots-Tag"), "noindex");
    const t = await r.text();
    assert.ok(t.includes('<meta name="robots" content="noindex, nofollow">'));
    assert.doesNotMatch(t, /rel="canonical"/);
    assert.ok(t.includes("Match Record"));
});

await check("beta says noindex on every answer: pages, home, files, 404s, redirects", async () => {
    for (const path of ["/", ...SITE_PAGES, SHARE_CARD, "/nope", "/robots.txt"]) {
        const r = await get(BETA, "https://beta.jediknight.zone" + path);
        assert.equal(r.headers.get("X-Robots-Tag"), "noindex", path);
    }
});

await check("beta's robots.txt lets crawlers in (to see the noindex) but names no sitemap, and it has none", async () => {
    const r = await get(BETA, "https://beta.jediknight.zone/robots.txt");
    const t = await r.text();
    assert.equal(t, "User-agent: *\nAllow: /\n");
    const s = await get(BETA, "https://beta.jediknight.zone/sitemap.xml");
    assert.equal(s.status, 404);
});

await check("beta's pages name their own address, and still say noindex", async () => {
    const r = await get(BETA, "https://beta.jediknight.zone/about");
    assert.equal(r.headers.get("X-Robots-Tag"), "noindex");
    assert.ok((await r.text()).includes('<link rel="canonical" href="https://beta.jediknight.zone/about">'));
});

await check("keptOutOfSearch leaves a WebSocket's 101 alone", async () => {
    const ws = { status: 101, webSocket: {}, headers: new Headers() };
    assert.equal(keptOutOfSearch(ws), ws);
    const r = keptOutOfSearch(Response.redirect("https://x.test/a", 302));
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("X-Robots-Tag"), "noindex");
    assert.equal(r.headers.get("Location"), "https://x.test/a");
});

await check("scheduled still reaches the Worker's own", async () => {
    assert.equal(typeof lobby.scheduled, "function");
});

if (failed) {
    console.log(`${failed} failed`);
    process.exit(1);
}
console.log("all passed");
