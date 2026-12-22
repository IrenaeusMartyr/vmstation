// Works (a departure, docs/2026-12-21-frontier.md): what a crew builds beside a marker it means to keep. A signal mast
// tells the whole Reach whose ground it is, and is worth half as much influence again; an auger brings up what the ground
// yields twice as fast; and a landing beacon is somewhere for cargo and pods to come down, and for whatever is stacked on
// it to go up. One of each to a marker. They work for whoever holds it: take the flag and an empty hand takes the works.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { Intent } from "../../engine/mob";
import { BROKEN, Machinery } from "../machinery/machinery";
import { Living } from "../mobs/living";
import { currentSector, sectorOfLevel } from "../overmap/overmap";
import { pick, prob } from "../util";
import { FACTIONS, factionOfMob, membersOf, type FactionId } from "./factions";
import { tellFaction } from "./influence";
import { allMarkers, markerHooks, type SurveyMarker } from "./markers";
import { surfaceHooks } from "./combat";
import { shipsOfFaction, type ShipState } from "./systems";
import { freePad, padsOf, tradeHooks } from "./trade";

const ICON = "icons/vm/space/fr_works";
export const WORK = "/obj/machinery/frontier_work";
export const WORK_CASE = "/obj/item/frontier_work_case";
export type WorkKind = "mast" | "auger" | "beacon";
/** How near its marker it has to stand, and how much a mast and an auger do */
const NEAR = 6;
const MAST = 1.5;
const AUGER = 2;
/** What a beacon will send up at once */
const LIFT = 20;

const KINDS: Record<WorkKind, { name: string; desc: string; does: string; density: boolean; integrity: number }> = {
  mast: { name: "signal mast", desc: "A lattice with a dish on it, telling everybody in the Reach whose ground this is, over and over, in a friendly voice.", does: "its marker is worth half as much influence again", density: true, integrity: 180 },
  auger: { name: "auger", desc: "It goes down. It has been going down since it was switched on. There is a number painted on the side that somebody keeps having to repaint.", does: "crates are put by twice as often, and the marker's tolls are doubled", density: true, integrity: 240 },
  beacon: { name: "landing beacon", desc: "A steel plate with lights round it. Things come down on it. Stand somewhere else.", does: "orders and pods can come down on it, and an empty hand sends up whatever is stacked there", density: false, integrity: 220 },
};
defineType(WORK, "/obj/machinery", { name: "works", desc: "", icon: ICON, iconState: "mast_nanotrasen", anchored: true, density: true, usePower: 0, pixelX: -16, pixelY: 0, layer: 4.1, lightRange: 3, lightPower: 0.7, resistanceFlags: 0x2 | 0x20 });
defineType(WORK_CASE, "/obj/item", { name: "crated works", desc: "Some assembly required.", icon: "icons/vm/space/fr_work_cases", iconState: "case_mast", itemState: "toolbox_blue", wClass: 4, throwRange: 2, throwforce: 12, force: 8, attackVerb: ["crated"] });
for (const [k, K] of Object.entries(KINDS)) {
  defineType(`${WORK}/${k}`, WORK, { name: K.name, desc: K.desc, density: K.density, iconState: `${k}_nanotrasen_off`, maxIntegrity: K.integrity, ...(k === "beacon" ? { pixelY: -10, layer: 2.6 } : {}) });
  defineType(`${WORK_CASE}/${k}`, WORK_CASE, { name: `crated ${K.name}`, desc: `A ${K.name}, in pieces: ${K.does}. Use it in your hand within ${NEAR} paces of a marker you hold.`, iconState: `case_${k}` });
}

const cheb = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const kindOf = (A: Atom) => A.type.split("/").pop() as WorkKind;

export class Work extends Machinery {
  override type = WORK;
  side: FactionId = "nanotrasen";
  marker: SurveyMarker | null = null;
  private busy = false;
  get kind(): WorkKind {
    return kindOf(this);
  }
  get wrecked() {
    return !!(this.stat & BROKEN);
  }
  /** At work: whole, and the flag over it is its owner's */
  get live() {
    return !this.destroyed && !this.wrecked && !!this.marker && this.marker.holder === this.side;
  }
  override powerChange() {}
  override exAct(severity: number) {
    this.takeDamage(severity === 1 ? 200 : severity === 2 ? 90 : 35, "brute", "bomb");
  }
  override updateIcon() {
    this.iconState = this.wrecked ? `${this.kind}_wreck` : `${this.kind}_${this.side}${this.live ? "" : "_off"}`;
    this.lightColor = FACTIONS[this.side].color;
    this.lightRange = this.live ? 3 : 0;
    super.updateIcon();
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.wrecked) return [...out, "<span class='warning'>It has been wrecked. A <b>welder</b> would have it standing again.</span>"];
    const F = FACTIONS[this.side];
    out.push(`It belongs to <b style='color:${F.color}'>${e(F.theName)}</b>${this.live ? `: ${KINDS[this.kind].does}` : ", and has stopped, for want of their flag"}.`);
    if (!this.live && this.marker?.holder && factionOfMob(user) === this.marker.holder) out.push("<span class='notice'>The flag is ours. An empty hand would make this ours as well.</span>");
    else if (this.objIntegrity < this.maxIntegrity) out.push("<span class='notice'>It could do with a <b>welder</b>.</span>");
    return out;
  }
  override attackHand(user: Mob): boolean {
    const f = factionOfMob(user);
    if (!(user instanceof Living) || !f || this.wrecked || user.intent !== Intent.Help) return super.attackHand(user);
    if (this.side !== f) {
      if (this.marker?.holder === f) void this.takeOver(user, f);
      else user.toChat(`<span class='warning'>It works for ${e(FACTIONS[this.side].theName)}. The flag first, and then this.</span>`);
      return true;
    }
    if (this.kind === "beacon" && this.live) void this.sendUp(user);
    else user.toChat(`<span class='notice'>${this.live ? `It is working: ${KINDS[this.kind].does}.` : "It has stopped. It wants our flag in the marker."}</span>`);
    return true;
  }
  private async takeOver(user: Living, f: FactionId) {
    if (this.busy) return;
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} opens up ${e(this.name)} and starts changing its mind.</span>`, "<span class='notice'>You find the panel, and the paint...</span>");
    this.playSound("sound/items/ratchet.ogg", 50, true);
    const ok = await user.doAfter(60, this);
    this.busy = false;
    if (ok && !this.destroyed && !this.wrecked && this.marker?.holder === f) this.turnTo(f);
  }
  turnTo(f: FactionId) {
    const was = this.side;
    if (was === f) return;
    this.side = f;
    this.updateIcon();
    this.playSound("sound/machines/twobeep.ogg", 50);
    tellFaction(was, `Our ${this.name} at <b>${e(this.marker?.place ?? "a marker")}</b> is working for ${e(FACTIONS[f].theName)} now.`);
    tellFaction(f, `The ${this.name} at <b>${e(this.marker?.place ?? "a marker")}</b> is ours.`);
  }
  /** What stands on the plate and beside it goes up to a ship of ours that is over this world, or down on it */
  private async sendUp(user: Living) {
    if (this.busy) return;
    const T = this.getTurf();
    if (!T) return;
    const things = () => [...world.turfsInRange(T, 1)].flatMap((X) => X.contents).filter((A) => A !== this && !(A as Atom & { anchored?: boolean }).anchored && (A.isType("/obj/item") || A.isType("/obj/structure/closet") || A.isType("/obj/structure/ore_box") || A.isType("/obj/machinery/portable_atmospherics")) && !A.getAllContents().some((x) => x instanceof Living));
    if (!things().length) return user.toChat("<span class='notice'>There is nothing on the plate to send up. Put things on it, or right beside it.</span>");
    const st = this.shipOver();
    if (!st) return user.toChat("<span class='warning'>None of our ships is over this world with a cargo pad working.</span>");
    this.busy = true;
    this.playSound("sound/machines/twobeep.ogg", 60);
    this.visibleMessage(`<span class='notice'>${e(this.name)}'s lights start to run. Something is coming down to fetch what is on it.</span>`);
    const ok = await user.doAfter(30, this);
    this.busy = false;
    const pad = this.shipOver() === st ? freePad(st) : null;
    if (!ok || !this.live || !pad) return;
    const up = things().slice(0, LIFT);
    if (!up.length) return;
    this.playSound("sound/vm/space/pod_launch.ogg", 70, false, 8);
    world.spawn("/obj/effect/temp_visual/supply_drop", T);
    for (const A of up) (A as Item).forceMove(pad);
    pad.playSound("sound/vm/space/supply_drop.ogg", 55, true);
    user.toChat(`<span class='notice'>${up.length} thing${up.length === 1 ? "" : "s"} on the way up to ${e(st.spec.name)}'s cargo pad.</span>`);
    log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} sent ${up.length} things up to ${st.spec.name} by beacon`);
  }
  private shipOver(): ShipState | null {
    const s = sectorOfLevel(this.z);
    return shipsOfFaction(this.side).filter((st) => s && currentSector(st.S) === s && padsOf(st).length).sort((a, b) => Number(b.spec.flagship) - Number(a.spec.flagship))[0] ?? null;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item.toolBehaviour === "welder" && user.intent !== Intent.Harm) return this.weld(item, user);
    return super.attackBy(item, user, params);
  }
  private async weld(item: Item, user: Mob): Promise<boolean> {
    if (!this.wrecked && this.objIntegrity >= this.maxIntegrity) return user.toChat(`<span class='notice'>${e(this.name)} doesn't need it.</span>`), true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} sets about ${e(this.name)} with a torch.</span>`);
    if (!(await item.useTool(this, user, this.wrecked ? 100 : 40, 50, 1)) || this.destroyed) return true;
    if (this.wrecked) {
      this.stat &= ~BROKEN;
      this.density = KINDS[this.kind].density;
    }
    this.objIntegrity = Math.min(this.maxIntegrity, this.objIntegrity + this.maxIntegrity * 0.5);
    this.updateIcon();
    return true;
  }
  wreck() {
    if (this.wrecked) return;
    this.stat |= BROKEN;
    this.density = false;
    this.playSound("sound/effects/bang.ogg", 70, true);
    this.updateIcon();
    tellFaction(this.side, `Our ${this.name} at <b>${e(this.marker?.place ?? "a marker")}</b> has been wrecked.`, "sound/vm/space/marker_lost.ogg");
  }
  override objBreak() {
    this.wreck();
  }
  override objDestruction() {
    // Beaten down it is a wreck first, and gone after that
    if (!this.wrecked) {
      this.objIntegrity = Math.round(this.maxIntegrity * 0.3);
      return this.wreck();
    }
    this.qdel();
  }
}
registerType(WORK, Work);

export const allWorks = (): Work[] => [...world.instancesOf(Work)].filter((W) => !W.destroyed && !!W.loc);
export const worksAt = (M: SurveyMarker) => allWorks().filter((W) => W.marker === M);
const has = (M: SurveyMarker, kind: WorkKind) => worksAt(M).some((W) => W.kind === kind && W.live);
/** Those of a faction's beacons that are lit, for the shop to deliver to */
export const beaconsOf = (f: FactionId) => allWorks().filter((W) => W.kind === "beacon" && W.side === f && W.live);

markerHooks.influence = (M) => (has(M, "mast") ? MAST : 1);
markerHooks.goods = (M) => (has(M, "auger") ? AUGER : 1);
markerHooks.lines = (M) => worksAt(M).map((W) => `${W.name[0].toUpperCase()}${W.name.slice(1)}: ${W.wrecked ? "wrecked" : W.live ? "working" : "stopped"}.`);
/** Pods for this world come down on a beacon of ours, when there is one by where they are sent */
surfaceHooks.beacon = (f, levels, near) => {
  const all = beaconsOf(f).filter((W) => levels.includes(W.z));
  const B = near ? all.filter((W) => W.z === near.z && cheb(W, near) <= NEAR + 1)[0] : pick(all);
  return B?.getTurf() ?? null;
};
tradeHooks.beacons = (f) => beaconsOf(f).map((W) => ({ id: W.marker!.markerName, name: `${W.marker!.place}, ${sectorOfLevel(W.z)?.name ?? "?"}`, at: W.getTurf()! }));

const wasChanged = markerHooks.changed;
markerHooks.changed = (M, by) => {
  wasChanged(M, by);
  for (const W of worksAt(M)) W.updateIcon();
  // A crew of nobody's does what a player would, given a minute alone with it
  if (by && !membersOf(by).length) for (const W of worksAt(M)) W.addTimer(() => {
    if (!W.wrecked && M.holder === by) W.turnTo(by);
  }, 300);
};
/** Snuffers have been: they don't keep what they can break */
export const smash = (M: SurveyMarker) => {
  for (const W of worksAt(M)) if (!W.wrecked && prob(60)) W.wreck();
};

const footing = (T: Turf | null, except?: Atom): T is Turf => !!T && T.isType("/turf/open") && !["space", "lava", "water", "chasm", "openspace"].some((t) => T.isType(`/turf/open/${t}`)) && !T.density && !T.isBlocked(except);
/** Why it can't be put up where somebody stands, or the marker it would serve */
function site(T: Turf | null, f: FactionId | null, kind: WorkKind, user?: Mob): SurveyMarker | string {
  if (!T || !f || !footing(T, user)) return "It needs clear, solid ground.";
  const M = allMarkers().filter((m) => m.z === T.z && cheb(m, T) <= NEAR).sort((a, b) => cheb(a, T) - cheb(b, T))[0];
  if (!M) return `It has to stand within ${NEAR} paces of a survey marker.`;
  if (M.holder !== f) return `${e(M.place)} isn't ours. Plant a flag first.`;
  if (worksAt(M).some((W) => W.kind === kind)) return `There is a ${KINDS[kind].name} at ${e(M.place)} already.`;
  if (cheb(M, T) < 2) return "That is too near the marker: nobody could get at the flag.";
  if (allWorks().some((W) => W.z === T.z && cheb(W, T) < 2)) return "It would stand on the toes of the other works.";
  return M;
}
/** Puts one up. Null when there is no room for it */
export function raise(M: SurveyMarker, kind: WorkKind, f: FactionId, at: Turf | null = null): Work | null {
  const T = at ?? pick([...world.turfsInRange(M, NEAR - 1)].filter((X) => typeof site(X, f, kind) !== "string"));
  if (!T) return null;
  const W = world.spawn<Work>(`${WORK}/${kind}`, T);
  W.side = f;
  W.marker = M;
  W.updateIcon();
  W.playSound("sound/vm/space/flag_plant.ogg", 60, true);
  return W;
}

export class WorkCase extends Item {
  override type = WORK_CASE;
  private busy = false;
  override attackSelf(user: Mob): void {
    void this.build(user);
  }
  private async build(user: Mob) {
    if (!(user instanceof Living) || this.busy) return;
    const kind = kindOf(this);
    const f = factionOfMob(user);
    const no = site(user.getTurf(), f, kind, user);
    if (typeof no === "string") return void user.toChat(`<span class='warning'>${no}</span>`);
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} cracks open a crate and starts bolting things together.</span>`, `<span class='notice'>You start putting ${e(KINDS[kind].name)} together...</span>`);
    this.playSound("sound/items/ratchet.ogg", 60, true);
    const ok = await user.doAfter(100, this);
    this.busy = false;
    const T = user.getTurf();
    const M = site(T, f, kind, user);
    if (!ok || this.destroyed || typeof M === "string") return;
    raise(M, kind, f!, T);
    tellFaction(f!, `A ${KINDS[kind].name} is up at <b>${e(M.place)}</b>: ${KINDS[kind].does}.`);
    log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} built a ${kind} at ${M.place} for ${f}`);
    this.qdel();
    // Out from under it
    if (KINDS[kind].density) for (const d of [2, 1, 4, 8]) if (footing(T!.getStep(d))) return void user.forceMove(T!.getStep(d));
  }
}
registerType(WORK_CASE, WorkCase);
