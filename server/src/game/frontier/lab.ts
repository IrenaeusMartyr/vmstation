// Science (a departure, docs/2026-12-21-frontier.md): what a crew's scientists do with a world once they are standing on it,
// and what a ship knows afterwards that she didn't know before.
//
// Ashore: a sample case, pointed at things. Rock, ore, water, soil, plants, beasts and the air all go into it, one of
// each kind from each world, and logging a discovery with a field scanner brings away a piece of that too. Aboard: the
// assay bench. A sample is made of a few things in a certain order, and the bench only answers questions: set a row of
// reagents, run it, and it says how many are right and how many are right but in the wrong place. The sooner it is worked
// out, the more is learned. Everything from one world has one reagent in one place alike, so a scientist who keeps notes
// gets quicker at a world as the day goes on.
//
// What is learned is data, the faction's; and data is spent on projects, one at a time, written up at the bench. Each
// project changes something for that crew for the rest of the round, and the first crew to file one gets the name.
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType, initial } from "../../engine/typetree";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { settings } from "../../config";
import { Living } from "../mobs/living";
import { HostileAnimal, SimpleAnimal, AIStatus } from "../mobs/simple";
import { sectorOfLevel, sectors, type Sector } from "../overmap/overmap";
import { Mineral } from "../turfs/turfs";
import { openUI, type UIHost } from "../ui";
import { pick, rand } from "../util";
import { teachBuilders } from "./tongues";
import { allied } from "./accords";
import { chart } from "./charts";
import { discoveriesOn, discoveryHooks, type Discovery } from "./discoveries";
import { FACTIONS, FACTION_IDS, factionOfMob, membersOf, type FactionId } from "./factions";
import { addCredits, addInfluence, spend, tally, tellFaction } from "./influence";
import { clearKnown, known, knows, type ProjectId } from "./knowledge";
import { markerHooks } from "./markers";
import { isFrontier } from "./mode";
import { ASSAY_BENCH, SAMPLE, SAMPLE_CASE, SHIP_STORES } from "./parts";
import { frontierHooks, secondsLeft } from "./round";
import { ShipMachine, stateAboard, states } from "./systems";
import { resetWebs, webHooks } from "./webs";

// ---- samples ----
export type SampleKind = "life" | "mineral" | "relic" | "air";
const KINDS: Record<SampleKind, { name: string; places: number; reagents: number; tries: number }> = {
  air: { name: "air", places: 3, reagents: 5, tries: 7 },
  mineral: { name: "mineral", places: 4, reagents: 5, tries: 8 },
  life: { name: "living", places: 4, reagents: 6, tries: 8 },
  relic: { name: "relic", places: 5, reagents: 6, tries: 9 },
};
/** What the bench has to ask with */
export const REAGENTS = ["acid", "salt", "heat", "light", "cold", "tone"] as const;

export class FrontierSample extends Item {
  override type = SAMPLE;
  kind: SampleKind = "mineral";
  /** What it is a sample of, and the world it came off */
  subject = "";
  label = "";
  from = "";
  worth = 5;
  setUp(kind: SampleKind, s: Sector, subject: string, label: string, worth: number): this {
    Object.assign(this, { kind, subject, label, from: s.id, worth });
    this.name = `sample (${label}, ${s.name})`;
    this.iconState = `sample_${kind}`;
    this.updateIcon();
    return this;
  }
  override examine(user: Mob): string[] {
    return [...super.examine(user), `The label says <b>${e(this.label)}</b>, ${e(sectors.get(this.from)?.name ?? "somewhere")}. An assay bench would know what to do with it.`];
  }
}
registerType(SAMPLE, FrontierSample);

/** What each faction has a jar of already, or had */
const jarred: Record<FactionId, Set<string>> = Object.fromEntries(FACTION_IDS.map((f) => [f, new Set<string>()])) as never;
/** And what anybody at all has assayed, by subject and world: the first to it learns more */
const assayedFirst = new Map<string, FactionId>();
const keyOf = (s: string, subject: string) => `${s}:${subject}`;

interface Found { kind: SampleKind; subject: string; label: string; worth: number }
const nameOf = (A: Atom) => String(initial(A.type, "name") ?? A.name).replace(/^(a|an|the) /i, "");
/** What pointing a sample case at something would put in it, or why nothing */
export function sampleable(A: Atom): Found | string {
  if (A instanceof SimpleAnimal && !A.client) {
    const wild = A instanceof HostileAnimal;
    if (wild && A.stat !== Stat.Dead && A.aiStatus !== AIStatus.Off) return "It would rather you didn't. It wants to be dead, or very calm.";
    return { kind: "life", subject: A.type, label: nameOf(A), worth: wild ? 10 : 7 };
  }
  if (A instanceof Living) return "That is somebody. Ask a surgeon.";
  if (A instanceof Mineral) {
    const ore = A.mineralType;
    return ore ? { kind: "mineral", subject: ore, label: nameOf({ type: ore, name: "ore" } as Atom), worth: 7 } : { kind: "mineral", subject: "rock", label: "country rock", worth: 4 };
  }
  if (A.isType("/obj/item/stack/ore")) return { kind: "mineral", subject: A.type, label: nameOf(A), worth: 7 };
  if (A.isType("/obj/item/reagent_containers/food/snacks/grown") || A.isType("/obj/structure/flora")) {
    // One pine is much like another: what it is called is what it is
    return { kind: "life", subject: `flora:${nameOf(A)}`, label: nameOf(A), worth: 5 };
  }
  if (A.isTurf()) {
    if (A.isType("/turf/open/lava")) return { kind: "mineral", subject: "melt", label: "melt", worth: 7 };
    if (A.isType("/turf/open/water")) return { kind: "mineral", subject: "water", label: "standing water", worth: 5 };
    // What a world is walked on, but not what somebody has laid
    if (A.isType("/turf/open") && !A.isType("/turf/open/floor/plasteel") && !A.isType("/turf/open/floor/carpet") && !A.isType("/turf/open/floor/wood") && !A.isType("/turf/open/space")) return { kind: "mineral", subject: "ground", label: "ground", worth: 4 };
  }
  return "There is nothing in that a bench would want to know about.";
}
/** Everything a crew has had out of a world, by kind */
export const jarsFrom = (f: FactionId, s: Sector) => [...jarred[f]].filter((k) => k.startsWith(`${s.id}:`)).length;

export const CASE_ROOM = 12;
export class SampleCase extends Item {
  override type = SAMPLE_CASE;
  private busy = false;
  get samples(): FrontierSample[] {
    return this.contents.filter((A): A is FrontierSample => A instanceof FrontierSample);
  }
  override examine(user: Mob): string[] {
    const s = this.samples;
    return [...super.examine(user), s.length ? `In it: ${s.map((x) => e(`${x.label} (${sectors.get(x.from)?.name ?? "?"})`)).join(", ")}.` : "It is empty.", `It holds ${CASE_ROOM}. Used on an assay bench, it empties into the drawer.`];
  }
  /** Used in the hand: the air, once from each world, and then a word on what is still to be had here */
  override attackSelf(user: Mob): void {
    void this.open(user);
  }
  private async open(user: Mob) {
    const T = user.getTurf();
    const s = T && sectorOfLevel(T.z);
    const f = factionOfMob(user);
    if (!T || !s || !f || (s.kind !== "planet" && s.kind !== "derelict") || stateAboard(user)) return user.toChat(this.examine(user).slice(-2).join("<br>"));
    if (!jarred[f].has(keyOf(s.id, "air"))) return void (await this.take(user, T, { kind: "air", subject: "air", label: "air", worth: 5 }));
    const left = discoveriesOn(s.levels).filter((D: Discovery) => !D.loggedBy.includes(f)).length;
    user.toChat(`<span class='notice'><b>${e(s.name)}</b>: ${jarsFrom(f, s)} kinds of thing jarred so far. ${left ? `${left} discover${left === 1 ? "y" : "ies"} still unlogged, and a piece of each is worth having.` : "Every discovery is logged."} Rock, ore, water, ground, plants and beasts all count, once each.</span>`);
  }
  override preAttack(target: Atom, user: Mob): boolean {
    // In a bag, in a hand, on a bench or on a table: the case is being put somewhere
    if (target instanceof Item && !target.isType("/obj/item/stack/ore") && !target.isType("/obj/item/reagent_containers/food/snacks/grown")) return false;
    const found = sampleable(target);
    if (typeof found === "string" && !(target instanceof Living)) return false;
    void this.take(user, target, found);
    return true;
  }
  private async take(user: Mob, target: Atom, found: Found | string): Promise<void> {
    if (this.busy) return;
    if (typeof found === "string") return user.toChat(`<span class='notice'>${found}</span>`);
    const T = target.getTurf();
    const s = T && sectorOfLevel(T.z);
    const f = factionOfMob(user);
    if (!T || !s || !f || (s.kind !== "planet" && s.kind !== "derelict") || stateAboard(target)) return user.toChat("<span class='notice'>It wants to come from where it belongs: a world, not a ship.</span>");
    if (jarred[f].has(keyOf(s.id, found.subject))) return user.toChat(`<span class='notice'>We have ${e(found.label)} from ${e(s.name)} already. One is enough.</span>`);
    if (this.samples.length >= CASE_ROOM) return user.toChat("<span class='warning'>Every jar in the case is full.</span>");
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} kneels and fills a jar.</span>`, `<span class='notice'>You fill a jar: ${e(found.label)}...</span>`);
    this.playSound("sound/effects/pop.ogg", 30, true);
    const ok = await user.doAfter(20, target.isTurf() ? (target as Turf) : target);
    this.busy = false;
    if (!ok || jarred[f].has(keyOf(s.id, found.subject))) return;
    jarred[f].add(keyOf(s.id, found.subject));
    world.spawn<FrontierSample>(SAMPLE, this).setUp(found.kind, s, found.subject, found.label, found.worth);
    user.toChat(`<span class='notice'>That is ${e(found.label)}, ${e(s.name)}. ${CASE_ROOM - this.samples.length} jars left.</span>`);
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item instanceof FrontierSample) {
      if (this.samples.length >= CASE_ROOM) return user.toChat("<span class='warning'>Every jar in the case is full.</span>"), true;
      item.forceMove(this);
      return true;
    }
    return super.attackBy(item, user, params);
  }
}
registerType(SAMPLE_CASE, SampleCase);

/** A piece of a discovery, or of a beast pointed at, for whoever logged it: into the case they carry, or their hand */
discoveryHooks.piece = (f, user, s, title, worth, kind) => {
  if (!s || (s.kind !== "planet" && s.kind !== "derelict") || jarred[f].has(keyOf(s.id, `find:${title}`))) return;
  jarred[f].add(keyOf(s.id, `find:${title}`));
  const x = world.spawn<FrontierSample>(SAMPLE, user.getTurf()!).setUp(kind, s, `find:${title}`, title, worth);
  const bag = carried(user).find((A): A is SampleCase => A instanceof SampleCase && A.samples.length < CASE_ROOM);
  if (bag) x.forceMove(bag);
  else user.putInHands(x);
  user.toChat(`<span class='notice'>You bring away a piece of it${bag ? ", in the case" : ""}. The assay bench will want to see it.</span>`);
};
function carried(user: Mob): Atom[] {
  const out: Atom[] = [];
  const walk = (A: Atom, deep: number) => {
    for (const x of A.contents) {
      out.push(x);
      if (deep) walk(x, deep - 1);
    }
  };
  walk(user, 2);
  return out;
}

// ---- what is known ----
interface Science {
  data: number;
  /** Assays finished, by kind and by world */
  done: Record<SampleKind, number>;
  worlds: Map<string, number>;
  project: { id: ProjectId; left: number; by: string } | null;
}
const fresh = (): Science => ({ data: 0, done: { life: 0, mineral: 0, relic: 0, air: 0 }, worlds: new Map(), project: null });
export const science: Record<FactionId, Science> = Object.fromEntries(FACTION_IDS.map((f) => [f, fresh()])) as never;
/** Who filed each project first */
export const filed = new Map<ProjectId, FactionId>();
/** What each world does to everything on it: one reagent, in one place */
const signatures = new Map<string, { place: number; reagent: number }>();
const signature = (id: string) => {
  let S = signatures.get(id);
  if (!S) signatures.set(id, (S = { place: rand(0, 2), reagent: rand(0, 4) }));
  return S;
};
/** Assays from a world before the bench's own notes say what they have in common */
const NOTICED = 4;

export interface Project {
  id: ProjectId;
  name: string;
  desc: string;
  does: string;
  cost: number;
  /** Assays of each kind to have done first */
  wants: Partial<Record<SampleKind, number>>;
  only?: FactionId;
  done?: (f: FactionId) => void;
}
const HORN = "/obj/item/stilling_horn";
const MOSS = "/obj/item/stack/medical/wound_moss";
export const PROJECTS: Project[] = [
  { id: "tongs", name: "Longer tongs", does: "Field scanners log from five paces, and say how many are left to go", cost: 20, wants: { mineral: 1 }, desc: "A telescoping probe, a better aerial, and an end to climbing down after things." },
  { id: "chart", name: "Tables of the Reach", does: "Every world on the chart, and sensors see a fifth further", cost: 35, wants: { air: 2 }, desc: "Nine worlds' air, laid side by side, says where each of them was made. After that it is only arithmetic.", done: (f) => {
    for (const s of sectors.values()) if (s.kind === "planet" || s.kind === "derelict") chart(f, s);
  } },
  { id: "moss", name: "Wound moss", does: "A dressing that closes cuts and burns: six to begin with, and more at the bench", cost: 40, wants: { life: 3 }, desc: "It grows on nothing, eats nothing, and is very interested in blood." },
  { id: "rods", name: "Slow rods", does: "Fuel rods last half as long again", cost: 45, wants: { mineral: 3 }, desc: "The trick is a trace of something from the wrong planet. Do not write down how much. Remember it." },
  { id: "cooling", name: "Cold sums", does: "The reactor runs a quarter cooler", cost: 40, wants: { air: 2, mineral: 1 }, desc: "It turns out the coolant had been going round the wrong way. It turns out it always had." },
  { id: "hides", name: "Weather hides", does: "No world's weather hurts our people", cost: 50, wants: { air: 3, life: 2 }, desc: "Whatever lives out in it has skin for it. Now so do you, out of a tin." },
  { id: "horn", name: "The stilling horn", does: "A horn that calms every beast in earshot for half a minute: two of them, and more at the bench", cost: 55, wants: { life: 5 }, desc: "Every hungry thing on nine worlds has one note it is afraid of. It is the same note." },
  { id: "quiet", name: "Quiet drive", does: "We are seen from a quarter less far", cost: 60, wants: { mineral: 3, air: 2 }, desc: "Nobody hears a ship in vacuum. They hear her engines in the plasma, and that can be tuned." },
  { id: "points", name: "Heavy points", does: "Our shells and beams do a fifth more to a hull", cost: 65, wants: { mineral: 5 }, desc: "The same shell with a harder opinion." },
  { id: "screens", name: "Folded screens", does: "Shields come back half as fast again", cost: 65, wants: { relic: 2, mineral: 2 }, desc: "The Builders folded theirs like linen. Everybody else has been stuffing them in a drawer." },
  { id: "knitting", name: "Knitting plate", does: "A ship's frame slowly mends itself", cost: 80, wants: { mineral: 4, life: 4 }, desc: "It is plate, and it is coral, and it would rather not have a hole in it." },
  { id: "resonance", name: "Marker resonance", does: "Our markers earn a tenth more influence", cost: 85, wants: { relic: 3, mineral: 2 }, desc: "The posts ring if you know where to knock. They have been waiting for somebody to." },
  { id: "grammar", name: "The Builders' grammar", does: "The tenth door's question can be read from five signs, not six, and everybody of ours can follow some of the Builders' speech", cost: 90, wants: { relic: 5 }, desc: "It is a language with no word for 'mine'. That took a while to notice.", done: teachBuilders },
  { id: "journal", only: "nanotrasen", name: "The house journal", does: "Every project we file first pays half as much influence again, and any crew that files it after us pays 300 credits", cost: 60, wants: { air: 1, mineral: 2, life: 2, relic: 1 }, desc: "Peer reviewed, by us. Fast-tracked, by us. Patented, by the time you have finished reading this." },
  { id: "nine", only: "lizard", name: "Voices of the Nine", does: "Relics tell us twice as much, and each one assayed is worth 3 influence", cost: 60, wants: { relic: 2, life: 2 }, desc: "The old kings were buried with the names of the stars they came from. Somebody has only to read them out." },
  { id: "borrowing", only: "syndicate", name: "Informed borrowing", does: "When another crew files a project we learn a third of it, and their benches give theirs up in half the time", cost: 60, wants: { mineral: 3, air: 2 }, desc: "It isn't theft. It is reading, quickly, over somebody's shoulder, from a neighbouring ship." },
  { id: "almanac", only: "settlers", name: "The Almanac", does: "Our markers yield goods half as often again, and living things tell us half as much again", cost: 60, wants: { life: 4, air: 1 }, desc: "When to sow, when to stay in, what bites. Everybody's grandmother has put something in." },
];
export const projectById = (id: string) => PROJECTS.find((P) => P.id === id);
/** Data a second's writing-up is worth: a project of 60 takes two minutes */
const PACE = 0.5;

/** Why a project can't be started, or nothing */
export function wontStart(f: FactionId, P: Project): string | null {
  const S = science[f];
  if (known[f].has(P.id)) return "We have written that up.";
  if (S.project) return "One at a time: there is a paper on the bench already.";
  const short = (Object.keys(P.wants) as SampleKind[]).filter((k) => S.done[k] < P.wants[k]!).map((k) => `${P.wants[k]! - S.done[k]} more ${KINDS[k].name} assay${P.wants[k]! - S.done[k] === 1 ? "" : "s"}`);
  if (short.length) return `It wants ${short.join(" and ")} first.`;
  if (S.data < P.cost) return `It wants ${P.cost} data, and we have ${Math.floor(S.data)}.`;
  return null;
}
export function startProject(f: FactionId, id: string, by: string): string | null {
  const P = projectById(id);
  if (!P || (P.only && P.only !== f)) return "Nobody aboard has heard of that.";
  const no = wontStart(f, P);
  if (no) return no;
  science[f].data -= P.cost;
  science[f].project = { id: P.id, left: P.cost / PACE, by };
  tellFaction(f, `${e(by)} has started writing up <b>${e(P.name)}</b>.`);
  return null;
}
/** A paper finished, however it was come by */
export function file(f: FactionId, P: Project, by: string | null, how: "own" | "borrowed" = "own") {
  if (known[f].has(P.id)) return;
  known[f].add(P.id);
  const first = !filed.has(P.id);
  if (first) filed.set(P.id, f);
  log(LogCategory.Game, `frontier: ${f} filed ${P.id} (${how}${first ? ", first" : ""})`);
  if (how === "own") {
    const worth = Math.round((first ? 1 : 0.4) * (6 + P.cost / 4) * (first && knows(f, "journal") && P.id !== "journal" ? 1.5 : 1));
    addInfluence(f, worth, "surveys", `${by ? `${by} filed` : "Filed"} "${P.name}"${first ? ", before anybody" : ""}.`);
    if (first) for (const x of FACTION_IDS) if (x !== f && membersOf(x).length) tellFaction(x, `${e(FACTIONS[f].name)} ${FACTIONS[f].name.endsWith("Colonies") ? "have" : "has"} filed a paper: <b>${e(P.name)}</b>.`);
    const owner = filed.get(P.id)!;
    if (!first && owner !== f && knows(owner, "journal") && spend(f, 300)) {
      addCredits(owner, 300);
      tellFaction(f, `A letter from ${e(FACTIONS[owner].theName)}'s journal: "${e(P.name)}" is theirs, and that is 300 credits.`);
      tellFaction(owner, `${e(FACTIONS[f].name)} filed "${e(P.name)}" after us. The journal has sent them a bill: 300 credits.`);
    }
    for (const x of FACTION_IDS) {
      if (x === f || !knows(x, "borrowing") || known[x].has(P.id) || P.only) continue;
      science[x].data += P.cost / 3;
      tellFaction(x, `Somebody left a copy of ${e(FACTIONS[f].name)}'s new paper lying about: ${Math.round(P.cost / 3)} data.`);
    }
  }
  tellFaction(f, `<b>${e(P.name)}</b>: ${e(P.does)}.`, "sound/vm/space/paper_filed.ogg");
  P.done?.(f);
  if (P.id === "moss" || P.id === "horn") for (const B of benchesOf(f).slice(0, 1)) for (let i = 0; i < (P.id === "moss" ? 1 : 2); i++) world.spawn<Item>(P.id === "moss" ? MOSS : HORN, B.getTurf());
}
/** Once a second */
export function tickLab(seconds = 2) {
  for (const f of FACTION_IDS) {
    const S = science[f];
    if (S.project) {
      // It is written at a bench, and a ship whose benches are all wrecked writes nothing
      const benches = benchesOf(f).filter((B) => !B.wrecked).length;
      S.project.left -= seconds * Math.min(1.5, benches * 0.5 + 0.5) * (benches ? 1 : 0);
      if (S.project.left <= 0) {
        const { id, by } = S.project;
        S.project = null;
        file(f, projectById(id)!, by);
      }
    }
    if (knows(f, "knitting")) for (const st of states.values()) if (st.faction === f && st.hull < st.spec.integrity && !st.alert) st.hull = Math.min(st.spec.integrity, st.hull + seconds / 6);
  }
  tickRivalScience(seconds);
}
/** A crew nobody is playing has scientists as well, though not good ones: a paper every dozen minutes from the fifteenth */
let rivalIn = 0;
function tickRivalScience(seconds: number) {
  if (!settings.game.frontierRivals || !tally.open || settings.game.frontierMinutes * 60 - (secondsLeft() ?? Infinity) < 900) return;
  rivalIn -= seconds;
  if (rivalIn > 0) return;
  rivalIn = rand(200, 320);
  const f = pick(FACTION_IDS.filter((x) => !membersOf(x).some((M) => M.client)));
  if (!f) return;
  const left = PROJECTS.filter((P) => !known[f].has(P.id) && (!P.only || P.only === f)).sort((a, b) => a.cost - b.cost);
  if (left.length) file(f, pick(left.slice(0, 3)), null);
}

export function clearScience() {
  clearKnown();
  resetWebs();
  filed.clear();
  assayedFirst.clear();
  signatures.clear();
  rivalIn = 0;
  for (const f of FACTION_IDS) {
    science[f] = fresh();
    jarred[f].clear();
  }
}

// ---- the bench ----
interface Assay {
  sample: FrontierSample;
  answer: number[];
  rows: { set: number[]; right: number; near: number }[];
}
/** How many are in the right place, and how many are in it but somewhere else */
export function judge(answer: number[], set: number[]): { right: number; near: number } {
  const right = answer.filter((a, i) => a === set[i]).length;
  const common = REAGENTS.reduce((n, _r, k) => n + Math.min(answer.filter((a) => a === k).length, set.filter((a) => a === k).length), 0);
  return { right, near: common - right };
}
const DRAWER = 16;
const benchesOf = (f: FactionId) => [...world.instancesOf(AssayBench)].filter((B) => !B.destroyed && stateAboard(B)?.faction === f);
/** How long the bench takes over a row, and over a whole sample left to itself */
const ROW_TIME = 20;
const ALONE = 450;

export class AssayBench extends ShipMachine implements UIHost {
  override type = ASSAY_BENCH;
  uiKind = "assay_bench";
  uiSize: [number, number] = [760, 660];
  assay: Assay | null = null;
  /** world.time until which it is busy, and what it is busy with */
  busyUntil = 0;
  busyWith: "row" | "alone" | null = null;
  /** The last thing it found out, for whoever is looking */
  last: string | null = null;
  private copying = false;

  /** There is a sample case on top of every one to begin with */
  override initialize() {
    super.initialize();
    const T = this.getTurf();
    if (T && isFrontier() && !stateAboard(this)) Object.assign(world.spawn<Item>(SAMPLE_CASE, T), { pixelY: 12, pixelX: -5 }).updateIcon();
  }
  get drawer(): FrontierSample[] {
    return this.contents.filter((A): A is FrontierSample => A instanceof FrontierSample && A !== this.assay?.sample);
  }
  override updateIcon() {
    this.iconState = this.wrecked ? "assay_bench_broken" : "assay_bench";
    super.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return this.assay && !this.wrecked ? [{ icon: SHIP_STORES, state: `sample_${this.assay.sample.kind}`, px: 0, py: 14, layer: 0.05 }] : [];
  }
  override examine(user: Mob): string[] {
    const n = this.drawer.length;
    return [...super.examine(user), n ? `There ${n === 1 ? "is a sample" : `are ${n} samples`} in the drawer.` : "The drawer is empty. Samples come from the worlds, in a sample case."];
  }
  uiTitle() {
    return `${this.ship()?.spec.name ?? "Ship"}: ${this.name}`;
  }
  override attackHand(user: Mob): boolean {
    if (this.wrecked) return true;
    const st = this.ship();
    const f = factionOfMob(user);
    if (st && f && f !== st.faction && user instanceof Living) {
      void this.copy(f, st.faction, user);
      return true;
    }
    return openUI(user, this);
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item instanceof FrontierSample || item instanceof SampleCase) {
      const all = item instanceof SampleCase ? item.samples : [item];
      const n = Math.min(all.length, DRAWER - this.drawer.length);
      if (!all.length) return user.toChat("<span class='notice'>There is nothing in the case.</span>"), true;
      if (n <= 0) return user.toChat("<span class='warning'>The drawer is full.</span>"), true;
      for (const x of all.slice(0, n)) {
        (x.loc as Mob | null)?.isType?.("/mob") ? (user.dropItemToGround?.(x), x.forceMove(this)) : x.forceMove(this);
      }
      this.playSound("sound/machines/click.ogg", 40, true);
      user.toChat(`<span class='notice'>${n === 1 ? "One sample goes" : `${n} samples go`} into the drawer.</span>`);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  /** Somebody else's crew, reading over nobody's shoulder */
  private async copy(f: FactionId, theirs: FactionId, user: Living) {
    if (allied(f, theirs)) return user.toChat("<span class='warning'>We have an accord with her people. Ask them.</span>");
    if (this.copying) return;
    const worth = PROJECTS.filter((P) => known[theirs].has(P.id) && !known[f].has(P.id) && !P.only);
    if (!worth.length && science[theirs].data < 10) return user.toChat("<span class='notice'>There is nothing in their notes that we don't know.</span>");
    if (sectorOfLevel(this.z)?.id === "candlewick") return user.toChat("<span class='warning'>Not in Candlewick. The harbourmaster has read the papers too, and knows whose they are.</span>");
    this.copying = true;
    user.visibleMessage(`<span class='danger'>${e(user.name)} starts going through the papers on ${e(this.name)}!</span>`, "<span class='notice'>You start copying out their notes...</span>");
    tellFaction(theirs, `<b style='color:#ff6060'>Somebody is going through our papers, aboard ${e(this.ship()?.spec.name ?? "our ship")}!</b>`, "sound/vm/space/marker_lost.ogg");
    const ok = await user.doAfter(knows(f, "borrowing") ? 100 : 200, this);
    this.copying = false;
    if (!ok || this.destroyed) return;
    const P = pick(worth);
    if (P) return file(f, P, user.name, "borrowed");
    const got = Math.floor(science[theirs].data / 2);
    science[theirs].data -= got;
    science[f].data += got;
    webHooks.learnt(f, got);
    user.toChat(`<span class='notice'>You come away with ${got} data.</span>`);
  }

  /** The answer to a sample: made up of what is in it, with its world's own mark on it */
  begin(x: FrontierSample) {
    const K = KINDS[x.kind];
    const S = signature(x.from);
    const answer = Array.from({ length: K.places }, () => rand(0, K.reagents - 1));
    answer[S.place] = S.reagent;
    this.assay = { sample: x, answer, rows: [] };
    this.last = null;
    this.updateIcon();
  }
  run(set: number[]): string | null {
    const A = this.assay;
    if (!A) return "There is nothing under the lens.";
    const K = KINDS[A.sample.kind];
    if (set.length !== K.places || set.some((n) => !Number.isInteger(n) || n < 0 || n >= K.reagents)) return "Every place in the row wants something in it.";
    if (this.busyUntil > world.time) return "It is still thinking.";
    this.busyUntil = world.time + ROW_TIME;
    this.busyWith = "row";
    this.playSound("sound/vm/space/assay_run.ogg", 40);
    this.addTimer(() => {
      this.busyWith = null;
      if (this.assay !== A || this.wrecked) return;
      const J = judge(A.answer, set);
      A.rows.push({ set, ...J });
      if (J.right === K.places) this.finish(1 + 0.12 * (K.tries - A.rows.length));
      else if (A.rows.length >= K.tries) this.finish(0.3);
      else this.playSound("sound/machines/terminal_processing.ogg", 25);
    }, ROW_TIME);
    return null;
  }
  /** Left to itself it gets there, slowly, and doesn't understand it */
  leave(): string | null {
    const A = this.assay;
    if (!A) return "There is nothing under the lens.";
    if (this.busyUntil > world.time) return "It is still thinking.";
    this.busyUntil = world.time + ALONE;
    this.busyWith = "alone";
    this.addTimer(() => {
      this.busyWith = null;
      if (this.assay === A && !this.wrecked) this.finish(0.5);
    }, ALONE);
    return null;
  }
  private finish(grade: number) {
    const A = this.assay!;
    const f = this.ship()?.faction;
    this.assay = null;
    this.busyUntil = 0;
    const x = A.sample;
    if (f) {
      const S = science[f];
      const key = keyOf(x.from, x.subject);
      const first = !assayedFirst.has(key);
      if (first) assayedFirst.set(key, f);
      const flair = x.kind === "relic" && knows(f, "nine") ? 2 : x.kind === "life" && knows(f, "almanac") ? 1.5 : 1;
      const got = Math.max(1, Math.round(x.worth * grade * (first ? 1.25 : 1) * flair));
      S.data += got;
      webHooks.learnt(f, got);
      S.done[x.kind]++;
      const n = (S.worlds.get(x.from) ?? 0) + 1;
      S.worlds.set(x.from, n);
      const words = grade < 0.4 ? "The sample is used up, and all it left is a smell" : grade <= 0.5 ? "The bench worked it out by itself" : grade > 1.5 ? "Worked out almost at once" : grade > 1.2 ? "Neatly done" : "Worked out";
      this.last = `${words}: ${x.label}, ${sectors.get(x.from)?.name ?? "somewhere"}. ${got} data${first ? ", and nobody has done it before us" : ""}.`;
      this.playSound(grade < 0.4 ? "sound/machines/buzz-sigh.ogg" : "sound/vm/space/assay_done.ogg", 50);
      if (x.kind === "relic" && knows(f, "nine") && grade > 0.4) addInfluence(f, 3, "surveys", `The Nine have spoken: ${x.label}.`);
      if (n === NOTICED) this.visibleMessage(`<span class='notice'>${e(this.name)} prints a strip: everything so far from ${e(sectors.get(x.from)?.name ?? "there")} has had one thing in common.</span>`);
    }
    x.qdel();
    this.updateIcon();
  }
  /** What the bench's notes say about a world, once there is enough to say it on */
  private hint(f: FactionId, id: string): string | null {
    if ((science[f].worlds.get(id) ?? 0) < NOTICED) return null;
    const S = signature(id);
    return `Everything from ${sectors.get(id)?.name ?? "there"} so far has had ${REAGENTS[S.reagent]} in the ${["first", "second", "third"][S.place]} place.`;
  }

  uiData(_user: Mob): unknown {
    const st = this.ship();
    if (!st) return { dead: true };
    const f = st.faction;
    const S = science[f];
    const A = this.assay;
    const K = A && KINDS[A.sample.kind];
    return {
      color: FACTIONS[f].color, data: Math.floor(S.data), reagents: REAGENTS, last: this.last, busy: this.busyWith, wait: Math.max(0, Math.ceil((this.busyUntil - world.time) / 10)),
      drawer: this.drawer.map((x) => ({ id: x.id, kind: x.kind, label: x.label, from: sectors.get(x.from)?.name ?? "?", color: sectors.get(x.from)?.color ?? "#fff", worth: x.worth })),
      assay: A && K ? { kind: A.sample.kind, label: A.sample.label, from: sectors.get(A.sample.from)?.name ?? "?", places: K.places, reagents: K.reagents, tries: K.tries, rows: A.rows, hint: this.hint(f, A.sample.from), worth: A.sample.worth } : null,
      counts: S.done, project: S.project ? { id: S.project.id, name: projectById(S.project.id)!.name, by: S.project.by, part: 1 - S.project.left / (projectById(S.project.id)!.cost / PACE) } : null,
      projects: PROJECTS.filter((P) => !P.only || P.only === f).map((P) => ({
        id: P.id, name: P.name, desc: P.desc, does: P.does, cost: P.cost, own: !!P.only, wants: Object.entries(P.wants).map(([k, n]) => [k, n, S.done[k as SampleKind]]), known: known[f].has(P.id), no: known[f].has(P.id) ? null : wontStart(f, P),
        first: filed.has(P.id) ? FACTIONS[filed.get(P.id)!].name : null, make: known[f].has(P.id) ? MAKES[P.id] ?? null : null,
      })),
    };
  }
  async uiAct(user: Mob, action: string, p: Record<string, unknown>) {
    const f = this.ship()?.faction;
    if (!f || this.wrecked || factionOfMob(user) !== f) return false;
    let said: string | null = null;
    switch (action) {
      case "load": {
        const x = this.drawer.find((y) => y.id === Number(p.id) || y.id === p.id);
        if (!x || this.assay) return false;
        this.begin(x);
        break;
      }
      case "run":
        said = this.run(Array.isArray(p.set) ? p.set.map(Number) : []);
        break;
      case "alone":
        said = this.leave();
        break;
      case "project":
        said = startProject(f, String(p.id), user.name);
        break;
      case "make": {
        const M = MAKES[String(p.id) as ProjectId];
        if (!M || !knows(f, p.id as ProjectId)) return false;
        if (!spend(f, M.cost)) said = `That wants ${M.cost} credits' worth of glassware.`;
        else {
          world.spawn(p.id === "moss" ? MOSS : HORN, this.getTurf());
          this.playSound("sound/machines/ding.ogg", 40);
        }
        break;
      }
      default:
        return false;
    }
    if (said) user.toChat(`<span class='warning'>${e(said)}</span>`);
    return true;
  }
}
registerType(ASSAY_BENCH, AssayBench);

// ---- what comes of it ----
const MAKES: Partial<Record<ProjectId, { label: string; cost: number }>> = { moss: { label: "Grow six more", cost: 250 }, horn: { label: "Turn another", cost: 400 } };
defineType(MOSS, "/obj/item/stack/medical", { name: "wound moss", singularName: "wound moss", desc: "Grey-green, damp, and faintly warm. Press it on a wound and it holds on.", icon: SHIP_STORES, iconState: "wound_moss", amount: 6, maxAmount: 12, healBrute: 30, healBurn: 30, selfDelay: 20 });
defineType(HORN, "/obj/item", { name: "stilling horn", desc: "A curl of black shell with a silver mouthpiece. The note it makes is too low to hear, and you hear it anyway.", icon: SHIP_STORES, iconState: "stilling_horn", itemState: "electronic", wClass: 2, slotFlags: 512 });
const HORN_REACH = 8;
const HORN_TIME = 300;
class StillingHorn extends Item {
  override type = HORN;
  private readyAt = 0;
  override attackSelf(user: Mob): void {
    const T = user.getTurf();
    if (!T) return;
    if (world.time < this.readyAt) return user.toChat(`<span class='notice'>It is still ringing. ${Math.ceil((this.readyAt - world.time) / 10)} seconds.</span>`);
    this.readyAt = world.time + 600;
    user.visibleMessage(`<span class='notice'>${e(user.name)} puts a black horn to their lips, and everything goes very quiet.</span>`, "<span class='notice'>You blow. You feel it in your feet.</span>");
    this.playSound("sound/vm/space/stilling_horn.ogg", 70);
    let n = 0;
    for (const M of world.mobsInView(T, HORN_REACH)) {
      // Beasts, not people: anybody's hired hands and Snuffers have heard worse
      if (!(M instanceof HostileAnimal) || M.client || M.stat || M.aiStatus === AIStatus.Off || M.isType("/mob/living/simple_animal/hostile/megafauna") || M.isType("/mob/living/simple_animal/hostile/frontier")) continue;
      M.loseTarget();
      M.toggleAi(AIStatus.Off);
      n++;
      M.addTimer(() => {
        if (!M.destroyed && !M.stat) M.toggleAi(AIStatus.On);
      }, HORN_TIME);
    }
    if (n) user.toChat(`<span class='notice'>${n === 1 ? "It lies" : `${n} of them lie`} down, or whatever ${n === 1 ? "it does" : "they do"} instead. Half a minute.</span>`);
  }
}
registerType(HORN, StillingHorn);

const wasInfluence = markerHooks.influence;
markerHooks.influence = (M) => wasInfluence(M) * (knows(M.holder, "resonance") ? 1.1 : 1);
const wasGoods = markerHooks.goods;
markerHooks.goods = (M) => wasGoods(M) * (knows(M.holder, "almanac") ? 1.5 : 1);

frontierHooks.report.push((f) => {
  const S = science[f];
  const n = Object.values(S.done).reduce((a, b) => a + b, 0);
  const firsts = [...filed].filter(([, x]) => x === f).length;
  return n || known[f].size ? [`Assays: ${n}. Papers filed: ${known[f].size}, ${firsts} of them first.`] : [];
});
