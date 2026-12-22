// The tongues of the Reach (a departure, docs/2026-12-21-frontier.md). Everybody speaks Common. Each crew has a language
// of its own besides, to say things in front of people in, and the Builders had one that nobody has spoken for ten
// thousand years.
//
// What somebody doesn't know they hear as sounds, but the same word is always the same sound, and the names of things are
// left as they are. So a language can be picked up: a word heard twice is a word known, and the more of them somebody has
// the more they can guess, the short plain ones first. Enough of it and it is theirs to speak. A phrasebook gets them
// halfway, and nobody ever printed one of the Builders'.
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { LANGUAGES, everyTongueSpeaks, tongueHooks, wordIn } from "../languages";
import { hear } from "../speech";
import { Living } from "../mobs/living";
import { bearing, sectorOfLevel } from "../overmap/overmap";
import { pick, shuffle } from "../util";
import { VirtualSpeaker } from "../broadcasting";
import { discoveriesOn, type Discovery } from "./discoveries";
import { FACTION_IDS, membersOf, type FactionId } from "./factions";
import { isFrontier } from "./mode";
import { SIGNS, signHooks } from "./signs";

const SHEET = "icons/vm/space/tongues";
/** What each crew speaks when it doesn't want to be followed: the Empire has Draconic already */
export const TONGUE: Record<FactionId, string> = { nanotrasen: "memoranda", lizard: "draconic", syndicate: "undertone", settlers: "furrow" };
export const BUILDERS = "builders";
/** Heard this often, a word is known */
const TWICE = 2;
/** What a word met for the first time is worth, and one learned; and how much a phrasebook has in it */
const MET = 0.0025;
const LEARNED = 0.009;
const BOOK = 0.5;
const PAGE = 0.05;
/** Enough of it to speak it */
export const FLUENT = 0.9;

if (isFrontier()) {
  const tongue = (id: string, key: string, name: string, desc: string, verbs: [string, string, string, string], syllables: string, spaceChance = 40) => {
    defineType(`/datum/language/${id}`, "/datum/language", { name, desc, key, speechVerb: verbs[0], askVerb: verbs[1], exclaimVerb: verbs[2], whisperVerb: verbs[3], syllables: syllables.split(" "), spaceChance, sentenceChance: 0, defaultPriority: 60, icon: SHEET, iconState: id });
    everyTongueSpeaks(id);
  };
  tongue("memoranda", "m", "Memoranda", "What the company writes in, spoken aloud. It began as a way to save time in meetings.", ["minutes", "queries", "escalates", "sidebars"], "syn erg act ion re per my kay pay eye ess oh via cc eta roi non fy qua ter ly del iv er able ali gn out put scope tier core lev er age");
  tongue("undertone", "b", "Undertone", "A trade cant for saying one thing under another. It is all in the throat, and from across a room it sounds like somebody agreeing.", ["murmurs", "wonders", "hisses", "breathes"], "mm hm hush psst uh tsk sst mmn nah ah hsh um shh oh ehm pff hrm sss huh ngh");
  tongue("furrow", "f", "Furrow", "What Common turned into, forty years out, among people with their hands in the dirt.", ["says", "asks", "hollers", "murmurs"], "brae lun wick thist ley ow barrow den fen mere holt wen thorn ric oat yar row bel wold ham ing croft tarn dell moss");
  tongue(BUILDERS, "l", "Builders' Speech", "Nobody has a name for it but the one we gave it. It is slow, and every word of it seems to be holding a door.", ["intones", "wonders", "sounds", "breathes"], "aum ora iel san oru hael ion amu eth ola sil una aer vael omi thu ann iru", 15);
}

// ---- what somebody has of a language they don't speak ----
interface Grasp {
  /** How much of it, from none to one */
  share: number;
  /** How often each word has been heard, up to twice */
  words: Map<string, number>;
  /** The last quarter of the way they were told about */
  told: number;
}
const grasps = new WeakMap<object, Map<string, Grasp>>();
/** Whose it is: the mind's, whatever body that is in */
const whose = (M: Movable): object => (M as Partial<Mob>).mind ?? M;
export function graspOf(M: Movable, id: string): Grasp {
  const key = whose(M);
  let all = grasps.get(key);
  if (!all) grasps.set(key, (all = new Map()));
  let G = all.get(id);
  if (!G) all.set(id, (G = { share: 0, words: new Map(), told: 0 }));
  return G;
}
/** How hard a word is to guess, from none to one: short ones are the first to go */
function hardness(word: string, id: string): number {
  let n = 2166136261;
  for (const c of `${id}:${word}`) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  return (((n >>> 8) % 1000) / 1000) * 0.55 + (Math.min(word.length, 10) / 10) * 0.45;
}
export function knowsWord(M: Movable, id: string, word: string): boolean {
  const G = grasps.get(whose(M))?.get(id);
  return !!G && ((G.words.get(word) ?? 0) >= TWICE || hardness(word, id) < G.share);
}
const tokens = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).filter((w) => w.length < 24));

/** Gets somebody further with a language, and tells them when it shows */
export function learn(M: Mob, id: string, by: number) {
  const L = LANGUAGES[id];
  if (!L || M.hasLanguage(id)) return;
  const G = graspOf(M, id);
  G.share = Math.min(1, G.share + by);
  if (G.share >= FLUENT) {
    M.grantLanguage(id);
    M.toChat(`<span class='notice'><b>It comes all at once, and it isn't sounds any more.</b> You have ${e(L.name)}. Say it with <b>,${L.key}</b>${M.canSpeakLanguage(id) ? "" : ", or you would, if you had the mouth for it"}.</span>`);
    return;
  }
  const quarter = Math.floor(G.share * 4);
  if (quarter <= G.told) return;
  G.told = quarter;
  M.toChat(`<span class='notice'>${["", `You are starting to pick words out of ${e(L.name)}.`, `You can follow about half of what is said in ${e(L.name)}.`, `You miss a word here and there of ${e(L.name)}, and no more.`][quarter]}</span>`);
}
/** Somebody has been listening */
function heard(M: Mob, id: string, text: string) {
  if (!M.mind || M.stat !== Stat.Conscious || M.hasLanguage(id) || !LANGUAGES[id]) return;
  const G = graspOf(M, id);
  let by = 0;
  for (const w of tokens(text)) {
    const n = G.words.get(w) ?? 0;
    if (n >= TWICE || hardness(w, id) < G.share) continue;
    G.words.set(w, n + 1);
    by += n + 1 >= TWICE ? LEARNED : MET;
  }
  if (by) learn(M, id, by);
}
if (isFrontier()) Object.assign(tongueHooks, {
  wordwise: true, knowsWord, heard,
  learning: (M: Movable) => Object.values(LANGUAGES).filter((L) => !M.hasLanguage(L.id)).map((L) => ({ id: L.id, name: L.name, icon: L.icon, iconFile: L.iconFile, share: Math.round((grasps.get(whose(M))?.get(L.id)?.share ?? 0) * 100) })).filter((x) => x.share),
});

/** Somebody has signed on: what their crew speaks, and what the work has taught them already */
export function schooled(M: Mob, f: FactionId) {
  M.grantLanguage(TONGUE[f]);
  // Contractors have been reading the company's post for years
  if (f === "syndicate") graspOf(M, TONGUE.nanotrasen).share = 0.35;
}

// ---- phrasebooks ----
export const PHRASEBOOK = "/obj/item/phrasebook";
const BOOKS: Record<string, { name: string; desc: string }> = {
  memoranda: { name: "Reading the Minutes", desc: "Memoranda for people who weren't invited. The appendix is longer than the book, and is the useful part." },
  draconic: { name: "Draconic Without Teeth", desc: "Draconic for the soft-mouthed. Chapter one is how to be introduced. Chapter two is first aid." },
  undertone: { name: "It Is Just a Cough", desc: "A guide to Undertone. There is no author, no publisher, and a receipt for something else entirely as a bookmark." },
  furrow: { name: "Good Morning, Is That Your Goat?", desc: "Furrow for visitors, with pictures. Somebody has coloured them in." },
};
/** What a phrasebook thinks you will need to say */
const PHRASES: Record<string, string[]> = {
  memoranda: ["Who approved this?", "I was not copied on that.", "The flag is a company asset.", "Please hold.", "There is no budget for screaming."],
  draconic: ["Your tail is on my foot.", "I would be honoured to lose to you.", "Is the soup still moving?", "It is noon somewhere.", "That was my good spear."],
  undertone: ["Nobody saw you.", "It fell off a ship.", "I was never here, and neither were you.", "How much to forget it?", "Smile. They are looking."],
  furrow: ["Shut the gate behind you.", "It will rain before supper.", "You will stay for bread.", "That is not our goat.", "Mind the seedlings."],
};
defineType(PHRASEBOOK, "/obj/item", { name: "phrasebook", desc: "", icon: "icons/vm/space/phrasebooks", iconState: "furrow", itemState: "book", lefthandFile: "icons/mob/inhands/misc/books_lefthand.dmi", righthandFile: "icons/mob/inhands/misc/books_righthand.dmi", wClass: 2, throwforce: 2, throwRange: 5, attackVerb: ["corrected", "quoted at", "translated"] });
for (const [id, B] of Object.entries(BOOKS)) defineType(`${PHRASEBOOK}/${id}`, PHRASEBOOK, { name: B.name, desc: B.desc, iconState: id });
export class Phrasebook extends Item {
  override type = PHRASEBOOK;
  private busy = false;
  get tongue() {
    return this.type.split("/").pop()!;
  }
  override examine(user: Mob): string[] {
    const L = LANGUAGES[this.tongue];
    const out = super.examine(user);
    if (!L) return out;
    out.push(user.hasLanguage(L.id) ? "<span class='notice'>You could have written it.</span>" : graspOf(user, L.id).share >= BOOK ? "<span class='notice'>You have had all there is to be had out of it. The rest is in people.</span>" : "<span class='notice'>Use it in your hand and sit with it a while.</span>");
    return out;
  }
  override attackSelf(user: Mob): void {
    void this.read(user);
  }
  async read(user: Mob) {
    const L = LANGUAGES[this.tongue];
    if (!L || this.busy || !(user instanceof Living) || !user.mind) return;
    if (user.hasLanguage(L.id)) return user.toChat("<span class='notice'>You find two mistakes, and a third that you suspect is a joke.</span>");
    if (graspOf(user, L.id).share >= BOOK) return user.toChat(`<span class='notice'>There is nothing more in it for you. What you want now is somebody to listen to.</span>`);
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} opens ${e(this.name)} and starts moving their lips.</span>`, `<span class='notice'>You sit down to ${e(L.name)}...</span>`);
    const said = shuffle([...(PHRASES[L.id] ?? [])]);
    while (!this.destroyed && !user.hasLanguage(L.id) && graspOf(user, L.id).share < BOOK && (await user.doAfter(80, this))) {
      const line = said.pop();
      if (line) user.toChat(`<span class='notice'><i>"${e(line)}"</i> <b>${e(inTongue(line, L.id))}</b></span>`);
      learn(user, L.id, Math.min(PAGE, BOOK - graspOf(user, L.id).share + 0.0001));
    }
    this.busy = false;
    if (!this.destroyed && graspOf(user, L.id).share >= BOOK) user.toChat("<span class='notice'>That is the last page. The rest of it is in people.</span>");
  }
}
for (const id of Object.keys(BOOKS)) registerType(`${PHRASEBOOK}/${id}`, Phrasebook);
registerType(PHRASEBOOK, Phrasebook);
/** A line as somebody with none of the language would hear it */
export const inTongue = (text: string, id: string) => text.replace(/[\p{L}\p{N}']+/gu, (w) => wordIn(w, id));

// ---- the Builders ----
/** What they left talking, near each world's great find and at the tenth door */
const LEFT = [
  "We made the bread and we made the rest, and the light was for you.", "Come in. Mind the step. It is a long step.", "The door is not shut. The door was never shut.", "Who will keep the light when our hands are tired?",
  "We counted the tides until there was nobody to tell.", "Leave the lamp lit. Somebody is always late.", "This world was warm once. We are sorry about the cold.", "Nine we made and one we spent. Do not ask us its name.",
];
/** Seconds between one line and the next, and how near somebody has to be */
const EVERY = 40;
const EARSHOT = 6;
let nextLine = 0;
/** What it says to somebody who might follow it: that there is something else here, and which way */
function hint(D: Discovery, f: FactionId | null): string {
  const other = discoveriesOn([D.z]).filter((x) => x !== D && f && !x.loggedBy.includes(f)).sort((a, b) => Math.hypot(a.x - D.x, a.y - D.y) - Math.hypot(b.x - D.x, b.y - D.y))[0];
  if (!other || Math.random() < 0.4) return pick(LEFT);
  const far = Math.round(Math.hypot(other.x - D.x, other.y - D.y) / 10) * 10 || 10;
  return `There is another thing to see. Walk ${bearing(D.x, D.y, other.x, other.y)}, ${far} steps.`;
}
/** Each round's tick: the great finds talk, when there is somebody to hear */
export function tickTongues() {
  if (world.time < nextLine) return;
  nextLine = world.time + EVERY * 10;
  for (const f of FACTION_IDS) for (const M of membersOf(f)) {
    if (!M.client || M.stat) continue;
    const s = sectorOfLevel(M.z);
    const S = s && SIGNS[s.id];
    if (!S) continue;
    const D = discoveriesOn([M.z]).find((x) => x.title === S.title);
    if (D && Math.max(Math.abs(D.x - M.x), Math.abs(D.y - M.y)) <= EARSHOT) speaks(D, hint(D, f));
  }
}
/** A line in the Builders' speech, out of whatever they left */
export function speaks(D: Movable, text: string) {
  const T = D.getTurf();
  if (!T) return;
  const V = world.spawn<VirtualSpeaker>("/atom/movable/virtualspeaker", null);
  V.name = "a voice in the stone";
  V.verbSay = "intones";
  for (const M of world.mobsInView(T, EARSHOT)) hear(M, V, BUILDERS, text, [], null);
  T.playSound("sound/vm/space/stone_voice.ogg", 40, true);
  V.addTimer(() => V.destroyed || V.qdel(), 50);
}
/** Reading a sign teaches whoever is standing by it; and whoever speaks it can answer with a word fewer */
signHooks.read = (f, s) => {
  for (const M of membersOf(f)) if (s.levels.includes(M.z)) learn(M, BUILDERS, 0.12);
};
signHooks.speaks = (M) => !!M.hasLanguage(BUILDERS);
export const teachBuilders = (f: FactionId) => {
  for (const M of membersOf(f)) learn(M, BUILDERS, 0.4);
};
