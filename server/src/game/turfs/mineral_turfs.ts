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
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { explosionSourceOf } from "../explosion";
import type { Bombcore } from "../machinery/syndicatebomb";
import { Wall, Floor } from "./turfs";
import { radiationPulse } from "../radiation";
import { airOf, airUpdate } from "../atmos/air";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
export const heatOf = (i: Item) => Math.max(i.heat ?? 0, (i as Item & { isHot?(): number }).isHot?.() ?? 0, (i as Item & { welding?: boolean }).welding ? 3800 : 0, (i as Item & { lit?: boolean }).lit ? 1000 : 0);
function adminNote(msg: string) {
  log(LogCategory.Game, msg);
  for (const p of world.clients()) if (p.isAdmin()) p.toChat(`<span class='adminnotice'>${e(msg)}</span>`);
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

/** /turf/open/floor/mineral: breaks into its own damaged look, and keeps to the looks its type lists */
export class MineralFloor extends Floor {
  override type = "/turf/open/floor/mineral";
  icons: string[] = [];
  override initialize() {
    this.brokenStates ??= [`${initial<string>(this.type, "iconState") ?? ""}_dam`];
    super.initialize();
  }
  override updateIconState() {
    if (!this.broken && !this.burnt && !this.icons.includes(this.iconState)) this.iconState = initial<string>(this.type, "iconState") ?? "";
  }
}

// ---- uranium ----
export class UraniumWall extends Wall {
  override type = "/turf/closed/wall/mineral/uranium";
  lastEvent = 0;
  active = false;
  /** radiate(): a pulse, then the uranium walls about it join in */
  radiate() {
    if (this.active || world.time <= this.lastEvent + 15) return;
    this.active = true;
    radiationPulse(this, 40);
    for (const T of world.turfsInRange(this, 1)) if (T !== this && T instanceof UraniumWall) T.radiate();
    this.lastEvent = world.time;
    this.active = false;
  }
  override attackHand(user: Mob) {
    this.radiate();
    return super.attackHand(user);
  }
  override attackBy(item: Item, user: Mob) {
    this.radiate();
    return super.attackBy(item, user);
  }
  override bumpedBy(thing: Movable) {
    this.radiate();
    super.bumpedBy(thing);
  }
}

export class UraniumFloor extends MineralFloor {
  override type = "/turf/open/floor/mineral/uranium";
  lastEvent = 0;
  active = false;
  /** radiate() */
  radiate() {
    if (this.active || world.time <= this.lastEvent + 15) return;
    this.active = true;
    radiationPulse(this, 10);
    for (const T of world.turfsInRange(this, 1)) if (T !== this && T instanceof UraniumFloor) T.radiate();
    this.lastEvent = world.time;
    this.active = false;
  }
  override entered(thing: Movable, old: Atom | null) {
    super.entered(thing, old);
    if (thing.isType("/mob")) this.radiate();
  }
  override attackHand(user: Mob) {
    const r = super.attackHand(user);
    if (!r) this.radiate();
    return r;
  }
  override attackPaw(user: Mob) {
    const r = super.attackPaw(user);
    if (!r) this.radiate();
    return r;
  }
  override attackBy(item: Item, user: Mob) {
    const r = super.attackBy(item, user);
    if (!r) this.radiate();
    return r;
  }
}

// ---- plasma ----
export class PlasmaWall extends Wall {
  override type = "/turf/closed/wall/mineral/plasma";
  override attackBy(item: Item, user: Mob) {
    const heat = heatOf(item);
    if (heat > 300) {
      adminNote(`Plasma wall ignited by ${user.userkey ?? user.name} at ${this.x},${this.y},${this.z}`);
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

export class PlasmaFloor extends MineralFloor {
  override type = "/turf/open/floor/mineral/plasma";
  override temperatureExpose(_air: unknown, temp: number) {
    if (temp > 300) this.plasmaBurn(temp);
  }
  override attackBy(item: Item, user: Mob) {
    const heat = heatOf(item);
    if (heat > 300) {
      adminNote(`Plasma flooring was ignited by ${user.userkey ?? user.name} at ${this.x},${this.y},${this.z}`);
      this.ignite(heat);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** PlasmaBurn(): the tile comes up, twenty moles of hot plasma come out */
  plasmaBurn(temperature: number) {
    const fresh = this.makePlating();
    spawnPlasma(fresh ?? this, 20, temperature);
  }
  ignite(temp: number) {
    if (temp > 300) this.plasmaBurn(temp);
  }
}

// ---- bananium ----
const nextHonk = new WeakMap<Atom, number>();
export class BananiumFloor extends MineralFloor {
  override type = "/turf/open/floor/mineral/bananium";
  honk() {
    if ((nextHonk.get(this) ?? 0) >= world.time) return;
    this.playSound("sound/items/bikehorn.ogg", 50, true);
    nextHonk.set(this, world.time + 20);
  }
  squeak() {
    if ((nextHonk.get(this) ?? 0) >= world.time) return;
    this.playSound("clownstep", 50, true);
    nextHonk.set(this, world.time + 10);
  }
  override entered(thing: Movable, old: Atom | null) {
    super.entered(thing, old);
    // Entered(var/mob/living/L): the living only, so a ghost passing over is silent
    if (thing.isType("/mob/living")) this.squeak();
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

// ---- plastitanium ----
/** /turf/closed/wall/mineral/plastitanium/explosive: a bomb going off nearby sets off the charge inside */
class ExplosiveWall extends Wall {
  override type = "/turf/closed/wall/mineral/plastitanium/explosive";
  override exAct(severity: number, target?: Atom) {
    if (explosionSourceOf(this.explosionId)?.isType("/obj/item/bombcore")) world.spawn<Bombcore>("/obj/item/bombcore/large", this).detonate();
    super.exAct(severity, target);
  }
}
registerType("/turf/closed/wall/mineral/plastitanium/explosive", ExplosiveWall);

// ---- alien alloy ----
export class AbductorFloor extends MineralFloor {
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
registerType("/turf/open/floor/mineral", MineralFloor);
registerType("/turf/open/floor/mineral/uranium", UraniumFloor);
registerType("/turf/open/floor/mineral/plasma", PlasmaFloor);
registerType("/turf/open/floor/mineral/bananium", BananiumFloor);
registerType("/turf/open/floor/mineral/abductor", AbductorFloor);
