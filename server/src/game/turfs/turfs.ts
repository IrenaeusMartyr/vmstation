// Turfs! Space, floors, walls, lava, the whole floor plan.
// Ported from code/game/turfs/** (the parts that actually do things)
import type { Overlay } from "@vmstation/shared";
import { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { escapeHtml } from "../../engine/atom";
import { HULK_SHOUTS } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { smoothIcon, smoothNeighbors, type Smoothable } from "../smoothing";
import { Living } from "../mobs/living";
import { prob, pick } from "../util";
import type { GasMixture } from "../atmos/gas";
import { Trait } from "../../engine/traits";

export class OpenTurf extends Turf {
  override type = "/turf/open";
  override density = false;
  /** decals (tiles, warning stripes) baked onto the floor. The original used an element for this */
  decals: Overlay[] = [];
  /** Slipperiness: 0 dry, 1 water, 2 lube, 3 ice */
  wetness = 0;
  wetUntil = 0;
  /** footstep sound category */
  override footstep: string | null = "floor";
  initialGasMix = "o2=22;n2=82;TEMP=293.15";
  /** turf/open/rad_act: radiation turns CO2 and oxygen into pluoxium, conserving matter */
  override radAct(pulse: number) {
    const air = (this as unknown as { air?: GasMixture }).air;
    if (!air) return;
    const co2 = air.get("co2"), o2 = air.get("o2");
    if (!co2 || !o2) return;
    pulse = Math.min(pulse, co2 * 1000, o2 * 2000);
    air.set("co2", Math.max(co2 - pulse / 1000, 0));
    air.set("o2", Math.max(o2 - pulse / 2000, 0));
    air.set("pluox", air.get("pluox") + pulse / 4000);
  }
  /** burnt/broken floors */
  broken = false;
  burnt = false;
  /** Can a mob fall into this (chasms) */
  canFallInto = false;
  /** The air on this tile (space holds an immutable vacuum) */
  air?: GasMixture;
  /** For spacewind: the largest pressure difference pushing out of this tile this cycle, and its direction */
  pressureDifference = 0;
  pressureDirection = 0;
  excitedGroup: import("../atmos/air").ExcitedGroup | null = null;
  excited = false;
  atmosCooldown = 0;
  /** Air reverts to initial_gas_mix over time (lavaland) */
  planetaryAtmos = false;
  /** atmos_overlay_types: the visible gas overlays */
  gasOverlay?: { state: string; alpha: number }[];
  /** active_hotspot: the fire on this tile, if burning */
  hotspot?: import("../atmos/air").Hotspot | null;

  override buildOverlays(): Overlay[] {
    const o = [...this.decals];
    for (const g of this.gasOverlay ?? []) o.push({ icon: "icons/effects/atmospherics", state: g.state, alpha: g.alpha, layer: 4 });
    if (this.wetness && this.wetUntil > Date.now()) o.push({ icon: "icons/effects/water", state: this.wetness >= 3 ? "ice_floor" : "wet_floor_static", layer: 0.5 });
    return o;
  }

  /** Make the floor slippery for a while (deciseconds) */
  makeWet(level: number, ds: number) {
    this.wetness = Math.max(this.wetness, level);
    this.wetUntil = Math.max(this.wetUntil, Date.now() + ds * 100);
    this.updateIcon();
    this.addTimer(() => {
      if (Date.now() >= this.wetUntil) {
        this.wetness = 0;
        this.updateIcon();
      }
    }, ds + 1);
  }

  override entered(thing: Movable, oldLoc: import("../../engine/atom").Atom | null) {
    super.entered(thing, oldLoc);
    if (thing instanceof Living && this.wetness && this.wetUntil > Date.now()) this.trySlip(thing);
  }

  trySlip(mob: Living) {
    if (mob.lying || mob.buckledTo) return;
    const shoes = (mob as any).slots?.shoes;
    // NOSLIP clothing (galoshes, magboots) is clothing_flags 1<<4
    const noslip = shoes?.noslip || (Number(shoes?.clothingFlags ?? 0) & 16) !== 0 || mob.hasTrait(Trait.NoSlip);
    if (this.wetness === 1) {
      // Water: walking is safe, running isn't
      if (mob.moveIntent === "walk" || noslip || mob.hasTrait(Trait.NoSlipWater)) return;
      mob.toChat("<span class='notice'>You slipped on the wet floor!</span>");
      world.events.emit("slipped", mob);
      mob.knockdown(40);
      mob.playSound("sound/misc/slip.ogg", 50, true);
      return;
    }
    if (this.wetness >= 2 && !(noslip && this.wetness === 3)) {
      // lube. You're going for a ride
      mob.toChat("<span class='notice'>You slipped!</span>");
      world.events.emit("slipped", mob);
      mob.knockdown(this.wetness === 2 ? 70 : 40);
      mob.playSound("sound/misc/slip.ogg", 50, true);
      if (this.wetness === 2) {
        const dest = this.getStep(mob.dir)?.getStep(mob.dir)?.getStep(mob.dir);
        if (dest) mob.throwAt(dest, 4, 1, null);
      }
    }
  }

  override examine(user: Mob): string[] {
    const l = super.examine(user);
    if (this.broken) l.push("<span class='warning'>It looks broken.</span>");
    if (this.burnt) l.push("<span class='warning'>It looks burnt.</span>");
    return l;
  }
}

/** space. Cold, dark, and full of carp */
/** level traits that are crosslinked through space */
export const SPACE_LINKED = ["station", "space"];

export class Space extends OpenTurf {
  override type = "/turf/open/space";
  override footstep = null;
  override intact = false;
  override temperature = 2.7;

  override initialize() {
    super.initialize();
    // Same as SPACE_ICON_STATE in the original
    this.iconState = String(Math.abs((this.x + this.y) ^ (~(this.x * this.y) + this.z)) % 25);
    this.icon = "icons/turf/space";
    this.plane = -95;
    this.layer = 1.8;
  }

  /** Drifting off the edge of space takes you to another space level, like the original's crosslinked z-levels */
  override entered(thing: Movable, oldLoc: import("../../engine/atom").Atom | null) {
    super.entered(thing, oldLoc);
    if (thing.anchored || thing.isType("/obj/effect") || thing.isType("/mob/dead") || world.loading) return;
    const lvl = world.level(this.z);
    if (!lvl || !SPACE_LINKED.includes(lvl.trait)) return;
    const edge = this.x <= 1 || this.y <= 1 || this.x >= lvl.width || this.y >= lvl.height;
    if (!edge) return;
    const others = world.levels.filter((l) => SPACE_LINKED.includes(l.trait) && l.z !== this.z);
    if (!others.length) return;
    const to = pick(others);
    // Come out the opposite side, a few tiles in so you don't bounce straight back
    const fx = (v: number, max: number, toMax: number) => (v <= 1 ? toMax - 3 : v >= max ? 4 : Math.round((v / max) * toMax));
    const dest = world.turfAt(fx(this.x, lvl.width, to.width), fx(this.y, lvl.height, to.height), to.z);
    if (dest && !dest.density) thing.forceMove(dest);
  }

  override attackBy(item: Item, user: Mob): boolean {
    // Building lattice / catwalks / floor in space
    if (item.isType("/obj/item/stack/rods")) {
      if (this.locate("/obj/structure/lattice")) return false;
      if ((item as any).use?.(1)) {
        world.spawn("/obj/structure/lattice", this);
        user.toChat("<span class='notice'>You construct a lattice.</span>");
        this.playSound("sound/weapons/genhit.ogg", 50, true);
      }
      return true;
    }
    if (item.isType("/obj/item/stack/tile/plasteel")) {
      const l = this.locate("/obj/structure/lattice");
      if (!l) {
        user.toChat("<span class='warning'>The plating is going to need some support! Place metal rods first.</span>");
        return true;
      }
      if ((item as any).use?.(1)) {
        l.qdel();
        this.playSound("sound/weapons/genhit.ogg", 50, true);
        user.toChat("<span class='notice'>You build a floor.</span>");
        this.changeTurf("/turf/open/floor/plating");
      }
      return true;
    }
    return false;
  }
}

export class Floor extends OpenTurf {
  override type = "/turf/open/floor";
  /** The tile item you get back when you pry it */
  floorTile: string | null = "/obj/item/stack/tile/plasteel";
  brokenStates: string[] = ["damaged1", "damaged2", "damaged3", "damaged4", "damaged5"];
  burntStates: string[] = ["floorscorched1", "floorscorched2"];

  override initialize() {
    super.initialize();
    if (this.broken || this.burnt) this.updateIcon();
  }

  override updateIconState() {}

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.broken) o.push({ icon: "icons/turf/floors", state: this.brokenStates[this.x % this.brokenStates.length] ?? "damaged1", layer: 0.3 });
    if (this.burnt) o.push({ icon: "icons/turf/floors", state: this.burntStates[this.y % this.burntStates.length] ?? "floorscorched1", layer: 0.3 });
    return o;
  }

  breakTile() {
    if (this.broken || !this.floorTile) return;
    this.broken = true;
    this.updateIcon();
  }
  burnTile() {
    if (this.burnt || !this.floorTile) return;
    this.burnt = true;
    this.updateIcon();
  }

  /** Crowbar the tile off */
  crowbarAct(user: Mob, tool: Item) {
    if (!this.floorTile) return false;
    if (this.broken || this.burnt) {
      user.toChat("<span class='notice'>You remove the broken plating.</span>");
    } else {
      user.toChat("<span class='notice'>You remove the floor tile.</span>");
      world.spawn(this.floorTile, this);
    }
    tool.playSound("sound/items/crowbar.ogg", 80, true);
    this.changeTurf("/turf/open/floor/plating");
    return true;
  }

  override exAct(severity: number) {
    if (severity === 1) this.changeTurf("/turf/open/space");
    else if (severity === 2) {
      if (prob(40)) this.changeTurf("/turf/open/floor/plating");
      else this.breakTile();
    } else if (prob(50)) this.breakTile();
  }
}

export class Plating extends Floor {
  override type = "/turf/open/floor/plating";
  override floorTile = null;
  override intact = false;

  override attackBy(item: Item, user: Mob): boolean {
    if (item.isType("/obj/item/stack/tile")) {
      if (this.broken || this.burnt) {
        user.toChat("<span class='warning'>This section is too damaged to support a tile! Use a welder to fix the damage.</span>");
        return true;
      }
      const target = (item as any).turfType as string | undefined;
      if (target && (item as any).use?.(1)) {
        this.playSound("sound/weapons/genhit.ogg", 50, true);
        const placed = this.changeTurf(target) as Turf & { state?: number; updateIcon(): void };
        // a light tile keeps its condition (flickering, breaking, broken) on the floor
        const state = (item as { lightState?: number }).lightState;
        if (state !== undefined && "state" in placed) {
          placed.state = state;
          placed.updateIcon();
        }
      }
      return true;
    }
    if (item.isType("/obj/item/stack/rods") && !this.locate("/obj/structure/lattice")) {
      // Reinforced floor needs 2 rods
      if ((item as any).amount >= 2) {
        user.toChat("<span class='notice'>You begin reinforcing the floor...</span>");
        void user.doAfter(30, this).then((ok) => {
          if (ok && (item as any).use?.(2)) {
            this.changeTurf("/turf/open/floor/engine");
            this.playSound("sound/items/deconstruct.ogg", 80, true);
          }
        });
      }
      return true;
    }
    return false;
  }

  welderAct(user: Mob, tool: Item) {
    if (!this.broken && !this.burnt) return false;
    user.toChat("<span class='danger'>You fix some dents on the broken plating.</span>");
    tool.playSound("sound/items/welder.ogg", 80, true);
    this.broken = this.burnt = false;
    this.updateIcon();
    return true;
  }

  override crowbarAct() {
    return false;
  }
}

/** Asteroid sand, volcanic floor, snow: dig it with a shovel or pickaxe for a pile of sand (asteroid.dm) */
export class AsteroidFloor extends Plating {
  override type = "/turf/open/floor/plating/asteroid";
  dug = false;
  environmentType = "asteroid";
  digResult = "/obj/item/stack/ore/glass/basalt";
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.environmentType = String(v.environmentType ?? "asteroid");
    const d = v.digResult as { $type?: string } | string | undefined;
    this.digResult = (typeof d === "string" ? d : d?.$type) ?? this.digResult;
    if (prob(Number(v.floorVariance ?? 20))) this.iconState = `${this.environmentType}${Math.floor(Math.random() * 13)}`;
  }
  override breakTile() {}
  override burnTile() {}
  canDig(user: Mob | null) {
    if (!this.dug) return true;
    user?.toChat("<span class='notice'>Looks like someone has dug here already.</span>");
    return false;
  }
  /** getDug() */
  getDug() {
    const pile = world.spawn<Item & { amount: number }>(this.digResult, this);
    pile.amount = 5;
    pile.updateIcon?.();
    if (resolvedVars(this.type).postdigIconChange !== false) this.iconState = `${this.environmentType}_dug`;
    this.lightRange = 0;
    this.dug = true;
    this.changed();
  }
  override attackBy(item: Item, user: Mob): boolean {
    if (item.toolBehaviour === "shovel" || item.toolBehaviour === "mining") {
      if (!this.canDig(user) || !user.loc?.isTurf()) return true;
      user.toChat("<span class='notice'>You start digging...</span>");
      item.playSound(item.usesound ?? "sound/effects/shovel_dig.ogg", 50, true);
      void user.doAfter(40, this).then((ok) => {
        if (!ok || !this.canDig(user)) return;
        user.toChat("<span class='notice'>You dig a hole.</span>");
        this.getDug();
      });
      return true;
    }
    // An ore satchel scoops up the ore lying here
    if (item.isType("/obj/item/storage/bag/ore")) {
      for (const o of [...this.contents]) if (o.isType("/obj/item/stack/ore")) (item as Item & { storageInsert?(i: Item, u: Mob | null, s: boolean): boolean }).storageInsert?.(o as Item, null, true);
      return true;
    }
    // No tiling sand
    if (item.isType("/obj/item/stack/tile")) return true;
    return super.attackBy(item, user);
  }
  override exAct() {}
}

/** Reinforced floor: rods wrenched into the plating. Doesn't break, burn or pry; wrench the rods back out (reinf_floor.dm) */
export class EngineFloor extends Floor {
  override type = "/turf/open/floor/engine";
  override floorTile = "/obj/item/stack/rods";
  override breakTile() {}
  override burnTile() {}
  override crowbarAct() {
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>The reinforcement rods are <b>wrenched</b> firmly in place.</span>");
    return l;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/stack/tile")) return true;
    return super.attackBy(item, user);
  }
  wrenchAct(user: Mob, tool: Item) {
    user.toChat("<span class='notice'>You begin removing rods...</span>");
    tool.playSound("sound/items/ratchet.ogg", 80, true);
    void user.doAfter(30, this).then((ok) => {
      if (!ok || this.destroyed || !this.isType("/turf/open/floor/engine")) return;
      const rods = world.spawn<Item & { amount: number }>("/obj/item/stack/rods", this);
      rods.amount = 2;
      rods.updateIcon?.();
      this.changeTurf("/turf/open/floor/plating");
    });
    return true;
  }
  override exAct(severity: number) {
    for (const c of [...this.contents]) c.exAct(severity);
    if (severity === 1) {
      if (prob(80)) this.changeTurf(prob(50) ? "/turf/open/floor/plating" : "/turf/open/space");
      else if (prob(50)) this.changeTurf("/turf/open/space");
      else this.changeTurf("/turf/open/floor/plating");
    } else if (severity === 2 && prob(50)) this.changeTurf("/turf/open/floor/plating");
  }
}

/** Holodeck floors (holodeck/turfs.dm): a hologram can't be pried, broken or burnt */
export class HoloFloor extends Floor {
  override type = "/turf/open/floor/holofloor";
  override initialize() {
    super.initialize();
    if (this.isType("/turf/open/floor/holofloor/asteroid")) this.iconState = `asteroid${Math.floor(Math.random() * 13)}`;
    else if (this.isType("/turf/open/floor/holofloor/basalt") && prob(15)) this.iconState = `basalt${Math.floor(Math.random() * 13)}`;
    else if (this.isType("/turf/open/floor/holofloor/hyperspace")) this.iconState = `speedspace_ns_${((this.x + 5 * this.y + ((this.y % 2) + 1) * 7) % 15) + 1}`;
    else if (this.isType("/turf/open/floor/holofloor/space")) this.iconState = String(Math.abs((this.x + this.y) ^ (~(this.x * this.y) + this.z)) % 25);
  }
  override attackBy() {
    return true;
  }
  override crowbarAct() {
    return true;
  }
  wrenchAct() {
    return true;
  }
  screwdriverAct() {
    return true;
  }
  welderAct() {
    return true;
  }
  override breakTile() {}
  override burnTile() {}
}

/** Floors that are just a different texture with the same behaviour, the typetree gives them their icon */
export class CarpetFloor extends Floor implements Smoothable {
  override type = "/turf/open/floor/carpet";
  smooth = 1;
  canSmoothWith: string[] | null = null;
  smoothCorners?: Overlay[];
  override initialize() {
    super.initialize();
    smoothIcon(this);
  }
  neighbourChanged() {
    smoothIcon(this);
  }
  override buildOverlays() {
    return [...(this.smoothCorners ?? []), ...super.buildOverlays()];
  }
  override updateIconState() {
    if (this.smoothCorners) this.iconState = "";
  }
}

export class ClosedTurf extends Turf {
  override type = "/turf/closed";
  override density = true;
  protected override _opacity = true;
  override blocksAir = true;
}

/** walls. Smoothable, deconstructable, explodeable */
export class Wall extends ClosedTurf implements Smoothable {
  override type = "/turf/closed/wall";
  smooth = 1;
  canSmoothWith: string[] | null = null;
  smoothCorners?: Overlay[];
  /** What you get when you take it apart */
  sheetType = "/obj/item/stack/sheet/metal";
  sheetAmount = 2;
  girderType = "/obj/structure/girder";
  /** How long welding through it takes (deciseconds) */
  slicingDuration = 100;
  hardness = 40;
  explosionBlock = 1;
  /** Posters, signs, etc. */

  override initialize() {
    super.initialize();
    smoothIcon(this);
  }

  lateInitialize() {
    smoothIcon(this);
  }

  neighbourChanged() {
    smoothIcon(this);
  }

  afterChangeTurf() {
    smoothNeighbors(this);
  }

  override updateIconState() {
    if (this.smoothCorners) this.iconState = "";
  }

  override buildOverlays(): Overlay[] {
    return this.smoothCorners ?? [];
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>The outer plating is <b>welded</b> firmly in place.</span>");
    return l;
  }

  async welderAct(user: Mob, tool: Item) {
    if (!(tool as any).isOn?.()) return false;
    user.toChat(`<span class='notice'>You begin slicing through the outer plating...</span>`);
    if (!(await tool.useTool(this, user, this.slicingDuration, 100))) return true;
    if (this.destroyed) return true;
    user.toChat(`<span class='notice'>You remove the outer plating.</span>`);
    this.dismantle(true);
    return true;
  }

  /** dent_decals: bullet holes and impact marks, at most MAX_DENT_DECALS (15) */
  dentDecals: Overlay[] = [];
  /** add_dent(): WALL_DENT_HIT (1) leaves an impact mark, WALL_DENT_SHOT (2) a bullet hole */
  addDent(denttype: number, x = Math.floor(Math.random() * 17) - 8, y = Math.floor(Math.random() * 17) - 8) {
    if (this.dentDecals.length >= 15) return;
    const decal: Overlay = { icon: "icons/effects/effects", state: denttype === 2 ? "bullet_hole" : `impact${1 + Math.floor(Math.random() * 3)}`, px: x, py: y, layer: 0.5 };
    this.dentDecals.push(decal);
    this.addOverlay(decal);
  }

  /** blob_act(): half the time the wall comes down, otherwise it's dented */
  override blobAct() {
    if (prob(50)) this.dismantle(true);
    else this.addDent(1);
    return undefined;
  }

  /** attack_hulk(): a chance in its hardness to tear it down, otherwise a dent */
  override attackHulk(user: Mob, _doesAttackAnimation = false): boolean {
    super.attackHulk(user, true);
    const T = this as Turf;
    if (prob(this.hardness)) {
      T.playSound("sound/effects/meteorimpact.ogg", 100, true);
      user.say(HULK_SHOUTS[Math.floor(Math.random() * HULK_SHOUTS.length)]);
      this.dismantle(true);
    } else {
      T.playSound("sound/effects/bang.ogg", 50, true);
      this.addDent(1);
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} smashes ${escapeHtml(T.name)}!</span>`, `<span class='danger'>You smash ${escapeHtml(T.name)}!</span>`, "<span class='italics'>You hear a booming smash!</span>");
    }
    // A superheated clockwork wall burns the hand that hits it
    if (T.isType("/turf/closed/wall/clockwork") && (T as Turf & { heated?: boolean }).heated) {
      user.toChat("<span class='userdanger'>The wall is searing hot to the touch!</span>");
      (user as Mob & { adjustFireLoss?(n: number): unknown }).adjustFireLoss?.(5);
      T.playSound("sound/machines/fryer/deep_fryer_emerge.ogg", 50, true);
    }
    return true;
  }
  dismantle(disassembled: boolean) {
    const t = this as Turf;
    if (disassembled) world.spawn(this.girderType, t);
    else world.spawn("/obj/structure/girder/displaced", t);
    const sheet = world.spawn(this.sheetType, t) as any;
    if (sheet && "amount" in sheet) sheet.amount = this.sheetAmount;
    this.playSound("sound/items/welder.ogg", 100, true);
    const fresh = this.scrapeAway();
    smoothNeighbors(fresh);
  }

  override exAct(severity: number) {
    if (severity === 1) {
      this.changeTurf("/turf/open/space");
      return;
    }
    if (severity === 2) {
      if (prob(50)) this.dismantle(false);
      return;
    }
    if (prob(this.hardness / 4)) this.dismantle(false);
  }

  override attackHand(user: Mob): boolean {
    // Knocking on walls. Very important feature
    user.changeNextMove(8);
    user.visibleMessage(`${escapeHtml(user.name)} knocks on ${escapeHtml(this.name)}.`, `<span class='notice'>You knock on ${escapeHtml(this.name)}.</span>`, undefined, user);
    this.playSound("sound/effects/bang.ogg", 10, true);
    return true;
  }

  override attackBy(item: Item, user: Mob): boolean {
    // Putting posters and signs on walls goes through the item's afterAttack, so nothing here
    return false;
  }
}

export class RWall extends Wall {
  override type = "/turf/closed/wall/r_wall";
  override sheetType = "/obj/item/stack/sheet/plasteel";
  override girderType = "/obj/structure/girder/reinforced";
  override hardness = 10;
  override slicingDuration = 200;
  /** Deconstruction stage. 0 = intact. The original had 7 steps, we keep them */
  dState = 0;

  override async welderAct(user: Mob, tool: Item) {
    // R walls need the full song and dance: wirecutters, screwdriver, welder, crowbar, wrench, welder, crowbar
    if (this.dState !== 2 && this.dState !== 5) {
      user.toChat("<span class='warning'>This wall is too sturdy to slice through right now!</span>");
      return true;
    }
    if (!(tool as any).isOn?.()) return false;
    user.toChat("<span class='notice'>You begin slicing through the metal...</span>");
    if (!(await tool.useTool(this, user, 60, 100)) || this.destroyed) return true;
    this.dState++;
    user.toChat("<span class='notice'>You slice through the metal.</span>");
    return true;
  }
  async rStep(user: Mob, tool: Item, needed: number, msg: string, sound: string, delay: number) {
    if (this.dState !== needed) return false;
    if (delay && !(await tool.useTool(this, user, delay, 80))) return true;
    if (this.destroyed || this.dState !== needed) return true;
    this.dState++;
    tool.playSound(sound, 80, true);
    user.toChat(`<span class='notice'>${msg}</span>`);
    if (this.dState >= 7) this.dismantle(true);
    return true;
  }
  wirecutterAct(user: Mob, tool: Item) {
    return this.rStep(user, tool, 0, "You cut the outer grille.", "sound/items/wirecutter.ogg", 0);
  }
  screwdriverAct(user: Mob, tool: Item) {
    return this.rStep(user, tool, 1, "You unsecure the support lines.", "sound/items/screwdriver.ogg", 40);
  }
  crowbarAct(user: Mob, tool: Item) {
    return this.dState === 3 ? this.rStep(user, tool, 3, "You pry off the cover.", "sound/items/crowbar.ogg", 100) : this.rStep(user, tool, 6, "You pry off the outer sheath.", "sound/items/crowbar.ogg", 100);
  }
  wrenchAct(user: Mob, tool: Item) {
    return this.rStep(user, tool, 4, "You remove the bolts anchoring the support rods.", "sound/items/ratchet.ogg", 40);
  }
  override examine(user: Mob) {
    const l = Turf.prototype.examine.call(this, user);
    const stages = ["The outer <b>grille</b> is fully intact.", "The outer grille has been cut, and the support lines are <b>screwed</b> securely to the outer cover.",
      "The support lines have been unscrewed, and the metal cover is <i>welded</i> firmly in place.", "The metal cover has been sliced through, and is <b>connected loosely</b> to the girder.",
      "The metal cover has been pried away, and the support rods are <b>bolted</b> to the girder.", "The support rods have been unbolted, and are <i>welded</i> firmly to the girder.",
      "The support rods have been sliced through, and the outer sheath is <b>connected loosely</b> to the girder."];
    l.push(`<span class='notice'>${stages[this.dState] ?? ""}</span>`);
    return l;
  }
  override exAct(severity: number) {
    if (severity === 1) {
      if (prob(50)) this.changeTurf("/turf/open/space");
      else this.dismantle(false);
    } else if (severity === 2 && prob(this.hardness)) this.dismantle(false);
  }
}

/** Rock with its own drilling rules (gibtonite, mining/gibtonite.ts): return true to take over */
export const mineralHooks: { attackBy?: (m: Mineral, item: Item, user: Mob) => boolean; drilled?: (m: Mineral, user: Mob | null, byExplosion: boolean) => boolean } = {};

/** asteroid/lavaland rock. Mine it with a pickaxe/drill */
export class Mineral extends ClosedTurf implements Smoothable {
  override type = "/turf/closed/mineral";
  smooth = 1;
  canSmoothWith: string[] | null = null;
  smoothCorners?: Overlay[];
  mineralType: string | null = null;
  mineAmount = 1;
  /** What a mining scanner pings this rock as ("rock_Iron" etc). Empty = boring rock */
  scanState = "";
  /** Sheet the scan state is on, when it isn't icons/effects/ore_visuals (clay and adamantine) */
  scanIcon: string | null = null;
  turfType = "/turf/open/floor/plating/asteroid/airless";
  override initialize() {
    super.initialize();
    if (this.isType("/turf/closed/mineral/gibtonite")) {
      this.gibtoniteStage = 0;
      this.detTime = 8 + Math.floor(Math.random() * 3);
    }
    smoothIcon(this);
  }
  neighbourChanged() {
    smoothIcon(this);
  }
  override updateIconState() {
    if (this.smoothCorners) this.iconState = "";
  }
  override buildOverlays(): Overlay[] {
    const o = [...(this.smoothCorners ?? [])];
    // gibtonite: lit while it counts down, dark once it's defused
    if (this.gibtoniteStage === 1) o.push({ icon: "icons/turf/smoothrocks", state: "rock_Gibtonite_active", layer: 0.5 });
    if (this.gibtoniteStage === 2) o.push({ icon: "icons/turf/smoothrocks", state: "rock_Gibtonite_inactive", layer: 0.5 });
    return o;
  }
  /** gibtonite: unstruck 0, active 1, stable 2, detonated 3 (null for ordinary rock) */
  gibtoniteStage: number | null = null;
  detTime = 8;
  override async attackBy(item: Item, user: Mob) {
    mineralHooks.attackBy?.(this, item, user);
    if (!item.isTool("mining")) return false;
    if (user.doAfters.length) return true;
    user.toChat(`<span class='notice'>You start picking...</span>`);
    // Dwarfs (their alcohol vessel) dig twice as fast, tgstation PR #27761
    const dwarf = user.contents.some((c) => c.isType("/obj/item/organ/alcoholvessel"));
    if (!(await item.useTool(this, user, dwarf ? 20 : 40))) return true;
    if (this.destroyed) return true;
    this.gets_drilled(user);
    return true;
  }
  gets_drilled(user: Mob | null, byExplosion = false) {
    if (mineralHooks.drilled?.(this, user, byExplosion)) return;
    const ore = this.mineralType;
    world.events.emit("mineralDrilled", this, ore, user);
    const t = this.changeTurf(this.turfType);
    if (ore) for (let i = 0; i < this.mineAmount; i++) world.spawn(ore, t);
    t.playSound("sound/effects/break_stone.ogg", 50, true);
    smoothNeighbors(t);
    void user;
  }
  override exAct(severity: number) {
    if (severity <= 2 || prob(50)) this.gets_drilled(null, true);
  }
}

/** lava. don't. */
export class Lava extends OpenTurf {
  override type = "/turf/open/lava";
  override footstep: string | null = "lava";
  override entered(thing: Movable, oldLoc: import("../../engine/atom").Atom | null) {
    super.entered(thing, oldLoc);
    this.burnStuff(thing);
  }
  burnStuff(thing: Movable) {
    if (thing.throwing) return;
    if (thing instanceof Living) {
      if (thing.hasTrait(Trait.Lavaproof) || thing.hasTrait(Trait.ResistHeat)) return;
      if (thing.traits.has("flying" as Trait)) return; // Flight packs and the like
      thing.adjustFireLoss(20);
      thing.adjustFireStacks(20);
      thing.igniteMob();
      thing.toChat("<span class='userdanger'>You're burning in the lava!</span>");
    } else if ((thing as any).resistanceFlags !== undefined && !((thing as any).resistanceFlags & 1)) {
      if (prob(30)) thing.qdel();
    }
  }
}

export class Chasm extends OpenTurf {
  override type = "/turf/open/chasm";
  override canFallInto = true;
  override entered(thing: Movable, oldLoc: import("../../engine/atom").Atom | null) {
    super.entered(thing, oldLoc);
    if (thing.throwing || (thing as any).isType?.("/obj/effect")) return;
    if (thing instanceof Living) {
      // A jaunter on the belt can pull you out before you go over
      const out = { saved: false };
      world.events.emit("chasmFall", thing, out);
      if (out.saved) return;
      thing.visibleMessage(`<span class='boldwarning'>${escapeHtml(thing.name)} falls into ${escapeHtml(this.name)}!</span>`);
      thing.addTimer(() => {
        if (thing.loc === this) {
          thing.death();
          thing.forceMove(null);
        }
      }, 15);
    } else if ((thing as any).anchored === false) thing.qdel();
  }
}

registerType("/turf", Turf);
registerType("/turf/open", OpenTurf);
registerType("/turf/open/space", Space);
registerType("/turf/open/floor", Floor);
registerType("/turf/open/floor/plating", Plating);
registerType("/turf/open/floor/carpet", CarpetFloor);
registerType("/turf/open/floor/plating/asteroid", AsteroidFloor);
registerType("/turf/open/floor/engine", EngineFloor);
registerType("/turf/open/floor/holofloor", HoloFloor);
registerType("/turf/closed", ClosedTurf);
registerType("/turf/closed/wall", Wall);
registerType("/turf/closed/wall/r_wall", RWall);
registerType("/turf/closed/mineral", Mineral);
registerType("/turf/open/lava", Lava);
registerType("/turf/open/chasm", Chasm);
void pick;
