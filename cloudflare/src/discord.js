// JK Zone Bot: the games in the lobby's rooms, as live cards in a Discord
// channel, and the matches that count, posted to another when they're saved
// (kit 272; Antonio, 2026-12-08: the Jedi Knight Dark Forces II server's
// #activegames and #jk).
//
// A card is one Discord message for one hosted game (a room), from the
// first 30 s (AFTER_MS) with a person in it to its end: every change after
// that is an edit of that same message, never a second one (his rule:
// "no more than 1 card would be created for any given game match"). The
// message's ID is kept with the room ("dc:<room>"), so a lobby that restarts
// goes on editing it. Edits go out when what the card shows has changed, at
// most once every 5 s for a card (EVERY_MS, his pick), and the channel's
// edits and posts together stay under PER_MIN a minute and whatever Discord's
// own rate limit headers say, so with many games each card is edited a
// little less often. A game whose room closes folds to one line (ENDED, the
// winner, its match's page once that's saved); a room that gets a password
// folds too. Rooms with a password and rooms with only bots in them get no
// card.
//
// What a card shows is the lobby's own status (Lobby.status), the same
// that the landing page's room windows show: the level, its picture (the
// Level Library's first screenshot; for a retail level, the page's picture of
// it, RETAIL_PICTURES; else the room window's picture), mod,
// rules, scores, the latest kill and run of kills, players and watchers,
// with Watch (#watch-<room>) and Join game (#join-<room>) links to the site.
// It's a Components V2 message (flag IS_COMPONENTS_V2): a container with the
// game's colour, a section with the picture beside the title, text and a
// row of link buttons. Discord's <t:...:R> timestamps (started, ends, last
// kill, updated) count on in each reader's Discord without edits.
//
// A phone's notification of a card had no words (Antonio, 2026-12-09: a
// blank push from JK Zone Bot): Discord's pushes show a message's text, and
// a card (IS_COMPONENTS_V2) has none, only components (discord-api-docs
// #7854, a fix planned with no date). A message can be made a card by an
// edit, never the other way, so a card's first post is one plain line
// (pushLine: the level, game, rules, players, "Watch from your phone") and
// the first edit, EVERY_MS later, makes that same message the card: the
// push says what the game is and it's still one message for one game.
// DISCORD_PUSH_TEXT = "0" posts the card at once, as before.
//
// A match that counts (standings) is posted once it's saved: one line (the
// winner, the level, the game, players and length) and its page's address,
// which Discord shows with the page's own preview (og: title, description
// and picture). The picture is the match's final score screen, which comes
// a little after the match is saved, so the post waits for it, RESULT_WAITS
// at most.
//
// Where it goes (README.md, "JK Zone Bot"): a bot's token (the
// DISCORD_BOT_TOKEN secret) with the channels' IDs (DISCORD_GAMES_CHANNEL,
// DISCORD_RESULTS_CHANNEL), or a webhook for each (the DISCORD_GAMES_WEBHOOK
// and DISCORD_RESULTS_WEBHOOK secrets), which win where both are set.
// Without either for a channel, nothing goes to it. DISCORD = "0" stops both.
// Links point at DISCORD_LINKS, else MATCH_LINKS, else SITE.
//
// The old results poster (Ladder.tellDiscord, DISCORD_WEBHOOK) is separate
// and stays off (Antonio: "we don't want to use that one anymore").

import { MODE_TEAMS, MODE_SCORE_LIMIT, MODE_TIME_LIMIT, MODE_COG_SCORES, TEAMS, botName, winnerOf } from "./ladder.js";
import { linkish } from "./chat.js";
import { AVATAR_PNG } from "./discord-avatar.js";

const API = "https://discord.com/api/v10";
const HOOK_RE = /^https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/(?:v[0-9]+\/)?webhooks\/[0-9]{5,25}\/[A-Za-z0-9_-]{20,200}$/;
const ID_RE = /^[0-9]{5,25}$/;
// A game is posted once a person has been in its room this long.
const AFTER_MS = 30 * 1000;
// A card is edited at most this often (Antonio, 2026-12-08: "every 5 seconds").
const EVERY_MS = 5 * 1000;
// The games channel's posts and edits in any minute, all cards together.
const PER_MIN = 30;
// The lobby looks at its games at most this often while any are posted or
// on their way to being.
const TICK_MS = 1000;
// An ended card waits this long for its match to be saved (its page's
// link), then is forgotten.
const ENDED_KEEP_MS = 5 * 60 * 1000;
// A request Discord hasn't answered in this long is given up.
const TIMEOUT_MS = 15 * 1000;
// After the match is saved: when to look for its final score screen, and
// post (with it, or without it after the last).
const RESULT_WAITS = [20, 40, 60, 90].map(s => s * 1000);
// What a webhook's messages are signed with (a bot's are its own profile's).
const NAME = "JK Zone Bot";
// Its picture, on this Worker (avatarRoute), named on every webhook post:
// a webhook's own picture is whatever was set on it in Discord, if anything.
// A bot's posts show its app's picture instead.
const AVATAR_PATH = "/discord/jk-zone-bot.png";
const IS_COMPONENTS_V2 = 1 << 15;
// A first post's line (pushLine) is cut to this many characters.
const PUSH_MAX = 300;
const COLOR = { jk1: 0xffcc66, mots: 0x6fb3e0, ended: 0x4e5058 };
const TEAM_SQUARE = ["", "🟥", "🟨", "🟦", "🟩"];
const KILL_WITH = ["", " with a lightsaber", " with a shot", " with an explosion", " with the Force", ""];
const MEDALS = ["🥇", "🥈", "🥉"];
// How many names after the first three a card lists.
const MORE_NAMES = 12;
const LEVEL_LIST_MS = 6 * 60 * 60 * 1000;

// The retail episodes' titles and their levels' names (as the landing page
// has them, RETAIL_LEVELS in index.html), for a level its host's game hasn't
// named yet.
const RETAIL = {
    jk1mpdem: {
        "m4.jkl": "Bespin Mining Station",
    },
    jk1mp: {
        "m2.jkl": "Nar Shaddaa Loading Terminal", "m4.jkl": "Bespin Mining Station",
        "m5.jkl": "Blades of Death", "m10.jkl": "Canyon Oasis",
        "m_boss15.jkl": "The Valley of the Jedi Tower", "m_boss17.jkl": "Battleground Jedi",
    },
    jk1ctf: {
        "c1.jkl": "The Duel", "c2.jkl": "The Arena of Dark and Light",
        "c3.jkl": "The Challenge at Nar Shaddaa",
    },
    jk1: {
        "01narshadda.jkl": "1 - Double-Cross on Nar Shaddaa", "02narshadda.jkl": "2 - The Lost Disk",
        "03katarn.jkl": "3 - The Return Home to Sulon", "04escapehouse.jkl": "4 - The Jedi's Lightsaber",
        "06abarons.jkl": "5 - Barons Hed - The Fallen City", "06bbarons.jkl": "6 - Into the Dark Palace",
        "07yun.jkl": "7 - YUN - The Dark Youth", "08escape88.jkl": "8 - Palace Escape",
        "09fuelstation.jkl": "9 - Fuel Station Launch", "10cargo.jkl": "10 - 8t88's Reward",
        "11gorc.jkl": "11 - The Brothers of the Sith", "12escape.jkl": "12 - Escape with the Map",
        "14tower.jkl": "13 - The Lost Planet of the Jedi", "15maw.jkl": "14 - MAW - The Revenge",
        "16aescapeship.jkl": "15 - The Falling Ship", "16bescapeship.jkl": "15 - Into the Darkside",
        "17asarris.jkl": "16 - SARISS - Jedi Battleground", "17bsarris.jkl": "16 - YUN - Battle to the Death",
        "18ascend.jkl": "17 - The Valley Tower Ascent", "19a.jkl": "18 - Descent into the Valley",
        "19b.jkl": "19 - The Valley of the Jedi", "20aboc.jkl": "20 - BOC - The Crude",
        "20bboc.jkl": "20 - BOC - A Nuisance", "21ajerec.jkl": "21 - JEREC - The Force Within",
        "21bjerec.jkl": "21 - JEREC - Battle for Power",
    },
    jkm_mp: {
        "mdm02_freezer.jkl": "Carbon-freeze Chamber", "mdm03_canopy.jkl": "Tree Canopy",
        "mdm04_palace.jkl": "Hutt Palace", "mdm05_reactor.jkl": "Reactor",
        "mdm07_vaporator.jkl": "Moisture Vaporator Facility", "mdm08_cargo.jkl": "Cargo Ship",
        "mdm10_gantry.jkl": "Cloud City Gantry", "mdm12_spaceport.jkl": "Spaceport",
        "mdm14_throne.jkl": "Imperial Throne Room", "mdm15_homestead.jkl": "Tatooine Homestead",
        "mdm17_bespin.jkl": "Cloud City", "k1.jkl": "Tibanna Mining Outpost",
        "k2.jkl": "Imperial Fortress", "k3.jkl": "Imperial Training Facility",
        "k4.jkl": "Ruins of the Sith", "k5.jkl": "Reactor Coolant Facility",
    },
    jkm_kfy: {
        "k1.jkl": "Tibanna Mining Outpost", "k2.jkl": "Imperial Fortress",
        "k3.jkl": "Imperial Training Facility", "k4.jkl": "Ruins of the Sith",
        "k5.jkl": "Reactor Coolant Facility",
    },
    jkm_saber: {
        "msb1_home.jkl": "Tatooine Homestead", "msb2_gantry.jkl": "Cloud City Gantry",
        "msb3_throne.jkl": "Imperial Throne Room", "msb4_k1.jkl": "Tibanna Mining Outpost",
    },
    jkm: {
        "s1l1_rebelbase.jkl": "1 - New Republic Base on Altyr 5", "s1l2_astcrust.jkl": "2 - Asteroid Crust",
        "s1l3_astcore.jkl": "3 - Asteroid Core", "s1l4_astdestruct.jkl": "4 - Self-Destruct & Escape",
        "s2l1_palace.jkl": "5 - Ka' pa the Hutt's Palace", "s2l2a_katraasii.jkl": "6 - Katraasii Space Port",
        "s2l2b_katraasii.jkl": "7 - Katraasii Space Port, Part B", "s2l4_stronghold.jkl": "8 - Takara's Stronghold",
        "s4l1_escortship.jkl": "9 - New Republic Escort Ship", "s4l2_shipyards.jkl": "10 - Orbiting Ship Yards",
        "s4l3_kaerobanibase.jkl": "11 - Kaerobani's Base", "s5l2_darkswamp.jkl": "12 - Dromund Kaas Swamp",
        "s5l3_uppersith.jkl": "13 - Sith Temple", "s5l4_lowersith.jkl": "14 - Sith Temple Catacombs",
    },
};

// The retail episodes' titles, as the room window's Info has them
// (RETAIL_LEVELS in index.html).
const EPISODES = {
    jk1mpdem: "Jedi Knight Multiplayer Demo", jk1mp: "Jedi Training", jk1ctf: "Jedi Capture the Flag",
    jk1: "The Force Within", jkm_mp: "Sith Multiplayer Duel", jkm_kfy: "Kill The Fool With The Ysalamiri",
    jkm_saber: "Sith Lightsaber Training", jkm: "Mysteries of the Sith",
};
// Host > Advanced's roleplay box (jkRoleplay.h in the OpenJKDF2 fork).
const MODE_ROLEPLAY = 0x800000;
// The score lines: this many rows, then the rest on one small line.
const ROWS = 12;
const NB = "\u00a0";

function episodeKey(episode) {
    return String(episode || "").replace(/\.(gob|goo)$/i, "").toLowerCase();
}

function isDemo(g) {
    return episodeKey(g.episode) === "jk1mpdem";
}

function isCtf(g) {
    return episodeKey(g.episode) === "jk1ctf";
}

function retail(g) {
    return Object.prototype.hasOwnProperty.call(RETAIL, episodeKey(g.episode));
}

// A retail level's key in the page's RETAIL_PICTURES: "<game>/<level file>".
export function retailKey(g) {
    return `${g.game === "mots" ? "mots" : "jk1"}/${String(g.map || "").toLowerCase().split(/[\\/]/).pop()}`;
}

// The level's name: the host's game's, else a retail level's, else its file.
export function levelTitle(g) {
    const file = String(g.map || "").toLowerCase();
    if (g.title && g.title.toLowerCase() !== file.replace(/\.jkl$/, ""))
        return g.title;
    const names = RETAIL[episodeKey(g.episode)];
    return (names && names[file]) || g.map || "Unknown level";
}

// The landing page's room window the game is listed in.
function roomWindow(g) {
    return isDemo(g) ? "Free Demo Room" : g.game === "mots" ? "Sith: Asteroid" : "Nar Shaddaa";
}

function roomKey(g) {
    return isDemo(g) ? "bespin-demo" : g.game === "mots" ? "sith-asteroid" : "nar-shaddaa";
}

export function gameName(game) {
    return game === "mots" ? "Mysteries of the Sith" : "Jedi Knight";
}

// Text typed by players, as plain text in Discord's markdown: every
// markdown character escaped (Discord takes a backslash before any
// punctuation as that character).
export function md(text) {
    return String(text).replace(/[\\`*_~|<>[\]()@#:.!-]/g, "\\$&");
}

// A Discord time stamp: each reader's app shows it in their own time zone,
// and counts R ("in 13 minutes") on by itself; t is the clock time.
function stamp(ms, style = "R") {
    return `<t:${Math.floor(ms / 1000)}:${style}>`;
}

// A short fingerprint of what a card last showed (FNV-1a), kept with it so a
// lobby that wakes up again doesn't send a card that hasn't changed.
export function shown(key) {
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i++)
        h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
    return `${key.length}:${(h >>> 0).toString(36)}`;
}

function minutesText(ms) {
    const min = Math.max(1, Math.round(ms / 60000));
    return min >= 90 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}

function plural(n, one, many) {
    return `${n} ${n === 1 ? one : many}`;
}

// The names the Level Library saves a level's GOB under (libraryNames in
// index.html, placeName in the fork's library.js).
function libraryNames(n, id) {
    const base = String(n || "").replace(/^.*\//, "").replace(/\.[^.]*$/, "").replace(/[/\\:*?"<>|\x00-\x1f]/g, "_")
        .replace(/^\.+/, "").replace(/\.\.+/g, ".");
    const tag = "_" + id;
    return [base.slice(0, 31), base.slice(0, 31 - tag.length) + tag, base.slice(0, 30 - tag.length) + tag + "b"]
        .map(s => s.toLowerCase());
}

// A game's library list (/levels/all/<game>.json) as a lookup: episode
// name -> [{id, lv: Set of level files, empty for any}], in the list's order,
// only levels with a screenshot (findLevel in index.html).
export function levelIndex(list) {
    const index = new Map();
    for (const l of Array.isArray(list) ? list : []) {
        if (!l || !(l.sh > 0) || !Array.isArray(l.g) || !Number.isInteger(l.id))
            continue;
        for (const f of l.g) {
            const lv = new Set(Array.isArray(f && f.lv) ? f.lv.map(x => String(x).toLowerCase()) : []);
            for (const name of new Set(libraryNames(f && f.n, l.id))) {
                if (!index.has(name))
                    index.set(name, []);
                index.get(name).push({ id: l.id, lv });
            }
        }
    }
    return index;
}

export function findLevel(index, g) {
    const map = String(g.map || "").toLowerCase();
    for (const c of index.get(episodeKey(g.episode)) || []) {
        if (!c.lv.size || c.lv.has(map))
            return c.id;
    }
    return 0;
}

// How a level ended, from the room windows' view of it (liveView): the
// winner (or team) and the top two scores, or null without a scoreboard.
export function resultOf(v, title, name) {
    if (!v || !Array.isArray(v.sb) || !v.sb.length)
        return null;
    if ((v.mode & MODE_TEAMS) && Array.isArray(v.teams)) {
        const teams = v.teams.map((s, t) => [t, s]).filter(([t]) => t > 0 && t < TEAMS.length &&
                                                             v.sb.some(r => r[4] === t));
        teams.sort((a, b) => b[1] - a[1]);
        if (teams.length) {
            const [t, s] = teams[0];
            const s2 = teams.length > 1 ? teams[1][1] : null;
            return { team: t, who: `${TEAMS[t]} team`, title, score: s, second: s2, tie: s2 !== null && s2 === s };
        }
    }
    const [a, b] = v.sb;
    return { who: name(a[0]), title, score: a[1], second: b ? b[1] : null, tie: !!b && b[1] === a[1] };
}

// A result in a line, after 🏆 or 🏁.
function resultText(r, led) {
    if (r.tie)
        return `**${md(r.title)}** ${led ? "stood" : "ended"} tied at ${r.score}`;
    return `**${md(r.who)}** ${led ? "led" : "won"} **${md(r.title)}**` +
           (r.second !== null ? `, ${r.score} to ${r.second}` : ` with ${r.score}`);
}

function text(content) {
    return { type: 10, content };
}

function separator() {
    return { type: 14, divider: true, spacing: 1 };
}

function link(label, emoji, url, disabled = false) {
    return { type: 2, style: 5, label, emoji: { name: emoji }, url, ...(disabled ? { disabled: true } : {}) };
}

// The card for a game (g, as Lobby.status has it) while its room is open.
// card: what the lobby keeps of it (opened, last, match); site: where the
// links go; pic: its picture's address, "" for none. The "updated" time is
// UPDATED here, put in as it's sent (so it doesn't make a card look changed).
export const UPDATED = "@@UPDATED@@";

function episodeText(g) {
    return EPISODES[episodeKey(g.episode)] || String(g.episode || "unknown");
}

// The Info's Mode row.
export function modeText(g, v) {
    if (v && v.nocount === "coop")
        return "Co-op";
    const mode = v ? v.mode : 0;
    return (isCtf(g) ? "Capture the Flag" : mode & MODE_TEAMS ? "Teams" : "Free-for-all") +
           (mode & MODE_COG_SCORES && !isCtf(g) ? ", scored by the level" : "");
}

// The teams on the scoreboard, the leader first.
function teamsOf(v) {
    if (!v || !(v.mode & MODE_TEAMS) || !Array.isArray(v.teams) || !Array.isArray(v.sb))
        return [];
    return [1, 2, 3, 4].filter(t => t < TEAMS.length && (v.sb.some(r => r[4] === t) || v.teams[t]))
        .sort((a, b) => (v.teams[b] || 0) - (v.teams[a] || 0));
}

// The Info's Player / Score / Kills / Deaths table, lined up (Antonio,
// 2026-12-08: "The kills and deaths should be aligned better"). Discord's
// letters aren't all one width, so each row is an emoji (all drawn one size),
// then the three numbers in code badges (one width a character) padded to 3
// with no-break spaces, then the name in the card's own letters. Team games
// mark each row with its team, as the Info's chips; others with a medal.
export function scoreRows(g, v, name) {
    const teams = teamsOf(v);
    const host = g.names && g.names.length ? g.names[0] : null;
    const pad = x => String(x).replace(/`/g, "'").slice(0, 4).padStart(3, NB);
    const nums = (a, b, c) => "`" + pad(a) + "` `" + pad(b) + "` `" + pad(c) + "`";
    const list = teams.length
        ? teams.flatMap(t => v.sb.filter(r => r[4] === t).map(r => [TEAM_SQUARE[t], r]))
        : v.sb.map((r, i) => [MEDALS[i] || "▫️", r]);
    const lines = [`🏆 ${nums("PTS", "K", "D")} Player`];
    for (const [mark, r] of list.slice(0, ROWS))
        lines.push(`${mark} ${nums(r[1], r[2], r[3])} **${md(name(r[0]) || "Player")}**` +
                   (host !== null && r[0] === host ? " ⭐" : ""));
    const rest = list.slice(ROWS);
    if (rest.length)
        lines.push("-# Then " + rest.slice(0, MORE_NAMES).map(([, r]) => `${md(name(r[0]) || "Player")} ${r[1]} (${r[2]}/${r[3]})`).join(" · ") +
                   (rest.length > MORE_NAMES ? ` · and ${rest.length - MORE_NAMES} more` : ""));
    lines.push("-# PTS score · K kills · D deaths" + (host !== null && v.sb.some(r => r[0] === host) ? " · ⭐ host" : ""));
    return lines.join("\n");
}

// The Info's Leaderboard row.
function boardText(v, now) {
    if (!v)
        return "";
    if (v.nocount === "bots")
        return "Doesn't count: a bot is in the game";
    if (v.nocount === "coop")
        return "Co-op level: doesn't count";
    if (v.nocount)
        return "";
    if (v.count && !v.over && now - v.at < v.count * 1000)
        return `Counts for the leaderboard after ${plural(Math.round(v.count / 60), "minute", "minutes")}`;
    return "Counts for the leaderboard";
}

export function gameCard(g, card, site, pic, name, now = Date.now()) {
    const v = g.live || null;
    const title = levelTitle(g);
    const teams = teamsOf(v);
    const waiting = g.players <= 1;
    const over = !!(v && v.over);
    const full = g.max > 0 && g.players >= g.max;
    const host = g.names && g.names.length ? g.names[0] : null;
    const who = n => md(name(n)) + (host !== null && n === host ? " ⭐" : "");

    const state = waiting ? "🟡 **WAITING FOR PLAYERS**" : over ? "🏁 **LEVEL OVER**" : "🟢 **LIVE**";
    const head = [state, gameName(g.game), roomWindow(g)];
    if (v && v.pl && v.pl.n > 1)
        head.push(`level ${Math.min(v.pl.i + 1, v.pl.n)} of ${v.pl.n}`);
    const sub = [md(g.name && !linkish(g.name) ? g.name : "Untitled game")];
    if (g.mod && !linkish(g.mod))
        sub.push(`**${md(g.mod)}**`);
    else if (isDemo(g))
        sub.push("free demo");
    else
        sub.push("no mod");
    // The Info's Rules: mode, limits, Max Force rank, private duels, roleplay.
    const rules = [modeText(g, v)];
    if (v && v.sl)
        rules.push(`${teams.length ? "first team to" : "first to"} **${v.sl}**`);
    if (v)
        rules.push(v.tl ? `**${v.tl}** min limit` : "no time limit");
    if (g.rank >= 0)
        rules.push(`Max Force rank ${g.rank}`);
    if (v && v.duels)
        rules.push("private duels on");
    if (v && v.mode & MODE_ROLEPLAY)
        rules.push("roleplay on");
    const top = [text(`-# ${head.join(" · ")}`), text(`## ${md(title)}`), text(`${sub.join(" · ")}\n${rules.join(" · ")}`)];
    const parts = [];
    if (pic)
        parts.push({ type: 9, components: top, accessory: { type: 11, media: { url: pic }, description: title.slice(0, 1024) } });
    else
        parts.push(...top);

    const sb = v && Array.isArray(v.sb) ? v.sb : [];
    const board = [];
    // The clock: when the level ends (each reader's app counts it down, in
    // their own time zone) and how much of its time limit has been played.
    if (v && !over && !waiting) {
        let clock;
        if (v.tl) {
            const ends = v.at + v.tl * 60000;
            const gone = Math.min(v.tl, Math.max(0, Math.floor((now - v.at) / 60000)));
            clock = `⏱️ **Ends ${stamp(ends)}** (${stamp(ends, "t")}) · ${gone} of ${v.tl} min played`;
        } else {
            clock = `⏱️ **${v.pl && v.pl.n > 1 ? "Level started" : "Started"} ${stamp(v.at)}** · no time limit`;
        }
        if (teams.length)
            clock += "\n" + teams.map(t => `${TEAM_SQUARE[t]} **${TEAMS[t]} ${v.teams[t] || 0}**`).join(" · ");
        board.push(clock);
    } else if (over && teams.length) {
        board.push(teams.map(t => `${TEAM_SQUARE[t]} **${TEAMS[t]} ${v.teams[t] || 0}**`).join(" · "));
    }
    if (over) {
        // Who won, then the final scoreboard under it.
        const r = resultOf(v, title, name);
        if (r)
            board.unshift(`🏆 ${resultText(r)}`);
        if (sb.length)
            board.push(scoreRows(g, v, name));
        if (v.pl && v.pl.next && !linkish(v.pl.next))
            board.push(`-# Up next: ${md(v.pl.next)}`);
    } else if (sb.length) {
        board.push(scoreRows(g, v, name));
    } else if (g.names && g.names.length) {
        const names = g.names.slice(0, 3 + MORE_NAMES).map(who);
        board.push(`${waiting ? "Here" : "Playing"}: ${names.join(", ")}` +
                   (g.players > names.length ? ` and ${g.players - names.length} more` : ""));
    }
    if (!over && v) {
        const lines = [];
        if (v.streak)
            lines.push(`🔥 **${md(name(v.streak[0]))}** is on a ${v.streak[1]}-kill streak`);
        if (v.last) {
            const [k, d, kind, at] = v.last;
            const how = k ? `${md(name(k))} killed ${md(name(d))}${KILL_WITH[kind] || ""}` : `${md(name(d))} died`;
            lines.push(`-# Last kill: ${how} · ${stamp(at)}`);
        }
        if (card.last)
            lines.push(`🏁 Last level: ${resultText(card.last)}`);
        // The Info's Playlist line.
        if (v.pl && v.pl.n > 1) {
            const next = v.pl.i + 1 < v.pl.n || v.pl.loop ? (v.pl.next && !linkish(v.pl.next) ? md(v.pl.next) : "the next level") : "";
            lines.push(`-# Playlist: level ${Math.min(v.pl.i + 1, v.pl.n)} of ${v.pl.n} · ` + (next ? `Up next: ${next}` : "this is its last level"));
        }
        if (lines.length)
            board.push(lines.join("\n"));
    }
    if (board.length) {
        parts.push(separator());
        for (const b of board)
            parts.push(text(b));
    }

    const counts = [];
    if (waiting) {
        counts.push(`👥 **${g.players}${g.max ? ` / ${g.max}` : ""}** here`);
        if (g.max > g.players)
            counts.push(`room for ${g.max - g.players} more`);
        counts.push(`opened ${stamp(card.opened)}`);
    } else {
        counts.push(`👥 **${g.players}${g.max ? ` / ${g.max}` : ""}** playing${full ? ", full" : ""}`);
        if (g.watching)
            counts.push(`👀 **${g.watching}** watching`);
        if (!v)
            counts.push(`⏱️ opened ${stamp(card.opened)}`);
    }
    parts.push(separator(), text(counts.join(" · ")));

    const watch = g.spect ? link("Watch", "👁️", `${site}/#watch-${g.id}`) : link("Watching is off", "👁️", `${site}/#watch-${g.id}`, true);
    const join = link(full ? "Join game · Full" : "Join game", "⚔️", `${site}/#join-${g.id}`, full);
    parts.push({ type: 1, components: waiting ? [join, watch] : [watch, join] });

    // The Info's other rows: Leaderboard, Episode, Relay, Password.
    const foot = [];
    const board2 = boardText(v, now);
    if (board2)
        foot.push(board2);
    foot.push(`Episode: ${md(episodeText(g))}`, "OpenJKDF2 relay", "no password");
    if (isDemo(g))
        foot.push("Free in your browser: no copy of Jedi Knight needed", "Join needs a computer");
    else
        foot.push(`Join needs ${gameName(g.game)} on a computer`);
    if (g.spect)
        foot.push("Watch works on phones");
    foot.push(`updated ${UPDATED}`);
    parts.push(text(`-# ${foot.join(" · ")}`));
    return [{ type: 17, accent_color: COLOR[g.game] || COLOR.jk1, components: parts }];
}

// A card once its game has ended: folded to a few lines, with when the game
// started and ended (Antonio, 2026-12-08: "include what time that game/match
// started and ended"), the winner, and its match's page.
export function endedCard(card, site) {
    const parts = [text(`-# 🏁 **ENDED** · ${gameName(card.game)} · ${card.window}\n` +
                        `-# Started ${stamp(card.opened, "t")} · ended ${stamp(card.endedAt, "t")} · ${minutesText(card.endedAt - card.opened)}`)];
    if (card.last)
        parts.push(text(`🏆 ${resultText(card.last)}`));
    else if (card.lead)
        parts.push(text(`🏁 ${resultText(card.lead, true)} when it closed`));
    else if (card.title)
        parts.push(text(`**${md(card.title)}**`));
    if (card.match)
        parts.push({ type: 1, components: [link("Match page", "📊", `${site}/match/${card.match}`)] });
    return [{ type: 17, accent_color: COLOR.ended, components: parts }];
}

// A card whose room got a password: it isn't shown any more.
export function privateCard(card) {
    return [{ type: 17, accent_color: COLOR.ended, components: [
        text(`-# 🔒 **PRIVATE** · ${gameName(card.game)} · ${card.window}`),
        text("This game has a password now, so it's no longer shown here."),
    ] }];
}

// A card's first post (see the top): what the game is, in plain words for
// a phone's notification, which shows markdown and time stamps as typed.
// Names are the cards' (name: no web addresses); nothing in it can mention
// or link.
export function pushLine(g, name) {
    const plain = s => String(s).replace(/[<>`|\\]/g, "").replace(/\s+/g, " ").trim();
    const v = g.live || null;
    const t = levelTitle(g);
    const title = plain(linkish(t) ? "a level" : t) || "a level";
    const game = gameName(g.game) + (g.mod && !linkish(g.mod) ? ` · ${plain(g.mod)}` : isDemo(g) ? " · free demo" : "");
    const count = `${g.players}${g.max ? `/${g.max}` : ""}`;
    const names = (g.names || []).map(n => plain(name(n)));
    let line;
    if (g.players <= 1) {
        line = `🟡 ${names[0] || "Someone"} is hosting ${title} · ${game} · waiting for players, ${count} · Join from a computer`;
    } else if (v && v.over) {
        line = `🏁 Level over on ${title} · ${game} · ${count} here`;
    } else {
        let rules = modeText(g, v);
        if (v && v.sl)
            rules += `, ${v.mode & MODE_TEAMS ? "first team to" : "first to"} ${v.sl}`;
        const shown = names.slice(0, 3);
        const more = g.players - shown.length;
        line = `🟢 LIVE · ${title} · ${game} · ${rules} · ${count} playing: ${shown.join(", ")}` +
               (more > 0 ? ` and ${more} more` : "") + (g.spect ? " · Watch from your phone" : "");
    }
    return line.length > PUSH_MAX ? line.slice(0, PUSH_MAX - 1) + "…" : line;
}

// The line posted for a match that counts, with its page's address.
export function resultPost(id, rec, site, name) {
    const title = rec.title || rec.map || "a level";
    const w = winnerOf(rec.mode, rec.rows || [], rec.detail && rec.detail.teams);
    const what = w.name !== null ? `🏆 **${md(name(w.name || "Anonymous"))}** won **${md(title)}**`
               : w.team ? `🏆 **${TEAMS[w.team] || "A"} team** won **${md(title)}**`
               : `🏁 **${md(title)}** ended in a tie`;
    const line = [what, gameName(rec.game), plural(rec.players, "player", "players"), minutesText(rec.secs * 1000)];
    return { content: `${line.join(" · ")}\n${site}/match/${id}`, allowed_mentions: { parse: [] } };
}

// GET /discord/jk-zone-bot.png: the bot's picture; null for any other path.
export function avatarRoute(request, url) {
    if (url.pathname !== AVATAR_PATH)
        return null;
    if (request.method !== "GET" && request.method !== "HEAD")
        return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    const body = Uint8Array.from(atob(AVATAR_PNG), c => c.charCodeAt(0));
    return new Response(request.method === "HEAD" ? null : body, {
        headers: { "Content-Type": "image/png", "Content-Length": String(body.length),
                   "Cache-Control": "public, max-age=86400" },
    });
}

// Where a channel's messages go: { hook } or { bot, channel }, null for
// nowhere.
export function target(env, kind) {
    if (String(env.DISCORD || "").trim() === "0")
        return null;
    const hook = String(env[`DISCORD_${kind}_WEBHOOK`] || "").trim().replace(/\?.*$/, "");
    if (hook)
        return HOOK_RE.test(hook) ? { hook } : null;
    const bot = String(env.DISCORD_BOT_TOKEN || "").trim();
    const channel = String(env[`DISCORD_${kind}_CHANNEL`] || "").trim();
    return bot && ID_RE.test(channel) ? { bot, channel } : null;
}

export class DiscordCards {
    constructor(lobby) {
        this.lobby = lobby;
        const env = lobby.env;
        this.games = target(env, "GAMES");
        this.results = target(env, "RESULTS");
        // Where the cards go (the webhook's ID, or the bot's channel), kept
        // with each card: one posted somewhere else can't be edited from here.
        this.via = this.games ? (this.games.hook ? (this.games.hook.match(/\/webhooks\/(\d+)\//) || [])[1] || "" : this.games.channel) : "";
        this.site = String(env.DISCORD_LINKS || env.MATCH_LINKS || env.SITE || "https://jediknight.zone").replace(/\/+$/, "");
        // A tag of this lobby's for the posts' nonces, so a beta and the site
        // posting with one bot never take each other's for their own.
        this.tag = /beta/.test(this.site) ? "b" : "s";
        const num = (v, d) => Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d;
        this.afterMs = num(env.DISCORD_AFTER_MS, AFTER_MS);
        this.everyMs = Math.max(1000, num(env.DISCORD_EVERY_MS, EVERY_MS));
        this.perMin = num(env.DISCORD_PER_MIN, PER_MIN);
        // Cards first posted as a line of text (pushLine), "0" for not.
        this.pushText = String(env.DISCORD_PUSH_TEXT ?? "").trim() !== "0";
        // room id -> its card: {room, mid ("" until posted), opened, game,
        // window, title, posting, sent, sentAt, endedAt, match, last,
        // lead, done, gone, plain (posted as a line, not a card yet)}.
        // Unposted ones ({first}) aren't kept.
        this.cards = new Map();
        // The two channels' turns: whether a request is out, until when
        // Discord said to wait, the times of the last minute's requests.
        this.lanes = { GAMES: { busy: false, until: 0, sent: [] }, RESULTS: { busy: false, until: 0, sent: [] } };
        // Matches to post: {id, body, at, looks, tries}.
        this.queue = [];
        this.timer = null;
        this.timerAt = 0;
        this.lastTick = 0;
        this.pictures = null;      // room window, or "<game>/<level file>" of a retail level -> its picture's address
        this.levels = {};          // game -> {index, at} (levelIndex)
        this.loading = {};
    }

    on() {
        return !!(this.games || this.results);
    }

    async restore() {
        if (!this.on())
            return;
        console.log(`discord: games to ${this.games ? (this.games.hook ? "a webhook" : "channel " + this.games.channel) : "nowhere"}, ` +
                    `results to ${this.results ? (this.results.hook ? "a webhook" : "channel " + this.results.channel) : "nowhere"}`);
        const storage = this.lobby.ctx.storage;
        const now = Date.now();
        // Cards only when they have somewhere to go (results alone: none).
        for (const [key, card] of this.games ? await storage.list({ prefix: "dc:" }) : []) {
            // Posted with another webhook or channel (the setting changed):
            // forgotten, so the game gets a card where they go now. The old
            // one stays as it was last edited.
            if (card.via !== this.via) {
                storage.delete(key);
                continue;
            }
            Object.assign(card, { posting: false, sentAt: card.sentAt || 0, sent: card.sent || "", tries: 0 });
            // Its room closed while the lobby wasn't running.
            if (!card.endedAt && !this.lobby.rooms.has(card.room))
                card.endedAt = now;
            this.cards.set(card.room, card);
        }
        for (const [, r] of await storage.list({ prefix: "dcr:" }))
            this.queue.push(r);
        if (this.games && this.cards.size)
            this.readPictures();
        this.changed();
    }

    // After anything that can change what a card shows (Lobby.statusChanged).
    changed() {
        if (!this.on())
            return;
        this.later(Math.max(Date.now(), this.lastTick + TICK_MS));
    }

    later(at) {
        if (this.timer && this.timerAt <= at)
            return;
        if (this.timer)
            clearTimeout(this.timer);
        this.timerAt = at;
        this.timer = setTimeout(() => {
            this.timer = null;
            this.tick();
        }, Math.max(0, at - Date.now()));
    }

    // The lobby object sleeps when nothing happens for a while, and a timer
    // (later) doesn't wake it: its alarm does (Lobby.sweepLater, which keeps
    // the earliest). For what has to happen at a time even if no one is in
    // the lobby then: a card's first post and a match's post.
    wake(at) {
        if (typeof this.lobby.sweepLater === "function" && Number.isFinite(at))
            this.lobby.sweepLater(Math.max(at, Date.now() + 1000));
    }

    // The lobby's alarm went off (Lobby.alarm).
    alarm() {
        this.changed();
    }

    // When the first person still in the room came in (seats' times, so it
    // holds when the lobby wakes up again: a card not posted yet isn't kept).
    personSince(room, g, now) {
        if (!room || typeof this.lobby.seated !== "function")
            return now;
        let at = now;
        this.lobby.seated(room).forEach(([, , seat], i) => {
            if (i < g.names.length && !botName(g.names[i]) && seat && seat.at)
                at = Math.min(at, seat.at);
        });
        return at;
    }

    // A room has closed (Lobby.endRoom): its card ends now.
    roomEnded(roomId) {
        const card = this.cards.get(roomId);
        if (!card)
            return;
        if (!card.mid && !card.posting) {
            this.cards.delete(roomId);
            return;
        }
        if (!card.endedAt) {
            card.endedAt = Date.now();
            this.save(card);
        }
        this.changed();
    }

    // A match is saved (Ladder.saveAll): its card links its page, and one
    // that counts is posted.
    matchSaved(roomId, id, rec) {
        if (!this.on())
            return;
        const card = roomId ? this.cards.get(roomId) : null;
        if (card && card.mid && !rec.locked) {
            card.match = id;
            this.save(card);
        }
        if (this.results && rec.counted && !rec.locked) {
            const saved = Date.now();
            this.keep({ id, body: resultPost(id, rec, this.site, n => this.name(n)), saved, at: saved + RESULT_WAITS[0], looks: 0, tries: 0 });
        }
        this.changed();
    }

    save(card) {
        const { room, mid, opened, game, window, title, endedAt, match, last, lead, done, gone, sent, sentAt, plain } = card;
        this.lobby.ctx.storage.put("dc:" + room, { room, mid, opened, game, window, title, endedAt, match, last, lead, done,
                                                   gone, sent, sentAt, plain: !!plain, via: this.via });
    }

    forget(card) {
        this.cards.delete(card.room);
        this.lobby.ctx.storage.delete("dc:" + card.room);
    }

    // A name as cards show it: none that reads as a web address.
    name(n) {
        const s = String(n || "");
        return s && !linkish(s) ? s : "Anonymous";
    }

    tick() {
        try {
            this.turn();
        } catch (e) {
            console.log(`discord: ${e && e.stack || e}`);
        }
    }

    turn() {
        const now = Date.now();
        this.lastTick = now;
        let next = 0;
        const soon = t => {
            if (Number.isFinite(t))
                next = next ? Math.min(next, t) : t;
        };
        const status = this.games ? JSON.parse(this.lobby.status()) : { games: [] };
        const games = new Map(status.games.map(g => [g.id, g]));

        for (const g of status.games) {
            const people = g.players > 0 && g.names.some(n => !botName(n));
            let card = this.cards.get(g.id);
            if (!card) {
                if (g.locked || !people)
                    continue;
                const room = this.lobby.rooms.get(g.id);
                const seat = room && room.seats.get(1);
                card = { room: g.id, mid: "", first: this.personSince(room, g, now), opened: (seat && seat.at) || now, game: g.game,
                         window: roomWindow(g), title: levelTitle(g), posting: false, sent: "", sentAt: 0, tries: 0 };
                this.cards.set(g.id, card);
                // Its picture's address is read now, by the time it's posted.
                this.picture(g);
            }
            if (!card.mid && !card.posting && (g.locked || !people)) {
                // Never posted: it waits for a person again.
                this.cards.delete(g.id);
                continue;
            }
            card.title = levelTitle(g);
            card.game = g.game;
            card.window = roomWindow(g);
            const v = g.live;
            const name = n => this.name(n);
            if (v && v.over) {
                const r = resultOf(v, card.title, name);
                if (r && card.lastAt !== v.over) {
                    card.last = r;
                    card.lastAt = v.over;
                    card.lead = null;
                    if (card.mid)
                        this.save(card);
                }
            } else if (v && Array.isArray(v.sb) && v.sb.length) {
                card.lead = resultOf(v, card.title, name);
            }
            if (g.locked && card.mid && !card.done) {
                card.done = "private";
                this.save(card);
            }
        }

        // What each card would show now, and which to send next: a new game
        // first, else the card that waited longest.
        let pick = null;
        for (const card of [...this.cards.values()]) {
            const open = this.lobby.rooms.has(card.room);
            const g = games.get(card.room);
            if (!open && !card.endedAt && (card.mid || card.posting)) {
                card.endedAt = now;
                this.save(card);
            }
            if (card.posting || card.gone)
                continue;
            if (!card.mid) {
                if (!open || !g) {
                    this.cards.delete(card.room);
                    continue;
                }
                const due = Math.max(card.first + this.afterMs, card.retryAt || 0);
                if (due > now) {
                    soon(due);
                    this.wake(due);
                    continue;
                }
                if (!this.pictureReady(g)) {
                    soon(now + 500);
                    continue;
                }
                card.body = this.body(card, g);
                card.line = this.pushText ? pushLine(g, n => this.name(n)) : "";
                if (!pick || pick.mid)
                    pick = card;
                continue;
            }
            // Over 64 rooms, one may be missing from the status: left as it is.
            if (open && !g && !card.endedAt)
                continue;
            if (g && !card.endedAt && !card.done && !this.pictureReady(g)) {
                soon(now + 500);
                continue;
            }
            card.body = this.body(card, g);
            if (shown(card.body.key) === card.sent) {
                if (card.endedAt) {
                    // Folded: kept a while for its match's page.
                    if (card.match || now - card.endedAt >= ENDED_KEEP_MS)
                        this.forget(card);
                    else
                        soon(card.endedAt + ENDED_KEEP_MS);
                }
                continue;
            }
            const due = card.sentAt + this.everyMs;
            if (due > now) {
                soon(due);
                continue;
            }
            if (!pick || (pick.mid && card.sentAt < pick.sentAt))
                pick = card;
        }
        const lane = this.lanes.GAMES;
        if (pick) {
            const free = this.free(lane, now);
            if (free <= now)
                this.send(pick, lane);
            else
                soon(free);
        }

        // Matches to post.
        const rlane = this.lanes.RESULTS;
        for (const r of this.queue) {
            if (r.busy)
                continue;
            if (r.at > now) {
                soon(r.at);
                this.wake(r.at);
                continue;
            }
            const free = this.free(rlane, now);
            if (free > now) {
                soon(free);
                this.wake(free);
                break;
            }
            this.result(r, rlane);
            break;
        }

        // The rooms with a person not yet posted, the cards to edit and the
        // matches to post keep the lobby looking; nothing else does.
        if (next)
            this.later(Math.max(next, now + 200));
    }

    // When a lane can send next: after its request out (Infinity while
    // there is one: its answer looks again), Discord's wait, and its
    // minute's count.
    free(lane, now) {
        while (lane.sent.length && now - lane.sent[0] >= 60000)
            lane.sent.shift();
        let at = Math.max(now, lane.until);
        if (lane.sent.length >= this.perMin)
            at = Math.max(at, lane.sent[0] + 60000);
        return lane.busy ? Infinity : at;
    }

    // The card's body for now: {key (what it shows, to compare: the
    // components with UPDATED in them), components}.
    body(card, g) {
        let components;
        if (card.done === "private")
            components = privateCard(card);
        else if (card.endedAt || !g)
            components = endedCard({ ...card, endedAt: card.endedAt || Date.now() }, this.site);
        else
            components = gameCard(g, card, this.site, this.picture(g), n => this.name(n));
        return { key: JSON.stringify(components) };
    }

    async send(card, lane) {
        const t = this.games;
        const key = card.body.key;
        const first = !card.mid;
        // A first post as a line (pushLine), and the edit that makes it the
        // card: Discord wants the line's text set to null in that edit.
        const asLine = first && !!card.line;
        const json = asLine ? { content: card.line, allowed_mentions: { parse: [] } }
            : { flags: IS_COMPONENTS_V2, allowed_mentions: { parse: [] },
                components: JSON.parse(key.split(UPDATED).join(stamp(Date.now()))), ...(card.plain ? { content: null } : {}) };
        card.posting = true;
        lane.busy = true;
        lane.sent.push(Date.now());
        let res;
        try {
            if (first) {
                if (t.hook)
                    res = await this.call(lane, "POST", `${t.hook}?wait=true${asLine ? "" : "&with_components=true"}`, { ...json, username: NAME, avatar_url: this.site + AVATAR_PATH });
                else
                    res = await this.call(lane, "POST", `${API}/channels/${t.channel}/messages`,
                                          { ...json, nonce: `jkz${this.tag}${card.room}-${card.first % 100000}`, enforce_nonce: true }, t.bot);
            } else {
                const url = t.hook ? `${t.hook}/messages/${card.mid}?with_components=true` : `${API}/channels/${t.channel}/messages/${card.mid}`;
                res = await this.call(lane, "PATCH", url, json, t.bot);
            }
        } finally {
            lane.busy = false;
            card.posting = false;
        }
        if (res.ok) {
            if (first) {
                const mid = String(res.data && res.data.id || "");
                if (ID_RE.test(mid)) {
                    card.mid = mid;
                    card.plain = asLine;
                    console.log(`discord: room ${card.room}: card ${mid} posted${asLine ? " as a line" : ""}`);
                    this.save(card);
                } else {
                    card.gone = true;
                    console.log(`discord: room ${card.room}: posted, but no message ID came back`);
                }
            }
            if (!first && card.plain) {
                card.plain = false;
                console.log(`discord: room ${card.room}: card ${card.mid} is a card now`);
            }
            // A line isn't the card: the card goes out as the next edit.
            card.sent = card.plain ? "" : shown(key);
            card.sentAt = Date.now();
            if (card.mid)
                this.save(card);
        } else if (res.status === 429) {
            // Not taken: sent again once the lane is free.
        } else if (first && t.hook && (res.status === 0 || res.status >= 500)) {
            // Maybe posted, maybe not, and a webhook can't say which: never
            // a second card for one game, so none.
            card.gone = true;
            console.log(`discord: room ${card.room}: the card may not have been posted (${res.status || res.error}), not tried again`);
        } else if ((res.status === 0 || res.status >= 500) && ++card.tries < 5) {
            // Again in a while (a bot's post comes back as the same message,
            // by its nonce, if the first did get there).
            card.retryAt = Date.now() + 10000 * card.tries;
            card.sentAt = Date.now();
        } else {
            // Deleted (404), refused (400, 403), or given up: left as it is.
            // A line Discord won't make a card stays a line, and the next
            // games' cards are posted as cards at once.
            if (card.plain && res.status === 400 && this.pushText) {
                this.pushText = false;
                console.log(`discord: room ${card.room}: Discord won't make a line a card; cards are posted as cards from now`);
            }
            card.gone = true;
            if (card.mid)
                this.save(card);
            console.log(`discord: room ${card.room}: Discord answered ${res.status || "nothing"} ${res.error || ""}; the card is left as it is`);
        }
        this.changed();
    }

    // A match to post: once its final score screen is in, or after the last
    // of RESULT_WAITS.
    async result(r, lane) {
        r.busy = true;
        try {
            if (r.looks < RESULT_WAITS.length - 1) {
                let have = false;
                try {
                    have = !!(await this.lobby.env.LADDER.prepare(
                        "SELECT 1 AS x FROM match_shots WHERE match_id = ? AND final = 1 AND hidden = 0 LIMIT 1").bind(r.id).first());
                } catch (e) {
                    have = false;
                }
                if (!have) {
                    r.looks++;
                    r.at = r.saved + RESULT_WAITS[r.looks];
                    this.keep(r);
                    return;
                }
            }
            const t = this.results;
            lane.busy = true;
            lane.sent.push(Date.now());
            let res;
            try {
                if (t.hook) {
                    // A webhook's post can't be told apart from a second one,
                    // so it's never sent twice.
                    this.drop(r);
                    res = await this.call(lane, "POST", `${t.hook}?wait=true`, { ...r.body, username: NAME, avatar_url: this.site + AVATAR_PATH });
                } else {
                    res = await this.call(lane, "POST", `${API}/channels/${t.channel}/messages`,
                                          { ...r.body, nonce: `jkzr${this.tag}${r.id}`, enforce_nonce: true }, t.bot);
                }
            } finally {
                lane.busy = false;
            }
            if (res.ok) {
                console.log(`discord: match ${r.id} posted`);
                this.drop(r);
            } else if (res.status === 429) {
                this.keep(r);
            } else if (!t.hook && (res.status === 0 || res.status >= 500) && ++r.tries < 3) {
                r.at = Date.now() + 30000;
                this.keep(r);
            } else {
                console.log(`discord: match ${r.id} not posted (${res.status || "no answer"} ${res.error || ""})`);
                this.drop(r);
            }
        } finally {
            r.busy = false;
            this.changed();
        }
    }

    keep(r) {
        if (!this.queue.includes(r))
            this.queue.push(r);
        const { id, body, saved, at, looks, tries } = r;
        this.lobby.ctx.storage.put("dcr:" + r.id, { id, body, saved, at, looks, tries });
    }

    drop(r) {
        this.queue = this.queue.filter(x => x !== r);
        this.lobby.ctx.storage.delete("dcr:" + r.id);
    }

    // One request to Discord: {ok, status (0 for none), data, error}, with
    // what Discord says of its rate limits kept for the lane.
    async call(lane, method, url, body, bot) {
        const headers = { "Content-Type": "application/json", "User-Agent": "DiscordBot (https://jediknight.zone, 272)" };
        if (bot)
            headers.Authorization = `Bot ${bot}`;
        let res;
        try {
            res = await fetch(url, { method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
        } catch (e) {
            return { ok: false, status: 0, error: e.message };
        }
        const now = Date.now();
        const remaining = res.headers.get("X-RateLimit-Remaining");
        const after = Number(res.headers.get("X-RateLimit-Reset-After"));
        if (remaining === "0" && after > 0)
            lane.until = Math.max(lane.until, now + after * 1000);
        let data = null;
        try {
            data = await res.json();
        } catch (e) {}
        const error = data && data.message ? `${data.code || ""} ${data.message}`.trim() : "";
        if (res.status === 429) {
            const wait = Math.max(1, Number(data && data.retry_after) || Number(res.headers.get("Retry-After")) || 5) * 1000;
            lane.until = Math.max(lane.until, now + wait);
            if (data && data.global)
                for (const l of Object.values(this.lanes))
                    l.until = Math.max(l.until, now + wait);
            console.log(`discord: rate limited for ${Math.round(wait / 1000)} s${data && data.global ? " (all requests)" : ""}`);
        } else if (res.status === 401 || res.status === 403 || (data && data.code === 10015)) {
            // A bad token, no permission there, or a webhook that's gone:
            // nothing more goes to this channel until the lobby restarts
            // (Discord shuts out addresses that keep sending refused
            // requests).
            lane.until = Infinity;
            console.log(`discord: ${res.status} from Discord (${error}), this channel is off until the lobby restarts`);
        }
        return { ok: res.ok, status: res.status, data, error };
    }

    // A game's picture: its Level Library screenshot, else its room
    // window's picture ("" until the lobby has read which that is).
    // Whether a game's picture is known yet (its lists read, or given up on):
    // a card isn't sent before, or a lobby that has just woken up would send
    // it once without its picture.
    pictureReady(g) {
        this.picture(g);
        if (!this.pictures && this.lobby.env.ASSETS)
            return false;
        return retail(g) || !this.lobby.env.LEVELS || !!this.levels[g.game];
    }

    picture(g) {
        if (!this.pictures)
            this.readPictures();
        const room = (this.pictures && this.pictures[roomKey(g)]) || "";
        if (retail(g))
            return (this.pictures && this.pictures[retailKey(g)]) || room;
        if (!this.lobby.env.LEVELS)
            return room;
        const list = this.levels[g.game];
        if (!list || Date.now() - list.at > LEVEL_LIST_MS)
            this.readLevels(g.game);
        const id = list ? findLevel(list.index, g) : 0;
        return id ? `${this.site}/levels/s/${id}-1.jpg` : room;
    }

    // The room windows' pictures, as the page names them (ROOM_PICTURES in
    // index.html, named by their content), and the retail levels' pictures
    // (RETAIL_PICTURES, by "<game>/<level file>": Antonio, 2026-12-09, a card
    // for a vanilla map shows that level, not the room's picture).
    readPictures() {
        if (this.loading.pictures || !this.lobby.env.ASSETS)
            return;
        this.loading.pictures = true;
        this.lobby.env.ASSETS.fetch(new Request(this.site + "/index.html")).then(res => res.ok ? res.text() : "").then(html => {
            const out = {};
            for (const [, key, file] of String(html).matchAll(/'(nar-shaddaa|sith-asteroid|bespin-demo|(?:jk1|mots)\/[a-z0-9_]+\.jkl)': '(rooms\/[A-Za-z0-9_.-]+\.(?:webp|jpg|png))'/g))
                if (!out[key])
                    out[key] = `${this.site}/${file}`;
            this.pictures = out;
            this.changed();
        }).catch(e => {
            this.pictures = {};
            console.log(`discord: the room pictures weren't read (${e.message})`);
        }).finally(() => {
            this.loading.pictures = false;
        });
    }

    readLevels(game) {
        if (this.loading[game])
            return;
        this.loading[game] = true;
        this.lobby.env.LEVELS.get(`index/${game}-all.json`).then(obj => obj ? obj.json() : null).then(j => {
            this.levels[game] = { index: levelIndex(j && j.levels), at: Date.now() };
            this.changed();
        }).catch(e => {
            this.levels[game] = { index: new Map(), at: Date.now() };
            console.log(`discord: the ${game} level list wasn't read (${e.message})`);
        }).finally(() => {
            this.loading[game] = false;
        });
    }
}
