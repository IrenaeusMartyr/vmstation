// Finding things out (a departure, docs/2026-12-21-frontier.md): every world has things on it nobody has written down.
// A field scanner used in the hand points at the nearest one, ticks as it is carried towards it, and logs it from two
// steps away; pointed at a living thing nobody has logged, it logs that. The first faction to log something has the
// credit for it; the others get a little money for their trouble. A sector's survey from orbit is worth something too,
// and says how much there is left to find.
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Landmark } from "../effects/effects";
import { SimpleAnimal } from "../mobs/simple";
import { bearing, sectorOfLevel, type Sector } from "../overmap/overmap";
import { FACTIONS, FACTION_IDS, factionOfMob, type FactionId } from "./factions";
import { addCredits, addInfluence } from "./influence";
import { knows } from "./knowledge";
import { isSurveyed, survey } from "./charts";
import { DISCOVERY, FIELD_SCANNER, SHIP_PARTS } from "./parts";

export class Discovery extends Landmark {
  override type = DISCOVERY;
  title = "";
  note = "";
  worth = 5;
  /** Who has written it down, the first of them first */
  loggedBy: FactionId[] = [];
}
registerType(DISCOVERY, Discovery);

export const discoveryHooks = {
  /** Something has been logged: contracts care */
  logged: (_faction: FactionId, _sector: Sector | null, _title: string) => {},
  surveyed: (_faction: FactionId, _sector: Sector) => {},
  /** Whoever logs a thing brings away a piece of it for the bench (lab.ts) */
  piece: (_faction: FactionId, _user: Mob, _sector: Sector | null, _title: string, _worth: number, _kind: "relic" | "life") => {},
  /** What a faction makes of a first, as a part of the usual (refits.ts) */
  worth: (_faction: FactionId) => 1 as number,
};
/** The log each faction keeps, for the ship's library and the report */
export interface Entry {
  at: number;
  sector: string;
  title: string;
  note: string;
  by: string;
  first: boolean;
}
export const logbook: Record<FactionId, Entry[]> = { nanotrasen: [], lizard: [], syndicate: [], settlers: [] };
/** Living things logged, by type, and who was first */
const life = new Map<string, FactionId[]>();
const LIFE_WORTH = 2;

export const discoveriesOn = (levels: number[]) => [...world.instancesOf(Discovery)].filter((D) => !D.destroyed && !!D.title && levels.includes(D.z));

function write(f: FactionId, user: Mob, sector: Sector | null, title: string, body: string, worth: number, by: FactionId[]) {
  const first = !by.length;
  by.push(f);
  logbook[f].push({ at: world.time, sector: sector?.name ?? "deep space", title, note: body, by: user.name, first });
  const where = sector ? `, ${sector.name}` : "";
  if (first) {
    worth = Math.round(worth * discoveryHooks.worth(f));
    addInfluence(f, worth, "surveys", `${user.name} logged ${title}${where}.`);
    addCredits(f, worth * 20);
  } else {
    addCredits(f, worth * 10);
    user.toChat(`<span class='notice'>${e(FACTIONS[by[0]].name)} logged it first. Your account of it is worth ${worth * 10} credits.</span>`);
  }
  user.toChat(`<div style='border-left:4px solid #7dffb0;padding-left:8px'><b>${e(title)}</b>${e(where)}<br><i>${e(body)}</i></div>`);
  discoveryHooks.logged(f, sector, title);
}

/** Something learned in the dark between the worlds (signals.ts) */
export const logFind = (f: FactionId, user: Mob, title: string, body: string, worth: number) => write(f, user, null, title, body, worth, []);

/** How near is near enough to log */
const reach = (f: FactionId | null) => (knows(f, "tongs") ? 5 : 2);
export class FieldScanner extends Item {
  override type = FIELD_SCANNER;
  private nextPing = 0;
  private busy = false;

  private nearest(user: Mob, f: FactionId | null): { D: Discovery; d: number } | null {
    const T = user.getTurf();
    if (!T) return null;
    let best: { D: Discovery; d: number } | null = null;
    for (const D of discoveriesOn([T.z])) {
      if (f && D.loggedBy.includes(f)) continue;
      const d = Math.max(Math.abs(D.x - T.x), Math.abs(D.y - T.y));
      if (!best || d < best.d) best = { D, d };
    }
    return best;
  }

  override attackSelf(user: Mob): void {
    void this.look(user);
  }
  private async look(user: Mob) {
    const f = factionOfMob(user);
    const T = user.getTurf();
    if (!T || this.busy) return;
    const near = this.nearest(user, f);
    const s = sectorOfLevel(T.z);
    if (!near) {
      this.playSound("sound/vm/space/scanner_tick.ogg", 25);
      return void user.toChat("<span class='notice'>The needle lies flat. There is nothing here you haven't written down.</span>");
    }
    if (near.d > reach(f)) {
      this.playSound("sound/vm/space/scan_sweep.ogg", 35);
      const words = near.d <= 8 ? "very close" : near.d <= 20 ? "close" : near.d <= 45 ? "some way off" : "a long way off";
      return void user.toChat(`<span class='notice'>Something unrecorded, ${words}, to the ${bearing(T.x, T.y, near.D.x, near.D.y).split(" ").pop()}.${knows(f, "tongs") ? ` ${near.d} paces, and ${discoveriesOn([T.z]).filter((D) => !D.loggedBy.includes(f!)).length} to find on this ground.` : ""}</span>`);
    }
    if (!f) return void user.toChat("<span class='notice'>You have nobody to log it for.</span>");
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} sweeps a field scanner about.</span>`, `<span class='notice'>You take readings...</span>`);
    this.playSound("sound/vm/space/scan_sweep.ogg", 50);
    const ok = await user.doAfter(40, near.D.getTurf());
    this.busy = false;
    if (!ok || near.D.loggedBy.includes(f)) return;
    this.playSound("sound/vm/space/scan_found.ogg", 60);
    write(f, user, s, near.D.title, near.D.note, near.D.worth, near.D.loggedBy);
    discoveryHooks.piece(f, user, s, near.D.title, Math.min(24, near.D.worth + 4), "relic");
  }

  /** Pointed at a living thing */
  override afterAttack(target: Atom, user: Mob, proximity: boolean): void {
    if (!(target instanceof SimpleAnimal)) return;
    void this.record(target, user, proximity);
  }
  /** It is held up to a thing, not swung at it */
  override preAttack(target: Atom, user: Mob): boolean {
    if (!(target instanceof SimpleAnimal)) return false;
    void this.record(target, user, true);
    return true;
  }
  private async record(target: SimpleAnimal, user: Mob, _near: boolean) {
    const f = factionOfMob(user);
    const T = user.getTurf();
    if (!f || !T || this.busy || target.client || target.z !== T.z || Math.max(Math.abs(target.x - T.x), Math.abs(target.y - T.y)) > 7) return;
    const s = sectorOfLevel(T.z);
    if (s?.kind !== "planet") return void user.toChat("<span class='notice'>It wants to be logged where it lives, not in a cage.</span>");
    const kind = target.type;
    const by = life.get(kind) ?? [];
    if (by.includes(f)) return void user.toChat("<span class='notice'>That one is in the log already.</span>");
    this.busy = true;
    this.playSound("sound/vm/space/scan_sweep.ogg", 40);
    const ok = await user.doAfter(20, T);
    this.busy = false;
    // Somebody else may have written it down in the meantime
    const since = life.get(kind) ?? by;
    if (!ok || since.includes(f)) return;
    life.set(kind, since);
    this.playSound("sound/vm/space/scan_found.ogg", 50);
    const name = String(initial(kind, "name") ?? target.name);
    write(f, user, s, name, String(initial(kind, "desc") ?? "A living thing nobody has written down."), LIFE_WORTH, since);
  }

  /** Carried: it ticks, and its needle rises, near something nobody of the bearer's has logged */
  sniff() {
    let who: Atom | null = this.loc;
    while (who && !who.isType("/mob") && !who.isTurf()) who = who.loc;
    let state = "field_scanner";
    if (who?.isType("/mob")) {
      const near = this.nearest(who as Mob, factionOfMob(who as Mob));
      if (near && near.d <= 14) {
        state = near.d <= 5 ? "field_scanner_hot" : "field_scanner_near";
        if (world.time >= this.nextPing) {
          this.nextPing = world.time + (near.d <= 5 ? 20 : 60);
          this.playSound("sound/vm/space/scanner_tick.ogg", near.d <= 5 ? 30 : 16);
        }
      }
    }
    if (state !== this.iconState) {
      this.icon = SHIP_PARTS;
      this.iconState = state;
      this.updateIcon();
    }
  }
}
registerType(FIELD_SCANNER, FieldScanner);
/** Every two seconds */
export function tickScanners() {
  for (const S of world.instancesOf(FieldScanner)) if (!S.destroyed) S.sniff();
}

// ---- from orbit ----
/** What the first survey of each kind of place is worth */
const SURVEY_WORTH: Record<string, number> = { planet: 12, derelict: 8, station: 0, void: 10, star: 5, debris: 5 };
/** A sector surveyed from a ship's sensors: what it pays depends on who has done it before */
export function surveySector(f: FactionId, s: Sector): string {
  const how = survey(f, s);
  if (how === "old") discoveryHooks.surveyed(f, s);
  if (how === "old") return `${s.name}: survey brought up to date.`;
  discoveryHooks.surveyed(f, s);
  const worth = SURVEY_WORTH[s.kind] ?? 5;
  if (how === "first" && worth) {
    addInfluence(f, worth, "surveys", `First survey of ${s.name}.`);
    addCredits(f, worth * 20);
    return `${s.name}: surveyed, and nobody has before us.`;
  }
  if (worth) addCredits(f, worth * 10);
  return `${s.name}: surveyed.`;
}
/** What is left to find on a sector, for its survey report */
export function findingsLine(f: FactionId, s: Sector): string | null {
  const all = discoveriesOn(s.levels);
  if (!all.length) return null;
  const mine = all.filter((D) => D.loggedBy.includes(f)).length;
  const others = all.filter((D) => D.loggedBy.length && !D.loggedBy.includes(f)).length;
  return `Readings nobody can account for: ${all.length}. Logged by us: ${mine}.${others ? ` Logged by others and not by us: ${others}.` : ""}`;
}
export { isSurveyed };
export function clearLogs() {
  for (const f of FACTION_IDS) logbook[f].length = 0;
  life.clear();
}
