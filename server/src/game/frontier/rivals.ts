// Rivals (a departure, docs/2026-12-21-frontier.md): a faction nobody is playing still has a crew. Its flagship flies
// from world to world, looks at them from orbit, puts landing parties down by their markers and leaves a guard where a
// flag goes up. It answers hails and offers of an accord, fights when it is shot at, and some of them will start it.
// Boarders find people aboard. The first player who signs on with that faction takes the ship over as she is.
//
// It plays by the players' rules: it flies on plasma, by the same autopilot, and fires the same guns out of the same
// breeches. What it doesn't do is hurry. A faction of these holds a handful of markers and no more.
import { Stat } from "../../engine/mob";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { escapeHtml as e } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { settings } from "../../config";
import { info } from "../../log";
import { BROKEN } from "../machinery/machinery";
import { Living } from "../mobs/living";
import { HostileAnimal } from "../mobs/simple";
import { addFuel, bankOf, bankCapacity, fuelOf, heatersOf } from "../overmap/engines";
import { inSpace, sectors, setAutopilot, type Sector } from "../overmap/overmap";
import { pick, prob, rand } from "../util";
import { accordHooks, allied, offered, partnerOf, seal } from "./accords";
import { chart, isSurveyed } from "./charts";
import { boardingHooks, fireGun, gunsOf, podsOf, underTruce } from "./combat";
import { contactById, contactsFor, distance, type Contact } from "./contacts";
import { surveySector } from "./discoveries";
import { FACTIONS, FACTION_IDS, factionOfMob, membersOf, standings, type FactionId } from "./factions";
import { spend, tellFaction } from "./influence";
import { allMarkers, markersOn, type SurveyMarker } from "./markers";
import { raidHooks, raids, startRaid } from "./raids";
import { REFITS, berthsFor } from "./refits";
import { secondsLeft } from "./round";
import { TONGUE } from "./tongues";
import { chatter } from "./wireless";
import { Reactor, SensorArray, ShieldGenerator, machinesOf, maxShields, note, raiseShields, redAlert, shipsOfFaction, tellShip, type ShipState } from "./systems";

/** Minutes of the round before the first of them stirs, so that the living crews have the first flags */
const FIRST = 6;
/** Seconds over a world before the landing party goes, and before the ship moves on */
const LOOK: [number, number] = [40, 80];
const LINGER: [number, number] = [150, 260];
/** The most markers a faction of these goes looking for */
const ENOUGH = 5;
/** Guards left at each */
const GUARDS = 2;
/** Seconds between one of its guns and the next: a real crew would have four people running shells */
const CADENCE = 7;

// ---- its people ----
const ICON = "icons/vm/space/fr_crews";
export const HAND = "/mob/living/simple_animal/hostile/frontier_hand";
const AIRLESS = { min_oxy: 0, max_oxy: 0, min_tox: 0, max_tox: 0, min_co2: 0, max_co2: 0, min_n2: 0, max_n2: 0 };
defineType(HAND, "/mob/living/simple_animal/hostile", {
  name: "hand", icon: ICON, mobBiotypes: ["organic", "humanoid"], speakChance: 0, turnsPerMove: 5, speed: 1, responseHelp: "pokes", responseDisarm: "shoves", responseHarm: "hits",
  maxHealth: 90, health: 90, harmIntentDamage: 5, meleeDamageLower: 8, meleeDamageUpper: 14, attacktext: "clubs", attackSound: "sound/weapons/smash.ogg", aIntent: "harm",
  atmosRequirements: AIRLESS, minbodytemp: 0, maxbodytemp: 5000, weatherImmunities: ["ash", "snow", "acid", "sand", "rad", "gale", "rain", "spores", "storm", "vigil"], spacewalk: true, environmentSmash: 0,
});
type Rank = "gunner" | "hand" | "officer";
/** A laser for whoever has a budget, and buckshot for whoever has a farm */
const ARMS: Record<FactionId, object> = {
  nanotrasen: { projectiletype: { $type: "/obj/item/projectile/beam/laser" }, projectilesound: "sound/weapons/laser.ogg" },
  lizard: { projectiletype: { $type: "/obj/item/projectile/beam/laser" }, projectilesound: "sound/weapons/laser.ogg" },
  syndicate: { casingtype: { $type: "/obj/item/ammo_casing/c10mm" }, projectilesound: "sound/weapons/gunshot_silenced.ogg" },
  settlers: { casingtype: { $type: "/obj/item/ammo_casing/shotgun/rubbershot" }, projectilesound: "sound/weapons/gunshot.ogg" },
};
const DESC: Record<FactionId, string> = {
  nanotrasen: "Masked, badged and hourly. The badge says who to send the complaint to.",
  lizard: "Bronze at the shoulder and air on the back. The tail is wrapped against the cold.",
  syndicate: "No insignia of any kind, which is how you can tell.",
  settlers: "Dressed for work and carrying a gun as though it were another tool.",
};
for (const f of FACTION_IDS) {
  const F = FACTIONS[f];
  for (const [rank, post, vars] of [
    ["gunner", "marine", { ranged: 1, retreatDistance: 3, minimumDistance: 4, rangedCooldownTime: 25, health: 110, maxHealth: 110, ...ARMS[f] }],
    ["hand", "hand", f === "lizard" ? { attacktext: "spears", attackSound: "sound/weapons/bladeslice.ogg" } : {}],
    ["officer", "mate", { ranged: 1, retreatDistance: 4, minimumDistance: 5, rangedCooldownTime: 20, health: 130, maxHealth: 130, ...ARMS[f] }],
  ] as const) {
    defineType(`${HAND}/${f}_${rank}`, HAND, {
      name: F.titles[post], desc: DESC[f], iconState: `${f}_${rank}`, iconLiving: `${f}_${rank}`, iconDead: `${f}_${rank}_dead`, faction: [f], ...vars,
    });
  }
}

export class FrontierHand extends HostileAnimal {
  override type = HAND;
  /** The marker they were left to mind */
  post: SurveyMarker | null = null;
  get side(): FactionId {
    return FACTION_IDS.find((f) => this.type.includes(`/${f}_`)) ?? "nanotrasen";
  }
  /** They fight the other crews, the Snuffers and whatever has teeth. They leave a world's own people alone, and their
   *  own side however it is dressed */
  override factionCheckMob(M: Mob, exact = false): boolean {
    if (M instanceof FrontierHand) return M.side === this.side || allied(M.side, this.side);
    const f = factionOfMob(M);
    if (f) return f === this.side || allied(f, this.side);
    if (M instanceof HostileAnimal) return M.faction.includes("neutral") || super.factionCheckMob(M, exact);
    return true;
  }
}
registerType(HAND, FrontierHand);
export const crewOf = (side: FactionId, rank: Rank, T: Turf) => world.spawn<FrontierHand>(`${HAND}/${side}_${rank}`, T);

raidHooks.hand = (side, i, T) => crewOf(side, i % 2 ? "hand" : "gunner", T);
raidHooks.stay = (_side, M, who) => {
  who.forEach((L, i) => {
    if (i < GUARDS && L instanceof FrontierHand) L.post = M;
    else L.addTimer(() => leave(L), 100);
  });
};
/** Gone when nobody is looking: back up, by some way the crew has */
function leave(L: HostileAnimal) {
  if (L.destroyed || L.stat === Stat.Dead) return;
  if (world.mobsInView(L, 9).some((M) => M.client)) return void L.addTimer(() => leave(L), 300);
  L.qdel();
}

// ---- what they say ----
interface Voice {
  /** To a ship that comes near */
  meet: string[];
  /** To a hail */
  reply: string[];
  threat: string[];
  hurt: string[];
  won: string[];
  /** To an offer of an accord */
  yes: string[];
  no: string[];
  /** How likely, in a hundred, to pick a fight with a crew met far from the lamp, and to take an accord */
  temper: number;
  trust: number;
}
const VOICES: Record<FactionId, Voice> = {
  nanotrasen: {
    meet: ["This is Perihelion. You are inside a registered survey area. Please have your permit number ready.", "Perihelion to unidentified competitor: smile, you are being recorded.", "Good day from Perihelion. Kindly keep to your own side of the paperwork."],
    reply: ["Your message is important to the company. Please hold.", "Noted, filed, and forwarded to somebody eleven days away.", "Perihelion here. Legal says I'm to say nothing, so: nothing.", "We hear you. If it's about the flag, there's a form."],
    threat: ["This is Fire Control, NTV Perihelion. You are obstructing a survey. You have one minute to stop."],
    hurt: ["We are being fired upon! Somebody write down the time!", "That was company property!"],
    won: ["Perihelion to all ships: the obstruction has been resolved. Please rate our service."],
    yes: ["The company accepts. Your copy of the terms will be ninety pages long. Do not read page sixty."],
    no: ["The company regrets that it can't enter into an agreement at this time, or explain why.", "Head office says no. Head office is a machine that says no."],
    temper: 12, trust: 45,
  },
  lizard: {
    meet: ["Ninth Noon sees you. It is good to be seen. Stand well.", "This is the Emperor's sky. You may cross it, if you do it quickly.", "Your ship is small and your lamp is lit. We will remember you kindly."],
    reply: ["We hear. The hearth hears. Say it again, louder, and mean it.", "A bold voice. Is there a ship to go with it?", "The Wind-Reader says your words smell of fear. I say they smell of soup.", "When the sun is up we talk. Look outside: it is always up."],
    threat: ["Ninth Noon to the ship ahead! Raise your shields. We will wait one minute, for honour, and then we will not wait."],
    hurt: ["HA! First blood is yours. Second is not!", "The hearth is still lit! Is that all you brought?"],
    won: ["It was a good fight, and you may tell people you were in it."],
    yes: ["The hearth has two sides. Sit on the other one. While it burns, we are kin."],
    no: ["An oath to you? Show us first that you can fly.", "The ancestors laughed. I am sorry. It was quite loud."],
    temper: 38, trust: 25,
  },
  syndicate: {
    meet: ["You haven't seen us. We would take it kindly if you wrote that down.", "Compound Interest here. We're a survey ship. Ask anyone. Don't ask anyone.", "Nice ship. Is she insured?"],
    reply: ["We can neither confirm nor deny that this channel is open.", "Put it in writing. Then burn it.", "Everything is for sale. That includes this conversation, which is being billed.", "The board thanks you for your interest, at eight percent."],
    threat: ["This is Compound Interest. You're holding something the board wants. You have a minute to think about your premiums."],
    hurt: ["Oh, that's going on the invoice.", "Hostile takeover! No, not ours. Theirs!"],
    won: ["Consider the account settled."],
    yes: ["Agreed. We've signed in an ink that lasts exactly as long as it needs to."],
    no: ["The board has weighed your offer. It weighed very little.", "No. But do ask again when you have something."],
    temper: 28, trust: 35,
  },
  settlers: {
    meet: ["Dandelion here. We've bread on, if you're passing.", "Hello, stranger. Mind our flags, and we'll mind yours.", "This is Dandelion. We're only looking for somewhere to put a town."],
    reply: ["Heard you, friend. Somebody'll call back once the goat's out of the vent.", "We've no quarrel with you. Let's keep it that way.", "Say again? We've twenty people on this channel and one of them is singing.", "Fly safe. There's nobody out here to come and get you."],
    threat: ["Dandelion to the ship ahead. You've been pulling up our fences. You have a minute to go home."],
    hurt: ["We've children aboard, you madmen!", "Everyone to the storm cellar! Marshal, wake up the gun!"],
    won: ["We didn't want that. Go home, and don't make us do it again."],
    yes: ["Gladly. Shake on it. There, that's the whole of the paperwork."],
    no: ["Not yet, friend. We've been signed at before.", "Ask us again when you've left our flags alone for a while."],
    temper: 4, trust: 65,
  },
};

// ---- what each is about ----
interface Rival {
  f: FactionId;
  st: ShipState;
  doing: "waiting" | "going" | "over" | "fuelling";
  at: string | null;
  /** world.time of what comes next */
  next: number;
  /** The landing party for this stop has gone */
  landed: boolean;
  /** Who it is fighting, by contact id, and since when they have had their minute */
  foe: string | null;
  since: number;
  fireAt: number;
  /** world.time of the last hit it took, as the shields tell it */
  hitAt: number;
  loading: Map<object, number>;
  /** Ships it has greeted, and when it may say something to them again */
  met: Map<string, number>;
  /** world.time from which it might start something again */
  calm: number;
  /** Its crew have come up on deck for boarders, not to be done again until */
  mustered: number;
  /** world.time of the next thing said for no reason */
  talkAt: number;
}
const rivals = new Map<FactionId, Rival>();

// ---- what they say to each other, for whoever has a rack turned to them (wireless.ts) ----
type Matter = "going" | "home" | "party" | "fight" | "won" | "yard" | "idle";
/** `*` is where, or who */
const TALK: Record<FactionId, Record<Matter, string[]>> = {
  nanotrasen: {
    going: ["Course laid for *. Expenses will be approved on arrival.", "Next on the schedule is *. We are already behind the schedule.", "Making for *. Would whoever took the good pen please bring it to the bridge."],
    home: ["Fuel is under a third. Back to Candlewick. Keep the receipts.", "Returning to Candlewick. Shore leave is forty minutes and is unpaid."],
    party: ["Landing party away, for *. Badges visible, please, the locals won't know who to complain to.", "Claims team to *. Plant it, photograph it, plant it again if the photograph is blurred."],
    fight: ["All stations, the obstruction is *. Fire when Legal says. Legal says.", "Guns on *. Somebody start the incident form."],
    won: ["Incident closed. Tick the box marked 'resolved'."],
    yard: ["The yard has fitted the new part. It is not to be touched until it has been labelled."],
    idle: ["Whose lunch is in the sample freezer? Whose sample is in the lunch freezer?", "Reminder that the mandatory optional social is at eight.", "Head office asks why the star is orange, and whether we could look into it.", "The coffee machine has filed for a transfer.", "Has anybody read page sixty? Don't.", "Deck two is out of forms. We need a form to get more."],
  },
  lizard: {
    going: ["The wind is good for *. We fly.", "Tell the hearth we go to *. Tell it twice, it is asleep.", "To *! Sharpen what needs it."],
    home: ["The drums are low. To the lamp, and one drink each. ONE."],
    party: ["Talons down, at *! Plant it at noon. If it is not noon, wait.", "The standard goes down to *. Whoever carries it, do not drop it. I am thinking of Skarn."],
    fight: ["To the drums! It is *! At last!", "* has asked for this. Let us be polite, and give it."],
    won: ["Ha! Write it on the wall. Leave room under it."],
    yard: ["The lamp-people have put a new thing in her. She growls better."],
    idle: ["The soup is ready. It fought well.", "Who has been polishing the ancestors? They look very nice.", "The hatchlings want the story again. No, the one with the moon.", "It is cold on the lower deck. Come up and lie on the pipe.", "My tail has gone to sleep. No, I do not want you to step on it.", "Eight noons, eight worlds. I have counted them on my claws. I have run out of claws."],
  },
  syndicate: {
    going: ["We were never on our way to *. We'll be there shortly.", "Route amended: *. Tell nobody. Tell the pilot.", "Prospecting trip to *. Dress as if you live there."],
    home: ["Back to Candlewick for plasma. Pay in the other money."],
    party: ["Site visit to *. In, out, and leave a card.", "Collections are going down at *. If anyone asks, it was like that."],
    fight: ["Renegotiating with *. Guns, please.", "* is in breach. Load the lawyers. I mean the other ones."],
    won: ["Paid in full. Close the file. Burn the file."],
    yard: ["New fitting's in. It fell off the back of somebody else's ship."],
    idle: ["Who signed the birthday card with their real name?", "The bookcase is stuck open again. Look busy.", "The intern has asked for wages. Has anybody told the intern?", "Accounts says we made a profit. Accounts has been told to check it again.", "If the inspector calls, this is a bakery.", "Somebody has been listening to this channel. If it's you: we have a rewards scheme."],
  },
  settlers: {
    going: ["We're for *, everyone. Tie the goat down.", "Turning her towards *. Tell the bakery, she'll lean.", "Off to look at *. If it's nice, somebody say so in the book."],
    home: ["Low on plasma. Candlewick, and mind what you spend."],
    party: ["Boat's going down to *. Coats! It's always colder than it looks.", "Flag party for *. Take a loaf, in case there's neighbours."],
    fight: ["Everyone below, it's *. Marshal, if you would.", "* won't leave us be. Oh, I do hate this. Load the gun."],
    won: ["It's over. Go and see if anyone over there needs a doctor."],
    yard: ["The yard's done a lovely job. We've sent them a cake."],
    idle: ["Has anyone seen the goat?", "Whoever's singing on this channel, it's a nice song. It's still this channel.", "The Hendry girl has lost a tooth. Everybody look impressed.", "The bread's late. The baker's in love.", "Forty years, and somebody's still humming that tune.", "If you took the ladder from the orchard, the orchard would like it back."],
  },
};
function mutter(R: Rival, what: Matter, where = "") {
  const who = pick(what === "fight" || what === "won" ? ["captain", "gunner"] as const : what === "party" ? ["mate", "marine"] as const : what === "yard" ? ["chief"] as const : what === "idle" ? ["hand", "engineer", "quartermaster", "surgeon", "surveyor", "mate"] as const : ["helm", "captain"] as const);
  const line = pick(TALK[R.f][what]);
  chatter(R.st, FACTIONS[R.f].titles[who], where ? line.replace("*", where).replace(/^./, (c) => c.toUpperCase()) : line, TONGUE[R.f]);
}
/** world.time a faction last had somebody playing for it */
const played = new Map<FactionId, number>();
const guards = () => [...world.instancesOf(FrontierHand)].filter((L) => !L.destroyed);

export const isRival = (f: FactionId) => rivals.has(f);
export const clearRivals = () => {
  rivals.clear();
  played.clear();
};
const minutes = () => settings.game.frontierMinutes - (secondsLeft() ?? 0) / 60;
/** Somebody is in the round to be a rival to */
const anyone = () => FACTION_IDS.some((f) => membersOf(f).length);

/** One ship speaks to another */
function say(R: Rival, to: ShipState, lines: string[]) {
  const text = pick(lines);
  note(to, `${R.st.spec.name}: ${text}`);
  tellShip(to, `<b>Hail from ${e(R.st.spec.name)}:</b> "${e(text)}"`, "sound/vm/space/hail_in.ogg");
}
/** A player's ship has hailed one of these (consoles.ts) */
export function hailed(to: ShipState, from: ShipState) {
  const R = rivals.get(to.faction);
  if (!R || R.st !== to) return;
  from.S.shuttle.engines()[0]?.addTimer(() => {
    if (rivals.get(to.faction) === R) say(R, from, VOICES[R.f].reply);
  }, rand(25, 50));
}

/** Where to next: a world with free markers for choice, near and not crowded with its own flags */
function choose(R: Rival): Sector | null {
  const all = allMarkers();
  const mine = all.filter((M) => M.holder === R.f).length;
  let best: Sector | null = null;
  let score = -Infinity;
  for (const s of sectors.values()) {
    if (s.kind !== "planet" || s.id === R.at) continue;
    const here = markersOn(s);
    if (!here.length) continue;
    const free = here.filter((M) => !M.holder).length;
    const theirs = here.filter((M) => M.holder && M.holder !== R.f && !allied(M.holder, R.f)).length;
    // Once it has enough it goes looking at things, and at other people's
    const n = (mine < ENOUGH ? free * 2 + theirs : theirs) + (isSurveyed(R.f, s) ? 0 : 3) - distance(R.st.S, s) * 0.35 + Math.random() * 4;
    if (n > score) [best, score] = [s, n];
  }
  return best;
}
/** Which marker the party goes for here. Null when the ship has done enough, or there is nothing it wants */
function quarry(R: Rival, s: Sector): SurveyMarker | null {
  const here = markersOn(s).filter((M) => M.holder !== R.f && !allied(M.holder, R.f) && !raids.some((x) => x.M === M));
  const free = here.filter((M) => !M.holder);
  const mine = allMarkers().filter((M) => M.holder === R.f).length;
  if (free.length && mine < ENOUGH) return pick(free);
  // Somebody else's, now and then, and of a crew that is about to be told so; the leader's for choice
  // They go for each other's too, though not as often as for a crew that will come and argue
  const held = here.filter((M) => M.holder && (membersOf(M.holder).length || prob(40)));
  if (held.length && mine < ENOUGH + 1 && minutes() > 20 && prob(20 + VOICES[R.f].temper)) return held.sort((a, b) => standings[b.holder!].influence - standings[a.holder!].influence)[0];
  return null;
}

/** Off to somewhere, if she has the plasma for it */
function go(R: Rival, id: string): boolean {
  if (R.st.alert && !R.foe) redAlert(R.st, false);
  if (!setAutopilot(R.st.S, id)) return false;
  R.doing = "going";
  R.at = id;
  if (id === "candlewick") mutter(R, "home");
  else mutter(R, "going", sectors.get(id)?.name ?? "somewhere else");
  return true;
}
const over = (R: Rival) => {
  const s = R.at ? sectors.get(R.at) : null;
  return s && !R.st.S.autopilot && inSpace(R.st.S) && distance(R.st.S, s) < 0.5 ? s : null;
};
const fuel = (st: ShipState) => (({ fuel: n, capacity }) => (capacity ? n / capacity : 0))(fuelOf(st.S.shuttle));

/** What a crew sees to between times: wrecked machines, the frame, shells in the breeches */
function keep(R: Rival, seconds: number) {
  const { st } = R;
  const quiet = world.time - R.hitAt > 600;
  if (quiet && st.hull < st.spec.integrity) st.hull = Math.min(st.spec.integrity, st.hull + 0.12 * seconds);
  if (quiet && prob(6)) {
    const m = [...machinesOf(st, Reactor), ...machinesOf(st, ShieldGenerator), ...machinesOf(st, SensorArray), ...gunsOf(st)].find((x) => x.stat & BROKEN);
    if (m) {
      m.stat &= ~BROKEN;
      m.objIntegrity = Math.max(m.objIntegrity, m.maxIntegrity * 0.6);
      m.updateIcon();
    }
  }
  for (const G of gunsOf(st)) {
    if (!G.spec.holds || G.loaded.length >= G.spec.holds || G.wrecked) continue;
    const ready = R.loading.get(G);
    if (ready === undefined) R.loading.set(G, world.time + rand(120, 200));
    else if (world.time >= ready) {
      R.loading.delete(G);
      G.loaded.push(pick(G.spec.takes));
    }
  }
}

// ---- fighting ----
/** Whether there is anything left to fight about */
function fightable(R: Rival, C: Contact | null): boolean {
  if (!C || underTruce(C) || underTruce(R.st.S) || allied(C.faction, R.f)) return false;
  if (C.ship && (!inSpace(C.ship.S) || C.ship.crippled)) return false;
  return distance(R.st.S, C) < 6;
}
function fight(R: Rival) {
  const { st } = R;
  const C = contactById(R.foe);
  if (!C || !fightable(R, C)) {
    if (C?.ship?.crippled) {
      say(R, C.ship, VOICES[R.f].won);
      mutter(R, "won");
    }
    return standDown(R);
  }
  // A Snuffer that won't be caught isn't worth a tank of plasma, nor a crew that only runs
  if (world.time - R.since > (C.drifter ? 1200 : 3600)) return standDown(R);
  if (st.crippled || st.hull < st.spec.integrity * 0.35) {
    // Home to the lamp, where nobody may shoot
    note(st, "Breaking off.");
    R.foe = null;
    st.target = null;
    R.calm = world.time + 6000;
    if (go(R, "candlewick")) R.next = 0;
    return;
  }
  if (!st.shieldsUp && maxShields(st) > 0) raiseShields(st, true);
  if (!st.alert) redAlert(st, true);
  st.target = C.id;
  if (distance(st.S, C) > 1.3 && st.S.autopilot?.sector !== `#${C.id}`) setAutopilot(st.S, `#${C.id}`);
  if (world.time < R.fireAt) return;
  const G = gunsOf(st).find((g) => !g.refusal(st) && distance(st.S, C) <= g.spec.range);
  if (G && !fireGun(st, G, null)) R.fireAt = world.time + CADENCE * 10 + rand(-15, 25);
}
function standDown(R: Rival) {
  R.foe = R.st.target = null;
  R.calm = world.time + 6000;
  R.doing = "waiting";
  R.at = null;
  R.next = world.time + 300;
  raiseShields(R.st, false);
  redAlert(R.st, false);
}
/** Somebody has put a hole in her */
function struck(R: Rival) {
  const { st } = R;
  const by = st.lastHitBy;
  st.lastHitBy = null;
  R.hitAt = world.time;
  if (R.foe && contactById(R.foe)) return;
  const near = contactsFor(st).filter((C) => (by ? C.faction === by && !!C.ship : C.drifter?.kind === "raider")).sort((a, b) => distance(st.S, a) - distance(st.S, b))[0];
  if (!near) return;
  R.foe = near.id;
  R.since = world.time;
  R.fireAt = world.time + 40;
  mutter(R, "fight", near.name);
  if (near.ship) say(R, near.ship, VOICES[R.f].hurt);
}
/** Who is about: a word for a ship that comes near, and now and then a challenge */
function lookout(R: Rival) {
  const { st } = R;
  for (const C of contactsFor(st)) {
    const d = distance(st.S, C);
    if (C.drifter?.kind === "raider" && d < 1.8 && world.time >= R.calm && !underTruce(st.S)) {
      R.foe = C.id;
      R.since = world.time;
      R.fireAt = world.time + 60;
      return;
    }
    const T = C.ship;
    if (!T || T.faction === R.f || !inSpace(T.S) || d > 2 || !membersOf(T.faction).length || world.time < (R.met.get(C.id) ?? 0)) continue;
    R.met.set(C.id, world.time + 6000);
    const V = VOICES[R.f];
    // Not with a friend, not under the lamp, not before anyone has found their guns, and not with a ship already down
    const angry = !allied(T.faction, R.f) && !underTruce(T.S) && !T.crippled && minutes() > 25 && world.time >= R.calm && st.hull > st.spec.integrity * 0.7 && T.S.shuttle.mobsOnBoard().some((M) => M.client) && prob(V.temper);
    if (!angry) {
      say(R, T, V.meet);
      continue;
    }
    say(R, T, V.threat);
    info(`the Reach: ${st.spec.name} means to fight ${T.spec.name}`);
    mutter(R, "fight", T.spec.name);
    R.foe = C.id;
    R.since = world.time;
    R.fireAt = world.time + 600;
    return;
  }
}

/** Her people, when somebody comes aboard who shouldn't */
boardingHooks.boarded = (st, at) => {
  const R = rivals.get(st.faction);
  if (R && R.st === st) muster(R, at);
};
function muster(R: Rival, at: Turf | null) {
  if (world.time < R.mustered) return;
  R.mustered = world.time + 9000;
  const clear = R.st.S.shuttle.turfs().filter((T) => T.isType("/turf/open/floor") && !T.density && !T.isBlocked() && (!at || Math.max(Math.abs(T.x - at.x), Math.abs(T.y - at.y)) >= 6));
  if (!clear.length) return;
  for (const rank of ["gunner", "gunner", "hand", "hand", "officer"] as Rank[]) crewOf(R.f, rank, pick(clear));
}

/** Something new for her from Candlewick's yard, if there is money over: what it does for anyone, and later on what
 *  only her own faction can order. Whoever signs on with her finds it fitted */
function improve(R: Rival) {
  const { st } = R;
  if (st.refits.size >= berthsFor(st)) return;
  const F = pick(REFITS.filter((x) => !st.refits.has(x.id) && x.cost + 2500 <= standings[R.f].credits && (x.only ? x.only === R.f && minutes() > 60 : !x.finds)));
  if (!F || !spend(R.f, F.cost)) return;
  st.refits.add(F.id);
  F.change(st, 1);
  note(st, `The yard has fitted her: ${F.name.toLowerCase()}, ${F.does}.`);
  info(`the Reach: ${st.spec.name} has the yard's ${F.id}`);
  mutter(R, "yard");
}

// ---- a turn ----
function turn(R: Rival, seconds: number) {
  const { st } = R;
  keep(R, seconds);
  if (world.time >= R.talkAt) {
    if (R.talkAt) mutter(R, "idle");
    R.talkAt = world.time + rand(700, 1600);
  }
  if (st.lastHitBy || (st.shieldsRest > world.time && world.time - R.hitAt > 100)) struck(R);
  // Anyone aboard who isn't hers, however they got there
  if (st.S.shuttle.mobsOnBoard().some((M) => M.client && M instanceof Living && !M.stat && !!factionOfMob(M) && factionOfMob(M) !== R.f && !allied(factionOfMob(M), R.f))) muster(R, null);
  if (R.foe) return fight(R);
  lookout(R);
  if (R.foe || world.time < R.next) return;
  if (R.doing === "going") {
    const s = over(R);
    if (s) {
      if (s.id === "candlewick") {
        R.doing = "fuelling";
        R.next = world.time + 600;
        return;
      }
      chart(R.f, s);
      R.doing = "over";
      R.landed = false;
      R.next = world.time + rand(...LOOK) * 10;
    } else if (!st.S.autopilot) R.doing = "waiting";
    return;
  }
  if (R.doing === "fuelling") {
    // The harbour's lighter comes alongside, and is paid
    spend(R.f, 300);
    for (const H of heatersOf(st.S.shuttle)) addFuel(bankOf(H), bankCapacity(bankOf(H)));
    // And its yard has a look at the frame, and fits something new when the purse runs to it
    st.hull = Math.max(st.hull, st.spec.integrity * 0.6);
    improve(R);
    R.doing = "waiting";
  }
  if (R.doing === "over") {
    const s = over(R);
    if (s && !R.landed) {
      R.landed = true;
      R.next = world.time + rand(...LINGER) * 10;
      if (!isSurveyed(R.f, s)) note(st, surveySector(R.f, s));
      const M = quarry(R, s);
      if (M && startRaid(M, M.holder ? 3 : 2, R.f)) {
        mutter(R, "party", M.place);
        for (const P of podsOf(st).slice(0, 1)) P.playSound("sound/vm/space/pod_launch.ogg", 90, false, 14);
      }
      return;
    }
    R.doing = "waiting";
  }
  // Under a third of a tank she goes back to the lamp
  if (fuel(st) < 0.33 && R.at !== "candlewick" && go(R, "candlewick")) return;
  // Dry, and a long way from home: a tender finds her in the end, a little at a time
  if (fuel(st) < 0.12) for (const H of heatersOf(st.S.shuttle)) addFuel(bankOf(H), bankCapacity(bankOf(H)) * 0.08);
  const s = choose(R);
  if (!s || !go(R, s.id)) R.next = world.time + 600;
}

/** Hands her over to whoever has signed on */
function handOver(R: Rival) {
  rivals.delete(R.f);
  const { st } = R;
  st.S.autopilot = null;
  st.target = null;
  const s = R.at ? sectors.get(R.at) : null;
  tellFaction(R.f, `The watch hands over. ${e(st.spec.name)} was ${R.foe ? "in a fight" : s ? `on her way to ${e(s.name)}, or there already` : "between errands"}, and is yours now.`);
  info(`the Reach: ${st.spec.name} is handed over to her players`);
}

/** Every two seconds */
export function tickRivals(seconds = 2) {
  if (!settings.game.frontierRivals || secondsLeft() === null) return;
  for (const f of FACTION_IDS) if (membersOf(f).length) {
    played.set(f, world.time);
    const R = rivals.get(f);
    if (R) handOver(R);
  }
  if (!anyone()) return;
  if (minutes() >= FIRST) for (const f of FACTION_IDS) {
    // Players who drop out have five minutes to come back to their ship
    if (rivals.has(f) || world.time - (played.get(f) ?? -Infinity) < 3000) continue;
    const st = shipsOfFaction(f).find((x) => x.spec.flagship);
    if (!st) continue;
    rivals.set(f, { f, st, doing: "waiting", at: null, next: world.time + rand(0, 900), landed: false, foe: null, since: 0, fireAt: 0, hitAt: -Infinity, loading: new Map(), met: new Map(), calm: 0, mustered: 0, talkAt: 0 });
    info(`the Reach: nobody is playing ${f}, and ${st.spec.name} sets out by herself`);
  }
  for (const R of rivals.values()) turn(R, seconds);
  // A guard whose flag has gone has nothing to stay for
  for (const L of guards()) if (L.post && !L.stat && L.post.holder !== L.side) {
    L.post = null;
    L.addTimer(() => leave(L), 600);
  }
}

/** An offer of an accord, thought about for a few seconds. The leader is offered nothing, and nobody shakes with whoever
 *  they are fighting */
accordHooks.there = isRival;
accordHooks.asked = (from, to) => {
  const R = rivals.get(to);
  if (!R) return false;
  R.st.S.shuttle.engines()[0]?.addTimer(() => {
    if (rivals.get(to) !== R || !offered(from, to) || partnerOf(to) || partnerOf(from)) return;
    const V = VOICES[to];
    const ahead = standings[from].influence > 150 && FACTION_IDS.every((x) => standings[x].influence <= standings[from].influence);
    const enemy = R.foe && contactById(R.foe)?.faction === from;
    const yes = !ahead && !enemy && prob(V.trust);
    tellFaction(from, `<b style='color:${FACTIONS[to].color}'>${e(R.st.spec.name)}:</b> "${e(pick(yes ? V.yes : V.no))}"${ahead ? " <i>Nobody wants to shake hands with whoever is winning.</i>" : ""}`, "sound/vm/space/hail_in.ogg");
    if (yes) seal(from, to);
  }, rand(80, 200));
  return true;
};
export const rivalOf = (f: FactionId) => rivals.get(f) ?? null;
