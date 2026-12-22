// A proper survey (a departure, docs/2026-12-21-frontier.md): what a surveyor has to walk for. Every world has three pegs on
// it, as far apart as the ground allows, put there by the people who put down the markers. A survey slate knows where the
// next one is; standing at it and taking a sight fixes that corner, and the third makes the map. A crew with a map of a
// world walks quicker there, and what its markers there earn goes up by a tenth, for good.
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { Human } from "../mobs/human";
import { Structure } from "../objects/structures";
import { sectorOfLevel, sectors, type Sector } from "../overmap/overmap";
import { FACTION_IDS, factionOfMob, type FactionId } from "./factions";
import { addInfluence, tellFaction } from "./influence";
import { bearing, markerHooks, markersOn } from "./markers";
import { SHIP_STORES, SURVEY_SLATE } from "./parts";
import { ways } from "./raids";

export const PEG = "/obj/structure/sight_peg";
/** Influence for a map, and for being first with it */
const MAP = 10;
const FIRST = 5;
/** What a map is worth to the crew's markers there, and to its feet */
export const KNOWN_GROUND = 1.1;
const STRIDE = -0.15;

defineType(PEG, "/obj/structure", { name: "sight peg", desc: "A brass peg with a prism on it, turning a very little in the wind. From here you can see two others like it, if you know where to look. A survey slate knows.", icon: "icons/vm/space/mess", iconState: "peg", anchored: true, density: false, layer: 2.9, resistanceFlags: 0x40 | 0x20 | 0x10 | 0x2, lightRange: 1, lightPower: 0.5, lightColor: "#8fe0ff" });
defineType(SURVEY_SLATE, "/obj/item", { name: "survey slate", desc: "Slate, chalk, a sighting wire and a very small level. Use it in your hand to be told the way to the next peg; use it there to take the sight.", icon: SHIP_STORES, iconState: "survey_slate", itemState: "analyzer", lefthandFile: "icons/mob/inhands/equipment/tools_lefthand.dmi", righthandFile: "icons/mob/inhands/equipment/tools_righthand.dmi", wClass: 2, slotFlags: 512, force: 5 });

export class SightPeg extends Structure {
  override type = PEG;
  by = new Set<FactionId>();
  override examine(user: Mob): string[] {
    const f = factionOfMob(user);
    return [...super.examine(user), f && this.by.has(f) ? "The ribbon on it is ours. We have this one." : "<span class='notice'>We haven't sighted from here.</span>"];
  }
}
registerType(PEG, SightPeg);

/** Somebody mapped a world (neighbours.ts) */
export const trigHooks = { mapped: (_s: Sector, _f: FactionId): unknown => undefined };

/** Laid out the first time anybody asks after them */
const laid = new Map<string, SightPeg[]>();
const mapped: Record<FactionId, Set<string>> = Object.fromEntries(FACTION_IDS.map((f) => [f, new Set<string>()])) as never;
export const hasMap = (f: FactionId | null, s: Sector | null) => !!f && !!s && mapped[f].has(s.id);
const cheb = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
export function pegsOn(s: Sector): SightPeg[] {
  const old = laid.get(s.id);
  if (old) return old;
  const markers = markersOn(s);
  // All on one level: the one with the most markers, and only where feet can go
  const z = s.levels.slice().sort((a, b) => markers.filter((M) => M.z === b).length - markers.filter((M) => M.z === a).length)[0];
  const here = markers.filter((M) => M.z === z);
  const ground = new Set<Turf>();
  for (const M of here) for (const T of ways(M, 45).keys()) if (T.area.outdoors && !T.contents.some((A) => A.density) && here.every((m) => cheb(m, T) >= 5)) ground.add(T);
  const all = [...ground];
  const picked: Turf[] = [];
  if (all.length) {
    // Furthest from the middle of things first, then whatever is furthest from those
    const mid = { x: here.reduce((n, M) => n + M.x, 0) / here.length, y: here.reduce((n, M) => n + M.y, 0) / here.length };
    for (let i = 0; i < 3; i++) {
      const from = picked.length ? picked : [mid];
      let best = all[0];
      let d = -1;
      for (const T of all) {
        const n = Math.min(...from.map((P) => cheb(P, T)));
        if (n > d) [best, d] = [T, n];
      }
      picked.push(best);
    }
  }
  const pegs = picked.map((T) => world.spawn<SightPeg>(PEG, T));
  laid.set(s.id, pegs);
  return pegs;
}

export class SurveySlate extends Item {
  override type = SURVEY_SLATE;
  private busy = false;
  override attackSelf(user: Mob): void {
    void this.sight(user);
  }
  async sight(user: Mob): Promise<void> {
    const T = user.getTurf();
    const s = T && sectorOfLevel(T.z);
    const f = factionOfMob(user);
    if (this.busy || !T || !f) return;
    if (!s || (s.kind !== "planet" && s.kind !== "derelict") || !markersOn(s).length) return user.toChat("<span class='notice'>There is nothing here to survey that isn't on a drawing already. It wants a world.</span>");
    if (hasMap(f, s)) return user.toChat(`<span class='notice'>We have the map of ${e(s.name)}. It is a good one.</span>`);
    const left = pegsOn(s).filter((P) => !P.destroyed && !P.by.has(f));
    const P = left.filter((x) => x.z === T.z).sort((a, b) => cheb(a, T) - cheb(b, T))[0];
    if (!P) return user.toChat("<span class='notice'>The pegs aren't on this level. The open ground is where to start.</span>");
    if (cheb(P, T) > 1) {
      this.playSound("sound/vm/space/scanner_tick.ogg", 25);
      return user.toChat(`<span class='notice'><b>${e(s.name)}</b>, ${3 - left.length} of 3 sights taken. The nearest peg we haven't sighted from is <b>${cheb(P, T)} paces ${bearing(T, P)}</b>.</span>`);
    }
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} squints along a wire at the horizon.</span>`, "<span class='notice'>You line up the wire, and hold your breath...</span>");
    const ok = await user.doAfter(60, P);
    this.busy = false;
    if (!ok || P.by.has(f)) return;
    P.by.add(f);
    P.iconState = "peg_sighted";
    P.updateIcon();
    this.playSound("sound/vm/space/sight_taken.ogg", 50);
    const more = left.length - 1;
    if (more) return user.toChat(`<span class='notice'>That is ${3 - more} of 3. You tie a ribbon round the peg, so as not to feel silly later.</span>`);
    const first = !FACTION_IDS.some((o) => mapped[o].has(s.id));
    mapped[f].add(s.id);
    log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} mapped ${s.id} for ${f}`);
    trigHooks.mapped(s, f);
    addInfluence(f, MAP + (first ? FIRST : 0), "surveys", `Mapped ${s.name}${first ? ", before anybody" : ""}.`);
    tellFaction(f, `We know the ground on <b>${e(s.name)}</b> now: our people walk quicker there, and our markers on it earn a tenth more.`);
  }
}
registerType(SURVEY_SLATE, SurveySlate);

const wasWorth = markerHooks.influence;
markerHooks.influence = (M) => wasWorth(M) * (hasMap(M.holder, sectors.size ? sectorOfLevel(M.z) : null) ? KNOWN_GROUND : 1);

/** Every two seconds: whoever is on ground their crew has a map of steps out */
export function tickTrig() {
  for (const p of world.players) {
    const H = p.mob;
    if (!(H instanceof Human)) continue;
    const T = H.getTurf();
    const on = !!T && T.area.outdoors && hasMap(factionOfMob(H), sectorOfLevel(T.z));
    if (on === H.movespeedModifiers.has("known_ground")) continue;
    if (on) H.addMovespeedModifier("known_ground", STRIDE);
    else H.removeMovespeedModifier("known_ground");
  }
}
export function clearTrig() {
  laid.clear();
  for (const f of FACTION_IDS) mapped[f].clear();
}
