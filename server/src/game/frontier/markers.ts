// Survey markers (a departure, docs/2026-12-21-frontier.md): steel posts older than anybody's claim to the Reach, a few
// on every world. A claim flag planted in one holds the ground round it for a faction, and for as long as it flies the
// faction earns influence and whatever that ground is good for. Hold most of a world's markers and each is worth half
// as much again. A flag already flying has to be drawn first, and that is loud: its owners hear which one it is.
import type { Turf } from "../../engine/turf";
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { claimHooks, ClaimFlagItem, FLAG_ITEM } from "../overmap/claims";
import { sectorOfLevel, sectors, type Sector } from "../overmap/overmap";
import { log, LogCategory } from "../../log";
import { FACTIONS, FACTION_IDS, factionOf, factionOfMob, type FactionId } from "./factions";
import { addCredits, addInfluence, tally, tellFaction, tellReach } from "./influence";
import { isFrontier } from "./mode";
import { allied } from "./accords";
import { SURVEY_MARKER } from "./parts";

export type Yield = "credits" | "ore" | "fuel" | "food" | "science";
export const YIELDS: Record<Yield, string> = { credits: "tolls", ore: "ore", fuel: "plasma", food: "food", science: "samples" };
/** Influence and credits one marker is worth in a minute */
export const MARKER_INFLUENCE = 1;
export const MARKER_CREDITS = 25;
/** What it is worth when its faction has more than half of the world's */
export const MAJORITY = 1.5;
/** How long a marker must be held for each crate of what it yields to be put by, in deciseconds */
export const CRATE_TIME = 4200;
/** Setting a flag in a clear socket, and drawing somebody else's */
const PLANT_TIME = 60;
const PULL_TIME = 140;

/** What has been put by for each faction and not yet sent for (trade.ts) */
export const stores: Record<FactionId, Record<Exclude<Yield, "credits">, number>> = Object.fromEntries(FACTION_IDS.map((f) => [f, { ore: 0, fuel: 0, food: 0, science: 0 }])) as never;

export const markerHooks = {
  /** A flag has gone up or come down: contracts and the war table care */
  changed: (_M: SurveyMarker, _by: FactionId | null) => {},
  /** Somebody has pulled up a flag by hand (orders.ts) */
  drawn: (_M: SurveyMarker, _was: FactionId, _by: FactionId | null) => {},
  /** How much more than usual a world's markers are paying (events.ts) */
  worth: (_s: Sector): number => 1,
  /** And how much more a faction makes of any (signs.ts) */
  bonus: (_f: FactionId): number => 1,
  /** What stands beside a marker does to it (works.ts): its influence, its goods, and what an examine says */
  influence: (_M: SurveyMarker): number => 1,
  goods: (_M: SurveyMarker): number => 1,
  lines: (_M: SurveyMarker): string[] => [],
};

/** More that a ship over a world is told about it (camps.ts) */
export const worldHooks = { lines: (_s: Sector): string[] => [] };

export class SurveyMarker extends Structure {
  override type = SURVEY_MARKER;
  markerName = "";
  pays: Yield = "credits";
  holder: FactionId | null = null;
  heldSince = 0;
  /** Who has been paid for a first flag here: putting one up again is no deed */
  private readonly paid = new Set<FactionId>();
  private crated = 0;
  private busy = false;

  override initialize() {
    super.initialize();
    if (this.markerName) this.name = `survey marker (${this.markerName})`;
    if (!isFrontier()) this.qdel();
  }
  sector(): Sector | null {
    return sectorOfLevel(this.z);
  }
  get place() {
    return this.markerName || "an unnamed place";
  }
  override updateIcon() {
    this.iconState = this.holder ? `marker_${this.holder}` : "marker";
    super.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return [];
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    const s = this.sector();
    out.push(`A plate on it reads <b>${e(this.place)}</b>${s ? `, ${e(s.name)}` : ""}. The ground here is good for ${YIELDS[this.pays]}.`);
    if (this.holder) out.push(`<span style='color:${FACTIONS[this.holder].color}'>The flag of ${e(FACTIONS[this.holder].theName)} flies from it.</span>`);
    else out.push("<span class='notice'>The socket is empty. A claim flag would fit.</span>");
    out.push(...markerHooks.lines(this));
    return out;
  }

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item instanceof ClaimFlagItem) return this.plant(item, user);
    return super.attackBy(item, user, params);
  }
  async plant(flag: ClaimFlagItem, user: Mob): Promise<boolean> {
    const f = factionOf(flag.side)?.id;
    if (!f || this.busy) return true;
    const mine = factionOfMob(user);
    if (mine && mine !== f) return user.toChat(`<span class='warning'>That is the flag of ${e(FACTIONS[f].theName)}. We aren't putting it back for them.</span>`), true;
    if (this.holder === f) return user.toChat("<span class='notice'>That flag is up already.</span>"), true;
    if (this.holder) return user.toChat(`<span class='warning'>The flag of ${e(FACTIONS[this.holder].theName)} is in the socket. Draw it first, with an empty hand.</span>`), true;
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} sets ${e(flag.name)} to the marker's socket.</span>`, `<span class='notice'>You set ${e(flag.name)} to the socket and lean on it...</span>`);
    this.playSound("sound/effects/shovel_dig.ogg", 50, true);
    const ok = await user.doAfter(PLANT_TIME, this);
    this.busy = false;
    if (!ok || flag.destroyed || this.holder) return true;
    flag.qdel();
    this.take(f, user);
    return true;
  }
  take(f: FactionId, user: Mob | null) {
    this.holder = f;
    this.heldSince = this.crated = world.time;
    this.updateIcon();
    this.playSound("sound/vm/space/flag_plant.ogg", 70, true);
    const F = FACTIONS[f];
    const s = this.sector();
    user?.visibleMessage(`<span class='boldnotice'>${e(user.name)} locks the staff home. ${e(this.place)} is ${e(F.theName)}'s.</span>`, `<span class='boldnotice'>The staff locks home. ${e(this.place)} is ours.</span>`);
    log(LogCategory.Game, `frontier: ${this.place} (${s?.id}) taken for ${f} by ${user ? `${user.userkey ?? "npc"}/${user.name}` : "nobody"}`);
    if (this.paid.has(f)) tellFaction(f, `Our flag is back up at <b>${e(this.place)}</b>.`);
    else addInfluence(f, 3, "markers", `${this.place}${s ? `, ${s.name},` : ""} is ours.`);
    this.paid.add(f);
    for (const id of FACTION_IDS) if (id !== f) tellFaction(id, `${e(F.name)} ${F.name.endsWith("Colonies") ? "have" : "has"} planted a flag at <b>${e(this.place)}</b>${s ? `, ${e(s.name)}` : ""}.`);
    const all = s ? markersOn(s) : [];
    if (all.length > 1 && all.every((M) => M.holder === f)) tellReach(`${s!.name} flies one flag`, `Every marker on ${e(s!.name)} is held by <b style='color:${F.color}'>${e(F.theName)}</b>.`, "sound/vm/space/marker_taken.ogg");
    markerHooks.changed(this, f);
  }

  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    if (this.holder) void this.draw(user);
    else user.toChat("<span class='notice'>The socket is empty.</span>");
    return true;
  }
  async draw(user: Mob) {
    if (this.busy || !this.holder) return;
    const was = this.holder;
    const mine = factionOfMob(user);
    if (allied(mine, was)) return user.toChat(`<span class='warning'>We have an accord with ${e(FACTIONS[was].theName)}. Break it first, at a chart table, if that is what this is.</span>`);
    const s = this.sector();
    this.busy = true;
    user.visibleMessage(`<span class='warning'>${e(user.name)} starts working the flag of ${e(FACTIONS[was].theName)} out of its socket!</span>`, "<span class='notice'>You put your back into the staff...</span>");
    this.playSound("sound/effects/shovel_dig.ogg", 60, true);
    // The marker has a transponder in it, and it knows when it is being robbed
    if (mine !== was) tellFaction(was, `<b style='color:#ff6060'>Somebody is pulling up our flag at ${e(this.place)}${s ? `, ${e(s.name)}` : ""}!</b>`, "sound/vm/space/marker_lost.ogg");
    const ok = await user.doAfter(PULL_TIME, this);
    this.busy = false;
    if (!ok || this.holder !== was) return;
    this.lose(user);
    markerHooks.drawn(this, was, mine);
    const flag = world.spawn<ClaimFlagItem>(`${FLAG_ITEM}/${was}`, this.getTurf());
    user.putInHands(flag);
  }
  lose(user: Mob | null) {
    const was = this.holder;
    if (!was) return;
    const s = this.sector();
    this.holder = null;
    this.updateIcon();
    this.playSound("sound/vm/space/flag_pull.ogg", 70, true);
    user?.visibleMessage(`<span class='warning'>${e(user.name)} draws the flag of ${e(FACTIONS[was].theName)}.</span>`, "<span class='notice'>The staff comes free.</span>");
    log(LogCategory.Game, `frontier: ${this.place} (${s?.id}) lost by ${was}, drawn by ${user ? `${user.userkey ?? "npc"}/${user.name}` : "nobody"}`);
    if (factionOfMob(user) !== was) tellFaction(was, `Our flag at <b>${e(this.place)}</b>${s ? `, ${e(s.name)},` : ""} is down.`);
    markerHooks.changed(this, null);
  }

  /** Two seconds of being held */
  pay(seconds: number, majority: boolean) {
    if (!this.holder) return;
    const k = (seconds / 60) * (majority ? MAJORITY : 1);
    addInfluence(this.holder, MARKER_INFLUENCE * k * markerHooks.influence(this), "markers");
    const goods = markerHooks.goods(this);
    purse[this.holder] += MARKER_CREDITS * k * goods * (this.pays === "credits" ? 2 : 1);
    if (this.pays !== "credits" && world.time - this.crated >= CRATE_TIME / goods) {
      this.crated = world.time;
      stores[this.holder][this.pays]++;
    }
  }
  override exAct() {}
}
registerType(SURVEY_MARKER, SurveyMarker);

/** Credits earned by the second, paid over when they come to a whole one */
const purse: Record<FactionId, number> = { nanotrasen: 0, lizard: 0, syndicate: 0, settlers: 0 };

export const allMarkers = (): SurveyMarker[] => [...world.instancesOf(SurveyMarker)].filter((M) => !M.destroyed && !!M.loc);
export const markersOn = (s: Sector): SurveyMarker[] => allMarkers().filter((M) => s.levels.includes(M.z));

/** How many markers of a world each faction has, and who has more than half */
export function hold(s: Sector): { total: number; by: [FactionId, number][]; majority: FactionId | null } {
  const all = markersOn(s);
  const by = FACTION_IDS.map((f): [FactionId, number] => [f, all.filter((M) => M.holder === f).length]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
  return { total: all.length, by, majority: by.length && by[0][1] * 2 > all.length ? by[0][0] : null };
}
/** Who holds a world, as a survey says it */
export function claimsLine(s: Sector): string {
  const H = hold(s);
  if (!H.total) return "Markers: none.";
  if (!H.by.length) return `Markers: ${H.total}, all unclaimed.`;
  return `Markers: ${H.total}. ${H.by.map(([f, n]) => `${FACTIONS[f].name} ${n}`).join(", ")}${H.majority ? `. Held by ${FACTIONS[H.majority].theName}.` : ". Contested."}`;
}

/** Every two seconds of the round */
export function payMarkers(seconds = 2) {
  if (!tally.open) return;
  for (const s of sectors.values()) {
    if (s.kind !== "planet" && s.kind !== "derelict") continue;
    const all = markersOn(s);
    if (!all.length) continue;
    const { majority } = hold(s);
    const worth = markerHooks.worth(s);
    for (const M of all) M.pay(seconds * worth * (M.holder ? markerHooks.bonus(M.holder) : 1), M.holder === majority);
  }
  for (const f of FACTION_IDS) {
    const whole = Math.floor(purse[f]);
    if (whole > 0) {
      purse[f] -= whole;
      addCredits(f, whole);
    }
  }
}

export function bearing(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const turn = Math.round(Math.atan2(b.x - a.x, b.y - a.y) / (Math.PI / 4));
  return ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][(turn + 8) % 8];
}
/** Which way somebody on foot should go with a flag: the nearest marker with nothing in it, or else somebody else's */
function whereTo(T: Turf, f: FactionId | null): string | null {
  const far = (m: SurveyMarker) => Math.max(Math.abs(m.x - T.x), Math.abs(m.y - T.y));
  const near = allMarkers().filter((m) => m.z === T.z && m.holder !== f).sort((a, b) => Number(!!a.holder) - Number(!!b.holder) || far(a) - far(b))[0];
  return near ? `The nearest ${near.holder ? "that isn't ours" : "empty one"} is <b>${e(near.place)}</b>, about ${far(near)} paces ${bearing(T, near)}.` : null;
}
/** A claim flag used in the hand: it goes in the marker beside its bearer, and nowhere else */
if (isFrontier()) {
  claimHooks.plant = (flag, user) => {
    const T = user.getTurf();
    const M = T ? allMarkers().find((m) => m.z === T.z && Math.abs(m.x - T.x) <= 1 && Math.abs(m.y - T.y) <= 1) : null;
    if (M) void M.plant(flag, user);
    else {
      const way = T && whereTo(T, factionOf(flag.side)?.id ?? null);
      user.toChat(way ? `<span class='notice'>The flag wants a survey marker's socket: a steel post, chest high. ${way}</span>` : "<span class='warning'>A claim only counts in a survey marker's socket: a steel post, chest high. There is none here that wants this flag.</span>");
    }
    return true;
  };
}
