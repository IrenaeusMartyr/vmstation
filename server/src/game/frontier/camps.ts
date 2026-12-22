// Snuffer camps (a departure, docs/2026-12-21-frontier.md): something for a marine to do on a world. Every quarter of an
// hour or so the Snuffers pitch black tents somewhere that can be walked to from a marker, and stand a cold lamp among
// them, which burns the wrong way round. While it does, every marker on that world pays a quarter less, whoever holds it;
// more of them come down to it as time goes on, and when there are enough they walk out and pull up flags. They keep a
// strongbox, which can be forced under their noses, and somebody in a cage, who can be let out the same way. The camp is
// done when nobody in it is standing and the lamp has been lit.
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { info, log, LogCategory } from "../../log";
import { settings } from "../../config";
import { doSmoke } from "../effects/smoke";
import { Living } from "../mobs/living";
import { Structure } from "../objects/structures";
import { sectors, type Sector } from "../overmap/overmap";
import { pick, prob, rand } from "../util";
import { discoveriesOn } from "./discoveries";
import { FACTIONS, FACTION_IDS, factionOfMob, membersOf, type FactionId } from "./factions";
import { addCredits, addInfluence, tellFaction, tellReach } from "./influence";
import { bearing, markerHooks, markersOn, worldHooks, type SurveyMarker } from "./markers";
import { raids, startRaid, ways } from "./raids";
import { secondsLeft } from "./round";
import { snuffer, type SnufferMob } from "./snuffers";
import { towns } from "./towns";

export const CAMP = "/obj/structure/snuffer_camp";
const ICON = "icons/vm/space/camps";
/** Minutes before the first, deciseconds between one and the next, and how many at once */
const FIRST = 9;
const GAP: [number, number] = [6000, 10200];
const AT_ONCE = 2;
/** Between one more of them and the next, and the most there are */
const GROWS = 3000;
const MOST = 8;
/** How many it takes before some go out for a flag, and how often */
const BOLD = 6;
const SALLY = 5400;
/** What a camp does to every marker on its world */
export const CHILL = 0.75;
const WORTH = 12;
const PRIZE = 600;
const RESCUE = 300;

defineType(CAMP, "/obj/structure", { name: "Snuffer gear", icon: ICON, anchored: true, density: false, maxIntegrity: 120 });
const PARTS: Record<string, Record<string, unknown>> = {
  lamp: { name: "cold lamp", desc: "It burns downwards, and it isn't giving anything out. Hold your hand near and you can feel which way it is going.", icon: `${ICON}_tall`, iconState: "lamp_cold", density: true, layer: 4.2, resistanceFlags: 0x40 | 0x20 | 0x10 | 0x2, lightRange: 4, lightPower: 0.7, lightColor: "#8a5cff" },
  tent: { name: "black tent", desc: "Patched with other people's flags, dyed. There is a row of dead candles along the hem.", icon: `${ICON}_big`, iconState: "tent", pixelX: -32, density: true, layer: 4.1, maxIntegrity: 250, lightRange: 2, lightPower: 0.5, lightColor: "#8a5cff" },
  canvas: { name: "black tent", desc: "The side of it. It smells of wax.", iconState: "", density: true, maxIntegrity: 250 },
  standard: { name: "Snuffer standard", desc: "A candle, the wrong way up. They have had to explain it so often that somebody has written CANDLE under it, very small.", icon: `${ICON}_tall`, iconState: "standard", layer: 4.2 },
  cage: { name: "cage", desc: "Somebody is in it.", icon: `${ICON}_tall`, iconState: "cage_full", density: true, layer: 4.1, resistanceFlags: 0x40 | 0x20 | 0x10 | 0x2 },
  strongbox: { name: "Snuffer strongbox", desc: "What was under other people's lights. The lock is good. The hinges are not.", iconState: "strongbox", density: true, resistanceFlags: 0x40 | 0x20 | 0x10 | 0x2 },
  keg: { name: "keg of dark", desc: "They carry the dark about with them in these. It isn't under pressure so much as in a hurry. Something hard, thrown or shot, would let it all out.", iconState: "keg", density: true, maxIntegrity: 20 },
  embers: { name: "cold fire", desc: "A ring of stones and a violet glow. You could put your hand in it. You would rather not.", iconState: "embers", layer: 2.4, lightRange: 3, lightPower: 0.6, lightColor: "#8a5cff" },
  cot: { name: "camp cot", desc: "Made, with hospital corners. It is somehow the worst thing here.", iconState: "cot", layer: 2.7 },
  bunting: { name: "black bunting", desc: "It's what is left when you take the colour out of a party.", iconState: "bunting", layer: 4.3 },
};
for (const [k, vars] of Object.entries(PARTS)) defineType(`${CAMP}/${k}`, CAMP, vars);
type Part = keyof typeof PARTS;
/** Where it all goes, from the lamp: what, how far east, how far north */
const LAYOUT: [Part, number, number][] = [
  ["lamp", 0, 0], ["tent", 0, 3], ["canvas", -1, 3], ["canvas", 1, 3], ["standard", 2, 1], ["cage", -3, 1], ["strongbox", 3, 2], ["keg", -2, 2], ["keg", 3, 0], ["keg", -2, -2],
  ["embers", 0, -2], ["cot", -1, -3], ["cot", 1, -3], ["cot", 2, -2], ["bunting", -1, 1], ["bunting", 1, 1],
];
const KEEPSAKES: [string, number][][] = [
  [["/obj/item/stack/sheet/mineral/gold", 12]], [["/obj/item/stack/sheet/mineral/silver", 20]], [["/obj/item/stack/sheet/mineral/diamond", 3]], [["/obj/item/stack/sheet/mineral/uranium", 10]], [["/obj/item/stack/sheet/plasteel", 15]],
  [["/obj/item/gun/ballistic/revolver/doublebarrel", 1], ["/obj/item/storage/box/lethalshot", 1]], [["/obj/item/storage/firstaid/tactical", 1]], [["/obj/item/clothing/glasses/night", 1]], [["/obj/item/storage/toolbox/syndicate", 1]],
];

export interface Camp {
  s: Sector;
  M: SurveyMarker;
  at: Turf;
  parts: CampPart[];
  folk: SnufferMob[];
  since: number;
  grows: number;
  sallies: number;
  done: boolean;
  told: boolean;
}
export const camps: Camp[] = [];
/** Somebody cleared one (neighbours.ts) */
export const campHooks = { cleared: (_s: Sector, _f: FactionId): unknown => undefined };
let next = 0;
const cheb = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
export const standing = (C: Camp) => C.folk.filter((L) => !L.destroyed && !L.stat);
export const campOn = (s: Sector | null) => camps.find((C) => !C.done && C.s === s) ?? null;

export class CampPart extends Structure {
  override type = CAMP;
  camp: Camp | null = null;
  private busy = false;
  spent = false;
  get part(): Part {
    return this.type.slice(CAMP.length + 1);
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    const C = this.camp;
    if (!C) return out;
    if (this.part === "lamp" && !C.done) out.push(standing(C).length ? "<span class='warning'>It would light, but not with them at your back.</span>" : "<span class='notice'>There is nobody left to stop you: an empty hand would light it.</span>");
    if (this.part === "cage") out.push(this.spent ? "It is empty, and the door is open." : "<span class='notice'>An empty hand could work the bolt.</span>");
    if (this.part === "strongbox") out.push(this.spent ? "It has been opened." : "<span class='notice'>An empty hand and some patience would have the hinges off. A crowbar is quicker.</span>");
    return out;
  }
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living) || !["lamp", "cage", "strongbox"].includes(this.part)) return super.attackHand(user);
    void this.use(user, 1);
    return true;
  }
  override attackBy(item: Parameters<Structure["attackBy"]>[0], user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.part === "strongbox" && !this.spent && item.toolBehaviour === "crowbar") return this.use(user, 0.4).then(() => true);
    return super.attackBy(item, user, params);
  }
  async use(user: Mob, slow: number): Promise<void> {
    const C = this.camp;
    if (!C || this.busy || this.spent || (this.part === "lamp" && C.done)) return;
    if (this.part === "lamp" && standing(C).length) return user.toChat(`<span class='warning'>You reach for it, and somebody shouts. ${standing(C).length === 1 ? "There is one of them left." : `There are still ${standing(C).length} of them.`}</span>`);
    const [time, doing] = this.part === "lamp" ? [60, "lifts the cone off the cold lamp and strikes a light"] : this.part === "cage" ? [50, "works at the bolt of the cage"] : [100, "sets about the strongbox's hinges"];
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} ${doing}.</span>`);
    this.playSound(this.part === "lamp" ? "sound/items/welder.ogg" : "sound/items/ratchet.ogg", 40, true);
    const ok = await user.doAfter(time * slow, this);
    this.busy = false;
    if (!ok || this.destroyed || this.spent) return;
    const f = factionOfMob(user);
    if (this.part === "lamp") return standing(C).length ? undefined : light(C, f, user);
    this.spent = true;
    if (this.part === "cage") {
      this.iconState = "cage";
      this.desc = "The door is open, and there is a tally scratched on the floor. It goes a long way.";
      this.updateIcon();
      this.playSound("sound/machines/crate_open.ogg", 50, true);
      return freed(C, f, user, this);
    }
    this.iconState = "strongbox_open";
    this.updateIcon();
    this.playSound("sound/machines/crate_open.ogg", 60, true);
    user.visibleMessage(`<span class='notice'>The lid of the strongbox comes up.</span>`);
    const T = user.getTurf() ?? this.getTurf()!;
    const picks = [...KEEPSAKES];
    for (let i = 0; i < 3; i++) for (const [type, n] of picks.splice(rand(0, picks.length - 1), 1)[0]) {
      const A = world.spawn<Structure & { amount?: number }>(type, T);
      if (n > 1) A.amount = n;
      A.updateIcon();
    }
  }
  override objDestruction() {
    if (this.part === "keg") this.burst();
    // Down comes all of a tent
    if (this.part === "tent" || this.part === "canvas") for (const P of this.camp?.parts ?? []) if (P !== this && !P.destroyed && (P.part === "tent" || P.part === "canvas")) P.qdel();
    this.qdel();
  }
  private burst() {
    const T = this.getTurf();
    if (!T) return;
    T.visibleMessage("<span class='danger'>The keg goes, and the dark comes out of it all at once!</span>");
    T.playSound("sound/vm/space/dark_keg.ogg", 80, true, 6);
    doSmoke(3, T);
    // The dark doesn't care whose eyes they are: a Snuffer in it can't tell who is who either
    for (const L of world.mobsInView(T, 2)) if (L instanceof Living) {
      L.eyeBlurry = Math.max(L.eyeBlurry, 6);
      if (camps.some((C) => C.folk.includes(L as SnufferMob))) (L as SnufferMob).loseTarget();
    }
  }
}
registerType(CAMP, CampPart);

function light(C: Camp, f: FactionId | null, user: Mob | null) {
  C.done = true;
  for (const P of C.parts) {
    if (P.destroyed) continue;
    if (P.part === "lamp") {
      Object.assign(P, { iconState: "lamp_lit", name: "lamp", desc: "Somebody has lit it, and it is only a lamp after all. It was made in Candlewick; there is a stamp on the foot.", lightRange: 9, lightPower: 1, lightColor: "#ffc864" });
      P.updateIcon();
    } else if (P.part === "embers") {
      P.lightRange = 0;
      P.qdel();
    }
  }
  C.at.playSound("sound/vm/space/lamp_lit.ogg", 80, false, 14);
  C.at.visibleMessage("<span class='boldnotice'>The lamp catches. The whole camp turns out to have been smaller than it looked.</span>");
  log(LogCategory.Game, `frontier: the Snuffer camp by ${C.M.place} (${C.s.id}) cleared by ${user ? `${user.userkey ?? "npc"}/${user.name}` : "nobody"} for ${f}`);
  if (f) {
    addInfluence(f, WORTH, "battles", `Broke the Snuffers' camp by ${C.M.place}, ${C.s.name}, and lit the lamp.`);
    addCredits(f, PRIZE);
    campHooks.cleared(C.s, f);
    tellReach("Harbour news: a light", `<b style='color:${FACTIONS[f].color}'>${e(FACTIONS[f].theName)}</b> ${FACTIONS[f].name.endsWith("Colonies") ? "have" : "has"} put the Snuffers out of their camp on <b style='color:${C.s.color ?? "#ffb84a"}'>${e(C.s.name)}</b>. The harbour has paid ${PRIZE} credits for it, and thought it cheap.`, null);
  }
  // The lamp stays, for as long as anybody is by; the rest is only canvas
  C.at.addTimer(() => strike(C), 6000);
}
/** What is left of it goes, with nobody looking */
function strike(C: Camp) {
  if (C.parts.some((P) => !P.destroyed && world.mobsInView(P, 9).some((M) => M.client))) return void C.at.addTimer(() => strike(C), 600);
  for (const P of C.parts) if (!P.destroyed) P.qdel();
  for (const L of C.folk) if (!L.destroyed) L.qdel();
  if (camps.includes(C)) camps.splice(camps.indexOf(C), 1);
}

const PRISONERS = ["a lamplighter from Candlewick", "a surveyor nobody had reported missing", "a tinker with one boot", "the mate of a ship that isn't there any more", "a pedlar, still holding the receipt", "a botanist, who asks after the flowers first"];
function freed(C: Camp, f: FactionId | null, user: Mob, cage: CampPart) {
  const who = pick(PRISONERS);
  user.visibleMessage(`<span class='notice'>The door of the cage swings open, and ${who} climbs out, a joint at a time.</span>`);
  const T = cage.getTurf()!;
  // Something they saw from in there
  const lost = f ? discoveriesOn([T.z]).filter((D) => !D.loggedBy.includes(f)).sort((a, b) => cheb(a, T) - cheb(b, T))[0] : null;
  const box = C.parts.find((P) => P.part === "strongbox" && !P.destroyed && !P.spent);
  const hint = lost ? `"They walk past something every night, about ${Math.round(cheb(lost, T) / 5) * 5 || 5} paces ${bearing(T, lost)} of here, and they don't look at it. I'd look at it."` : box ? `"Have the box. The hinges are rubbish. I've had a while to study them."` : `"I've counted them all twice. There are never more than ${MOST}."`;
  user.toChat(`<span class='notice'><b>${who[0].toUpperCase()}${who.slice(1)}</b> says, ${e(hint)}</span>`);
  if (!f) return;
  addCredits(f, RESCUE);
  addInfluence(f, 4, "contracts", `Let ${who.split(",")[0]} out of a cage on ${C.s.name}.`);
  tellFaction(f, `Candlewick has sent ${RESCUE} credits and a harbour skiff, and somebody has gone home.`);
}

const wasWorth = markerHooks.worth;
markerHooks.worth = (s) => wasWorth(s) * (campOn(s) ? CHILL : 1);

/** Somewhere for one: open, out of doors, with a way to it from a marker, and nobody's doorstep */
export function siteFor(s: Sector): { M: SurveyMarker; T: Turf } | null {
  const all = markersOn(s);
  for (let i = 0; i < 4 && all.length; i++) {
    const M = pick(all);
    const way = ways(M, 40);
    const good = [...way.keys()].filter((T) => T.area.outdoors && cheb(T, M) >= 13 && !all.some((m) => cheb(m, T) < 11) && !towns().some((B) => B.z === T.z && cheb(B, T) < 24) && !camps.some((C) => C.at.z === T.z && cheb(C.at, T) < 20));
    for (let n = 0; n < 60 && good.length; n++) {
      const T = good.splice(rand(0, good.length - 1), 1)[0];
      if (!LAYOUT.every(([, dx, dy]) => way.has(world.turfAt(T.x + dx, T.y + dy, T.z)!))) continue;
      let clear = 0;
      for (const X of world.turfsInRange(T, 4)) if (way.has(X)) clear++;
      if (clear < 62 || world.mobsInView(T, 12).some((L) => L.client || (L instanceof Living && L.type.includes("frontier_hand")))) continue;
      return { M, T };
    }
  }
  return null;
}
export function pitch(s: Sector, n: number): Camp | null {
  const site = siteFor(s);
  if (!site) return null;
  const { M, T } = site;
  const C: Camp = { s, M, at: T, parts: [], folk: [], since: world.time, grows: world.time + GROWS, sallies: world.time + SALLY, done: false, told: false };
  for (const [part, dx, dy] of LAYOUT) {
    const P = world.spawn<CampPart>(`${CAMP}/${part}`, world.turfAt(T.x + dx, T.y + dy, T.z)!);
    P.camp = C;
    C.parts.push(P);
  }
  camps.push(C);
  for (let i = 0; i < n; i++) join(C, i === 0 ? "beadle" : i % 3 === 0 ? "wick" : "snuffer");
  tellReach("Harbour news: a light has gone out", `There are Snuffers camped on <b style='color:${s.color ?? "#ffb84a"}'>${e(s.name)}</b>, about ${Math.round(cheb(M, T) / 5) * 5} paces ${bearing(M, T)} of <b>${e(M.place)}</b>. They have stood a cold lamp there, and until somebody lights it <b>every marker on that world pays a quarter less</b>. It is worth ${WORTH} influence and ${PRIZE} credits, and they have somebody in a cage.`, "sound/vm/space/cold_lamp.ogg");
  info(`the Reach: a camp of ${n} by ${M.place} (${s.id})`);
  return C;
}
function join(C: Camp, rank?: "snuffer" | "wick" | "beadle"): SnufferMob | null {
  const spots = [...world.turfsInRange(C.at, 3)].filter((T) => T.isType("/turf/open") && !T.isBlocked() && !/water|lava|chasm|space/.test(T.type));
  const T = pick(spots);
  if (!T) return null;
  const L = snuffer(T, rank);
  C.folk.push(L);
  return L;
}

/** Every two seconds */
export function tickCamps() {
  if (!settings.game.frontierCamps) return;
  for (const C of camps) {
    if (C.done) continue;
    const up = standing(C);
    if (!up.length) {
      if (!C.told) {
        C.told = true;
        C.at.visibleMessage("<span class='boldnotice'>It is very quiet. The cold lamp is still burning, the wrong way round.</span>");
      }
      continue;
    }
    // Nobody wanders far from the fire
    for (const L of up) if (!L.target && L.z === C.at.z && cheb(L, C.at) > 5) L.addTimer(() => !L.target && !L.stat && L.stepTowards(C.at), rand(1, 15));
    if (world.time >= C.grows) {
      C.grows = world.time + GROWS;
      if (up.length < MOST && !world.mobsInView(C.at, 9).some((M) => M.client)) join(C);
    }
    if (up.length >= BOLD && world.time >= C.sallies) {
      C.sallies = world.time + SALLY;
      const held = markersOn(C.s).filter((M) => M.holder && M.z === C.at.z && membersOf(M.holder).length && !raids.some((R) => R.M === M));
      const M = pick(held);
      const R = M && startRaid(M, 3);
      if (R) {
        // Three of these, not three more
        for (const L of up.filter((x) => !x.type.endsWith("beadle") && !x.target).slice(0, 3)) L.qdel();
        tellFaction(M.holder!, `They are out of the camp ${bearing(C.M, C.at)} of ${e(C.M.place)}. There will be fewer of them at home.`);
      }
    }
  }
  const left = secondsLeft();
  if (left === null || world.time < next) return;
  next = world.time + rand(...GAP);
  const people = FACTION_IDS.reduce((n, f) => n + membersOf(f).length, 0);
  if (!people || left < 900 || settings.game.frontierMinutes - left / 60 < FIRST - 1 || camps.filter((C) => !C.done).length >= AT_ONCE) return;
  // Worlds where somebody has a flag, more often than not: that is where a cold lamp costs anybody anything
  const free = [...sectors.values()].filter((s) => s.kind === "planet" && s.id !== "vane" && !campOn(s) && markersOn(s).length);
  const held = free.filter((s) => markersOn(s).some((M) => M.holder && membersOf(M.holder).length));
  const s = pick(held.length && prob(75) ? held : free);
  if (s) pitch(s, Math.min(6, 4 + Math.floor(people / 4)));
}
export function clearCamps() {
  camps.length = 0;
  next = world.time + FIRST * 600;
}
/** What a ship over the world is told of it */
worldHooks.lines = (s) => {
  const C = campOn(s);
  return C ? [`Snuffers are camped ${bearing(C.M, C.at)} of ${C.M.place}: ${standing(C).length || "nobody"} standing, and the cold lamp still burning.`] : [];
};
