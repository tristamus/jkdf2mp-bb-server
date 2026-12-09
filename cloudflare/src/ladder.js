// The match record. Each game in a room tells the lobby what happens in its
// match, the lobby puts what they say together into one match, and keeps it
// in D1 (the LADDER binding, tables in SCHEMA below) with a page of its own
// (src/ladder-pages.js, which also gives a player's browser key). Without the
// binding none of this runs: the lobby doesn't say "match", so games send
// nothing, and the pages aren't there.
//
// The game has no server. Every game keeps score by itself: when a player
// dies, their own game tells the others who killed them (DSS_DEATH), and each
// game counts it. The host's game then sends its scoreboard to the others,
// which take it over their own, so two games' scoreboards agreeing says
// nothing. What the games do see separately is each kill as it's announced,
// so that's what they report, and a kill two games reported is one that was
// announced in the match, not made up afterwards by one of them. It can't
// say more than that: a changed game can announce what it likes, and two
// players can agree to feed each other kills.
//
// A game in a room, when the lobby said "lobby ... match", sends
//
//   match <base64 of UTF-8 JSON>
//
//   { v: 1,
//     lv: 3,                 which level of its session this is, from 1
//     map: "m2.jkl",         the level's file
//     title: "...",          the level's name as the game shows it
//     t: 61234,              ms this game has been in the level
//     pk: "<32 hex>",        its player's browser key (/ladder/key), if any
//     anon: 1,               its player asked not to be recorded by name
//     idle: 1,               its player isn't playing (a host that only serves)
//     build: "<commit>",     the engine's build
//     rules: { mode, sl, tl, duels },   the host's: the game's multiplayer
//                            mode flags, score limit and time limit
//                            (minutes), and duels: 1 when its host allows
//                            private duels (Host > Advanced)
//     ev: [[n, ago, victim, killer, kind], ...],
//                            the kills it has seen since its last report: n
//                            counts them from 1 in this level, ago is ms
//                            since it saw this one, victim and killer are
//                            seat ids (killer 0 when nobody did it), kind is
//                            1 saber, 2 shot, 3 splash, 4 Force, 5 other, 0
//                            not known (only the victim's game knows)
//     sb: [[id, score, kills, deaths, suicides, team], ...],
//     teams: [5 scores],     the host's scoreboard as it stands
//     scr: 2,                the host's: what the level's script has set of a
//                            player's by itself, 1 score, 2 kills, 4 deaths,
//                            8 suicides added up (below)
//     gt: 61000,             the host's: its game's clock in the level (ms),
//                            which its time limit goes by
//     pl: { i, n, loop, next },  the host's, hosting a playlist: this level's
//                            place in it from 0, how many levels it has,
//                            whether it starts over after the last, and the
//                            next level's name ("" after the last)
//     end: "level" | "left"  its level is over, or its player left }
//
// when its level starts, within a couple of seconds of a kill, every 30 s
// otherwise, and when the level ends or its player leaves. The lobby never
// answers one, right or wrong. A level's end that couldn't be sent (the
// lobby out of reach just then) comes when it can: from the host before
// anything of its next level, so it still closes its match as it ended, and
// from another game only until its own next level begins.
//
// A match is one level in a room. The host's game opens it (its first report
// with a new lv or map) and closes it: with end, by leaving, or by opening
// the next. The others' reports go to the room's open match when they name
// its map. The lobby knows who's in which seat, so a seat id in a report is
// the player who had that seat at the time, whoever takes it afterwards.
//
// A level can keep the score by itself. One that says so in its mode (Capture
// the Flag) has the host's score for each player, and its kills as counted.
// Another only writes over the game's counters from its script: a co-op level
// gives a player "kills" for the enemies they shoot, and the game counts a
// death by an enemy as a suicide. The game's scoreboard is then the level's
// own, and nothing like what the kills between its players add up to. The
// host's game says when its level's script has done that (scr), and where the
// host's scoreboard then differs from the count, the match is one scored by
// its level's script (detail.scored "script"): each player's score is the
// host's, its page shows the host's scoreboard as the game did, and it
// doesn't count for standings, which are of kills between players. Like any
// scoreboard it's one game's word: no other game sees a script's points.
//
// The same kill from two games: same victim and killer, seen within WINDOW_MS
// of each other going by each game's ago, the nearest first. A player can't
// die twice that quickly. A kill counts when the victim's own game reported
// it, or two games did, or the victim's game reports nothing at all (an older
// build); a kill only a bystander reported while the victim's game was
// reporting doesn't, as that's what a tab that stopped for a while sends
// late. (A known limit: when the victim's game reports nothing, two
// bystanders that saw the kill more than WINDOW_MS apart make two of it.
// Every build since the record began reports, so it's left as it is.) The
// match keeps how many of its kills two games agreed on.
//
// A match is kept if two players or more were in it, it ran MIN_SECS or
// longer and someone died. It counts for standings (counted) when it also ran
// COUNT_SECS, two games or more reported, nine in ten of its kills were seen
// by two games, it had no password, no two of its players had the same
// browser key (one person in two tabs), its level's script didn't keep the
// score (above), and its level isn't a co-op level (below). The standings
// (src/ladder-pages.js) add up the matches that count; the numbers it's
// worked out from are kept, so the rule can change.
//
// A co-op level is one its players play against the level's own characters.
// The game counts a death by one of them as a suicide, so a match on it says
// little about its players against each other, whether its script gave
// points or not. There's no telling such a level from a deathmatch level
// with a turret or a trap by what happens in it, and those count like any
// other. So the co-op levels are a list (COOP_LEVELS, COOP_MODS): a match on
// one is kept and shown like any other, marked detail.coop, and isn't
// counted.
//
// A bot is a player the computer plays (botName: a name that begins with the
// word "bot"). A match with a bot in it, even one, doesn't count at all
// (Antonio, 2026-12-07: "If their is even 1 bot in a match, do not count it
// in leaderboards, standings or matches"): it's kept, and its page is there
// for a link to it, but the standings, their counts and the lists of matches
// leave it out (src/ladder-pages.js). A bot among the players who sat in its
// room during it is enough, whether it played much or not. Its detail marks
// the slots of the bots among its players (detail.bots, [] when none of them
// was one of its players), which is how the pages tell it from the others,
// also for the matches saved before this rule, and the room windows say a
// match with a bot in it doesn't count while it's played (liveView, nocount
// "bots").
//
// Before that (kits 239 to 270), a match with bots in it counted without the
// kills between a bot and a person (rule 1) and its suicides (rule 2,
// Antonio, 2026-12-05). Its players' rows still have those numbers (their
// kills, deaths, best run and kills by kind without those kills, and no
// suicides; score, place and win as the game had them), with the rule in the
// detail (botRule, BOTS_RULE), and its page shows the game's numbers, which
// its kills have (playedRows).
//
// Most matches are played with a mod, which everyone in the room runs (a
// joiner's game is restarted into the host's, mods.js), so a match has one:
// its name and fingerprint from the host's entry are kept with the match, as
// are the Remastered pack, the level's file, title and episode, and the
// highest Force rank the host allowed. A mod's name is its folder's on the
// host's computer, so the same mod can come under several names, and the
// fingerprint changes with any file in it.
//
// When a match is saved, the games that reported it and are still connected
// hear
//
//   matched <id>
//
// for their page to link to it.
//
// A game in a room with a password is recorded like any other, but it's in no
// list, isn't posted to Discord and doesn't count.
//
// Who a player is: their browser's key, which the lobby gives out and the
// browser keeps in a cookie and in the page's storage. A browser that lost it
// (its cookies and site data cleared), another browser or another computer
// (a desktop game, with a key of its own) comes with a new key, and there are
// no accounts to say whose it is. So players are matched by name: a key never
// seen before that plays under a record's name is taken for that record's
// player, the first record of that name when more than one has it
// (saveRecord; LADDER_JOIN_NAMES = "0" turns it off). Records that came apart
// under one name before that (one browser's key after another while two
// records had the name, which used to leave each new key a record of its
// own) are folded into the first, once for a lobby (foldNames). A name proves
// nothing: anyone can add matches to a record by playing under its name. What
// keeps that mendable is that every match row names the key it came from, so
// one key's matches can be taken off a record again by hand (README.md, "The
// match record").
//
// A player whose game sent no key (it reported nothing, or was loaded before
// its page had one) is in a match by name only. By the same rule their line
// counts for the first record that has that name (adoptKeyless), whichever
// came first, the line or the record. Such lines hang on a row of their own in
// players, the record's stand-in for them (key_hash "name:<record>"), so they
// too can be taken off the record again.

export const MAX_REPORT_B64 = 24 * 1024;
const MAX_EVENTS = 64;
const MAX_KILLS = 4000;
const MAX_PLAYERS = 64;
const MAX_AGO_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// Two games' reports of one kill are at most this far apart.
const WINDOW_MS = 5000;
// How far back a new report looks for the kill it's about.
const SCAN = 256;
// After the host's game says its level is over, how long the others have to
// say so too. The match closes as soon as the last of them has (take).
const CLOSE_MS = 15 * 1000;
// A match nobody has reported on for this long is over.
const IDLE_MS = 5 * 60 * 1000;
// How far the host's game clock may be from the one the lobby keeps for it
// before that one is moved (take).
const CLOCK_SLACK_MS = 1500;
// How long after its level ends a match's last scoreboard is still in the
// room windows (Ladder.live): the score screen, and a playlist's wait for
// players still getting the next level.
const LAST_SHOWN_MS = 2 * 60 * 1000;
// The room windows show a run of kills from this many on.
const LIVE_STREAK = 3;
// How many of its latest kills the room windows' live view of a match has
// (kills), for watching it.
const LIVE_KILLS = 5;
// How many of its latest kills a page watching a match gets on asking
// (Ladder.liveKills): the whole match, nearly always.
const LIVE_ALL_KILLS = 500;
const MIN_SECS = 60;
const COUNT_SECS = 120;
export const COUNT_AGREE = 0.9;
// The co-op levels, whose matches don't count for standings (above), for each
// game: the levels of the Mod Library and the Level Library whose author
// calls them co-op (cooperative), and the two made to show enemies in a
// multiplayer game (AI Synced), as of 2026-11-16.
//
// A level is named by its GOB and its level files, as the games report them
// and in lowercase. The episode of a match is its GOB's file name without the
// ending, and the Level Library saves a GOB under its own name or, where
// that's taken, with _ and the level's number in the library (id) after it
// (gobNames below is placeName in the OpenJKDF2 fork's library.js). Both are
// needed because a file's name alone isn't one level's: cm.jkl is also Cat
// and Mouse, academy.jkl The Jedi Academy, catacombs.jkl Catacombs, and
// jkedit.jkl every level made with JkEdit. A level with no gob here is named
// by its file under any episode: the record has Theft on Nar Shaddaa under
// two ("Club" hosted as a mod, "thief" from the library).
//
// COOP_MODS has the name of a mod that is such a level (its readme has it
// installed as a folder of that name): a match hosted with it is on one,
// whatever its episode and file.
//
// Not here, though its author calls it "kind of a Co-op level": Hostile
// Takeover (1708), whose GOB and file (Hostile.gob, hostile.jkl) are also
// those of The House In The Woods (1796), a deathmatch level.
export const COOP_LEVELS = {
    jk1: [
        { files: ["thief.jkl"] },                                                        // Theft on Nar Shaddaa (610)
        { id: 170, gob: "vessel", files: ["vessel.jkl"] },                               // Rebel Destroyer Co-op
        { id: 235, gob: "goddard", files: ["goddard.jkl"] },                             // Downtown Goddard
        { id: 328, gob: "chaos", files: ["academy.jkl", "club.jkl", "catacombs.jkl"] },  // Chaos Eternal
        { id: 431, gob: "ais", files: ["ais.jkl"] },                                     // Synced AI for JK
        { id: 961, gob: "cmkill", files: ["cm.jkl"] },                                   // Kill Coconut Monkey!!! (MP Co-op)
        { id: 1554, gob: "wka_training", files: ["wka_training.jkl"] },                  // WKA_Training Facility
        { id: 2253, gob: "a war", files: ["jkedit.jkl"] },                               // Saber Arenas And War: its co-op war level
        { id: 2595, gob: "terrorist", files: ["terrorist.jkl"] },                        // Terrorist Warfare
        { id: 3108, gob: "andossk", files: ["andossk1.jkl"] },                           // Andossk: Fight For Freedom - Level 1
    ],
    mots: [
        { id: 811, gob: "ais", files: ["ais.jkl"] },                                     // AI Synced
        { id: 953, gob: "reb2", files: ["reb2.jkl"] },                                   // Rebel Base on Yurs IV (Co-op)
        { id: 1891, gob: "attack!", files: ["synced.jkl"] },                             // Attack!
        { id: 1001229, gob: "kyarancor2", files: ["kyarancor2.jkl"] },                   // Rancor Swamp Co-Op
        { id: 1001233, gob: "s5l3_uppersith", files: ["s5l3_uppersith.jkl"] },           // MotS Level 13 Co-Op
    ],
};
export const COOP_MODS = { jk1: ["thief", "cmkill"], mots: [] };

// The names the Level Library saves a level's GOB under in episode/: its own,
// or with the level's number after it, each cut to an episode name's 31
// characters.
export function gobNames(gob, id) {
    const tag = "_" + id;
    return [gob.substring(0, 31), gob.substring(0, 31 - tag.length) + tag, gob.substring(0, 30 - tag.length) + tag + "b"];
}

// Whether a match of this game, on this level's file, hosted with this mod
// ("" for none), in this episode is on a co-op level.
export function coopLevel(game, map, mod, episode) {
    const low = s => String(s || "").toLowerCase();
    const of = list => Array.isArray(list[game]) ? list[game] : [];
    const file = low(map), ep = low(episode);
    if (mod && of(COOP_MODS).includes(low(mod)))
        return true;
    return !!file && of(COOP_LEVELS).some(l => l.files.includes(file) && (!l.gob || gobNames(l.gob, l.id).includes(ep)));
}

// Whether a player of this name is a bot (above). Antonio, 2026-11-30: a
// player whose name has "bot" as its prefix. The bots that have played here
// come from another build of the game, which names them Bot_ and a name
// (Bot_Red, Bot_T800Hybrid). So it's a name that begins with the word bot, in
// any case, after any marks: Bot_Red, BOT-7, bot 2, [Bot] Red and BotRed are
// bots; Bothan, Botox, Robot and Red_Bot aren't. Anyone may call themselves
// Bot_ something, which only takes their kills of people, and people's of
// them, out of the standings. BOT_NAMES are bots too: names, in lowercase, of
// bots that aren't called bot (Antonio, 2026-11-30 02:32Z: "Darth_Lilitari",
// "that is also a bot"), whatever the letters' case.
export const BOT_NAMES = ["darth_lilitari"];
export function botName(name) {
    const text = String(name || "");
    if (BOT_NAMES.includes(text.trim().toLowerCase()))
        return true;
    const m = /^[^\p{L}\p{N}]*(bot)(.?)/iu.exec(text);
    return !!m && (!/\p{L}/u.test(m[2]) || (m[1] === "Bot" && /\p{Lu}/u.test(m[2])));
}

// What each of a match's n players did, from its kills in the order they
// happened, each [victim, killer (-1 for nobody, or the victim), kind]:
// their kills, deaths, suicides, longest run of kills in one life (streak),
// kills by kind (kinds, KINDS), and whether they were in a kill (involved),
// with the match's first kill's killer (firstBlood, -1 for none). apart(v, k)
// says a kill of v by k isn't counted: a death all the same, which ends v's
// run, but neither's kill or death. A suicide is asked about as apart(v, v),
// and then isn't v's suicide or death.
export function tally(n, kills, apart = null) {
    const stats = Array.from({ length: n }, () => ({ kills: 0, deaths: 0, suicides: 0, streak: 0, run: 0,
                                                     kinds: [0, 0, 0, 0, 0, 0], involved: false }));
    let firstBlood = -1;
    for (const [v, k, kind] of kills) {
        const victim = stats[v];
        victim.run = 0;
        victim.involved = true;
        const self = k < 0 || k === v;
        if (!self)
            stats[k].involved = true;
        if (apart && apart(v, self ? v : k))
            continue;
        victim.deaths++;
        if (self) {
            victim.suicides++;
            continue;
        }
        const killer = stats[k];
        killer.kills++;
        killer.kinds[kind]++;
        killer.streak = Math.max(killer.streak, ++killer.run);
        if (firstBlood < 0)
            firstBlood = k;
    }
    return { stats, firstBlood };
}

// How a match with bots in it is counted (detail.botRule): 1, kits 239 to 266,
// without the kills between a bot and a person; 2, from kit 267 on, without
// its suicides too (above).
export const BOTS_RULE = 2;

// Whether a kill between these two of a match's players doesn't count, by a
// rule (BOTS_RULE): a bot and a person (bots: whether each is one), and by
// rule 2, anyone's suicide.
function botApart(bots, rule = BOTS_RULE) {
    return (v, k) => (rule >= 2 && v === k) || !!bots[v] !== !!bots[k];
}

// A match's kills as its detail has them ([secs, victim, killer, kind, games]),
// as tally takes them, for a match of n players; those that aren't of its
// players left out.
function detailKills(detail, n) {
    const ok = (i, min) => Number.isInteger(i) && i >= min && i < n;
    return (Array.isArray(detail && detail.kills) ? detail.kills : [])
        .filter(k => Array.isArray(k) && ok(k[1], 0) && ok(k[2], -1))
        .map(k => [k[1], k[2], Number.isInteger(k[3]) && k[3] >= 0 && k[3] < KINDS.length ? k[3] : 0]);
}

// For a match with bots in it (detail.bots), what its n players did as the
// game had it, every kill counted: rows, slot -> {kills, deaths, suicides,
// streak, kinds} (kinds as a row has it: the five kinds, as JSON), and its
// first kill's killer. null for any other match, whose rows have that.
export function playedRows(detail, n) {
    if (!detail || !Array.isArray(detail.bots) || !detail.bots.length)
        return null;
    const { stats, firstBlood } = tally(n, detailKills(detail, n));
    const rows = new Map(stats.map((s, slot) => [slot, { kills: s.kills, deaths: s.deaths, suicides: s.suicides,
                                                         streak: s.streak, kinds: JSON.stringify(s.kinds.slice(1)) }]));
    return { rows, firstBlood };
}
// A match's players are those in a kill, and those whose game reported being
// in its level for this long: not one who sat in the room without playing
// (still loading, gone before it began, or a host that only serves).
const BRIEF_SECS = 30;
const SAVE_TRIES = 5;
const SAVE_RETRY_MS = 60 * 1000;
// Reports from one connection: this many at once, then one a second.
const RATE_BURST = 20;
const RATE_MS = 1000;
// A new browser key isn't joined to a record by a name shorter than this, or
// by one of these: what the game offers a new player, and names many would
// pick.
const JOIN_NAME_MIN = 3;
const COMMON_NAMES = ["player", "player1", "player 1", "player2", "player 2", "new player", "noname", "no name", "unnamed",
                      "anonymous", "unknown", "unknown player", "guest", "test", "tester", "host", "kyle", "kyle katarn",
                      "katarn", "mara", "mara jade", "jedi", "sith", "jerec", "yun", "luke", "vader", "admin"];

// The lines without a key looked at in one go, the newest first.
const ADOPT_MAX = 200;
// What a record's stand-in for its lines without a key has for a key.
export const NAME_KEY = "name:";

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const MAP_RE = /^[A-Za-z0-9_.-]{1,32}$/;
const KEY_RE = /^[0-9a-f]{32}$/;
export const KEY_COOKIE = "jkpk";
const BUILD_RE = /^[0-9a-f]{7,16}$/;
const HIDDEN_RE = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
const ENDS = ["level", "left"];
// The game's multiplayer mode flags (types_enums.h in the OpenJKDF2 fork).
export const MODE_TEAMS = 0x1;
export const MODE_COG_SCORES = 0x4;
export const MODE_TIME_LIMIT = 0x8;
export const MODE_SCORE_LIMIT = 0x10;
// What a level's script set of a player's by itself, in a report's scr
// (STDCOMM_WSRELAY_SCRIPTED_* in the OpenJKDF2 fork).
const SCR_SCORE = 1;
const SCR_COUNTS = 2 | 4 | 8;
export const KINDS = ["", "saber", "shot", "splash", "Force", "other"];
// The teams as the game's end-of-match screen names them (jkGUIMultiTally.c).
export const TEAMS = ["", "Red", "Gold", "Blue", "Green"];

// The record's tables in D1, made by the lobby itself the first time it
// saves a match or shows a page (ensureSchema): every statement only makes
// what isn't there yet. A column added here later needs an ALTER TABLE too.
//
// players: a row for each browser key, kept only as its SHA-256, with the
// name it last played under. A row without merged_into is a player's record;
// one with it is another key of the record it names (one level only: never a
// row that is itself merged), put there by saveRecord when a new key came
// under the record's name, or by hand. A row whose key_hash is "name:" and a
// record's id is no browser's: the record's lines from players whose game sent
// no key hang on it (adoptKeyless). The record's own row has the name the
// player last used under any of their keys. Setting merged_into back to NULL
// makes that key's matches a record of their own again. hidden, on a record,
// takes its name off the pages.
//
// matches: one row for each match. Times are ms since 1970. uid is made when
// the match ends, so one saved twice is one row. counted says whether it
// meets the rule for standings; what that's worked out from is here too, so
// the rule can change later. mod is the host's mod by its folder's name and
// mod_fp its fingerprint (the SHA-256 of its files, mods.js), both empty for
// none; pack says the MotS Remastered pack was on; max_rank is the highest
// Force rank the host allowed. detail is JSON: the kills in order, the host's
// scoreboard, how well the games' reports agreed, for a match its host left
// (or whose room closed) how far into it that was (over), and for one scored
// by its level's script that it was (scored "script"; scr is what the script
// set). hidden takes it off the pages.
//
// match_players: one row for each player in a match. slot is their number in
// the match's detail. kills, deaths and suicides are the ones counted from
// the games' reports, also in a match scored by its level, whose score alone
// is the host's. player_id is the players row of the key their game
// sent, so whose match it is takes COALESCE(merged_into, id) of that row. For
// a player whose game sent no key it's the stand-in row of the one record
// that has their name, and empty when there's no such record (or more than
// one), as for one who asked not to be recorded, whose name is empty too.
//
// ladder_cache: the standings as last added up (ladder-pages.js), so a page
// reads a few rows instead of every match: D1 counts each row a query looks
// at, and stops answering for the day once an account has read its share.
// Nothing in it is kept anywhere else: emptying it only makes the next page
// add them up again.
//
// match_shots: one row for each screenshot on a match's page
// (src/ladder-shots.js), whose bytes are in the SHOTS bucket under
// m/<match_id>/<id>.jpg and .t.jpg. slot and player_id are its player's line
// in the match and the players row of the key that sent it. taken is the
// sender's own stamp of the picture, so one sent twice is one row; secs is
// how far into the match it was taken, going by what the sender said. final
// marks the game's own picture of the final scoreboard, one a match. hidden
// takes it off the page and stops it being served. Empty, and nothing reads
// it, in a lobby without the bucket.
//
// shot_total: one row, the bytes of every row in match_shots, kept as rows
// come and go so the lobby can stop taking pictures at a size (SHOTS_MAX_GB)
// without adding them all up each time.
export const SCHEMA = [
    `CREATE TABLE IF NOT EXISTS players (
        id INTEGER PRIMARY KEY,
        key_hash TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        first_at INTEGER NOT NULL,
        last_at INTEGER NOT NULL,
        hidden INTEGER NOT NULL DEFAULT 0,
        merged_into INTEGER
    )`,
    `CREATE TABLE IF NOT EXISTS matches (
        id INTEGER PRIMARY KEY,
        uid TEXT NOT NULL UNIQUE,
        game TEXT NOT NULL,
        map TEXT NOT NULL,
        title TEXT NOT NULL,
        episode TEXT NOT NULL,
        room_name TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL,
        secs INTEGER NOT NULL,
        mode INTEGER NOT NULL,
        score_limit INTEGER NOT NULL,
        time_limit INTEGER NOT NULL,
        max_rank INTEGER NOT NULL DEFAULT 0,
        players INTEGER NOT NULL,
        reporters INTEGER NOT NULL,
        kills INTEGER NOT NULL,
        confirmed INTEGER NOT NULL,
        locked INTEGER NOT NULL,
        mod TEXT NOT NULL,
        mod_fp TEXT NOT NULL DEFAULT '',
        pack INTEGER NOT NULL DEFAULT 0,
        ended TEXT NOT NULL,
        counted INTEGER NOT NULL,
        hidden INTEGER NOT NULL DEFAULT 0,
        detail TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS matches_game ON matches (game, id)`,
    `CREATE TABLE IF NOT EXISTS match_players (
        match_id INTEGER NOT NULL,
        slot INTEGER NOT NULL,
        player_id INTEGER,
        name TEXT NOT NULL,
        team INTEGER NOT NULL,
        score INTEGER,
        kills INTEGER NOT NULL,
        deaths INTEGER NOT NULL,
        suicides INTEGER NOT NULL,
        streak INTEGER NOT NULL,
        secs INTEGER NOT NULL,
        place INTEGER NOT NULL,
        won INTEGER NOT NULL,
        host INTEGER NOT NULL,
        reported INTEGER NOT NULL,
        kinds TEXT NOT NULL,
        PRIMARY KEY (match_id, slot)
    )`,
    `CREATE INDEX IF NOT EXISTS match_players_player ON match_players (player_id, match_id)`,
    `CREATE INDEX IF NOT EXISTS players_merged ON players (merged_into)`,
    // Finding a record by its name reads a row or two instead of the table.
    `CREATE INDEX IF NOT EXISTS players_name ON players (name COLLATE NOCASE)`,
    `CREATE TABLE IF NOT EXISTS ladder_cache (
        key TEXT PRIMARY KEY,
        stamp TEXT NOT NULL,
        value TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS match_shots (
        id TEXT PRIMARY KEY,
        match_id INTEGER NOT NULL,
        slot INTEGER NOT NULL,
        player_id INTEGER NOT NULL,
        taken INTEGER NOT NULL,
        secs INTEGER NOT NULL,
        final INTEGER NOT NULL DEFAULT 0,
        w INTEGER NOT NULL,
        h INTEGER NOT NULL,
        bytes INTEGER NOT NULL,
        thumb_bytes INTEGER NOT NULL,
        added_at INTEGER NOT NULL,
        hidden INTEGER NOT NULL DEFAULT 0
    )`,
    // A match's pictures, and one picture sent twice.
    `CREATE UNIQUE INDEX IF NOT EXISTS match_shots_once ON match_shots (match_id, player_id, taken)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS match_shots_final ON match_shots (match_id) WHERE final = 1`,
    `CREATE TABLE IF NOT EXISTS shot_total (id INTEGER PRIMARY KEY CHECK (id = 1), bytes INTEGER NOT NULL)`,
    `INSERT OR IGNORE INTO shot_total (id, bytes) VALUES (1, 0)`,
];

export function ensureSchema(db) {
    return db.batch(SCHEMA.map(sql => db.prepare(sql)));
}

function whole(v, max) {
    return Number.isInteger(v) && v >= 0 && v <= max ? v : null;
}

function int(v, min, max) {
    return Number.isInteger(v) && v >= min && v <= max ? v : null;
}

function isObject(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
}

function cleanText(text, max) {
    return Array.from(text.replace(HIDDEN_RE, "").trim()).slice(0, max).join("").trim();
}

// A report as the lobby takes it, from match's base64: every field checked,
// anything else dropped. null if it isn't one.
export function cleanReport(b64) {
    if (typeof b64 !== "string" || b64.length > MAX_REPORT_B64 || !B64_RE.test(b64))
        return null;
    let r;
    try {
        const bin = atob(b64);
        r = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, ch => ch.charCodeAt(0))));
    } catch (e) {
        return null;
    }
    if (!isObject(r) || r.v !== 1 || typeof r.map !== "string" || !MAP_RE.test(r.map))
        return null;
    const lv = whole(r.lv, 1e6), t = whole(r.t, DAY_MS);
    if (!lv || t === null)
        return null;
    const out = {
        lv, t,
        map: r.map.toLowerCase(),
        title: typeof r.title === "string" ? cleanText(r.title, 48) : "",
        pk: typeof r.pk === "string" && KEY_RE.test(r.pk) ? r.pk : "",
        anon: r.anon === 1,
        idle: r.idle === 1,
        build: typeof r.build === "string" && BUILD_RE.test(r.build) ? r.build : "",
        end: ENDS.includes(r.end) ? r.end : "",
        scr: whole(r.scr, SCR_SCORE | SCR_COUNTS) ?? 0,
        gt: whole(r.gt, DAY_MS),
        rules: null, ev: [], sb: null, teams: null, pl: null,
    };
    if (isObject(r.pl)) {
        const n = whole(r.pl.n, 99), i = whole(r.pl.i, 99);
        if (n && i !== null && i < n)
            out.pl = { i, n, loop: r.pl.loop === 1 ? 1 : 0, next: typeof r.pl.next === "string" ? cleanText(r.pl.next, 48) : "" };
    }
    if (isObject(r.rules)) {
        out.rules = { mode: whole(r.rules.mode, 0xffffff) ?? 0, sl: whole(r.rules.sl, 99999) ?? 0,
                      tl: whole(r.rules.tl, 99999) ?? 0 };
        if (r.rules.duels === 1)
            out.rules.duels = 1;
    }
    if (Array.isArray(r.ev)) {
        for (const e of r.ev.slice(0, MAX_EVENTS)) {
            if (!Array.isArray(e))
                continue;
            const n = whole(e[0], 1e6), ago = whole(e[1], DAY_MS), victim = whole(e[2], 64), killer = whole(e[3], 64);
            if (!n || ago === null || !victim || killer === null)
                continue;
            out.ev.push([n, Math.min(ago, MAX_AGO_MS), victim, killer, whole(e[4], 5) ?? 0]);
        }
        // In the order the game saw them.
        out.ev.sort((a, b) => a[0] - b[0]);
    }
    if (Array.isArray(r.sb)) {
        out.sb = [];
        for (const row of r.sb.slice(0, MAX_PLAYERS)) {
            if (!Array.isArray(row))
                continue;
            // A level's script can take points away, and it writes them into
            // the kills: any of these can be below zero.
            const id = whole(row[0], 64), score = int(row[1], -99999, 99999), kills = int(row[2], -99999, 99999),
                  deaths = int(row[3], -99999, 99999), suicides = int(row[4], -99999, 99999);
            if (!id || score === null || kills === null || deaths === null || suicides === null)
                continue;
            out.sb.push([id, score, kills, deaths, suicides, whole(row[5], 4) ?? 0]);
        }
        if (Array.isArray(r.teams) && r.teams.length === 5 && r.teams.every(s => int(s, -99999, 99999) !== null))
            out.teams = r.teams.slice();
    }
    return out;
}

function toHex(bytes) {
    return [...bytes].map(x => x.toString(16).padStart(2, "0")).join("");
}

// The player key in a request's cookie (/ladder/key sets it), or "".
export function cookieKey(request) {
    for (const part of (request.headers.get("Cookie") || "").split(";")) {
        const eq = part.indexOf("=");
        if (eq > 0 && part.slice(0, eq).trim() === KEY_COOKIE) {
            const value = part.slice(eq + 1).trim();
            return KEY_RE.test(value) ? value : "";
        }
    }
    return "";
}

// What D1 keeps of a browser key.
export async function hashKey(key) {
    const bytes = new TextEncoder().encode("jkdf2mp-ladder:" + key);
    return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

// The level's file as a match keeps it, from a room's entry's: as the
// fork's ladder.js names it (mapName), in lowercase as cleanReport has it.
function mapFile(map) {
    return map.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 32).toLowerCase();
}

// A match as the landing page's room windows show it while it's played
// (Ladder.live, in Lobby.status's games):
//
//   { mode, sl, tl,          the host's rules: its mode flags, and its score
//                            limit and time limit (minutes) when they're on
//     at,                    when the host's game clock read 0, in ms since
//                            1970 by the lobby's clock (its level's time
//                            limit is up tl minutes after that)
//     over,                  when its level ended, once it has
//     pl: { i, n, loop, next },   the host's playlist, when it hosts one
//     duels: 1,              its host allows private duels
//     nocount: "password" | "coop" | "bots",
//                            why it won't count for standings, or
//     count: 120,            how long it has to run to (what else it takes
//                            is only known at its end: buildRecord)
//     sb: [[name, score, kills, deaths, team], ...],
//                            the host's scoreboard as it last sent it, the
//                            best first
//     teams: [5 scores],     the host's team scores, in a team game
//     last: [killer, victim, kind, at],
//                            its latest kill that counts (killer "" when
//                            nobody did it: a fall, the level, a suicide)
//     kills: [[killer, victim, kind, at], ...],
//                            its latest LIVE_KILLS kills that count, the
//                            oldest first (the last of them is last)
//     nk: n,                 how many kills count in all (a page watching
//                            it asks for the rest: liveKills)
//     streak: [name, n] }    the longest run of kills going, from
//                            LIVE_STREAK on, of a player on the scoreboard
//
// over: when its level ended (the time it shows as it ended), 0 while it's
// played.
export function liveView(m, over = 0) {
    const r = m.rules || { mode: 0, sl: 0, tl: 0 };
    const out = {
        mode: r.mode, sl: r.mode & MODE_SCORE_LIMIT ? r.sl : 0, tl: r.mode & MODE_TIME_LIMIT ? r.tl : 0,
        at: Math.round(m.clock || m.startedAt),
    };
    if (over)
        out.over = Math.round(over);
    if (m.pl)
        out.pl = { ...m.pl };
    if (r.duels)
        out.duels = 1;
    if (m.locked)
        out.nocount = "password";
    else if (coopLevel(m.game, m.map, m.mod, m.episode))
        out.nocount = "coop";
    else if (withBot(m))
        out.nocount = "bots";
    else
        out.count = COUNT_SECS;
    const name = i => (m.players[i] && m.players[i].name) || "";
    const cur = Array.isArray(m.cur) ? m.cur.filter(i => m.rows[i]) : [];
    out.sb = cur.map(i => [name(i), m.rows[i][0], m.rows[i][1], m.rows[i][2], m.rows[i][4]])
                .sort((a, b) => b[1] - a[1] || b[2] - a[2] || a[3] - b[3]);
    if ((r.mode & MODE_TEAMS) && m.teams)
        out.teams = m.teams.slice();
    const kills = countedKills(m);
    const line = c => killLine(m, c);
    const last = kills.at(-1);
    if (last) {
        out.last = line(last);
        out.kills = kills.slice(-LIVE_KILLS).map(line);
        out.nk = kills.length;
    }
    const run = new Map();
    for (const c of kills) {
        run.set(c.v, 0);
        if (c.k >= 0 && c.k !== c.v)
            run.set(c.k, (run.get(c.k) || 0) + 1);
    }
    let best = null;
    for (const i of cur) {
        const n = run.get(i) || 0;
        if (n >= LIVE_STREAK && (!best || n > best[1]))
            best = [name(i), n];
    }
    if (best)
        out.streak = best;
    return out;
}

// Whether a bot sat in the match's room during it (above): then it doesn't
// count.
function withBot(m) {
    return m.players.some(p => botName(p.name));
}

// The kills that count (buildRecord), in the order they happened.
function countedKills(m) {
    return m.kills.filter(c => c.own || c.by.length >= 2 || !m.players[c.v].reports).sort((a, b) => a.ts - b.ts);
}

// A kill as the live view has it: [killer, victim, kind, at].
function killLine(m, c) {
    const name = i => (m.players[i] && m.players[i].name) || "";
    return [c.k < 0 || c.k === c.v ? "" : name(c.k), name(c.v), c.kind, Math.round(c.ts)];
}

// A match's latest LIVE_ALL_KILLS kills that count, as liveView has its
// latest, the oldest first.
function allKills(m) {
    return countedKills(m).slice(-LIVE_ALL_KILLS).map(c => killLine(m, c));
}

function newPlayer(seat, key, now) {
    return { seat, key, name: "", pk: "", anon: false, idle: false, build: "", reports: 0, lv: 0, lastN: 0, t: 0, addr: -1,
             joined: now, seen: now, left: 0, heard: 0, heardLast: 0 };
}

// A player who left a match and came back to it from the same browser (a
// reload, a lost connection, leaving and joining again) sits down in a new
// seat, so the match has them twice: two of its players with one browser
// key. If their games were never in it at the same time, going by when each
// reported (heard .. heardLast), that's one player who came back, and the
// match is given them once, with what each of their games did added up: in
// their first seat, with the name, team and the rest from their last. Games
// of one key that were in it at once stay apart: one browser played it twice
// (sharedKey, in buildRecord). The match as it was when nobody came back.
export function cameBack(m) {
    const byKey = new Map();
    m.players.forEach((p, i) => {
        if (p.pk && !p.anon && p.reports && p.heard)
            byKey.set(p.pk, [...(byKey.get(p.pk) || []), i]);
    });
    const runs = [];
    for (const all of byKey.values()) {
        const run = all.sort((a, b) => m.players[a].heard - m.players[b].heard);
        if (run.length > 1 && run.every((i, j) => !j || m.players[run[j - 1]].heardLast < m.players[i].heard))
            runs.push(run);
    }
    if (!runs.length)
        return m;
    // Each player's index in the match given back: a run's, its first's.
    const first = m.players.map((p, i) => i);
    for (const run of runs)
        for (const i of run)
            first[i] = run[0];
    const at = [];
    const players = [];
    m.players.forEach((p, i) => {
        if (first[i] === i) {
            at[i] = players.length;
            players.push(p);
        }
    });
    const to = (i) => at[first[i]];
    const rows = {};
    for (const [i, row] of Object.entries(m.rows || {}))
        if (first[i] === Number(i))
            rows[at[i]] = row;
    for (const run of runs) {
        const ps = run.map(i => m.players[i]), last = ps.at(-1);
        players[to(run[0])] = {
            ...last,
            seat: ps.some(p => p.seat === 1) ? 1 : ps[0].seat, key: ps[0].key,
            name: ps.map(p => p.name).filter(Boolean).at(-1) || "",
            build: ps.map(p => p.build).filter(Boolean).at(-1) || "",
            idle: ps.every(p => p.idle),
            reports: ps.reduce((a, p) => a + p.reports, 0),
            t: ps.reduce((a, p) => a + p.t, 0),
            joined: Math.min(...ps.map(p => p.joined)), seen: Math.max(...ps.map(p => p.seen)),
            heard: ps[0].heard, heardLast: last.heardLast,
            back: run.length,
        };
        // The host's scoreboard has a row for each of their games: added up,
        // in their last team. Only when it has all of them, else none, so
        // what it says is never only part of what they did.
        const sb = run.map(i => m.rows && m.rows[i]);
        if (sb.every(Boolean))
            rows[to(run[0])] = [0, 1, 2, 3].map(k => sb.reduce((a, r) => a + r[k], 0)).concat(sb.at(-1)[4]);
        else
            delete rows[to(run[0])];
    }
    const kills = m.kills.map(c => ({ ...c, v: to(c.v), k: c.k < 0 ? c.k : to(c.k), by: [...new Set(c.by.map(to))] }));
    return { ...m, players, kills, rows };
}

// A finished match as D1 gets it: its row, its players' rows and its detail.
// null for one that isn't kept. why: how the lobby came to close it.
export function buildRecord(m, why, now) {
    m = cameBack(m);
    const n = m.players.length;
    // The kills that count, in the order they happened.
    const kills = m.kills.filter(c => c.own || c.by.length >= 2 || !m.players[c.v].reports)
                         .sort((a, b) => a.ts - b.ts);
    const confirmed = kills.filter(c => c.by.length >= 2).length;
    // What each did as the game had it (stats), and what of it counts for
    // the standings (counts): without the kills between a bot and a person,
    // and with a bot in it, without suicides.
    const each = kills.map(c => [c.v, c.k, c.kind]);
    const played = tally(n, each), stats = played.stats;
    const bots = m.players.map(p => botName(p.name));
    const host = m.players.findIndex(p => p.seat === 1);
    const secsOf = (p) => Math.round((p.reports ? p.t : Math.max(0, p.seen - p.joined)) / 1000);
    const secs = host >= 0 && m.players[host].reports ? secsOf(m.players[host])
                                                      : Math.round(Math.max(0, m.lastAt - m.startedAt) / 1000);
    // Who's kept, and their numbers in the detail.
    const slotOf = new Array(n).fill(-1);
    const kept = [];
    for (let i = 0; i < n; i++) {
        const p = m.players[i];
        if (stats[i].involved || (p.reports && !p.idle && secsOf(p) >= BRIEF_SECS)) {
            slotOf[i] = kept.length;
            kept.push(i);
        }
    }
    const reporters = kept.filter(i => m.players[i].reports).length;
    if (kept.length < 2 || secs < MIN_SECS || !kills.length)
        return null;
    // With a bot among its players, what counts (above).
    const counts = kept.some(i => bots[i]) ? tally(n, each, botApart(bots)) : played;
    const firstBlood = counts.firstBlood;

    const rules = m.rules || { mode: 0, sl: 0, tl: 0 };
    const teams = (rules.mode & MODE_TEAMS) !== 0;
    const cogScores = (rules.mode & MODE_COG_SCORES) !== 0;
    const scr = m.scr || 0;
    // How the host's scoreboard and the kills agree, for the players it has.
    // own: the rows that are the level's script's doing: kills, deaths or
    // suicides it set that aren't the ones counted, or a score it set that
    // isn't what the game makes of its own kills and suicides (which it
    // works out again at every death, in a mode that doesn't say the level
    // scores).
    let sbRows = 0, sbSame = 0, own = 0;
    for (const i of kept) {
        const s = stats[i], sb = m.rows[i];
        if (!sb)
            continue;
        sbRows++;
        const same = sb[1] === s.kills && sb[2] === s.deaths && sb[3] === s.suicides;
        if (same)
            sbSame++;
        if ((!same && (scr & SCR_COUNTS)) || (!cogScores && (scr & SCR_SCORE) && sb[0] !== sb[1] - sb[3]))
            own++;
    }
    // Scored by its level's script: the host's scoreboard is the match's.
    const scripted = own > 0;
    const rows = kept.map((i, slot) => {
        const p = m.players[i], s = stats[i], c = counts.stats[i], sb = m.rows[i] || null;
        return {
            slot, pk: p.anon ? "" : p.pk, name: p.anon ? "" : p.name, team: sb ? sb[4] : 0,
            // A level that keeps its own score (Capture the Flag, or one
            // whose script does): the host's, or none. The score, and so
            // the places, are the game's, bots and all.
            score: cogScores || scripted ? (sb ? sb[0] : null) : s.kills - s.suicides,
            kills: c.kills, deaths: c.deaths, suicides: c.suicides, streak: c.streak, secs: secsOf(p),
            place: 0, won: 0, host: p.seat === 1 ? 1 : 0, reported: p.reports ? 1 : 0, kinds: c.kinds.slice(1),
        };
    });
    // Places by score, the same score the same place. With teams, the team
    // with the most wins: the host's count, or its players' scores added up.
    const byScore = [...rows].sort((a, b) => (b.score ?? -1e9) - (a.score ?? -1e9));
    byScore.forEach((r, i) => {
        r.place = i && (byScore[i - 1].score ?? -1e9) === (r.score ?? -1e9) ? byScore[i - 1].place : i + 1;
    });
    let teamScores = null;
    if (teams) {
        teamScores = m.teams ? m.teams.slice() : [0, 0, 0, 0, 0];
        if (!m.teams)
            rows.forEach(r => { teamScores[r.team] += r.score ?? 0; });
        const used = new Set(rows.map(r => r.team));
        const best = Math.max(...[...used].map(t => teamScores[t]));
        const top = [...used].filter(t => teamScores[t] === best);
        rows.forEach(r => { r.won = top.length === 1 && r.team === top[0] ? 1 : 0; });
    } else {
        const top = rows.filter(r => r.place === 1);
        rows.forEach(r => { r.won = top.length === 1 && r.place === 1 ? 1 : 0; });
    }
    // Two of its players with one browser key are one person in two tabs.
    const keys = rows.map(r => r.pk).filter(Boolean);
    const sharedKey = new Set(keys).size < keys.length;
    // Played against the level's own characters, not each other.
    const coop = coopLevel(m.game, m.map, m.mod, m.episode);
    // A bot in it, even one (above).
    const withBots = withBot(m);
    const counted = secs >= COUNT_SECS && reporters >= 2 && !m.locked && !sharedKey && !scripted && !coop && !withBots &&
                    confirmed >= COUNT_AGREE * kills.length;
    const detail = {
        v: 1,
        // [seconds into the match, victim, killer (-1 nobody), kind, games that saw it]
        kills: kills.map(c => [Math.max(0, Math.round((c.ts - m.startedAt) / 1000)), slotOf[c.v],
                               c.k < 0 ? -1 : slotOf[c.k], c.kind, c.by.length]),
        firstBlood: firstBlood < 0 ? -1 : slotOf[firstBlood],
        teams: teamScores,
        // The host's scoreboard rows: [slot, score, kills, deaths, suicides, team]
        sb: kept.map((i, slot) => m.rows[i] ? [slot, ...m.rows[i]] : null).filter(Boolean),
        agree: { reported: m.kills.length, kept: kills.length, confirmed, sbRows, sbSame },
        // For a rule against feeding kills, should one be wanted: whether two
        // of its players had one browser key, and how many addresses its
        // players with a known one came from (not which).
        sharedKey,
        addresses: new Set(kept.map(i => m.players[i].addr).filter(a => a >= 0)).size,
        builds: [...new Set(kept.map(i => m.players[i].build).filter(Boolean))],
        why,
    };
    // A match that was over because its host left, or its room closed, and
    // not because its level ended: how far into it (ms) that was. The score
    // screen a game shows from then on is the match's last, so one taken
    // then can be its final scoreboard (ladder-shots.js).
    if (m.overAt && m.ended !== "level")
        detail.over = Math.max(0, m.overAt - m.startedAt);
    // What the level's script set by itself, as the host's game said, and
    // whether that made the match one scored by it.
    if (scr)
        detail.scr = scr;
    if (scripted)
        detail.scored = "script";
    if (coop)
        detail.coop = 1;
    // Its bots: their slots among its players, none when the bots in its
    // room weren't, and the rule its rows were worked out by. firstBlood is
    // then the first kill between people.
    const botSlots = kept.map((i, slot) => bots[i] ? slot : -1).filter(s => s >= 0);
    if (withBots) {
        detail.bots = botSlots;
        detail.botRule = BOTS_RULE;
    }
    // Its players who left it and came back (cameBack): their slots.
    const back = kept.map((i, slot) => m.players[i].back ? slot : -1).filter(s => s >= 0);
    if (back.length)
        detail.back = back;
    return {
        uid: crypto.randomUUID(),
        game: m.game, map: m.map, title: m.title || m.map, episode: m.episode, roomName: m.name,
        startedAt: m.startedAt, endedAt: now, secs,
        mode: rules.mode, scoreLimit: rules.sl, timeLimit: rules.tl,
        players: rows.length, reporters, kills: kills.length, confirmed,
        locked: m.locked ? 1 : 0, mod: m.mod || "", modFp: m.modFp || "", pack: m.pack ? 1 : 0,
        maxRank: m.maxRank || 0, ended: m.ended || why, counted: counted ? 1 : 0,
        detail, rows,
    };
}

// Whether a new key may be joined to a record by this name.
export function joinableName(name) {
    const n = name.trim().toLowerCase();
    return Array.from(n).length >= JOIN_NAME_MIN && !COMMON_NAMES.includes(n);
}

// Writes a match and returns its id. Safe to run again for the same match.
// joinNames: a key D1 has never had, under a name that a record has (whatever
// the letters' case; the first of them, the oldest, when several have it),
// becomes another key of that record, unless the name is too common to say
// anything, two of the match's players have it, or the record's player is in
// the match under a key of their own.
// The lines without a key under the names in this match go to their records
// the same way (adoptKeyless).
export async function saveRecord(db, rec, opts = {}) {
    const match = await db.prepare(
        `INSERT INTO matches (uid, game, map, title, episode, room_name, started_at, ended_at, secs, mode, score_limit,
                              time_limit, max_rank, players, reporters, kills, confirmed, locked, mod, mod_fp, pack,
                              ended, counted, detail)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (uid) DO UPDATE SET uid = excluded.uid
         RETURNING id`)
        .bind(rec.uid, rec.game, rec.map, rec.title, rec.episode, rec.roomName, rec.startedAt, rec.endedAt, rec.secs,
              rec.mode, rec.scoreLimit, rec.timeLimit, rec.maxRank, rec.players, rec.reporters, rec.kills,
              rec.confirmed, rec.locked, rec.mod, rec.modFp, rec.pack, rec.ended, rec.counted,
              JSON.stringify(rec.detail))
        .first();
    const id = match.id;
    const keyed = rec.rows.filter(r => r.pk);
    // The keys D1 has already: each one's own row, and the record it's a key of.
    const known = new Map();
    if (keyed.length) {
        const found = await db.batch(keyed.map(r => db.prepare(
            "SELECT id, COALESCE(merged_into, id) AS record FROM players WHERE key_hash = ?").bind(r.pk)));
        keyed.forEach((r, i) => {
            if (found[i].results[0])
                known.set(r.pk, found[i].results[0]);
        });
    }
    // The new ones that are a known player's by their name.
    const joins = new Map();
    if (opts.joinNames) {
        const lower = name => name.trim().toLowerCase();
        const names = rec.rows.map(r => lower(r.name));
        const fresh = keyed.filter((r, i) => !known.has(r.pk) && joinableName(r.name) &&
                                             names.filter(n => n === lower(r.name)).length === 1 &&
                                             keyed.findIndex(k => k.pk === r.pk) === i);
        if (fresh.length) {
            const found = await db.batch(fresh.map(r => db.prepare(
                `SELECT id FROM players WHERE name = ? COLLATE NOCASE AND merged_into IS NULL AND hidden = 0
                 ORDER BY id LIMIT 1`).bind(r.name.trim())));
            const here = new Set([...known.values()].map(k => k.record));
            fresh.forEach((r, i) => {
                const records = found[i].results;
                if (records.length && !here.has(records[0].id)) {
                    joins.set(r.pk, records[0].id);
                    console.log(`ladder: match ${id}: a new browser joins record ${records[0].id} by its name`);
                }
            });
        }
    }
    const statements = [];
    const named = (record, r) => db.prepare("UPDATE players SET name = ?, last_at = ? WHERE id = ?")
        .bind(r.name, rec.endedAt, record);
    for (const r of keyed) {
        const k = known.get(r.pk);
        if (k) {
            statements.push(named(k.id, r));
            if (k.record !== k.id)
                statements.push(named(k.record, r));
            continue;
        }
        const record = joins.get(r.pk) ?? null;
        statements.push(db.prepare(
            `INSERT INTO players (key_hash, name, first_at, last_at, merged_into) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (key_hash) DO UPDATE SET name = excluded.name, last_at = excluded.last_at`)
            .bind(r.pk, r.name, rec.endedAt, rec.endedAt, record));
        if (record !== null)
            statements.push(named(record, r));
    }
    for (const r of rec.rows) {
        statements.push(db.prepare(
            `INSERT OR REPLACE INTO match_players (match_id, slot, player_id, name, team, score, kills, deaths, suicides,
                                                   streak, secs, place, won, host, reported, kinds)
             VALUES (?, ?, (SELECT id FROM players WHERE key_hash = ?), ?, ?, ?, ?, ?, ?, ?, ?,
                     ?, ?, ?, ?, ?)`)
            .bind(id, r.slot, r.pk || null, r.name, r.team, r.score, r.kills, r.deaths, r.suicides, r.streak, r.secs,
                  r.place, r.won, r.host, r.reported, JSON.stringify(r.kinds)));
    }
    await db.batch(statements);
    if (opts.joinNames) {
        // The match is saved whatever comes of this: the next match under
        // one of these names looks again.
        try {
            await adoptKeyless(db, rec.rows.map(r => r.name));
        } catch (e) {
            console.log(`ladder: match ${id}: its names' lines without a key weren't looked at (${e.message})`);
        }
    }
    return id;
}

// Gives the lines of players whose game sent no key to the record that has
// their name, and returns how many. names: only lines under these names (a
// match's, when it's saved); without, every such line. A line goes to a
// record when the name is a record's on the pages (whatever the letters'
// case; the first of them when several have it) and isn't too common to say
// anything, nobody else in that
// match has it, and the record's player isn't in that match under a key. It
// then hangs on the record's stand-in row, made here when the record has
// none. A stand-in taken off its record by hand stays off: the record gets no
// more such lines.
export async function adoptKeyless(db, names = null) {
    const lower = name => name.trim().toLowerCase();
    let wanted = [];
    if (names) {
        wanted = [...new Set(names.filter(joinableName).map(lower))].slice(0, MAX_PLAYERS);
        if (!wanted.length)
            return 0;
    }
    // Reads the lines that are nobody's (match_players_player): these, and
    // those of players who asked not to be recorded.
    const sql = `SELECT mp.match_id, mp.slot, mp.name, m.ended_at
                 FROM match_players mp JOIN matches m ON m.id = mp.match_id
                 WHERE mp.player_id IS NULL AND mp.name != ''
                       ${wanted.length ? `AND mp.name COLLATE NOCASE IN (${wanted.map(() => "?").join(", ")})` : ""}
                 ORDER BY mp.match_id DESC LIMIT ${ADOPT_MAX}`;
    const asked = wanted.length ? db.prepare(sql).bind(...wanted) : db.prepare(sql);
    const lines = (await asked.all()).results.filter(l => joinableName(l.name));
    if (!lines.length)
        return 0;
    // The first record each name has, if it has one.
    const lineNames = [...new Set(lines.map(l => lower(l.name)))];
    const found = await db.batch(lineNames.map(n => db.prepare(
        `SELECT id FROM players WHERE name = ? COLLATE NOCASE AND merged_into IS NULL AND hidden = 0
         ORDER BY id LIMIT 1`).bind(n)));
    const recordOf = new Map();
    lineNames.forEach((n, i) => {
        if (found[i].results.length)
            recordOf.set(n, found[i].results[0].id);
    });
    const open = lines.filter(l => recordOf.has(lower(l.name)));
    if (!open.length)
        return 0;
    // Who else was in those matches, and the records' stand-ins as they are.
    const matchIds = [...new Set(open.map(l => l.match_id))];
    const records = [...new Set(recordOf.values())];
    const more = await db.batch([
        ...matchIds.map(id => db.prepare(
            `SELECT mp.name, COALESCE(p.merged_into, p.id) AS record
             FROM match_players mp LEFT JOIN players p ON p.id = mp.player_id WHERE mp.match_id = ?`).bind(id)),
        ...records.map(id => db.prepare("SELECT merged_into FROM players WHERE key_hash = ?").bind(NAME_KEY + id)),
    ]);
    const inMatch = new Map(matchIds.map((id, i) => [id, more[i].results]));
    const takenOff = new Set(records.filter((id, i) => {
        const standIn = more[matchIds.length + i].results[0];
        return standIn && standIn.merged_into !== id;
    }));
    const statements = [];
    let n = 0;
    for (const l of open) {
        const name = lower(l.name), record = recordOf.get(name), rows = inMatch.get(l.match_id);
        if (takenOff.has(record) || rows.filter(r => lower(r.name) === name).length !== 1 ||
            rows.some(r => r.record === record))
            continue;
        const standIn = NAME_KEY + record;
        statements.push(
            db.prepare(`INSERT INTO players (key_hash, name, first_at, last_at, merged_into) VALUES (?, ?, ?, ?, ?)
                        ON CONFLICT (key_hash) DO UPDATE SET first_at = MIN(first_at, excluded.first_at),
                                                             last_at = MAX(last_at, excluded.last_at)`)
                .bind(standIn, l.name, l.ended_at, l.ended_at, record),
            db.prepare(`UPDATE match_players SET player_id = (SELECT id FROM players WHERE key_hash = ?)
                        WHERE match_id = ? AND slot = ? AND player_id IS NULL`).bind(standIn, l.match_id, l.slot),
            // The record was first seen when its first match was played.
            db.prepare("UPDATE players SET first_at = MIN(first_at, ?) WHERE id = ?").bind(l.ended_at, record));
        // One line of a name in a match, so this record gets no second there.
        rows.push({ name: l.name, record });
        n++;
        console.log(`ladder: match ${l.match_id}: a player with no key joins record ${record} by their name`);
    }
    if (n) {
        await db.batch(statements);
        // The standings as kept were added up without them. A database from
        // before they were kept has none to empty.
        try {
            await db.prepare("DELETE FROM ladder_cache").run();
        } catch (e) {
            if (!/no such table/i.test(String(e && e.message)))
                throw e;
        }
    }
    return n;
}

// Folds the records on the pages that have one name (whatever the letters'
// case) into the first of them, the oldest, and returns what it folded:
// [[record, into, [its other rows]], ...]. Not a name too common to say
// anything, and not a record that played in a match beside the first or one
// already folded into it: two of them in one match are two players. A
// record's other keys and its stand-in go with it (merged_into is one level
// only), and the first takes the name last played under. Run once for a lobby
// (catchUp), so a record taken off by hand afterwards stays off.
export async function foldNames(db) {
    const groups = (await db.prepare(
        `SELECT MIN(name) AS name, GROUP_CONCAT(id) AS ids FROM players
         WHERE merged_into IS NULL AND hidden = 0 AND key_hash NOT LIKE '${NAME_KEY}%'
         GROUP BY name COLLATE NOCASE HAVING COUNT(*) > 1`).all()).results.filter(g => joinableName(g.name));
    const folds = [];
    for (const g of groups) {
        const ids = String(g.ids).split(",").map(Number).sort((a, b) => a - b);
        // Each record's matches and other rows, under any of its keys.
        const found = await db.batch(ids.flatMap(id => [
            db.prepare(`SELECT DISTINCT mp.match_id FROM match_players mp JOIN players p ON p.id = mp.player_id
                        WHERE p.id = ? OR p.merged_into = ?`).bind(id, id),
            db.prepare("SELECT id FROM players WHERE merged_into = ?").bind(id),
        ]));
        const into = ids[0];
        const beside = new Set(found[0].results.map(r => r.match_id));
        const statements = [];
        for (let i = 1; i < ids.length; i++) {
            const matches = found[2 * i].results.map(r => r.match_id);
            if (matches.some(m => beside.has(m)))
                continue;
            matches.forEach(m => beside.add(m));
            const record = ids[i];
            statements.push(
                // Every SET reads the row as it was.
                db.prepare(`UPDATE players SET
                                name = CASE WHEN (SELECT last_at FROM players WHERE id = ?1) > last_at
                                            THEN (SELECT name FROM players WHERE id = ?1) ELSE name END,
                                first_at = MIN(first_at, (SELECT first_at FROM players WHERE id = ?1)),
                                last_at = MAX(last_at, (SELECT last_at FROM players WHERE id = ?1))
                            WHERE id = ?2`).bind(record, into),
                db.prepare("UPDATE players SET merged_into = ? WHERE merged_into = ?").bind(into, record),
                db.prepare("UPDATE players SET merged_into = ? WHERE id = ?").bind(into, record));
            const rows = found[2 * i + 1].results.map(r => r.id);
            folds.push([record, into, rows]);
            console.log(`ladder: record ${record} folded into record ${into} by its name` +
                        (rows.length ? ` (with its rows ${rows.join(", ")})` : ""));
        }
        if (statements.length)
            await db.batch(statements);
    }
    if (folds.length) {
        try {
            await db.prepare("DELETE FROM ladder_cache").run();
        } catch (e) {
            if (!/no such table/i.test(String(e && e.message)))
                throw e;
        }
    }
    return folds;
}

// The matches saved before bots were told apart and counted as they are now
// (botName, BOTS_RULE): each match with a bot in it whose detail doesn't name
// the same bots (detail.bots, none for a match saved before kit 239) or the
// same rule (detail.botRule, none for one saved by kits 239 to 266, which is
// rule 1) gets its players' rows worked out again from its kills as
// buildRecord now does it (their kills, deaths, suicides, best run and kills
// by kind, without the kills between a bot and a person and without
// suicides), and its detail the bots' slots, the rule and the first kill that
// counts. A match whose kills don't add up to its rows as they are is left as
// it is. Run once for a lobby when LADDER_BOTS_REDO is "1", and again for
// another value (Ladder.redoBots), as when a name is added to BOT_NAMES or
// the rule changes. Returns the matches it changed, [[id, [bot slots]], ...].
// Each match keeps its kills, which tally adds up to its rows as they were.
export async function redoBots(db) {
    const found = (await db.prepare(
        `SELECT match_id, slot, name, kills, deaths, suicides, streak FROM match_players
         WHERE match_id IN (SELECT DISTINCT match_id FROM match_players
                            WHERE name LIKE '%bot%' OR LOWER(TRIM(name)) IN (${BOT_NAMES.map(() => "?").join(", ")}))
         ORDER BY match_id, slot`).bind(...BOT_NAMES).all()).results;
    const byMatch = new Map();
    for (const r of found) {
        if (!byMatch.has(r.match_id))
            byMatch.set(r.match_id, []);
        byMatch.get(r.match_id).push(r);
    }
    const done = [];
    for (const [id, rows] of byMatch) {
        const n = rows.length;
        const bots = rows.map(r => botName(r.name));
        const slots = bots.map((b, slot) => b ? slot : -1).filter(s => s >= 0);
        if (rows.some((r, i) => r.slot !== i))
            continue;
        const m = await db.prepare("SELECT detail FROM matches WHERE id = ?").bind(id).first();
        let detail = null;
        try {
            detail = JSON.parse(m && m.detail);
        } catch (e) {
            // Left as it is.
        }
        if (!isObject(detail))
            continue;
        // The bots it was saved with, or last put right with.
        const was = Array.isArray(detail.bots) ? detail.bots.filter(s => Number.isInteger(s) && s >= 0 && s < n) : [];
        const wasRule = Number.isInteger(detail.botRule) ? detail.botRule : 1;
        if (was.length === slots.length && was.every(s => bots[s]) && (!slots.length || wasRule === BOTS_RULE))
            continue;
        const wasBot = rows.map((r, slot) => was.includes(slot));
        const kills = detailKills(detail, n);
        const before = tally(n, kills, was.length ? botApart(wasBot, wasRule) : null).stats;
        if (rows.some((r, i) => ["kills", "deaths", "suicides", "streak"].some(k => r[k] !== before[i][k]))) {
            console.log(`ladder: match ${id} has bots, but its kills don't add up to its rows: left as it is`);
            continue;
        }
        const { stats, firstBlood } = tally(n, kills, slots.length ? botApart(bots) : null);
        const statements = stats.map((s, slot) => db.prepare(
            "UPDATE match_players SET kills = ?, deaths = ?, suicides = ?, streak = ?, kinds = ? WHERE match_id = ? AND slot = ?")
            .bind(s.kills, s.deaths, s.suicides, s.streak, JSON.stringify(s.kinds.slice(1)), id, slot));
        const { bots: _, botRule: __, ...rest } = detail;
        statements.push(db.prepare("UPDATE matches SET detail = ? WHERE id = ?")
            .bind(JSON.stringify(slots.length ? { ...rest, firstBlood, bots: slots, botRule: BOTS_RULE } : { ...rest, firstBlood }), id));
        await db.batch(statements);
        done.push([id, slots]);
        console.log(`ladder: match ${id}: the kills between its bots (slots ${slots.join(", ") || "none"}) and its people ` +
                    `${slots.length ? "and its suicides " : ""}taken out of its rows (before: ${was.join(", ") || "none"}` +
                    `${was.length ? `, rule ${wasRule}` : ""})`);
    }
    if (done.length)
        await db.prepare("DELETE FROM ladder_cache").run();
    return done;
}

// Who won a match, from its players' rows ({name, team, score, won}) and its
// teams' scores: {name, team, score}. name is the winner's ("" for one not
// recorded by name) or null when a team won or nobody did; team is the
// winning team's number (TEAMS), 0 without one.
export function winnerOf(mode, rows, teamScores) {
    const winners = rows.filter(r => r.won);
    if (!winners.length) {
        const top = rows.filter(r => r.place === 1);
        return { name: null, team: 0, score: (mode & MODE_TEAMS) || !top.length ? null : top[0].score };
    }
    if (mode & MODE_TEAMS) {
        const team = winners[0].team;
        return { name: null, team, score: teamScores ? teamScores[team] ?? null : null };
    }
    return { name: winners[0].name, team: 0, score: winners[0].score };
}

// A row of the host's scoreboard as a match's detail has it ([slot, score,
// kills, deaths, suicides, team]): what the game showed for that player. null
// if it isn't one.
export function gameRow(row) {
    return Array.isArray(row) && row.length >= 5 && row.slice(0, 5).every(Number.isInteger)
        ? { slot: row[0], kills: row[2], deaths: row[3], suicides: row[4] } : null;
}

// For a match scored by its level's script, the host's scoreboard as the game
// showed it: slot -> its row (gameRow), of the players it had. Empty for any
// other match, whose numbers are the ones counted.
export function gameRows(detail) {
    const rows = new Map();
    if (detail && detail.scored === "script" && Array.isArray(detail.sb)) {
        for (const r of detail.sb.map(gameRow).filter(Boolean))
            rows.set(r.slot, r);
    }
    return rows;
}

// Discord's markdown has no say inside a code block, which only ``` ends.
function plain(text) {
    return text.replace(/`/g, "'");
}

function minutes(secs) {
    return secs < 90 ? `${secs} s` : `${Math.round(secs / 60)} min`;
}

// The message for a finished match: its scoreboard, with a link to its page.
// Names are what players typed, so nothing in it can mention anyone.
export function discordMessage(id, rec, origin) {
    const rows = [...rec.rows].sort((a, b) => a.place - b.place || a.slot - b.slot).slice(0, 16);
    const width = Math.max(4, ...rows.map(r => Array.from(r.name || "Anonymous").length));
    // What the game showed: the level's own scoreboard, or with bots in it,
    // every kill.
    const shown = gameRows(rec.detail);
    const played = playedRows(rec.detail, rec.rows.length);
    const lines = rows.map(r => {
        const name = plain(r.name || "Anonymous");
        const n = shown.get(r.slot) || (played && played.rows.get(r.slot)) || r;
        return `${String(r.place).padStart(2)}. ${name}${" ".repeat(width - Array.from(name).length)}  ` +
               `${String(r.score ?? "-").padStart(4)}  ${n.kills}/${n.deaths}/${n.suicides}`;
    });
    const w = winnerOf(rec.mode, rec.rows, rec.detail.teams);
    const title = plain(rec.title) + (w.name !== null ? `: ${plain(w.name || "Anonymous")} wins`
                                      : w.team ? `: ${TEAMS[w.team]} team wins` : "");
    const embed = {
        title: title.slice(0, 256),
        description: ("```\n" + `    ${"Name".padEnd(width)}  Score  K/D/S\n` + lines.join("\n")).slice(0, 4000) + "\n```",
        color: 0xffcc66,
        footer: { text: [rec.game === "mots" ? "Mysteries of the Sith" : "Jedi Knight", rec.mod ? plain(rec.mod) : "",
                         `${rec.players} players`, minutes(rec.secs)].filter(Boolean).join(" | ").slice(0, 2048) },
        timestamp: new Date(rec.endedAt).toISOString(),
    };
    if (origin)
        embed.url = `${origin}/match/${id}`;
    return { allowed_mentions: { parse: [] }, embeds: [embed] };
}

// The lobby's side: one for the Lobby object, which calls it for a game's
// match line, a room that ends, its alarm and its status.
export class Ladder {
    constructor(lobby) {
        this.lobby = lobby;
        // room id -> its match: open, or the last one once it's over ({done,
        // hostLv, map}), so a late report from the host doesn't open it again.
        this.matches = new Map();
        // Finished matches D1 doesn't have yet: {n, rec, tries, at}.
        this.unsaved = [];
        this.nextUnsaved = 1;
        // The last match saved that anyone could have joined, for the page to
        // know there's a new one (status); 0 before the first.
        this.latest = 0;
        this.rates = new Map();   // ws -> {n, at}
        this.hashes = new Map();  // browser key -> its SHA-256
        this.ready = false;       // whether D1 has the tables, as far as this one knows
        // Whether the lines saved before a player with no key could be a
        // known one by their name have been looked at, and the records that
        // came apart under one name before a new key joined the first of
        // them been folded: each once for a lobby.
        this.caughtUp = false;
        this.folded = false;
        // Reports and endings are worked through one at a time, in the order
        // they came.
        this.queue = Promise.resolve();
    }

    on() {
        return !!this.lobby.env.LADDER;
    }

    async restore() {
        if (!this.on())
            return;
        const storage = this.lobby.ctx.storage;
        this.latest = (await storage.get("ladder:latest")) || 0;
        this.caughtUp = !!(await storage.get("ladder:keyless"));
        this.folded = !!(await storage.get("ladder:folded"));
        for (const [key, m] of await storage.list({ prefix: "match:" }))
            this.matches.set(Number(key.slice(6)), m);
        for (const [, u] of await storage.list({ prefix: "matchdone:" })) {
            this.unsaved.push(u);
            this.nextUnsaved = Math.max(this.nextUnsaved, u.n + 1);
        }
        // A room that's gone ended while the lobby wasn't running.
        for (const id of [...this.matches.keys()]) {
            if (!this.lobby.rooms.has(id))
                this.roomEnded({ id });
        }
        if (this.unsaved.length)
            this.later(() => this.saveAll());
        // LADDER_BOTS_REDO = "1": the matches saved before bots were told
        // apart are put right, once for this lobby (redoBots). Once for each
        // of its values: another ("2") runs it again, which leaves the matches
        // put right before as they are.
        const redo = this.lobby.env.LADDER_BOTS_REDO;
        if (redo && redo !== "0" && ((await storage.get("ladder:bots")) || {}).run !== redo)
            this.later(() => this.redoBots(redo));
        this.wake();
    }

    // What was changed is kept ("ladder:bots"), and a failure tried again the
    // next time the lobby starts.
    async redoBots(run) {
        try {
            const matches = await redoBots(this.lobby.env.LADDER);
            this.lobby.ctx.storage.put("ladder:bots", { run, at: Date.now(), matches });
            console.log(`ladder: ${matches.length} earlier match(es) with bots in them put right`);
        } catch (e) {
            console.log(`ladder: the earlier matches with bots in them weren't put right (${e.message})`);
        }
    }

    // The name the host's game gives the level a room is on, for the
    // landing page's list (Lobby.status): its match's, from the host's
    // first report of the level on. "" before that, while the match is of
    // another level than map (the room's entry's), and for a level that has
    // no name of its own, which the game calls by its file's (wsrelay_
    // matchTitle in the fork falls back to the key it looks up: the file's
    // name without .jkl, in capitals).
    title(roomId, map) {
        const m = this.matches.get(roomId);
        if (!m || !m.title || typeof map !== "string")
            return "";
        const file = mapFile(map);
        if (m.map !== file || m.title.toLowerCase() === file.replace(/\.jkl$/, ""))
            return "";
        return m.title;
    }

    // A room's match as the landing page's room windows show it (Lobby.
    // status, liveView): from the host's first report of the level on the
    // room's map (map, its entry's) until LAST_SHOWN_MS after it ended; null
    // otherwise, and for a host whose game doesn't report. locked: the room
    // has a password now, which leaves the scores out, as its match's page
    // is in no list.
    live(roomId, map, locked, now = Date.now()) {
        const m = this.matches.get(roomId);
        if (!m || typeof map !== "string" || m.map !== mapFile(map))
            return null;
        let v;
        if (m.done) {
            if (!m.last || now - (m.doneAt || 0) > LAST_SHOWN_MS)
                return null;
            v = { ...m.last };
        } else {
            if (!m.rules)
                return null;
            v = liveView(m, m.ended ? m.overAt || now : 0);
        }
        if (locked || v.nocount === "password") {
            for (const k of ["sb", "teams", "last", "kills", "nk", "streak", "count"])
                delete v[k];
            v.nocount = "password";
        }
        return v;
    }

    // A room's match's kills that count while live has its match, for a
    // page watching it to look back through (Lobby "kills"): {n, kills},
    // how many in all (live's nk) and at most LIVE_ALL_KILLS of them, the
    // latest, the oldest first. null otherwise, and with a password.
    liveKills(roomId, map, locked, now = Date.now()) {
        const v = this.live(roomId, map, locked, now);
        if (!v || v.nocount === "password")
            return null;
        const m = this.matches.get(roomId);
        if (m.done)
            return { n: v.nk || 0, kills: m.kills || v.kills || [] };
        return { n: countedKills(m).length, kills: allKills(m) };
    }

    later(fn) {
        this.queue = this.queue.then(fn).catch(e => console.log(`ladder: ${e && e.stack || e}`));
        return this.queue;
    }

    // A match line from a game. Only from one seated in a room, and never
    // answered.
    report(ws, c, b64) {
        if (!this.on())
            return;
        const room = this.lobby.rooms.get(c.room);
        const seated = !!room && ws === (c.id === 1 ? room.host : room.peers.get(c.id));
        // A game whose room has just ended (its host left) still has its
        // last word while the match closes (roomEnded). The mark the lobby
        // put on its socket says which match it reported, and as whom.
        const late = !seated && c.m ? this.matches.get(c.m[0]) : null;
        if (!seated && !(late && !late.done && late.roomGone))
            return;
        const now = Date.now();
        let rate = this.rates.get(ws);
        if (!rate) {
            rate = { n: RATE_BURST, at: now };
            this.rates.set(ws, rate);
        }
        rate.n = Math.min(RATE_BURST, rate.n + (now - rate.at) / RATE_MS);
        rate.at = now;
        if (rate.n < 1)
            return;
        rate.n--;
        const r = cleanReport(b64);
        if (!r)
            return;
        if (!seated) {
            // As the player with the mark's key, whoever sat in that seat
            // since, and only until its end: a player who left before has
            // said its last. Never the host: its end was its last word, and
            // a host's line can open a match. Looked up in its turn: the
            // game's lines from before the room ended may still be waiting.
            const [roomId, key] = c.m;
            return this.later(() => {
                const m = this.matches.get(roomId);
                if (!m || m.done || !m.roomGone)
                    return;
                const pi = m.players.findIndex(p => p.key && p.key === key && p.seat !== 1 && !p.left);
                if (pi >= 0)
                    return this.take(roomId, m.players[pi].seat, [], { locked: false }, r, now, pi);
            });
        }
        // The seats as they are now: by the time it's worked through, its
        // game may have left.
        const seats = this.lobby.seated(room).filter(([, , seat]) => seat).map(([id, sock, seat]) => ({
            id, key: seat.key.slice(0, 8), at: seat.at || 0,
            name: (sock ? this.lobby.conn(sock).name : seat.name) || "",
            ip: (sock && this.lobby.conn(sock).ip) || "",
        }));
        const info = this.lobby.roomInfo(room);
        // Which match this socket's game reports, kept on the socket itself
        // (m: the room and its seat's key): the lobby sleeps between
        // messages and forgets what's only in memory, and the game is told
        // once the match is saved, also after it has left the room.
        const mine = seats.find(s => s.id === c.id);
        if (mine && !(c.m && c.m[0] === room.id && c.m[1] === mine.key))
            this.lobby.saveConn(ws, { ...c, m: [room.id, mine.key] });
        return this.later(() => this.take(room.id, c.id, seats, info, r, now));
    }

    forget(ws) {
        this.rates.delete(ws);
    }

    // as: the match's player a late line is from (report), else the one in
    // the seat now.
    async take(roomId, seatId, seats, info, r, now, as = -1) {
        let hash = "";
        if (r.pk && !r.anon) {
            hash = this.hashes.get(r.pk) || await hashKey(r.pk);
            if (this.hashes.size > 512)
                this.hashes.clear();
            this.hashes.set(r.pk, hash);
        }
        const isHost = seatId === 1;
        let m = this.matches.get(roomId);
        if (isHost && (!m || m.hostLv !== r.lv || m.map !== r.map)) {
            if (m && !m.done)
                this.finish(m, "next level", now);
            m = {
                room: roomId, game: info.game, name: info.name, episode: info.episode, locked: info.locked,
                mod: cleanText(info.mod, 63), modFp: info.modFp, pack: info.pack, maxRank: info.maxRank,
                map: r.map, title: r.title, hostLv: r.lv, startedAt: now - r.t, lastAt: now,
                closing: 0, ended: "", rules: null, players: [], bySeat: {}, addrs: [], kills: [], rows: {},
                teams: null,
            };
            this.matches.set(roomId, m);
            // Its level's name, for the landing page's list (title).
            if (m.title)
                this.lobby.statusChanged();
        }
        if (!m || m.done || m.map !== r.map)
            return;
        // A password at any time in it is one for the match.
        m.locked = m.locked || info.locked;
        this.roster(m, seats, now);
        const pi = as >= 0 ? as : this.who(m, seatId, now);
        if (pi < 0)
            return;
        const p = m.players[pi];
        // Its game has gone on to another level, before the host's has.
        if (p.lv && p.lv !== r.lv)
            return;
        // A game's first word in a match isn't a level's end: that's the last
        // report of the level before, which its game kept while the lobby was
        // out of its reach (ladder.js in the fork) and sent after the host
        // had opened this one. Only the same level played again gets this
        // far: another map's was turned away above.
        if (!isHost && r.end === "level" && !p.reports)
            return;
        p.lv = r.lv;
        p.reports++;
        // When its game was in the match, for one who comes back (cameBack).
        p.heard = p.heard || now;
        p.heardLast = now;
        p.t = Math.max(p.t, r.t);
        p.anon = r.anon;
        p.idle = r.idle;
        p.pk = r.anon ? "" : hash || p.pk;
        p.build = r.build || p.build;
        if (r.title && (isHost || !m.title) && r.title !== m.title) {
            m.title = r.title;
            this.lobby.statusChanged();
        }
        if (isHost && r.rules)
            m.rules = r.rules;
        if (isHost && r.scr)
            m.scr = (m.scr || 0) | r.scr;
        // When the host's game clock read 0, for the time left (live): only
        // while its level is on, and moved only when it's a second and more
        // off, so the status doesn't change with every report.
        if (isHost && r.gt !== null && !r.end && !(Math.abs(now - r.gt - (m.clock || 0)) < CLOCK_SLACK_MS))
            m.clock = now - r.gt;
        if (isHost && r.pl)
            m.pl = r.pl;
        for (const e of r.ev)
            this.kill(m, pi, e, now);
        if (isHost && r.sb) {
            // Who's on the host's scoreboard now, for the live one.
            m.cur = [];
            for (const [id, score, kills, deaths, suicides, team] of r.sb) {
                const who = this.who(m, id, now);
                if (who >= 0) {
                    m.rows[who] = [score, kills, deaths, suicides, team];
                    m.cur.push(who);
                }
            }
            m.teams = r.teams;
        }
        m.lastAt = now;
        // Back in the level after leaving it, its game has more to say.
        p.left = r.end ? now : as >= 0 ? p.left : 0;
        if (r.end && isHost) {
            m.ended = r.end;
            m.closing = now + CLOSE_MS;
            // From now on the match is over for every game in it
            // (buildRecord, over).
            if (!m.overAt)
                m.overAt = now;
        }
        // That was the last game to say its last, of a level its host has
        // ended or a room that's gone: nothing more can come for it, so it
        // closes now, not CLOSE_MS later. The games hear it's saved while
        // their score screens still show, which is when their pictures go
        // (ladder-shots.js).
        if ((m.roomGone || m.ended) && this.saidAll(m))
            m.closing = now;
        this.lobby.ctx.storage.put("match:" + roomId, m);
        this.wake();
        // The room windows' live view of it (live).
        this.lobby.statusChanged();
    }

    // Whether every game that reported the match has sent its end. The
    // host's isn't asked: its room ending is its end.
    saidAll(m) {
        return m.players.every(p => p.seat === 1 || !p.reports || p.left);
    }

    // The players in the room's seats, each a player of the match from the
    // time they sat down.
    roster(m, seats, now) {
        for (const s of seats) {
            let pi = m.players.findIndex(p => p.seat === s.id && p.key === s.key);
            if (pi < 0) {
                if (m.players.length >= MAX_PLAYERS)
                    continue;
                pi = m.players.length;
                // Someone who was in the room before the level began was in
                // it from its start.
                const from = Math.max(s.at || now, m.startedAt);
                m.players.push(newPlayer(s.id, s.key, from));
                (m.bySeat[s.id] = m.bySeat[s.id] || []).push([pi, s.at ? from : now]);
            }
            const p = m.players[pi];
            if (s.name)
                p.name = s.name;
            // Which of the match's addresses is theirs: only how many there
            // were is kept.
            if (s.ip && m.addrs.length < MAX_PLAYERS) {
                if (!m.addrs.includes(s.ip))
                    m.addrs.push(s.ip);
                p.addr = m.addrs.indexOf(s.ip);
            }
            p.seen = now;
        }
    }

    // The player who had a seat at a time: the last to sit down in it by
    // then. One the lobby never saw there (gone before any report) is a
    // player with no name. -1 when the match has all the players it takes.
    who(m, seatId, ts) {
        let hist = m.bySeat[seatId];
        if (!hist) {
            if (m.players.length >= MAX_PLAYERS)
                return -1;
            m.players.push(newPlayer(seatId, "", ts));
            hist = m.bySeat[seatId] = [[m.players.length - 1, 0]];
        }
        let pi = hist[0][0];
        for (const [i, from] of hist) {
            if (from <= ts)
                pi = i;
        }
        return pi;
    }

    // A kill one game saw: another game's report of the same one, or new.
    kill(m, ri, e, now) {
        const p = m.players[ri];
        const [n, ago, victimSeat, killerSeat, kind] = e;
        if (n <= p.lastN)
            return;
        p.lastN = n;
        const ts = now - ago;
        const v = this.who(m, victimSeat, ts), k = killerSeat ? this.who(m, killerSeat, ts) : -1;
        if (v < 0 || (killerSeat && k < 0))
            return;
        const own = ri === v;
        let best = null;
        for (let i = m.kills.length - 1; i >= 0 && i >= m.kills.length - SCAN; i--) {
            const c = m.kills[i];
            if (c.v !== v || c.k !== k || c.by.includes(ri) || Math.abs(c.ts - ts) > WINDOW_MS)
                continue;
            if (!best || Math.abs(c.ts - ts) < Math.abs(best.ts - ts))
                best = c;
        }
        if (best) {
            best.by.push(ri);
            // The victim's game saw it first and knows what did it.
            if (own) {
                best.own = true;
                best.ts = ts;
                best.kind = kind || best.kind;
            } else if (!best.kind) {
                best.kind = kind;
            }
        } else if (m.kills.length < MAX_KILLS) {
            m.kills.push({ ts, v, k, kind, by: [ri], own });
        }
    }

    // A room that ended: its match is over. A host that leaves ends its
    // room at once, while the other games' last reports (their last kills,
    // their time, their end) are still on their way, so the match stays open
    // for them CLOSE_MS at most, as after the host's end of a level, and
    // closes as soon as each has said its last (take). lost: when the host
    // was last here, for a room that closed because it never came back (its
    // seat was held until now): the match was over then, and the other
    // games gave up on it since, each when its own patience ran out.
    roomEnded(room, lost = 0) {
        const open = this.matches.get(room.id);
        if (!open)
            return;
        // Marked at once, not in its turn: the other games' last lines can
        // come while the lobby is still working through what came before
        // (report).
        const now = Date.now();
        const over = lost > 0 && lost < now ? lost : now;
        if (!open.done) {
            open.roomGone = true;
            if (!open.overAt)
                open.overAt = over;
        }
        this.later(() => {
            const m = this.matches.get(room.id);
            if (m && !m.done) {
                m.roomGone = true;
                if (!m.overAt)
                    m.overAt = over;
                if (this.saidAll(m))
                    return this.finish(m, "room closed", now);
                if (!m.closing || m.closing > now + CLOSE_MS)
                    m.closing = now + CLOSE_MS;
                this.lobby.ctx.storage.put("match:" + room.id, m);
                return this.wake();
            }
            this.matches.delete(room.id);
            this.lobby.ctx.storage.delete("match:" + room.id);
        });
    }

    // Closes the matches whose time is up, and tries again what D1 didn't
    // take. From the lobby's alarm.
    sweep() {
        if (!this.on())
            return;
        const now = Date.now();
        for (const m of this.matches.values()) {
            if (m.done)
                continue;
            // The room windows' live view of it says it's over (live).
            if (m.closing && m.closing <= now)
                this.later(() => {
                    if (!m.done) {
                        this.finish(m, m.roomGone ? "room closed" : "level over", now);
                        this.lobby.statusChanged();
                    }
                });
            else if (m.lastAt + IDLE_MS <= now)
                this.later(() => {
                    if (!m.done) {
                        this.finish(m, "went quiet", now);
                        this.lobby.statusChanged();
                    }
                });
        }
        if (this.unsaved.some(u => u.at <= now))
            this.later(() => this.saveAll());
        this.later(() => this.wake());
    }

    // Has the lobby's alarm run when the next match closes or is tried again.
    wake() {
        let at = 0;
        const sooner = t => { at = at ? Math.min(at, t) : t; };
        for (const m of this.matches.values()) {
            if (!m.done)
                sooner(m.closing || m.lastAt + IDLE_MS);
        }
        for (const u of this.unsaved)
            sooner(u.at);
        if (at)
            this.lobby.sweepLater(Math.max(at, Date.now() + 1000));
    }

    finish(m, why, now) {
        const rec = buildRecord(m, why, now);
        const storage = this.lobby.ctx.storage;
        m.done = true;
        if (m.roomGone) {
            // Nothing more can come for it.
            this.matches.delete(m.room);
            storage.delete("match:" + m.room);
        } else {
            // What's left says it's over, for a late report from its host,
            // and what its level is called while the room stays on it.
            // And how it stood as it ended, for the room windows between
            // levels (live).
            const done = { done: true, room: m.room, hostLv: m.hostLv, map: m.map, title: m.title || "",
                           last: m.rules ? liveView(m, m.overAt || now) : null, kills: m.rules ? allKills(m) : [], doneAt: now };
            this.matches.set(m.room, done);
            storage.put("match:" + m.room, done);
        }
        if (!rec) {
            console.log(`ladder: room ${m.room}: ${m.map} not kept (${m.players.length} players, ${m.kills.length} kills, ${why})`);
            return;
        }
        // tell: the games to tell once it's saved, by the mark on their
        // sockets (report).
        const u = { n: this.nextUnsaved++, rec, tries: 0, at: 0,
                    tell: { room: m.room, keys: m.players.filter(p => p.reports).map(p => p.key) } };
        this.unsaved.push(u);
        storage.put("matchdone:" + u.n, u);
        this.later(() => this.saveAll());
    }

    async saveAll() {
        const now = Date.now();
        const storage = this.lobby.ctx.storage;
        for (const u of [...this.unsaved]) {
            if (u.at > now)
                continue;
            let id;
            try {
                if (!this.ready) {
                    await ensureSchema(this.lobby.env.LADDER);
                    this.ready = true;
                }
                // LADDER_JOIN_NAMES = "0" keeps every new key a record of its
                // own, and a player with no key out of every record.
                const joinNames = this.lobby.env.LADDER_JOIN_NAMES !== "0";
                id = await saveRecord(this.lobby.env.LADDER, u.rec, { joinNames });
                if (joinNames && !(this.caughtUp && this.folded))
                    await this.catchUp();
            } catch (e) {
                // The tables may be gone (another database bound).
                this.ready = false;
                u.tries++;
                u.at = Date.now() + SAVE_RETRY_MS;
                const gaveUp = u.tries >= SAVE_TRIES;
                console.log(`ladder: ${u.rec.map} not saved (${e.message}), ${gaveUp ? "given up" : "trying again in a minute"}`);
                if (gaveUp) {
                    this.unsaved = this.unsaved.filter(x => x !== u);
                    storage.delete("matchdone:" + u.n);
                } else {
                    storage.put("matchdone:" + u.n, u);
                }
                continue;
            }
            this.unsaved = this.unsaved.filter(x => x !== u);
            storage.delete("matchdone:" + u.n);
            const rec = u.rec;
            console.log(`ladder: match ${id}: ${rec.game} ${rec.map}, ${rec.players} players (${rec.reporters} reporting), ` +
                        `${rec.secs} s, ${rec.kills} kills (${rec.confirmed} seen by two games), ` +
                        `scoreboard ${rec.detail.agree.sbSame}/${rec.detail.agree.sbRows} the same, ` +
                        `${rec.counted ? "counts" : "listed only"}, ${rec.detail.why}`);
            for (const ws of u.tell ? this.lobby.ctx.getWebSockets() : []) {
                const mark = this.lobby.conn(ws).m;
                if (mark && mark[0] === u.tell.room && u.tell.keys.includes(mark[1]))
                    this.lobby.send(ws, `matched ${id}`);
            }
            // The page's lists are of matches anyone could have joined.
            if (!rec.locked && id > this.latest) {
                this.latest = id;
                storage.put("ladder:latest", id);
                this.lobby.statusChanged();
            }
            // JK Zone Bot (src/discord.js): the room's card links the match,
            // and a match that counts is posted.
            this.lobby.discord?.matchSaved(u.tell ? u.tell.room : 0, id, rec);
            // Game alerts (src/alerts.js): the room's result links it.
            this.lobby.alerts?.matchSaved(u.tell ? u.tell.room : 0, id, rec);
            // Not waited for: the next match doesn't wait on Discord.
            const told = this.tellDiscord(id, rec);
            if (this.lobby.ctx.waitUntil)
                this.lobby.ctx.waitUntil(told);
        }
        this.wake();
    }

    // With the first match a lobby saves: the records that have one name
    // folded into the first (foldNames), and the earlier lines of players
    // with no key, whatever their names. The match is saved whatever comes of
    // it, and a failure is tried again with the next match. What was folded
    // is kept ("ladder:folded"), for putting a record back by hand.
    async catchUp() {
        if (!this.folded) {
            try {
                const folds = await foldNames(this.lobby.env.LADDER);
                this.folded = true;
                this.lobby.ctx.storage.put("ladder:folded", { at: Date.now(), folds });
                if (folds.length)
                    console.log(`ladder: ${folds.length} record(s) folded into the first record of their name`);
            } catch (e) {
                console.log(`ladder: the records that have one name weren't folded (${e.message})`);
            }
        }
        if (this.caughtUp)
            return;
        try {
            const n = await adoptKeyless(this.lobby.env.LADDER);
            this.caughtUp = true;
            this.lobby.ctx.storage.put("ladder:keyless", 1);
            if (n)
                console.log(`ladder: ${n} earlier line(s) of players with no key joined their records`);
        } catch (e) {
            console.log(`ladder: the earlier lines of players with no key weren't looked at (${e.message})`);
        }
    }

    // Posts a finished match to the Discord channel whose webhook address is
    // in the DISCORD_WEBHOOK secret: open games of DISCORD_MIN_PLAYERS (3) or
    // more that ran two minutes. Nothing without the secret.
    async tellDiscord(id, rec) {
        const env = this.lobby.env;
        const min = Number(env.DISCORD_MIN_PLAYERS) || 3;
        if (!env.DISCORD_WEBHOOK || rec.players < min || rec.locked || rec.secs < COUNT_SECS)
            return;
        try {
            const res = await fetch(env.DISCORD_WEBHOOK, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(discordMessage(id, rec, env.MATCH_LINKS || env.SITE || "")),
            });
            if (!res.ok)
                console.log(`ladder: match ${id}: Discord answered ${res.status}`);
        } catch (e) {
            console.log(`ladder: match ${id}: not posted to Discord (${e.message})`);
        }
    }
}
