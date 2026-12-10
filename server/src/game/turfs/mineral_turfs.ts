// Mineral walls and floors (wall/mineral_walls.dm, floor/mineral_floor.dm). Uranium radiates when touched, bumped or
// walked on, and sets off the uranium next to it; plasma burns into a cloud of hot plasma when something hot touches
// it (or a laser hits the wall); bananium floors honk and squeak; wooden walls can be hacked apart with a sharp edge;
// alien floors don't break or burn
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Wall, Floor } from "./turfs";
import { radiationPulse } from "../radiation";
import { airOf, airUpdate } from "../atmos/air";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
export const heatOf = (i: Item) => Math.max(i.heat ?? 0, (i as Item & { isHot?(): number }).isHot?.() ?? 0, (i as Item & { welding?: boolean }).welding ? 3800 : 0, (i as Item & { lit?: boolean }).lit ? 1000 : 0);
function adminNote(msg: string) {
  log(LogCategory.Game, msg);
  for (const p of world.players) if (p.isAdmin()) p.toChat(`<span class='adminnotice'>${e(msg)}</span>`);
}
/** atmos_spawn_air("plasma=N;TEMP=T") */
export function spawnPlasma(t: Atom, moles: number, temp: number) {
  const air = airOf(t.getTurf());
  if (!air) return;
  const heat = air.heatCapacity() * air.temperature + moles * 200 * temp;
  air.add("plasma", moles);
  air.temperature = heat / Math.max(1, air.heatCapacity());
  airUpdate(t);
}

// ---- uranium ----
const lastRad = new WeakMap<Atom, number>();
const radiating = new WeakSet<Atom>();
/** radiate(): a pulse, then the uranium next door joins in */
export function radiate(t: Atom, intensity: number, kind: string) {
  if (radiating.has(t) || Date.now() <= (lastRad.get(t) ?? 0) + 1500) return;
  radiating.add(t);
  radiationPulse(t, intensity);
  const tt = t.getTurf();
  if (tt) for (const n of world.turfsInRange(tt, 1)) if (n !== tt && n.isType(kind)) radiate(n, intensity, kind);
  lastRad.set(t, Date.now());
  radiating.delete(t);
}

export class UraniumWall extends Wall {
  override type = "/turf/closed/wall/mineral/uranium";
  override attackHand(user: Mob) {
    radiate(this, 40, "/turf/closed/wall/mineral/uranium");
    return super.attackHand(user);
  }
  override attackBy(item: Item, user: Mob) {
    radiate(this, 40, "/turf/closed/wall/mineral/uranium");
    return super.attackBy(item, user);
  }
  override bumpedBy(thing: Movable) {
    radiate(this, 40, "/turf/closed/wall/mineral/uranium");
    super.bumpedBy(thing);
  }
}

export class UraniumFloor extends Floor {
  override type = "/turf/open/floor/mineral/uranium";
  override entered(thing: Movable, old: Atom | null) {
    super.entered(thing, old);
    if ((thing as Mob).isMob?.()) radiate(this, 10, "/turf/open/floor/mineral/uranium");
  }
  override attackHand(user: Mob) {
    radiate(this, 10, "/turf/open/floor/mineral/uranium");
    return super.attackHand(user);
  }
  override attackBy(item: Item, user: Mob) {
    const r = super.attackBy(item, user);
    if (!r) radiate(this, 10, "/turf/open/floor/mineral/uranium");
    return r;
  }
}

// ---- plasma ----
export class PlasmaWall extends Wall {
  override type = "/turf/closed/wall/mineral/plasma";
  override attackBy(item: Item, user: Mob) {
    const heat = heatOf(item);
    if (heat > 300) {
      adminNote(`Plasma wall ignited by ${user.ckey ?? user.name} at ${this.x},${this.y},${this.z}`);
      this.ignite(heat);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** PlasmaBurn(): a girder and four hundred moles of burning plasma */
  plasmaBurn(temperature: number) {
    const t = this.getTurf();
    world.spawn(this.girderType, this);
    const fresh = this.scrapeAway();
    spawnPlasma(fresh ?? t ?? this, 400, temperature);
  }
  ignite(temp: number) {
    if (temp > 300) this.plasmaBurn(temp);
  }
  override temperatureExpose(_air: unknown, temp: number) {
    if (temp > 300) this.plasmaBurn(temp);
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (P.isType("/obj/item/projectile/beam")) this.plasmaBurn(2500);
    else if (P.isType("/obj/item/projectile/ion")) this.plasmaBurn(500);
    return super.bulletAct(P, defZone);
  }
}

export class PlasmaFloor extends Floor {
  override type = "/turf/open/floor/mineral/plasma";
  override temperatureExpose(_air: unknown, temp: number) {
    if (temp > 300) this.plasmaBurn(temp);
  }
  override attackBy(item: Item, user: Mob) {
    const heat = heatOf(item);
    if (heat > 300) {
      adminNote(`Plasma flooring was ignited by ${user.ckey ?? user.name} at ${this.x},${this.y},${this.z}`);
      this.plasmaBurn(heat);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** PlasmaBurn(): the tile goes, twenty moles of hot plasma come out */
  plasmaBurn(temperature: number) {
    const fresh = this.changeTurf("/turf/open/floor/plating");
    spawnPlasma(fresh ?? this, 20, temperature);
  }
}

// ---- bananium ----
const nextHonk = new WeakMap<Atom, number>();
export class BananiumFloor extends Floor {
  override type = "/turf/open/floor/mineral/bananium";
  honk() {
    if ((nextHonk.get(this) ?? 0) >= Date.now()) return;
    this.playSound("sound/items/bikehorn.ogg", 50, true);
    nextHonk.set(this, Date.now() + 2000);
  }
  squeak() {
    if ((nextHonk.get(this) ?? 0) >= Date.now()) return;
    this.playSound("clownstep", 50, true);
    nextHonk.set(this, Date.now() + 1000);
  }
  override entered(thing: Movable, old: Atom | null) {
    super.entered(thing, old);
    if ((thing as Mob).isMob?.() && (thing as Mob & { stat?: number }).stat !== undefined) this.squeak();
  }
  override attackBy(item: Item, user: Mob) {
    const r = super.attackBy(item, user);
    if (!r) this.honk();
    return r;
  }
  override attackHand(user: Mob) {
    const r = super.attackHand(user);
    if (!r) this.honk();
    return r;
  }
}

// ---- wood ----
export class WoodWall extends Wall {
  override type = "/turf/closed/wall/mineral/wood";
  override attackBy(item: Item, user: Mob) {
    if (item.sharpness && item.force) {
      let duration = (48 / item.force) * 2;
      if (item.isType("/obj/item/hatchet") || item.isType("/obj/item/twohanded/fireaxe")) duration /= 4;
      void user.doAfter(duration * 10, this).then((ok) => {
        if (ok && !this.destroyed && this.isType("/turf/closed/wall/mineral/wood")) this.dismantleWall(false, false);
      });
      return true;
    }
    return super.attackBy(item, user);
  }
}

// ---- alien alloy ----
export class AbductorFloor extends Floor {
  override type = "/turf/open/floor/mineral/abductor";
  override initialize() {
    super.initialize();
    this.iconState = `alienpod${1 + Math.floor(Math.random() * 9)}`;
  }
  override breakTile() {}
  override burnTile() {}
}

registerType("/turf/closed/wall/mineral/uranium", UraniumWall);
registerType("/turf/closed/wall/mineral/plasma", PlasmaWall);
registerType("/turf/closed/wall/mineral/wood", WoodWall);
registerType("/turf/open/floor/mineral/uranium", UraniumFloor);
registerType("/turf/open/floor/mineral/plasma", PlasmaFloor);
registerType("/turf/open/floor/mineral/bananium", BananiumFloor);
registerType("/turf/open/floor/mineral/abductor", AbductorFloor);
