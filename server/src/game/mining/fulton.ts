// Fulton extraction. Ported from modules/mining/fulton.dm: link the pack to a recovery beacon, clip it onto
// something outdoors, and a balloon carries it up and off to land beside the beacon. Living things are held still for
// the ride. A beacon signaller unfolds into a new beacon
import { Effect } from "../effects/effects";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { registerUI } from "../ui";
import { pick } from "../util";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const BALLOON_ICON = "icons/obj/fulton_balloon";
const beacons = new Set<ExtractionPoint>();

export class ExtractionPoint extends Structure {
  override type = "/obj/structure/extraction_point";
  beaconNetwork = "station";
  override initialize() {
    super.initialize();
    this.name += ` (${100 + Math.floor(Math.random() * 900)}) (${this.getTurf()?.area.name ?? "nowhere"})`;
    beacons.add(this);
  }
  override qdel() {
    beacons.delete(this);
    super.qdel();
  }
}

/** The balloon and its passenger, wearing the passenger's looks */
export class ExtractionHolder extends Effect {
  override type = "/obj/effect/extraction_holder";
  balloon: string | null = null;
  private worn: Overlay[] = [];
  override buildOverlays(): Overlay[] {
    return [...this.worn, ...(this.balloon ? [{ icon: BALLOON_ICON, state: this.balloon, py: 10, layer: 1 }] : [])];
  }
  /** holder_obj.appearance = A.appearance */
  wear(A: Atom) {
    this.name = A.name;
    this.icon = A.icon;
    this.iconState = A.iconState;
    this.color = A.color;
    this.dir = A.dir;
    this.worn = [...A.overlays];
    this.updateIcon();
  }
  setBalloon(state: string | null) {
    this.balloon = state;
    this.updateIcon();
  }
}

export class ExtractionPack extends Item {
  override type = "/obj/item/extraction_pack";
  beacon: ExtractionPoint | null = null;
  beaconNetworks: string[] = ["station"];
  usesLeft = 3;
  canUseIndoors = false;
  safeForLivingCreatures = true;
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`It has ${this.usesLeft} use${this.usesLeft === 1 ? "" : "s"} remaining.`);
    return out;
  }
  override attackSelf(user: Mob) {
    const possible = [...beacons].filter((b) => !b.destroyed && this.beaconNetworks.includes(b.beaconNetwork));
    if (!possible.length) return user.toChat("There are no extraction beacons in existence!");
    user.client?.openWindow({ id: `picker:fulton${this.id}`, kind: "picker", title: "Select a beacon to connect to", width: 320, height: 300, data: { ui: "fulton", action: "link", arg: "b", extra: { p: this.id }, options: possible.map((b) => ({ id: String(b.id), name: b.name })) } });
  }
  link(user: Mob, b: ExtractionPoint) {
    this.beacon = b;
    user.toChat("You link the extraction pack to the beacon system.");
  }
  static hasLivingMobs(a: Atom): boolean {
    if (a instanceof Living && a.stat !== Stat.Dead) return true;
    return a.contents.some((c) => ExtractionPack.hasLivingMobs(c));
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!this.beacon || this.beacon.destroyed) return user.toChat(`<span class='warning'>${e(this.name)} is not linked to a beacon, and cannot be used!</span>`);
    if (!this.canUseIndoors && !target.getTurf()?.area.outdoors) return user.toChat(`<span class='warning'>${e(this.name)} can only be used on things that are outdoors!</span>`);
    if (!proximity) return;
    const a = target as Movable;
    if (!a.forceMove || target.isType("/turf")) return;
    if (!this.safeForLivingCreatures && ExtractionPack.hasLivingMobs(a)) return user.toChat(`<span class='warning'>${e(this.name)} is not safe for use with living creatures, they wouldn't survive the trip back!</span>`);
    if (!a.loc || a.loc !== a.getTurf() || a.anchored) return;
    user.toChat(`<span class='notice'>You start attaching the pack to ${e(a.name)}...</span>`);
    void user.doAfter(5000, a).then((ok) => {
      if (ok) this.extract(a, user);
    });
  }
  extract(a: Movable, user: Mob) {
    const beacon = this.beacon;
    if (!beacon || a.destroyed) return;
    user.toChat(`<span class='notice'>You attach the pack to ${e(a.name)} and activate it.</span>`);
    log(LogCategory.Game, `${user.userkey} fultoned ${a instanceof Living ? `${a.userkey ?? "npc"}/` : ""}${a.name} to ${beacon.name}`);
    this.usesLeft--;
    if (this.usesLeft <= 0) {
      user.unequip(this, true);
      this.forceMove(a);
    }
    const density = a.density;
    if (a instanceof Living) {
      a.paralyze(32000); // Keep them from moving during the extraction
      a.buckledTo?.unbuckleMob(a, true);
    } else {
      a.anchored = true;
      a.density = false;
    }
    const holder = world.spawn<ExtractionHolder>("/obj/effect/extraction_holder", a.getTurf());
    holder.wear(a);
    a.forceMove(holder);
    holder.setBalloon("fulton_expand");
    const at = (ms: number, fn: () => void) => holder.addTimer(() => !holder.destroyed && fn(), ms);
    at(400, () => {
      holder.setBalloon("fulton_balloon");
      holder.playSound("sound/items/fultext_deploy.ogg", 50, true, -3);
      holder.pixelY = 10;
    });
    at(6400, () => {
      holder.playSound("sound/items/fultext_launch.ogg", 50, true, -3);
      holder.pixelY = 64;
      // The launch wakes anyone up
      if (a instanceof Human) a.unconsciousUntil = 0;
    });
    at(9400, () => {
      const t = beacon.destroyed ? null : beacon.getTurf();
      const floors = t ? [...world.turfsInRange(t, 1)].filter((x) => x !== t && x.isType("/turf/open") && !x.density) : [];
      holder.forceMove(floors.length ? pick(floors) : t ?? holder.getTurf());
      holder.pixelY = 10;
    });
    at(16400, () => holder.setBalloon("fulton_retract"));
    at(17300, () => {
      holder.setBalloon(null);
      holder.pixelY = 0;
      if (!(a instanceof Living)) {
        a.anchored = false;
        a.density = density;
      }
      a.forceMove(holder.getTurf());
      holder.qdel();
      if (this.usesLeft <= 0) this.qdel();
    });
  }
}

/** The beacon signaller: use it in hand to set down a beacon */
export class FultonCore extends Item {
  override type = "/obj/item/fulton_core";
  override attackSelf(user: Mob) {
    void user.doAfter(1500, user).then((ok) => {
      if (!ok || this.destroyed) return;
      world.spawn("/obj/structure/extraction_point", user.getTurf());
      this.qdel();
    });
  }
}

registerUI("fulton", (p, _a, params) => {
  const pack = world.get(Number(params.p));
  const b = world.get(Number(params.b));
  const m = p.mob;
  if (!m || !(pack instanceof ExtractionPack) || pack.loc !== m || !(b instanceof ExtractionPoint) || !beacons.has(b)) return;
  pack.link(m, b);
});

registerType("/obj/structure/extraction_point", ExtractionPoint);
registerType("/obj/effect/extraction_holder", ExtractionHolder);
registerType("/obj/item/extraction_pack", ExtractionPack);
registerType("/obj/item/fulton_core", FultonCore);
