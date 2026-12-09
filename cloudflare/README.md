# The lobby on Cloudflare

`src/lobby.js` is `relay/relay.py` rebuilt for Cloudflare Workers, so the lobby runs all the time on
Cloudflare at https://jediknight.zone/ (before 2026-10-29, `https://jkdf2mp.jkdf2mp-lobby.workers.dev/`;
see Address below), with nothing running at home. It speaks the same protocol, so the same browser build works with either one.

- The page and its two engines (`index.html`; the Asyncify engine's `openjkdf2.js` and
  `openjkdf2.wasm`, and the JSPI engine's, which browsers with JSPI load) are static files in
  `public/`, the engines' files and `unzip.js` under `e/`, named by their content (see Engine files
  below). They're not in this branch: take them from a folder in the `builds` branch, where
  `SHA256SUMS` lists their hashes. There are no game files here or there.
- The lobby itself is a Durable Object, so every player reaches the same one. It uses WebSocket
  hibernation, so it isn't kept in memory while people sit in the lobby, and Cloudflare answers the
  pages' keepalive pings without waking it.
- The game and the page ping the lobby every 25 s, whatever the player is doing. A connection that
  sends nothing for 2 minutes, not even that, is gone without having closed (a killed tab, a computer
  that went to sleep), so the lobby ends it: its player comes off the counts, and its game too if it
  was the host. An alarm looks for these once a minute while anyone is connected, which is up to
  1,440 alarm runs a day, and those count as requests.
- Updating the lobby (`wrangler deploy`) closes every connection, and so can a player's network
  blip. Neither ends a match any more: game packets go over WebRTC, the lobby keeps a dropped
  player's seat for 60 seconds (`HOLD_MS`) in storage, and the game reconnects and takes it back
  with the key the lobby gave it. A seat nobody takes back ends as before. This needs a game built
  with the seat protocol; older builds still leave the match when their connection drops.
- Each game says which netcode its build speaks when it connects (`/relay?net=<n>`), and the
  lobby only lists games, and lets it join them, whose host speaks the same: a join to another
  gets `error version newer` or `error version older`. Builds that can play a match together
  share a number, so it only goes up with a change older builds can't play with. Until then
  every game, whether or not it says, is 0.
- Room passwords are checked by the lobby, which keeps only a salted HMAC of each and never sends a
  password to a game built for that, in a list or anywhere else (see Room passwords below). Older
  builds still check the password themselves, for rooms older builds host, while
  `PASSWORDS_FOR_OLD_GAMES` lets them.
- The landing page's live counts come from the lobby too: each running game sends its player's name
  once, and the page gets the player count, the games and who's in them whenever they change. These
  messages from the lobby to pages don't count toward the free plan's requests.
- Pages get Cloudflare's STUN server (`STUN` in `wrangler.toml`), so most players link directly over
  WebRTC and their game packets never touch the lobby. Players in the same game link to each other
  too, not only to the host. Players who can't link directly get a link through Cloudflare's TURN
  service once it's set up (see TURN below); until then, or if that fails too, the lobby relays
  their packets, as `relay.py` does.
- When a game leaves a match, its page posts a summary of it to `/summary`: counts only, with no
  names, kept for three months (see Match summaries below).
- `/imperial-games` gives the page the games on the Imperial Network Protocol relay (sithmartyr's),
  to show beside the lobby's, outside the lobby itself (see Imperial relay games below), and
  `/imperial-feed` lets a dedicated server there send its match's feed for pages to watch.

## Free plan limits

The free plan doesn't charge: past a daily limit, requests fail until the limit resets at 00:00 UTC.
For the lobby, the one that matters is 100,000 Durable Object requests a day, where 20 incoming
WebSocket messages count as one request. Game packets between players who link directly don't
count at all, but a match going through the lobby does: on 2026-10-24 one sent about 50,000
messages a minute, which uses the whole day in about 40 minutes, and the lobby went down at 06:00
UTC. Workers Paid ($5 a month) has no daily limit: it includes 1 million requests a month, then
$0.15 a million.

Game packets that can't go anywhere count too: those from a game that isn't in a room, or for a
player who isn't in the room. A game that keeps sending them for 5 seconds (`NOTICE_MS`) hears
`host-left` (for its packets to the host, from a game in no room) or `peer-left <id>` (for its
packets to a player), the messages it would have had in the room, so it stops. A held seat's
player may come back, so packets for one don't set this off.

The lobby logs its message count every minute while players are connected, and then the five
busiest connections by player name and room, with how many of their packets went nowhere and why,
and each time it tells a game to stop. `npx wrangler tail` shows these live, and Workers Logs in
the Cloudflare dashboard keeps them for a few days (`[observability]` in `wrangler.toml`). The
dashboard also shows the day's requests.

## TURN

Some home routers and networks can't make WebRTC links with STUN alone. Players behind them send
every packet through the lobby, which is one Durable Object in one city and passes each player's
position on at most every 200 ms. With a TURN key, the lobby hands those players short-lived
credentials for Cloudflare's TURN service instead, which answers at the Cloudflare city nearest
each player, so they get a full-speed WebRTC link like everyone else.

To turn it on:

1. Make a TURN key in the Cloudflare dashboard, under Realtime
   (https://dash.cloudflare.com/?to=/:account/calls). It has an id and an API token.
2. Store them as two secrets on the Worker, either in the dashboard (Workers & Pages, `jkdf2mp`,
   Settings, Variables and Secrets, type Secret) or with wrangler, which asks for each value:

   ```
   npx wrangler secret put TURN_KEY_ID
   npx wrangler secret put TURN_KEY_API_TOKEN
   ```

Without both, the lobby works as before. With them, it tells games it has TURN (`lobby links turn pw`
on connect), and a game in a room that asks (`turn`) gets credentials that last 24 hours
(`TURN_TTL_S` in `src/lobby.js`). A joiner asks as it joins, a host when someone joins it, so a
host waiting alone doesn't use any. Cloudflare asks that more than half of the credentials made get
used. If Cloudflare can't make them, the lobby logs it and hands out none for a minute; games then
link as they did without TURN.

Cost: Cloudflare charges $0.05 per GB it delivers from TURN to players, after 1,000 GB free a month
(shared with its SFU). A link only goes through TURN when the two computers can't reach each other
directly. By my estimate from packet sizes, one player on TURN in an 8-player match is about 0.2 GB
an hour, so the free allowance is a few thousand player-hours a month.

Risk: anyone who joins a game gets credentials, and could take them out of the browser and use
Cloudflare's TURN for something else for up to 24 hours, at the account's cost. The lobby only gives
them to games in a room, at most one set every 5 seconds per connection. Deleting the TURN key in
the dashboard stops every credential made with it. The dashboard shows how much TURN is used.

The lobby's minute log counts the players sending game packets through the lobby and the
credentials made, so you can see how many players still need the relay.

## Room passwords

A host's game puts its password in every entry it sends the lobby (host, update, rehost and the
welcome for each joiner), as it always has. The lobby doesn't pass it on. A game built for this
connects with `pw=1` (`/relay?net=<n>&pw=1`) and the lobby says `pw` on its `lobby` line, so the game
knows to send the password its player typed with `join <room> <hex>` (the UTF-16LE code units in
hex). Such a game gets every room in `list` without a password, with the password box flag
(sessionFlags 0x400) set just for a room that has one, and it sends the password only to a room
listed with the box, and only when something was typed; otherwise its `join` is bare, so text left
in the box from another room never leaves the browser. The lobby answers a wrong or missing
password with `error password`. No game gets a password in `welcome`, and the landing page's
status says only `locked`.

For those rooms the lobby keeps no password, only a verifier: HMAC-SHA-256 of a random salt and the
password, in storage under `pw:<room>`. After 10 wrong passwords on one room from one address
(`CF-Connecting-IP`; an IPv6 address counts by its /64, as a home line or a server usually has a
whole /64 to pick from) within a minute, every try from that address on that room hears
`error password wait`, without being checked, until the oldest of them is a minute old. The counts
are only kept in memory, so they start over whenever the lobby's Durable Object is evicted: at every
deploy, and whenever it has been idle a short while (pings don't wake it, so a lobby where players
only wait is idle). Someone who pauses between bursts of guesses can therefore get more than 10 a
minute; a password of more than a few characters is what keeps a room private.

- `PASSWORD_KEY` (optional secret) keys the HMAC, so the verifiers in storage are no use without it:
  `npx wrangler secret put PASSWORD_KEY` (and the same with `--env beta`). Don't change or remove it
  while rooms with a password are open: their verifiers stop matching, and every join to them hears
  `error password` until their host's game sends the room's entry again.
- `PASSWORDS_FOR_OLD_GAMES` says what older builds get: tabs opened before the update, which connect
  without `pw=1`, check the password against the list themselves and send a bare `join`.
  - `host` (the default, when it's unset): a room an older build hosts (`legacy` in its verifier,
    and every room open when this lobby was deployed) is listed to older builds as before, password
    and all, and their bare join gets in as before. The lobby still checks the password of every
    game that sends `pw=1`. For these rooms the old weakness stays: the password is in storage, and
    anyone who connects without `pw=1` can read it in the list and join without it.
  - `none`: every room with a password is checked by the lobby. Older builds get it in the list
    without its password or the box, and their join hears `error version newer`, which their join
    screen shows as "That game runs a newer version. Reload this page, then join again." Open rooms
    and matches already playing aren't affected.

  Either way, a room a newer build hosts is listed to older builds the `none` way: from the deploy
  on, a tab opened before it can't join a room with a password that a newer tab hosts until its
  player reloads the page, which its join screen tells them. Open rooms aren't affected. Listing
  those rooms' passwords to older builds would hand them to anyone who leaves `pw=1` out.

  Any value other than `host` or `none` (`off`, `false`, a typo) is taken as `none`, and the lobby
  logs that, so a mistake never hands passwords out.
- `PASSWORDS_FOR_OLD_GAMES_UNTIL` is an ISO 8601 UTC time, such as `2026-11-06T12:00:00Z`, after
  which `host` acts as `none`, so the switch needn't wait for a deploy. Then the lobby also takes
  the passwords out of those rooms' entries in storage, within a minute while anyone is connected. A
  value that isn't a time is taken as one that has passed, so `host` acts as `none` (the lobby logs
  that).

Set the two variables under `[vars]` (and `[env.beta.vars]`) in `wrangler.toml` and deploy: one set
only in the dashboard goes at the next `wrangler deploy`, which replaces the variables with those in
`wrangler.toml`.

The deploy itself needs nothing else, and neither does a rollback. The lobby takes the rooms open at
the deploy for older builds' rooms, and makes their verifiers when it starts. A rollback to a lobby
from before this closes every connection, as any deploy does, so a room isn't listed until its host's
game rehosts, which brings its whole entry, password and all, for the games' own check again; a game
that connected with `pw=1` sees no `pw` on that lobby's `lobby` line and checks the password itself.
`node test/passwords.mjs` checks all of this, with the lobby from before it taken from git for the
deploy and the rollback.

Once, around the deploy that turns this on: a newer tab whose join list came from the old lobby
checked the password itself and sends a bare `join`. If that `join` reaches the new lobby before the
list is refreshed (within about 2 s of the deploy, or when the player was on the Load Character
screen, which doesn't refresh it, across the deploy), the lobby answers `error password` and the
player sees "Wrong password" although they typed the right one. Joining again works. The same
happens the other way at a rollback: a `join` with a password, from a list the new lobby made,
reaches the old one, which doesn't take it (`error bad-request`), and the player sees that the game
couldn't connect, once.

## Address

The site lives at `SITE` in `wrangler.toml` (https://jediknight.zone), a domain on Cloudflare in the
same account, which `routes` gives the Worker along with www. Its old address, `MOVED_FROM`
(jkdf2mp.jkdf2mp-lobby.workers.dev), stays on (`workers_dev = true`: wrangler turns workers.dev off
once there are routes, unless it's written out). `src/moved.js` decides what goes where:

- A page load on the old address goes to the same path and options on `SITE`, with `moved` added.
  The page there then offers to bring over what the browser saved under the old address
  (characters, settings, saved game files, mods, screenshots), which it can't read by itself: it
  opens `move-out.html` on the old address, which hands them over (OpenJKDF2's
  `packaging/wasm/index.html`, `moveIn`). A page load on www goes to `SITE` as it is.
- `/relay` stays on every address: a browser fails a WebSocket that gets a redirect, and it's the
  same Worker, so a tab opened on the old address keeps playing in the same lobby. So does
  `move-out.html`.
- `MOVED_STATUS` is 301 since 2026-10-29, after a 302 while the move was checked. Browsers keep
  a 301 for good, so the domain has to stay.

`/relay`, `/summary`, `/imperial-games`, `/`, `/index.html` and everything under `/e/` run the Worker
(`run_worker_first` in `wrangler.toml`), and so does a path with no file; everything else is served
straight from the files. `wrangler dev` sees every request as `SITE` (the first route), so locally
nothing moves. To try the moves locally, run it with a copy of `wrangler.toml` without `routes`:

```
npx wrangler dev -c wrangler.local.toml --var SITE:http://localhost:8787 --var MOVED_FROM:http://127.0.0.1:8787
```

Then http://127.0.0.1:8787/ goes to http://localhost:8787/?moved. `node test/moved.mjs` checks
`src/moved.js` on its own.

## Match summaries

When a game leaves a match, or its tab closes in one, the page posts a summary of it to `/summary`
(`summary()` in OpenJKDF2's `packaging/wasm/netstats.js`), so the hit rules' defaults can be set from
real matches. Counts only, with no names, player numbers or addresses: the game and its build, the
hit rules and reach, how long that game was in the match and at what frame rate, and for each other
player in it, the link (direct, TURN, through the lobby or through the host) and its ping, how far
behind they were drawn, and the hits each way, shown, counted, blocked, missed or turned down and
why, with how far back each claim on that game's player reached. There's none for a match a game was
in for under 30 s.

`src/summary.js` rebuilds each summary from the fields it knows, checks every number and drops
anything else. It keeps it in Workers Analytics Engine (`SUMMARIES` in `wrangler.toml`), which keeps
data for three months and makes the dataset the first time one is written, as one row for each other
player in the match, and writes it to the log. The test address has a dataset of its own.
`node test/summary.mjs` checks it; with an address, `node test/summary.mjs http://127.0.0.1:8787`
also posts to a running lobby.

To read them back, use Analytics Engine's SQL API with an API token that has Account Analytics Read:

```
curl "https://api.cloudflare.com/client/v4/accounts/<account id>/analytics_engine/sql" \
    --header "Authorization: Bearer <token>" \
    --data "SELECT timestamp, blob9 AS summary, blob10 AS player, blob11 AS rest FROM jkdf2mp_summaries
            WHERE timestamp > NOW() - INTERVAL '7' DAY AND blob8 = '' ORDER BY timestamp"
```

Analytics Engine samples when one index (here, the game) gets data points too quickly. Each row's
`_sample_interval` says how many data points it stands for, so count with `SUM(_sample_interval)`
rather than `COUNT()` ([sampling](https://developers.cloudflare.com/analytics/analytics-engine/sampling/)).

Each row's text fields: `blob1` the summary's version (1), `blob2` the game (`jk` or `mots`), `blob3`
the rules (`classic` or `hwys`), `blob4` the build, `blob5` `host` or `joiner`, `blob6` the link,
`blob7` the hello version the two games agreed on (0 for a build from before Hit what you see, -1
unknown), `blob8` any of `sim`, `test` and `netstats` (a slowed, scripted or measured match; empty for
an ordinary one), `blob9` an id the rows of one summary share, `blob10` that other player's part as
JSON, and `blob11` the rest of the summary as JSON (with `"jspi":true` when that game ran the JSPI
engine, which browsers with JSPI get; without it, the Asyncify engine). Its numbers: `double1` the reach, `double2` the
game's time in the match (s), `double3` players, `double4` and `double5` its frame rate (the middle,
and the lowest tenth), `double6` the other player's time in the match with it, `double7` the ping,
`double8` the round trip the browser measured on their link, `double9` how far behind they were drawn
(ms) and `double10` the buffer; the game's hits on them: `double11` shown, `double12` counted,
`double13` turned down, `double14` claimed, `double15` claimed past the reach; their claims on the
game's player: `double16` all, `double17` turned down, `double18` with a moment, `double19` reaching
300 ms back or more; and `double20` its targeted Force powers that played on them. -1 for a number
the game didn't know.

## The match record

With a D1 database bound as `LADDER`, the lobby keeps a record of every match played in its rooms,
so nobody has to post a screenshot of the scoreboard. Without the binding none of it runs: the lobby
asks the games for nothing, and the pages below aren't served.

The game has no server, and each player's game keeps its own score. So each game in a room reports
to the lobby what it sees (`match`, a text line like the others; `src/ladder.js` has the format): the
kills, as its own game heard them announced, and from the host its scoreboard. A match is one level
in a room. The lobby puts the reports together, counting a kill once however many games saw it, and
when the level ends writes the match to D1: one row for the match, one for each player, and the
kills in order. It keeps how many games reported and how many kills two games or more saw, and
marks a match `counted` when it ran two minutes, two games or more reported it, nine in ten of its
kills were seen by two games, it had no password, no two of its players had the same browser key,
its level's script didn't keep the score, its level isn't a co-op level, and no bot was in it (all
below). The standings add up only the matches that are `counted` and have no bot in them.

The same reports show a match while it's played. Each game in the status the landing page watches
has `live` (`liveView` in `src/ladder.js`) from its host's first report of the level until two
minutes after it ended: the host's rules (mode, score limit, time limit), when its game's clock
started (the host's game says its clock in its reports, `gt`, so the time left goes by the game's
own, which falls behind when the game stalls), its scoreboard as the host's game last sent it (a
couple of seconds after each kill, every 30 seconds otherwise), team scores, its latest kill, the
longest run of kills going, the host's playlist (which level of how many, and the next one's
name), and whether it can count for the standings. A game with a password has the rules and the
clock only. The status carries the lobby's clock as it's sent (`now`), for the page to show times
by. The room windows show it in a game's Info and as a line on its table.

Every one of those reports changes the status, and each change goes to every page watching the
lobby, so with many matches at once each page would get several statuses a second, each listing
every room (a load test on beta, 2026-12-05: 64 rooms at 25 changes a second took a test browser's
landing page from 60 to 14 frames a second). `STATUS_MIN_MS` (`wrangler.toml`, "1000" since kit 266)
is the fewest milliseconds between two statuses to all the watching pages: changes in between wait
and go out together, as the newest status, once that has passed. A page that starts watching, or
says `look`, gets the newest status at once. Unset or "0" sends each change at once, as before.
`node test/look.mjs` checks it.

A player who leaves a match and comes back to it from the same browser (a reload, a lost
connection, leaving and joining again) gets a new seat, so the lobby first has them as two players
with one key. When their games were never in the match at the same time, going by when each
reported, the match is saved with them once: one line with what both games did, and a sentence on
its page that says so. Two games from one browser that were in it at the same time stay two players,
and the match doesn't count.

What that's worth: a kill two games reported was announced in the match, not made up afterwards by
one of them. It says no more. The victim's own game is the one that announces a kill, a changed game
can announce what it likes, and two players can agree to feed each other kills.

A level can keep the score by itself. One that says so in the game's mode (Capture the Flag) has
the host's score for each player and its kills as counted, and counts like any other. Another only
writes over the game's counters from its script: a co-op level gives a player "kills" for the
enemies they shoot, and the game counts a death by an enemy as a suicide, so the game's scoreboard
is nothing like what the kills between its players add up to (the first such match on the site read
120 on the game's score screen and -18 on its page). The host's game says when its level's script
has set a player's score, kills, deaths or suicides (`scr` in its reports), and where the host's
scoreboard then differs from the count, the match is one scored by its level's script (`scored` in
its detail). Its page shows the host's scoreboard as the game did, says so, and keeps who killed
whom for the kills between its players; each player's score is the host's; and it isn't `counted`,
as standings are of kills between players. A script can take points away too (that level's takes
one off the kills for a civilian), so a row of the host's scoreboard can be below zero. A game built
before it could say so reports no `scr`, and its match is by its kills, as before.

A co-op level is one its players play against the level's own characters. The game counts a death
by one of them as a suicide, so a match on it says little about its players against each other,
whether its script gave points or not. Nothing that happens in a match tells such a level from a
deathmatch level with a turret or a trap, and matches on those count like any other. So the co-op
levels are a list in `src/ladder.js`, for each game. `COOP_LEVELS` names a level of the Level
Library by its GOB and its level files, as the games report them: a match's episode is its GOB's
file name without the ending, which the library saves under its own name or, where that's taken,
with `_` and the level's number in the library after it. Both are needed because a file's name
alone isn't one level's (`cm.jkl` is also Cat and Mouse, `jkedit.jkl` every level made with
JkEdit). `COOP_MODS` has the name of a mod that is such a level. A match on one is kept, listed,
posted and shown like any other. Its page says it's a co-op level, its detail has `coop`, and it
isn't `counted`.

The list has the levels of both libraries whose author calls them co-op (cooperative), and the two
made to show enemies in a multiplayer game, as of 2026-11-16:

| Game | Level (its number in the library) | GOB, level files |
| --- | --- | --- |
| Jedi Knight | Theft on Nar Shaddaa (610) | `thief.jkl` under any episode, or the mod `thief` |
| | Rebel Destroyer Co-op (170) | `Vessel.gob`, `vessel.jkl` |
| | Downtown Goddard (235) | `goddard.gob`, `goddard.jkl` |
| | Chaos Eternal (328) | `chaos.gob`, `academy.jkl`, `club.jkl`, `catacombs.jkl` |
| | Synced AI for JK (431) | `ais.gob`, `ais.jkl` |
| | Kill Coconut Monkey!!! (961) | `cmkill.gob`, `cm.jkl`, or the mod `cmkill` |
| | WKA_Training Facility (1554) | `WKA_Training.gob`, `wka_training.jkl` |
| | Saber Arenas And War (2253), its war level | `A War.gob`, `jkedit.jkl` |
| | Terrorist Warfare (2595) | `Terrorist.gob`, `terrorist.jkl` |
| | Andossk: Fight For Freedom - Level 1 (3108) | `andossk.gob`, `andossk1.jkl` |
| Mysteries of the Sith | AI Synced (811) | `ais.goo`, `ais.jkl` |
| | Rebel Base on Yurs IV (953) | `Reb2.goo`, `reb2.jkl` |
| | Attack! (1891) | `Attack!.goo`, `synced.jkl` |
| | Rancor Swamp Co-Op (1001229) | `kyarancor2.goo`, `kyarancor2.jkl` |
| | MotS Level 13 Co-Op (1001233) | `s5l3_uppersith.goo`, `s5l3_uppersith.jkl` |

Not on it: Hostile Takeover (1708, "kind of a Co-op level" in its author's words), whose GOB and
file are also those of The House In The Woods (1796), a deathmatch level; and deathmatch levels
that have some enemies in them (Imperial City, Final Namek, Spaceport(ai), the Rbots mods), which
count like any other. Another level is a line in the list and a deploy; its matches from before
are set right by hand (below).

A bot is a player the computer plays: one whose name begins with the word "bot", in any case and
after any marks (`botName` in `src/ladder.js`: Bot_Red, BOT-7, bot 2, [Bot] Red and BotRed are bots;
Bothan, Botox, Robot and Red_Bot aren't), or one of `BOT_NAMES`, bots not called bot, by name in
any case (Darth_Lilitari, Antonio 2026-11-30). The bots that have played here come from another
build of the game, which names them `Bot_` and a name.

A match with a bot in it, even one, doesn't count at all (Antonio, 2026-12-07: "If their is even 1
bot in a match, do not count it in leaderboards, standings or matches, for both JK and MotS"). A bot
among the players who sat in its room during it is enough. It's saved like any other match, with
`counted` 0 and the slots of its bots among its players in its detail (`bots`; `[]` when the bots in
its room weren't among its players), and the pages leave every match whose detail has `bots` out of
the standings, their numbers of matches, the lists of matches (the landing page's, `/matches`, a
match page's side list) and a player's page (`NO_BOTS` in `src/ladder-pages.js`). That takes out the
matches saved before the rule too, whose `counted` is still 1, without changing D1: their detail
already names their bots (`redoBots` below). Its own page is still there for a link to it, and says
under the scoreboard that it has a bot in it and doesn't count. While it's played, a room window says
it doesn't count (`liveView`'s `nocount` "bots"). It's still posted to Discord like any other match.

Before that (kits 239 to 270), a match with bots in it counted without the kills between a bot and
a person (Antonio, 2026-11-30: players were adding to their records against bots), and from kit 267
on without anyone's suicide in it either (Antonio, 2026-12-05: a death a bot caused shouldn't count
against a player's score). Its players' rows still have those numbers: their kills, deaths, best run
and kills by kind without those kills (a death to a bot still ends a run), no suicides, and their
score, place and win as the game had them. Its detail has the rule its rows were worked out by
(`botRule`: none or 1 for kits 239 to 266, which counted suicides; 2 from kit 267 on), and
`firstBlood` is the first kill between people. Its page and its Discord post show the game's numbers,
every kill counted, which its kills add up to again (`playedRows`). The bots seen so far sent no
browser key, so they have no record.

The matches with bots saved before this are put right once for a lobby when `LADDER_BOTS_REDO = "1"`
is under its vars, and again when it's set to another value, as after a name is added to `BOT_NAMES`
or the rule changes (`redoBots`; a match whose bots and rule are those its detail names is left as
it is; "3" on the site and beta puts the matches counted by rule 1 right): each one's rows are
worked out again from its kills, as above, and
the standings added up again. A match whose kills don't add up to its rows is left as it is (the
log says which). What it changed is in the lobby's storage (`ladder:bots`). Putting a match back:
its kills are unchanged, so its rows can be worked out again with every kill counted. Since the
pages leave out a match by its detail's `bots`, a name added to `BOT_NAMES` takes the matches saved
before out of the standings only once a new `LADDER_BOTS_REDO` value has marked them (it writes to
D1, so on the site it waits for Antonio's word).

Each match keeps what it was played with: the game, the level's file, title and episode (one that
isn't the games' own is shown as a custom map), teams or not, the score and time limits, the highest
Force rank, and the host's mod, which everyone in the room runs. The mod is kept by name and by
fingerprint (`mods.js` in the fork). The name is the mod folder's on the host's computer, so one mod
can come under several names, and the fingerprint changes with any file in it.

A player is a browser key: 32 hex digits the page gets from `POST /ladder/key`, which the lobby also
sets as a cookie (`jkpk`, kept 400 days and set again on each visit) so it outlasts a browser
clearing what pages keep. There are no accounts. D1 only ever gets the key's SHA-256, with the name
the player last used. A player whose page says not to record them is in the match with no name and
no key: in no standings, and with no page of their own. A player whose game sent no key (it reported
nothing, or its page never asked for one: a tab opened before the record was on) is in the match by
name only, and counts for the record that has that name when exactly one does (below).

A browser that clears its cookies and site data gets a new key. So that the record isn't lost with
it, a key D1 has never had becomes another key of a record when it plays under that record's name
(below).

| Path | What it is |
| --- | --- |
| `/match/<id>` | A match: scoreboard, who killed whom, mod and map, and how many games reported it |
| `/matches` | The matches, newest first; `?game=jk` or `mots` for one game's |
| `/players` | The standings of a game: `?game=`, `?period=week`, `month` or `all` (all three without), `?sort=` a column, `?dir=asc` |
| `/player/<id>` | A player: what they did in a game over a period and their records in it, their form and the days they played lately, their rivals, what they play, the screenshots they took and their latest matches |
| `/player/<id>/shots` | A page of the screenshots a player took (`?game=`, `?page=`): their page's Screenshots section alone, for its Newer and Older |
| `/ladder/recent` | For the landing page, as JSON: the latest matches of each game, each game's top ten over each period, and who's asking |
| `/ladder/key` | `POST`: the page's player's key |

The pages are made for each request, in the landing page's two looks, and ask search engines not to
keep them. A match in a room with a password has its page, for its players, but is in no list, isn't
posted to Discord and isn't `counted`. The lobby's status says which match is the latest (`match`,
which is there only when the lobby keeps a record), so the landing page shows its lists only then and
asks for them again only when that number changes. Games that reported a match hear `matched <id>`
when it's saved.

It's on for the site and for the test address: `wrangler.toml` binds a database for each
(`jkdf2mp-ladder`, and `jkdf2mp-ladder-beta` under `[env.beta]`). A deploy without those blocks turns
the record off, with no error; the matches already saved stay in the database. So after a deploy, the
`lobby` line a game gets still has to carry the word `match`, and `/ladder/recent` has to answer.

A copy of the lobby in another Cloudflare account makes its own database once and puts the id that
prints in `wrangler.toml`. The lobby makes the tables itself (`SCHEMA` in `src/ladder.js`).

```
npx wrangler d1 create jkdf2mp-ladder
```

The old Discord post (below) is off and stays off: JK Zone Bot (below, "JK Zone Bot in Discord")
posts the matches that count instead. To post each match to a Discord channel the old way, make a
webhook for the channel in Discord (channel settings, Integrations, Webhooks) and give its address
to the lobby as a secret. It's posted for
matches of three players or more (`DISCORD_MIN_PLAYERS`) that ran two minutes, with the scoreboard
and a link to the match's page (`MATCH_LINKS`, else `SITE`). Names are players' own words, so the
post can't mention anyone.

```
npx wrangler secret put DISCORD_WEBHOOK
```

`npx wrangler d1 export jkdf2mp-ladder --remote --output=ladder-backup.sql` saves all of it as a
file, and D1's Time Travel can put the database back as it was at any minute of the last 30 days.

`node test/ladder.mjs` checks it, with Node's own SQLite standing in for D1.

### Standings and player pages

The standings are per game, over this week, this month and all time. A week starts on Monday and a
month on its first day, at 3 in the morning in `America/Los_Angeles` (`ZONE` and `TURN_HOUR` in
`src/ladder-pages.js`), so an evening's play in the Americas falls in one week. Players are ranked by
score, which is kills less suicides, as the game's own scoreboard has it. Any column sorts the table,
but a kill to death ratio takes its place only with 30 kills and deaths or more in the period
(`KD_MIN`); under that it's shown with a mark and sorted after the rest.

A player's page has their totals for a game and a period, who killed them most and whom they killed
most (from their latest 50 matches of the period), how their kills came, the levels and mods they
play, and their latest ten matches. A record taken off the pages (`hidden`) answers 404, and the id
of a key that was joined to a record goes to that record's page. It also has:

- **Personal records** in the game and period, each linked to the match it was set in: the most
  kills in a match, the longest run of kills in one life, the best K/D of a match with 10 kills or
  more (`KD_RECORD_KILLS`), and the longest match. Of two matches the same, the latest holds it.
- **Form**, whatever the period: their latest ten matches that count in the game (`FORM_MATCHES`),
  oldest first, each a bar as tall as its kills (gold for a win) over the place they finished in,
  and how many matches of the game they played on each of the last 14 days (`ACTIVE_DAYS`), counted
  or not, but not one with a password. A day there starts at 3 in the morning Pacific time, as a
  week does, so a match after midnight is on the evening's day.
- **Screenshots**, with the lobby's pictures on (`SHOTS`): the ones they took in the game's matches,
  twelve a page (`PLAYER_SHOTS`), the newest match's first, each opening full size on the page and
  naming its match, with how many there are in all. Not the final scoreboards, which are the game's,
  and none of a hidden picture or of a match that's hidden or had a password. Their own page with
  none yet says how to take one; anyone else's shows nothing. With more than a page, Newer and Older
  get the next page alone from `/player/<id>/shots?game=&page=` and the page's script puts it in place
  of the section, so the rest of the page stays as it is (the address gets `?shots=<page>`). Without
  the script, the same links load the player's page with that page of pictures.

The landing page shows the top ten of each game in a section under the rooms and the top five in a
box in its sidebar, from `/ladder/recent`. That answer also says who's asking, by the `jkpk` cookie:
their record's id and name, their latest match and their place on each board, so the page can link
"Your record" and "Your last match" for a player whose game left before the match was saved.

Adding up the standings reads every match's rows, and D1 counts the rows a query reads. So they're
added up once and kept in D1, in `ladder_cache`: six rows, one for each game and period, under a
stamp of what they depend on (the latest match, when the week and the month began, and the day). A
page reads the six rows, and the first page after a match is saved adds them up again. A player's
page reads, besides, that player's own matches of the period, their latest ten that count, those of
the last 14 days, and their own pictures.

So a change made by hand doesn't show in the standings at once. It shows after the next saved
match, the next day (UTC), or at once after:

```
DELETE FROM ladder_cache;
```

### A new browser under a known name

A browser that lost its key (cleared cookies and site data, another browser, another computer) gets
a new one, and a desktop game has a key of its own. Players are matched by name: when a match is
saved, a key D1 has never had becomes another key of an existing record (`merged_into`) if all of
this holds:

- the name it played under is the name a record on the pages last used, whatever the letters'
  case; when more than one record has it, the first of them (the lowest id, the oldest) is the one;
- the name has three characters or more and isn't one many players would have (`COMMON_NAMES` in
  `src/ladder.js`: "Player", "Kyle", "Jedi" and the like);
- no other player in that match has the same name;
- that record's player isn't in the match under a key of their own.

From then on that browser's matches count for the record, under either key. The lobby logs each
join (`a new browser joins record <id> by its name`).

Until 2026-11-23 a name had to be exactly one record's, so once two records had a name (two players
of that name in one match, or one player's key joined while they rejoined a match from the same
browser), every new key under it became yet another record. The first match a lobby saves after
that rule went folds those once: the records on the pages that have one name (not a common one)
become keys of the first of them, with their own keys and stand-ins, and the first takes the name
last played under. A record that played in a match beside the first, or beside one already folded,
stays its own: two of them in one match are two players. The lobby logs each fold (`record <id>
folded into record <id> by its name (with its rows ...)`) and keeps the list in its own storage
(`ladder:folded`: `[record, into, [its rows]]`), so it never folds again and a record put back by
hand stays back:

```
-- 46 was folded into 45 with its rows 47 and 48: make them a player of their own again
UPDATE players SET merged_into = NULL WHERE id = 46;
UPDATE players SET merged_into = 46 WHERE id IN (47, 48);
DELETE FROM ladder_cache;
```

It means a name is all it takes: someone who plays one match under another player's name, from a
browser the lobby hasn't seen, adds that match to their record, good or bad. There are no accounts,
so nothing stops that; it's the price of a record that outlasts a cleared browser. To undo a join,
free the key: its matches follow it off the record.

```
-- 46 was joined to 45 by its name: make it a player of its own again
UPDATE players SET merged_into = NULL WHERE id = 46;
DELETE FROM ladder_cache;
```

`LADDER_JOIN_NAMES = "0"` under `[vars]` turns joining off: every new key is then a new player, a
player with no key is nobody's, and two records are joined only by hand.

### A player with no key under a known name

A player whose game sent no key is in a match by name only (`match_players.player_id` is empty). The
same rule gives such a line to a record, whichever came first, the line or the record:

- its name is the name a record on the pages last used, whatever the letters' case (the first of
  them when more than one has it);
- the name has three characters or more and isn't one many players would have;
- no other player in that match has the same name;
- that record's player isn't in that match under a key.

It's looked at when a match is saved, for the names in that match: their lines in it, and their
earlier lines that are still nobody's. So a player's matches from before they had a key become
theirs with the first match they play with one. The first match a lobby saves after this rule came
in looks once at every such line, whatever its name (the lobby keeps `ladder:keyless` in its own
storage to say it has). The lobby logs each line (`a player with no key joins record <id> by their
name`).

The lines hang on a row of their own in `players`, the record's stand-in for them: its `key_hash` is
`name:` and the record's id, which no browser's key can be, and its `merged_into` is the record. So
the pages need nothing new to count them, and they come off the record the way a joined key does.
Taken off, the stand-in is a player of its own under the same name, and the record gets no more
such lines until it's put back:

```
-- Record 45's matches without a key: make them a player of their own again
UPDATE players SET merged_into = NULL WHERE key_hash = 'name:45';
DELETE FROM ladder_cache;
-- ... and back
UPDATE players SET merged_into = 45 WHERE key_hash = 'name:45';
DELETE FROM ladder_cache;
```

A name is all it takes here too, and less: nobody has to play. A line under a name is theirs as
soon as one record has that name, so a player who renames themselves to a name that has lines and
no record gets those lines.

### Screenshots on match pages

With an R2 bucket bound as `SHOTS` too, a match's page shows the screenshots its players took in it
(`src/ladder-shots.js`). Without the bucket, or with `LADDER_SHOTS = "0"`, none of it runs: the
lobby doesn't tell pages it takes pictures, so they send none, and the match pages are as they were.

A player's page already keeps the screenshots they take in a game (F8 or F12) in their own browser,
under Your Screenshots. One taken in a level the lobby is told about is also marked to go on its
match's page. When the level is over and the lobby has saved the match, the page asks the lobby
where each one goes (`GET /ladder/shot?age=<ms>&taken=<ms>`) and sends it there
(`POST`, the same address): a JPEG no longer than 1920 pixels on its longer side, and a small copy.
The lobby works out the match itself, from the browser's key and how long ago the picture was taken;
it never takes a match's number from a page. A level the lobby keeps no match of (under a minute, a
player alone, or no kills) has no page, and its screenshots stay in the browser.

When they go: the lobby saves a match as soon as every game that reported it has said its level is
over (15 seconds after the host's at the latest), and tells those games, so the pictures usually go
while the score screen still shows. What's taken in the level being played waits for its end. The
pictures of the level before go also while the next one is played, one at a time with a pause
between them. A page that hears "not yet" asks again a few times, further and further apart, and
again when it's next opened; a picture can go up to seven days after its match. Two tabs of one
browser share the screenshots and the player's key: one of them sends at a time, and neither takes
the other's pictures off again (before kit 103 each did, so a player with two tabs in one match saw
theirs come and go).

The player decides. The prompt a game starts from has a box, "Share my screenshots on match pages",
ticked to begin with, and so has Your Screenshots; nothing is sent before a game has started from a
prompt that showed the box, or the player has changed it. Each screenshot there says where it is: on
its match's page (Take it off), on its way (Keep it here), or only in the browser (Put it on its
match's page). A match's page offers Take it off as well, on the pictures the viewer's own browser
sent. A player who keeps their name off match pages sends nothing.

When a level ends, or a player leaves one, the game also takes one picture of the score screen it
shows and the page sends it as the match's final scoreboard (`&final=1`). It isn't shown under Your
Screenshots; the browser keeps it, for an hour at most, until it's sent or the lobby has no place for
it, so a player who quits the game right away still sends it from the page that loads then. A match
keeps the first one that arrives. It is of a level its host ended, from a game that saw it end, or
of a match that was over because its host left or its room closed, taken from that moment on (the
match's `detail.over`, ms into it): the host's own score screen, and that of each player thrown out
with the host. One from a player who left while the match went on isn't the match's last and is
turned away: the page says `&left=1` with the score screen of a player who left, which a level that
ended never takes, and a match its host left takes only by when it was taken.
Never when one of the match's players is shown as Anonymous: that screen has everyone's name on it.
It needs an engine that takes it (kit 102 or later); an older tab sends its player's own screenshots
and no scoreboard. A match with no score screen at its end has none: its games went quiet, or every
game still in it closed its tab.

| Limit | |
| --- | --- |
| A player's pictures in one match | 12 |
| Everyone's in one match, the final scoreboard aside | 60 |
| A picture, and its small copy | 1.5 MB, 200 KB; 1920 and 480 pixels on the longer side |
| How long after a match its pictures are taken | 7 days |
| All pictures together | 8 GB, or `SHOTS_MAX_GB` |

At the last one the lobby stops taking pictures (it answers 507, and pages keep theirs waiting) until
some are deleted or the number is raised. Nothing deletes a picture for its age, so that's what
keeps the bucket inside what R2 stores without charge (below).

To set it up, once for each lobby. The Cloudflare account needs an R2 subscription first, added in
the dashboard (Storage & databases, R2, Overview) through a checkout; usage past the free allowance
is billed monthly. (https://developers.cloudflare.com/r2/get-started/)

```
npx wrangler r2 bucket create jkdf2mp-shots
npx wrangler deploy
```

`wrangler.toml` names the bucket (`[[r2_buckets]]`, and `jkdf2mp-shots-beta` for the beta lobby). A
deploy fails while the bucket it names doesn't exist. `SHOTS_CONTACT` (a var; an https address, or
any text) is where a match's page says to ask for a picture to be taken down; without it the page
says nothing about that.

What the lobby checks is who sent a picture: a browser with a line in that match, under its key.
The rest is the sender's word. A picture is whatever JPEG they sent, not necessarily one the game
made, and it's placed in the match by the age they gave. So a picture is served as an image and
nothing else, the limits above hold whatever a page sends, and the lobby's owner can take one down:

```
-- Off its page and no longer served, at once
UPDATE match_shots SET hidden = 1 WHERE id = '<the 24 hex digits in its address>';
-- A whole match's
UPDATE match_shots SET hidden = 1 WHERE match_id = 123;
```

That leaves the bytes in the bucket. To delete them as well, delete the objects, then the rows, then
set the total right (`--remote`: the commands' page doesn't say which of local and remote they act
on without it, https://developers.cloudflare.com/workers/wrangler/commands/r2/):

```
npx wrangler r2 object delete jkdf2mp-shots/m/123/<id>.jpg --remote
npx wrangler r2 object delete jkdf2mp-shots/m/123/<id>.t.jpg --remote
npx wrangler d1 execute jkdf2mp-ladder --remote --command "DELETE FROM match_shots WHERE id = '<id>'; UPDATE shot_total SET bytes = (SELECT COALESCE(SUM(bytes + thumb_bytes), 0) FROM match_shots);"
```

Hiding a match (`UPDATE matches SET hidden = 1`, below) stops its pictures being served too.

### By hand

With `npx wrangler d1 execute jkdf2mp-ladder --remote --command "<SQL>"`. After any but the
`SELECT`, `DELETE FROM ladder_cache;` shows it in the standings at once.

```
-- Take a match, or a player's name, off the pages
UPDATE matches SET hidden = 1 WHERE id = 123;
UPDATE players SET hidden = 1 WHERE id = 45;
-- One player with two records: 46's matches, and those of any key joined to 46, count for 45
UPDATE players SET merged_into = 45 WHERE id = 46 OR merged_into = 46;
-- The matches of the last week by mod
SELECT mod, COUNT(*) FROM matches WHERE ended_at > (unixepoch() - 7 * 86400) * 1000 GROUP BY mod;
-- A free-for-all match its level's script scored, saved by its kills before the games could say so:
-- the host's score for each player and their places by it, and out of the standings
UPDATE matches SET counted = 0, detail = json_set(detail, '$.scored', 'script') WHERE id = 123;
UPDATE match_players SET score = (SELECT json_extract(j.value, '$[1]') FROM matches m, json_each(m.detail, '$.sb') j WHERE m.id = match_players.match_id AND json_extract(j.value, '$[0]') = match_players.slot) WHERE match_id = 123;
UPDATE match_players SET place = 1 + (SELECT COUNT(*) FROM match_players o WHERE o.match_id = match_players.match_id AND COALESCE(o.score, -1000000000) > COALESCE(match_players.score, -1000000000)) WHERE match_id = 123;
UPDATE match_players SET won = (place = 1 AND (SELECT COUNT(*) FROM match_players o WHERE o.match_id = match_players.match_id AND o.place = 1) = 1) WHERE match_id = 123;
-- A match on a co-op level, saved before the level was listed: out of the standings, and its page says why
UPDATE matches SET counted = 0, detail = json_set(detail, '$.coop', 1) WHERE id = 123;
```

### What it costs

A game's reports are a few WebSocket messages a minute (one within two seconds of a kill, else one
every 30 s), beside the thousands a minute of a match that goes through the lobby. A match is a
handful of rows in D1.

D1's free plan allows 5 million rows read and 100,000 rows written a day, and 5 GB for an account,
500 MB for one database. Past either daily limit, queries fail until 00:00 UTC: matches aren't saved
(the lobby tries five times, a minute apart, then drops the match) and the pages answer an error.
Workers Paid includes 25 billion rows read and 50 million written a month, and takes a database to
10 GB. (https://developers.cloudflare.com/d1/platform/pricing/,
https://developers.cloudflare.com/d1/platform/limits/)

The free plan also allows a Worker 50 queries each time it's called (1,000 on Workers Paid), a batch
counting as one. Saving a match takes four or five, and up to four more when a line without a key
finds its record; a lobby's first save takes up to six more (the tables, and the earlier lines
without a key). Those pages don't say how a call is counted for a Durable Object that stays up
between them. Counted at its strictest (everything saved in one go is one call), ten or so matches
that end in the same moment fit; a save that fails is tried again a minute later.

Saving a match reads, besides its own rows, the lines that are nobody's (players with no key or no
name, one row each) and, for a new key or a line without one, a row or two by its name
(`players_name`).

What reads rows: a match page reads that match's rows, a list its 30 matches, the standings and the
landing page's boards the six kept rows, and a player's page that player's matches of the period and
the players of their latest 50. The one large read is adding the standings up again after a match:
each game's matches, their player rows and those players' records for the all-time board, and the
week's and the month's again for theirs. It grows with the record. By that count, not measured, a
thousand matches of six players come to 20,000 to 40,000 rows after each match, so a hundred matches
a day would use most of the free plan's 5 million and a lobby that busy wants Workers Paid. The
Cloudflare dashboard shows a database's rows read (D1, the database, Metrics).

The pages ask search engines not to keep them or follow their links (`noindex, nofollow`), which
keeps well-behaved crawlers off the player pages; nothing stops one that doesn't ask.

Screenshots are in R2. Its free allowance is 10 GB stored, 1 million Class A operations (a picture
sent is two) and 10 million Class B (a picture shown is one) a month; past it, storage is $0.015 a
GB a month, Class A $4.50 and Class B $0.36 a million. Deleting and sending data out cost nothing.
(https://developers.cloudflare.com/r2/pricing/) That page names nothing that stops R2 at its free
allowance, which is why the lobby stops itself at 8 GB. At the limits above one match holds 102 MB
at most; how big a real screenshot comes out hasn't been measured. Each picture sent is also three
calls to D1 (one to ask, two to take it), and each one shown is one, which reads a row or two.

### Known limits

- The games report, and nothing checks them (above). `counted` needs two games to agree, no more.
- A kill is counted once when two games saw it within 5 seconds of each other (`WINDOW_MS`). When the
  victim's own game isn't reporting (an old tab) and the two games that saw it are further apart
  than that, it's counted twice.
- A game whose connection to the lobby is down when its level ends can't send its last report. The
  kills only it saw while the connection was down and, from the host, the final scoreboard are
  lost; the match is saved from what the other games sent and the last scoreboard that arrived.
- The score of a level that keeps its own (Capture the Flag, or a script's points) is the host's
  game's word alone: no other game sees a script's points, only the scoreboard the host sends.
- A match its level's script scored, from before the games could say so, stays by its kills. Its
  rows can be set right by hand: the host's scoreboard is in its detail (`sb`).
- The co-op levels are a list kept by hand, by GOB and file name and by mod name, from what the
  libraries had on 2026-11-16. A co-op level that isn't on it counts until it's added (unless its
  script gave points, which takes the match out by itself): one the libraries get later, one whose
  author doesn't call it co-op, and a listed one hosted from a GOB of another name.
- A bot is a player by its name (above). A bot named otherwise counts as a person until its name is
  added to `BOT_NAMES`, and a person who calls themselves Bot_ something, or a listed name, takes
  every match they play in out of the standings and the lists.
- For a match saved before the rule, only its players are known: a bot that sat in its room without
  being one of them (no kill or death, and in the level for under 30 s) didn't take it out.
- A match's weapon highlights (most saber kills and the like) are left out when kills of a kind no
  game told could change who holds them.
- A player with no key whose name is no record's, or the name of more than one, has no record: the
  match shows them, the standings don't.
- A screenshot is its sender's word (above): the lobby knows whose browser sent it and that they
  were in the match, not that the game made it or when.
- A player's own screenshot shows what their screen showed, the names and the chat of the others
  included, those of a player recorded as Anonymous too. Only the final scoreboard is held back for
  a match with an Anonymous player.
- In a team game the final scoreboard is the teams' score screen, the first one the game shows.
- A picture deleted from Your Screenshots stays on its match's page (the page says so when asked to
  delete). Its player takes it off on the match's page, from the same browser or another of theirs.
- The count behind the 8 GB (`shot_total`) follows what the lobby adds and takes off. Rows deleted
  by hand need it set right (above), and bytes left in the bucket by a failed delete aren't in it.

## JK Zone Bot in Discord

Since kit 272 (Antonio, 2026-12-08), `src/discord.js` keeps a card in a Discord channel for each game
in the rooms (the Jedi Knight Dark Forces II server's #activegames), and posts each match that counts
to another (its #jk). Nothing goes anywhere until a channel has a way in:

- a bot: its token as the `DISCORD_BOT_TOKEN` secret, and the channels' IDs as
  `DISCORD_GAMES_CHANNEL` and `DISCORD_RESULTS_CHANNEL` (secrets or dashboard variables, so they can
  change without a deploy). The bot needs View Channel, Send Messages, Embed Links and Read Message
  History in both. Its posts are rate-limited as the bot's own, and a post that got no answer is
  sent again with the same nonce, which Discord takes as the same message.
- or a webhook for each, `DISCORD_GAMES_WEBHOOK` and `DISCORD_RESULTS_WEBHOOK` (secrets), which win
  over the bot. Its posts are signed JK Zone Bot. A webhook's post that got no answer is never sent
  again, so a game whose first post was lost has no card. Discord limits webhooks by address, which
  is Cloudflare's, shared with other sites.

`DISCORD = "0"` turns both off. Links go to `DISCORD_LINKS`, else `MATCH_LINKS`, else `SITE`.

A card is one message for one room, from its first 30 s with a person in it
(`DISCORD_AFTER_MS`): a room with a password, or with only bots in it, gets none. Every change
after that is an edit of the same message, never a second one: its ID is kept with the room
(`dc:<room>` in the lobby's storage), so a lobby that restarts goes on editing it. What it shows is
the lobby's own status (the same as the room windows): the level and its picture (the Level
Library's first screenshot, else the room window's), the mod and rules, the scoreboard or teams
(the host has a star), the run of kills going and the last kill, players and watchers, the clock,
and Watch (`#watch-<room>`) and Join game (`#join-<room>`) links. It's edited when that changes, at
most once every 5 s a card (`DISCORD_EVERY_MS`, Antonio's pick), and the channel's posts and edits
together stay under 30 in any minute (`DISCORD_PER_MIN`) and under what Discord's rate limit
headers say, so with many games each card is edited a little less often. A level that ended shows
its winner until the next starts, and the one after shows it as the last level. When the room
closes, the card folds to one grey line (the winner, how long it ran) and gets a Match page link
once the match is saved. A room that gets a password folds to a line that says so. A card someone
deleted in Discord is left alone, and a 401 or 403 turns its channel off until the lobby restarts.

A card's first post is one plain line (the level, game, rules, players, "Watch from your phone"),
and the first edit, 5 s later, makes that same message the card. Discord's phone notifications show
a message's text, and a card (components v2) has none, so without the line a card's push came
through blank (Antonio's phone, 2026-12-09; discord-api-docs #7854, Discord's fix has no date).
Discord lets an edit make a message a card, never the other way, so it's still one message for one
game. If Discord ever refuses that edit, the line stays and the next games' cards are posted as
cards. `DISCORD_PUSH_TEXT = "0"` posts the card at once.

A match that counts (standings: not with a password, a bot or on a co-op level) is posted once
it's saved, as one line (the winner, level, game, players, length) and its page's address, which
Discord shows with the page's preview. The preview's picture is the match's final score screen,
which comes after the match is saved, so the post waits for it: it looks 20, 40 and 60 s after,
and posts at 90 s without it. Names are players' own words: Discord's markdown in them is escaped,
a name that reads as a web address shows as Anonymous, and no post can mention anyone.

`node test/discord.mjs` checks it, with Discord's API stood in for.

## Game alerts

`src/alerts.js` sends the site's own notifications (Web Push) to phones and computers that turned
them on in the page's Game alerts window (Antonio, 2026-12-09: alerts to get people watching from
their phones). No push service charges for this, and no account is needed. It's off until the
`ALERTS_VAPID` secret holds the site's key pair: `"<public> <private>"`, both base64url (a P-256
key: the 65-byte public point and the 32-byte private value). Without it `/alerts/key` answers 404
and the page shows no button. A new key pair ends every subscription made with the old one. Make
one with `node -e` and Node's `crypto.generateKeyPairSync("ec", { namedCurve: "P-256" })` (JWK x, y,
d), and set it with `npx wrangler secret put ALERTS_VAPID` (`--env beta` for the test address).

The page subscribes with the public key and sends the subscription and its choices to
`POST /alerts/subscribe`: Jedi Knight, Mysteries of the Sith, only games with 2 or more people, and
quiet at night (11 PM to 8 AM in the phone's time zone). The lobby keeps them in its storage
(`al:s:<hash of the address>`), at most 1000 (`ALERTS_MAX`), and takes only addresses of the push
services browsers use (Google's, Mozilla's, Apple's, Microsoft's) and only from the site's own pages.
One address can add 10 in 10 minutes. A subscription the push service says is gone (404, 410), or
that it refuses three times in a row, is dropped.

A game gets one alert for each subscription that wants it, the same rooms as JK Zone Bot's cards (no
password, a person in it for 30 s, `ALERTS_AFTER_MS`) that can be watched: the level, game, rules,
players and scores, the card's picture, and Watch (`/#watch-<room>`). Android and computers then get
the same notification changed quietly as the game goes (one tag a game): the scores at most every
2 minutes (`ALERTS_EVERY_MS`), who won when the level ends (with its match page once it's saved,
20 s at most), "Game over" when the room closes without that. An iPhone shows every push as a new
notification, so it only gets the first. Mute 1 hour on a notification (`POST /alerts/mute`) stops
a phone's alerts for an hour; `POST /alerts/test` sends one at once (at most every 15 s).

An iPhone gets web notifications only from a site added to its Home Screen (iOS 16.4 or later), so
the Worker also serves the app manifest (`/app.webmanifest`), its icons (`/icons/...`) and the
service worker (`/sw.js`, `src/alerts-sw.js`). The service worker only shows pushes and opens what
they link to: it has no fetch handler, so it never stands between the page and its files.

`node test/alerts.mjs` checks it (pushes decrypted as a browser does), `node test/webpush.mjs` the
encryption and signature against RFC 8291's own example.

## Who's in a room

A room window lists who's on in its game: Looking (not in a match) and Playing. A game counts
from when it starts (`hello`), and so does a page whose player has a room window open: it says
`look <game> [<name>]` (the name in base64 UTF-8, as with `hello`), and `look` once it's closed, and
is counted in that game's `online` and, by its name, in `lobby`, as a game in no room is. It hears
`looking <game> [<name>]` (the name as the lobby took it, cleaned as `hello`'s) or `looking off`
right after the status that counts it so, which is how it knows which of the names is its own.
A page without a name is counted, not named. It stops counting when it says `look`, closes, or goes
quiet (as any connection). Only a page that said `watch` may send `look`; the lobby says `look` on
its `lobby` line for pages to know it takes it. Antonio asked for it on 2026-11-28: people in a
room should see themselves, and those who open a room should see who's there, as it happens.
`node test/look.mjs` checks it.

## Watching a match

The room windows on the page let visitors watch a match without joining it (spectating). A page
watching the lobby says which room's match it's watching, `spectate <room>` (`spectate 0` for none),
and every game in the status says whether it can be watched (`"spect": 1` or `0`) and, once any page
does, how many are (`"watching": 2`). A page watches one match at a time; it never takes a seat,
never reaches the room's games, and isn't counted among the players. Only a page that said `watch`
may send `spectate`; a room that isn't there is taken as none.

A room's host's game says whether its match may be watched, and how far behind live it's shown in
seconds: `spectators on [<delay>]` or `spectators off`, kept with the room (`spect:<id>` in storage)
until it ends. The delay is never under 30 s, so watching can't be used to call out where players
are, and at most 300; 30 when it isn't given. Until its host's game says, a game can be watched
unless it has a password. The lobby says `spect` on its `lobby` line, for games to know it takes
`spectators`.

What a watching page shows today is the match as the status has it (the rules, clock, scores and
its latest kills, `kills` in `live`: `src/ladder.js`, `liveView`). A password game's status has no
scores or kills, as before. It costs nothing more than the counts did: every message the lobby sends
a page is free, and a page sends one line when it starts or stops watching.

To look back through a match's kills, a watching page asks for all of them: `kills <room>`, answered
`kills <room> <base64 JSON>`: `{"n": 12, "kills": [...]}`, how many kills count in all and the
latest 500 of them, the oldest first, as `live` has its latest (`[killer, victim, kind, at]`:
`Ladder.liveKills`). It's `{"n": 0, "kills": []}` for a room with no match the status shows, or with
a password. They stay with the match as it ends, while the room windows show its last scores. The
status's `live` says how many there are (`nk`), so a page asks when it starts watching and again
only if what it has and the status's latest don't add up to that (after a dropped connection, or a
kill counted late), at most once a second (the lobby leaves out what comes faster).
`node test/ladder.mjs` checks it.

`node test/spectate.mjs` checks it.

### A match's feed (Stage 2)

To watch the game itself, a match gets a feed (`src/feed.js`): a Durable Object per room (`FEED`,
named `room:<id>`) that the room's games send what they send everyone to, and that hands it to
the pages watching, each chunk only once it's the room's delay old. Without the `FEED` binding
none of this runs; `wrangler.toml` binds it on the site and on beta. Once a deployment has the
`Feed` class (migration `v3`), every Worker deployed there must export it, so a kit from before it
can't be its rollback: take the `FEED` binding out instead. The games watching it are the game itself running as a viewer
(Watch in the game, OpenJKDF2's `stdComm_WSRelay.c`): to the feed, a page.

- The lobby says `feed` on its `lobby` line. A game in a room that takes part says `feed`. While
  the match can be watched, the lobby arms the room's feed with its delay and a token for each such
  game, then tells each game `feed <room> <token>`; it says `feed off` when that stops. So a page
  that comes to watch has the game at once. A game that says `feed` again has lost its feed: it's
  told its token again, and the feed is armed again first (at most every 5 s for a room), in case
  it ended itself. A game the feed didn't answer for is told once it does. With the `FEED_ONLY_WATCHED` var `"1"`, a feed runs
  only while a page watches the match, and for 2 minutes after the last one stops (cheaper, but a
  new viewer waits out the delay). The status has `"feed": 1` for a match whose feed is on.
- A game connects to `/feed/<room>?up=<token>` and sends binary chunks: a kind byte (0 packets sent
  to everyone, 1 a keyframe's start: what a game joining now would be sent, 2 more of it), then its
  packets. At most 64 KB a chunk and 20 a second (incoming messages are billed, 20 to a request), so
  a game batches them.
- A page connects to `/feed/<room>`, gets `feed <delay>` (and `feed waiting` until there's a
  keyframe old enough), then binary batches of records: `u32` length, `u32` ms since the feed began,
  `u8` kind, `u8` seat, the packets. It starts at the latest keyframe that's of age and gets every
  chunk after it in order. `feed ended <why>` comes before the feed closes.
- About 2 s after a page connects or leaves, the feed tells the lobby how many watch (`feedPages`,
  over RPC). The lobby adds them to the room's `watching` in the status, keeps the number with the
  feed (`feed:<id>`), and with `FEED_ONLY_WATCHED` they keep the feed on like a page watching.
  The game in a viewing page's box connects to `/feed/<room>?box=1` and isn't in that number: its
  page says `spectate <room>` the whole time it shows the match, so it's counted once, and the
  count doesn't move while the box's game starts again (into the host's mod).
- A game watching from inside the game that doesn't have the match's mod (nor finds it in the Mod
  Library) says `mod <fp>` on its socket, and the feed asks the host's game (`mod <fp>`, at most
  every 20 s for each mod). The same goes for the match's level when the Level Library doesn't
  have the host's version of it: `<fp>` is then the GOB's SHA-256, and the host's game tells the two
  apart. The host's game puts the mod or level as it sends it to joiners, without the original game
  files in it: `PUT /feed/<room>/mod/<fp>/info?up=<token>` (JSON, at most 64 KiB), then each 1 MiB
  block as `/feed/<room>/mod/<fp>/<n>` (at most 1 MiB + 64 bytes, 10 a second). The Worker hands
  each to the feed (`modPut`, over RPC), which checks it's the host's game and one a game asked for
  (at most 8, for a mod and a playlist's levels, and 1.25 GiB in all), and keeps it in the `SHOTS`
  bucket under `feed-mods/<room>/<fp>/`. Past that, the one put longest ago is deleted to make room,
  once nothing of it has been put for 2 minutes. Anyone gets them with `GET` from the bucket.
  They're deleted when the feed ends.
- A spectator talks to the match's players: its game says `say <name>\t<text>` on its socket, and
  the feed sends the host's game `say <name> (watching): <text>`, which puts it in the match's chat
  (everyone in the match sees it, and those watching get it with the feed's delay). At most one
  every 3 s from a socket (more are dropped), printable ASCII, a name of at most 16 characters and a
  message of at most 96.
- A feed holds at most 32 MB and keeps nothing in storage but who may send (and how much of a mod
  its host put); one nothing is sent to for 10 minutes ends itself.

Cost: what a feed sends pages is free; each chunk a game sends is a twentieth of a request. A game
sends 4 a second (measured on beta: about 3.2 KiB/s a player, 3.0 standing still), so about 720
requests an hour per player, plus the feed object's time, for every watchable match being played
(only watched ones with `FEED_ONLY_WATCHED`). A mod put for a game watching is a request and an R2
write for each MiB block sent (deflated, a 300 MiB mod is about 80), held only while the feed is on.

`node test/feed.mjs` checks it.

## Imperial relay games

`/imperial-games` (`src/imperial.js`) answers the game list of the Imperial Network Protocol relay
named in `IMPERIAL_LIST` (sithmartyr's, `lobby.jkjunkie.com`), as JSON, for the page's room windows to
show beside this lobby's games. The relay has no web API, so it asks the way the game's Multiplayer
menu does: a WebSocket to the relay, HELLO, then LIST (`jkrelay_proto.h` in the OpenJKDF2 fork), with
3 seconds to answer. It runs beside the lobby, never in it, so a relay that's down or answers garbage
only greys out the page's Imperial games. Answers are cached for 15 seconds (30 when the relay didn't
answer) in each Cloudflare data center, so the relay hears from us a few times a minute whatever the
number of pages watching. The relay's address comes only from `IMPERIAL_LIST`; with it empty the
route answers 404 and the page shows no Imperial games. The game's own Imperial connection doesn't
depend on any of this.

`IMPERIAL_PINNED` lists dedicated servers the page always shows first (`jk1 162.248.94.121:27960
Coruscant, mots 162.248.94.121:27961 Bespin`), matched by address, since anyone hosting on the relay can name a game anything. A pinned
server the relay doesn't list, or a relay that doesn't answer, still gets a card, without Join. A
dedicated server's player count has its own slot taken off.

`node test/imperial.mjs` checks how it reads the relay's answers, from one the real relay sent and
made-up ones. `test/imperial-route.mjs` checks the route against a made-up relay that it starts
itself, with `wrangler dev` pointed at it:

```
npx wrangler dev --port 8797 --var IMPERIAL_LIST:127.0.0.1:8799 --var IMPERIAL_TIMEOUT_MS:1500 \
    --var IMPERIAL_CACHE_S:2
node test/imperial-route.mjs http://127.0.0.1:8797 8799
```

With the real relay: `npx wrangler dev`, then http://127.0.0.1:8787/imperial-games.

### Watching an Imperial server's match

A dedicated server on the relay can send its match's feed here, so pages watch it as they watch a
lobby room's (`src/imperial-feed.js`). Only servers named in the `IMPERIAL_FEED_KEYS` secret may,
one to a line: `<key> <game> <a.b.c.d:port> <name>`, the key 32 to 64 hex digits that only that
server's owner gets. Set it with `npx wrangler secret put IMPERIAL_FEED_KEYS` (and `--env beta`);
without it `/imperial-feed` answers 404. The server sends `POST /imperial-feed` with
`Authorization: Bearer <key>` and `{"episode", "map", "delay"}` when a match starts, and gets
`{"room", "token", "url", "delay"}` (the delay 30 to 300 s). `{"end": true}` ends its feed when the
server empties: pages watching get the match's last delay seconds first, as for a lobby room that
ends. `{"end": true, "off": true}` ends it at once, for watching turned off. It sends
to `url` as a host's game does (`src/feed.js`), and its players' messages as kind 3, each with the
u32 id of who sent it, since relay player ids don't fit the feed's seat. It hears `mod <fp>` (send
a game watching the match's level or mod) only after asking with `"files": true`, and spectators'
`say` lines only with `"say": true`; without them, the game watching is told at once (`feed
no-files`, `feed no-say`) rather than left waiting. The lobby's status lists
each such feed in `imp`, by the server's `sid` (which `/imperial-games` gives its card), so the page
can put Watch on the card; the feed's room number comes from the lobby's own count. A feed nothing
is sent to for 10 minutes ends itself and is no longer listed.

`node test/imperial-feed.mjs` checks it.

## The Level Library

Community levels from Massassi (www.massassi.net) that a host picks in the game: `src/levels.js` copies them into an
R2 bucket and writes an index for each game, and the page reads them from here, never from Massassi. Only beta has it
bound for now (`LEVELJOB` and `LEVELS` under `[env.beta]` in `wrangler.toml`, and its cron).

- **The job** is a Durable Object, `LevelJob`, that runs on its own alarm and makes one request each time, 30 s
  apart: Massassi's six level lists and two mod lists (each with `?num=9999`, so one request), then each level's page, its zip and its
  screenshots, most downloaded first and multiplayer before single player. The lists again every 12 hours, each page
  every 90 days; otherwise only what's new. The cron (every 10 minutes, `scheduled()` in `lobby.js`) only makes sure
  the alarm is set.
- **As Brian (who runs Massassi) asked:** a moderate rate, kept here rather than asked for each game, and each zip
  from the direct address its page's 3D Preview names (`url=`), never the Download link, which would add to its
  download count. Keeping copies is fine with him (via Antonio, 2026-11-12).
- **Per zip** it records the SHA-256 of the zip and of each GOB or GOO in it (so a level a player already has can be
  found by its hash), each GOB's episode from its `episode.jk`, the file list, readmes, and the level's real release
  date (`src/levels-read.js`, `releaseDate`: the readme's release line, else the newest date of the level files in
  the zip, else Massassi's date unless it's the 2000-06-02 bulk import).
- **Routes:** `/levels/jk1.json` and `/levels/mots.json` (the index), `/levels/d/<id>.json` (a level's description,
  readmes, files and date), `/levels/z/<id>.zip` (immutable with `?h=` the zip's SHA-256), `/levels/s/<id>-<n>.jpg`,
  and `/levels/status`, the job's progress.
- **3D data:** for each map, Massassi's 3D Preview data (`pv/<id>-<m>.map.json` and `.mat.json`, at
  `/levels/p/<id>-<m>.map.json`), what the level's GOBs ship for its textures (`pv/<id>.tex.json`), and the parts of
  its models the preview leaves out (`pv/<id>-<m>.parts.json`, made from the zip with no request to Massassi by
  `src/levels-parts.js`). The preview keeps only a model's last top-level part, so a model saved with its parts side
  by side at the top (The Death Star's Millennium Falcon, 9 parts) is drawn with one; 197 of the first 1,290 levels
  have one. Models named like one of the games' own (`src/levels-official.js`) are left as the preview has them,
  since it reads the games' files over the level's.
- **Variables:** `LEVELS_FETCH = "0"` stops the job and keeps serving what it has; `LEVELS_MAX_GB` (6 unset) is where
  it stops copying, under the 10 GB a month R2 stores without charge, which the screenshots share.
- The zips are read with the page's own unzipper for the old zip methods (`src/vendor/jkunzip.js`, made by
  `tools/vendor-unzip.sh` from OpenJKDF2's `packaging/wasm/unzip.js`).
- **.7z, .rar and loose GOBs** (jkdf2.net's, since kit 184): each is made into a zip as it's downloaded
  (`src/levels-unpack.js`), deflated, and that zip is what the bucket keeps and the routes serve, as for any other;
  the index's `z` and the detail's `zip` keep the file's own name, and the detail's `packed` its size and SHA-256.
  They have no 3D data: Massassi's preview opens only zips (and would download the file from jkdf2.net again).
  Archives are unpacked with libarchive (`src/vendor/libarchive.js` and `.wasm`, made by `tools/vendor-libarchive.sh`
  from the npm package libarchive-wasm; their licenses in `src/vendor/libarchive-LICENSES.txt`) in a wasm memory of `LEVELS_UNPACK_MB` (80 unset) inside the Durable
  Object's 128 MB: one that needs more is `big`, with "too big to unpack here (80 MB)" in its `err`, and is asked
  for again only when that's raised past it; so is one that unpacks to over 320 MB, or that stopped the job twice
  as it was unpacked. A damaged one, or one locked with a password, is `bad`. `jkdf2.packed` in `/levels/status`
  counts them by state.
- **Mods (the Mod Library):** the same job also copies Massassi's `jkmod` and `motsmod` lists (540 and 58 mods on
  2026-11-15) into the same table and bucket, ranked with the multiplayer levels by downloads. A mod's page has no 3D
  Preview, so the job asks its Download link (`/levels/download/<id>/`) once, which adds one to its download count
  (Brian said that's fine for mods, via Antonio, 2026-11-15), takes the zip's address from that page, and asks it
  again only if the mod's page later shows a zip of another size. `download_pages` in `/levels/status` counts them.
  For each mod's zip, `src/levels-read.js` works out how the page puts it into the game (`modPlan`: the GOBs and the
  files in the game's resource folders that make up the mod's folder, and the GOBs with an `episode.jk`, which go
  into `episode/`), the files inside its GOBs, its kind (`modKind`: gameplay, characters, graphics, campaign or
  other, a guess from its files) and which other entries are versions of it (`modGroup`). Mods have their own index,
  `/levels/mods/jk1.json` and `/levels/mods/mots.json` (`index/<game>-mods.json`), so the levels' index is as it
  was; their details, zips and screenshots use the levels' routes. Mods have no 3D data.
- Tests: `node test/levels.mjs`.

## Engine files

In a kit, the engines' files are named by their content: `e/openjkdf2.<h>.js` and
`e/openjkdf2.<h>.wasm` (Asyncify), `e/jspi/openjkdf2.<h>.js` and `.wasm` (JSPI) and `e/unzip.<h>.js`,
where `<h>` is the first 12 hex digits of the file's SHA-256, each with a `.br` beside it (brotli
quality 11). The page names them in one table, `ENGINE_FILES`, the JSON between its `/* kit-files */`
and `/* /kit-files */` marks. So browsers keep them a year without asking again (`immutable`), and a
page only ever loads its own engine.

`src/engine.js` answers `/e/` (`run_worker_first`): to a browser that takes br (by
`request.cf.clientAcceptEncoding`, since the `Accept-Encoding` a Worker sees always says br) the
`.br`'s bytes as `Content-Encoding: br`, otherwise the plain file, which Cloudflare compresses as
usual. The JSPI engine's wasm is 683 KB that way, against about 853-880 KB compressed on the fly. It
answers only a name as a kit writes it: a `.br` by its own name, any other spelling of a name, and a
name that isn't there get a 404 with `no-store`, as does any other path with no file (`src/lobby.js`),
also under `rooms/`, so a page from a newer deploy that reaches an older one finds its file once it's
there. A `Range` gets the whole file. Each engine file is a Worker request the first time a browser
downloads it (once per browser per kit), and none after that; these count toward the free plan's
100,000 Worker requests a day, and past the limit they get a 429, as the page does.

Each kit also keeps the files of the last three kits before it, at their own paths, so a tab opened
before a deploy still finds its engine: those of cloudflare-92 and before by their fixed names
(`openjkdf2.js`, `openjkdf2.wasm`, `jspi/openjkdf2.js`, `jspi/openjkdf2.wasm`, `unzip.js`).

An older kit hasn't got a newer kit's files, so a rollback (deploying an older kit again) takes them
away. A tab on the newer page whose game has started has its engine already and plays on. One whose
game hasn't asks for files that are gone: its player clicks Play, picks the game folder, and then sees
"The game couldn't start" with a Reload button; the reload brings the older page, where the folder
has to be picked again, and the game starts. Tabs on the older page, and on those of the kits it
keeps, aren't affected. Build the next kit with `--prev` set to the newest kit built, even one that
was rolled back, not to the kit the rollback went to: the newest kit's `public/` has its own files and
the ones it kept, so the next kit keeps both, and tabs still open on either page find their engine.

`tools/build-kit.mjs` makes a kit's `public/` from the two builds' `web/` folders, the page (whose
folder gives `unzip.js`, `move-out.html` and the room pictures in `rooms/`) and the previous kit's
`public/`. Each `web/` folder has to hold one build's `openjkdf2.js` and `openjkdf2.wasm`, as that
build made them: the tool tells the two kinds of engine apart, but not a script and a wasm from two
builds of the same kind.

```
node tools/build-kit.mjs public --asyncify <asyncify web/> --jspi <jspi web/> \
    --page <OpenJKDF2>/packaging/wasm/index.html --prev <previous kit>/public --out <kit> --label cloudflare-93
node tools/build-kit.mjs sums <kit>     # once README.md, src/ and the rest are in
node tools/build-kit.mjs check <kit>
```

It writes the page with its table filled in (nothing else in it changes), the hashed files and their
`.br`, the kept ones, `_headers` (a year for `rooms/` and `e/`), `kit-files.json` (which files each
kit's page loads, newest first, for the next kit's `--prev`; `.assetsignore` keeps it out of the
upload) and `SHA256SUMS`, and prints which kits' files it kept. The same inputs give the same kit,
byte for byte, with the same Node.js (its brotli makes the `.br` files; for a file the previous kit
has too, it keeps that kit's `.br`, as another Node.js's brotli may write other bytes). It writes
nothing when an input is wrong: a page without its one table, or one that names an engine file
outside it, an engine script that doesn't ask `locateFile` for its wasm, the two builds swapped or
one given for both (the JSPI engine's script wraps its wasm's imports in `WebAssembly.Suspending`,
the Asyncify one's doesn't), a wasm that doesn't compile or imports from a module its script doesn't
give it (the other kind's wasm), a room picture whose content doesn't match its name, a kept file
that isn't in `--prev`, a kept file under `e/` whose `.br` isn't there or doesn't unpack to it, a
`.br` beside a kept file outside `e/`, or two different files under one name. `check` reads a kit
back: every file each kit's page loads is there, the page's room pictures too, names under `e/` and
`rooms/` match their content, the page's two engines are the kinds it names and each wasm imports
only from modules its script gives, each `.br` unpacks to its file, there's no `.br` outside `e/`,
and `SHA256SUMS` matches.

`node test/engine.mjs` checks `src/engine.js` and the router, and `node test/build-kit.mjs` the kit
tool and `tools/check-site.mjs`, both with no ports.

## Deploy

Needs Node.js 22 or newer and a Cloudflare account (the free plan runs it, within the limits above).
The domain in `routes` has to be an active zone in that account first, or the deploy fails; without
a domain of your own, take `routes` out and set `SITE` to `""`.

```
npm ci                       # installs the pinned wrangler
npx wrangler login           # opens the browser to allow wrangler into the account
npx wrangler deploy --env="" # the site; --env beta for the test address (below)
```

`npx wrangler dev` runs it locally at http://127.0.0.1:8787/ instead. A plain `npx wrangler deploy`
deploys the site too, with a warning that there's more than one environment; `--env=""` names the site's.

After a deploy, `node tools/check-site.mjs https://beta.jediknight.zone` (or the site's address) in the
kit's folder checks how the page and the engine files come: the kit's `.br` byte for byte to a browser
that takes br, the plain file otherwise, a year's caching, 404s that nothing keeps, and the kept kits'
files. It makes a few dozen requests, all GET or HEAD, and downloads about 4 MB. A page without an ETag
comes from the zone's settings, not from the kit, and its line says so (`zone`, not `BAD`).

The deploy that brings room passwords, and a rollback from it, can tell a player joining a room with
a password, once, "Wrong password" with the right one, or that the game couldn't connect; joining
again works (see Room passwords).

To check a deployed lobby, run `node test/protocol.mjs wss://<host>/relay test/protocol.expected.txt`
while nobody is hosting. It plays out hosting, joining, signaling (between a host and its players,
and between two players), packet routing, leaving, seats being held, taken back and running out,
and room passwords, with plain WebSocket clients, and compares the transcript with the one `wrangler dev` gives.
It waits once for held seats to run out, about a minute against a deployed lobby, and sends packets
that go nowhere for a little over 5 seconds a few times. Against `npx wrangler dev --var HOLD_MS:3000 --var NOTICE_MS:1000`, which made
`protocol.expected.txt`, run it with `HOLD_MS=3000 NOTICE_MS=1000` to make those waits short.

`test/turn.mjs` checks the TURN credentials against a made-up Cloudflare API that it starts itself,
with `wrangler dev` pointed at it:

```
npx wrangler dev --port 8797 --var TURN_KEY_ID:key1 --var TURN_KEY_API_TOKEN:token1 \
    --var TURN_API:http://127.0.0.1:8798/
node test/turn.mjs ws://localhost:8797/relay 8798
```

## Test address

`[env.beta]` in `wrangler.toml` is a second Worker, `jkdf2mp-beta`, at https://beta.jediknight.zone,
with its own lobby. A change to netcode or the lobby goes there first, for a few players to try both hit
rules, and then the same files go to the site:

```
npx wrangler deploy --env beta    # the test address
npx wrangler deploy --env=""      # the site, once it's checked
```

Nobody lands in a test match from the site, since the lobbies are apart. Nothing moves there (`SITE`
is empty). Wrangler doesn't carry variables, bindings or secrets over to an environment, so
`[env.beta]` repeats the first two, and TURN needs its two secrets set on `jkdf2mp-beta` as well
(`npx wrangler secret put TURN_KEY_ID --env beta`, and the same for `TURN_KEY_API_TOKEN`); without them,
its players who can't link directly go through its lobby. Its requests count toward the same account.
`npx wrangler dev --env beta` runs it locally.
