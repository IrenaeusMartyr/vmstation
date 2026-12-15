// The clockwork cult's turfs. Ported from misc_floor.dm (the clockwork floor and Reebe's cogplate), misc_walls.dm (the
// clockwork wall and its superheating), reinf_floor.dm (the blood cult's engraved floor), open.dm (the servants' spawn
// room) and reebe_void.dm, with clock_overlay.dm's overlays that make them look ordinary to mesons.
import { Effect } from "../effects/effects";
import type { Turf } from "../../engine/turf";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { escapeHtml as e } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { SSobj, SSfastprocess } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Floor, Wall, EngineFloor, IndestructibleOpenTurf } from "./turfs";
import type { Mecha } from "../mecha/mecha";
import { Living } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { Stat } from "../../engine/mob";
import { isServant, clockState, ratvarAct } from "../antag/clockcult";
import { transferFingerprints } from "../forensics";
import { flashColor, pick, prob, rand } from "../util";
import { smoothIcon, smoothNeighbors, type Smoothable } from "../smoothing";

/** /obj/effect/clockwork/overlay: what clockwork walls and floors look like to mesons */
export class ClockworkOverlay extends Effect {
  override type = "/obj/effect/clockwork/overlay";
  override anchored = true;
  linked: Atom | null = null;
  override examine(user: Mob): string[] {
    return this.linked ? this.linked.examine(user) : super.examine(user);
  }
  override exAct(): boolean {
    return false;
  }
  override singularityAct(): number {
    return 0;
  }
  override singularityPull() {}
  override destroy() {
    this.linked = null;
    super.destroy();
  }
}

/** /obj/effect/clockwork/overlay/wall: smooths with its kind and brass false walls */
export class ClockworkWallOverlay extends ClockworkOverlay implements Smoothable {
  override type = "/obj/effect/clockwork/overlay/wall";
  smooth = 1;
  canSmoothWith = ["/obj/effect/clockwork/overlay/wall", "/obj/structure/falsewall/brass"];
  smoothCorners?: import("@vmstation/shared").Overlay[];
  override initialize() {
    super.initialize();
    smoothNeighbors(this);
    this.addTimer(() => smoothIcon(this), 1);
  }
  override destroy() {
    smoothNeighbors(this);
    super.destroy();
  }
}

/** /turf/open/floor/clockwork: slowly heals toxin damage on the servants standing on it */
export class ClockworkFloor extends Floor {
  override type = "/turf/open/floor/clockwork";
  droppedBrass = false;
  usesOverlay = true;
  realappearence: ClockworkOverlay | null = null;

  /** Bless(): who needs holy blessings when you have DADDY RATVAR? */
  override bless() {}

  override initialize() {
    super.initialize();
    if (this.usesOverlay) {
      world.spawn("/obj/effect/temp_visual/ratvar/floor", this);
      world.spawn("/obj/effect/temp_visual/ratvar/beam", this);
      this.realappearence = world.spawn<ClockworkOverlay>("/obj/effect/clockwork/overlay/floor", this);
      this.realappearence.linked = this;
    }
  }

  override destroy() {
    SSobj.processing.delete(this);
    if (this.usesOverlay && this.realappearence) {
      this.realappearence.qdel();
      this.realappearence = null;
    }
    super.destroy();
  }

  /** ReplaceWithLattice(): the lattice left behind is Ratvar's */
  override replaceWithLattice(): Turf {
    const T = super.replaceWithLattice();
    for (const L of [...T.contents]) if (L.isType("/obj/structure/lattice")) ratvarAct(L);
    return T;
  }

  override entered(AM: Movable, oldLoc: Atom | null) {
    super.entered(AM, oldLoc);
    SSobj.processing.add(this);
  }

  process(): unknown {
    if (!this.healservants()) return PROCESS_KILL;
    return undefined;
  }

  /** healservants(): true while anything living stands here */
  healservants(): boolean {
    let any = false;
    for (const L of this.contents) {
      if (!(L instanceof Living) || L.stat === Stat.Dead) continue;
      any = true;
      if (!isServant(L) || !L.getToxLoss()) continue;
      // fake a healing glow for servants
      const px = rand(-12, 12);
      const py = rand(-9, 0);
      for (const M of world.mobsInView(this)) {
        if (M.client && (isServant(M) || M instanceof Observer || M.stat === Stat.Dead)) {
          M.client.sendFx({ kind: "flick", id: this.id, icon: "icons/effects/effects", state: "heal", duration: 800, overlay: true, color: "#5A6068", px, py });
        }
      }
      L.adjustToxLoss(-3, true, true);
    }
    return any;
  }

  /** try_replace_tile(): brass doesn't swap out */
  override async tryReplaceTile(): Promise<void> {}

  /** crowbar_act(): painstakingly pried up, unless it's its own bottom */
  override crowbarAct(user: Mob, I: Item): boolean | Promise<boolean> {
    if (this.isOwnBaseturf()) return true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} begins slowly prying up ${e(this.name)}...</span>`, `<span class='notice'>You begin painstakingly prying up ${e(this.name)}...</span>`);
    return (async () => {
      if (await I.useTool(this, user, 70, 80)) {
        user.visibleMessage(`<span class='notice'>${e(user.name)} pries up ${e(this.name)}!</span>`, `<span class='notice'>You pry up ${e(this.name)}!</span>`);
        this.makePlating();
      }
      return true;
    })();
  }

  private isOwnBaseturf(): boolean {
    return Array.isArray(this.baseturfs) ? this.baseturfs.includes(this.type) : this.baseturfs === this.type;
  }

  /** make_plating(): a brass tile comes up the first time */
  override makePlating(): Turf | null {
    if (!this.droppedBrass) {
      world.spawn("/obj/item/stack/tile/brass", this);
      this.droppedBrass = true;
    }
    if (this.isOwnBaseturf()) return null;
    return super.makePlating();
  }

  /** narsie_act(): if it survives as clockwork, it flashes red */
  narsieFlash() {
    const previouscolor = this.color;
    this.color = "#960000";
    this.addTimer(() => {
      this.color = previouscolor;
      this.updateAtomColour();
    }, 8);
  }
}

/** /turf/closed/wall/clockwork: hard to break, and the Eminence can superheat it */
export class ClockworkWall extends Wall {
  override type = "/turf/closed/wall/clockwork";
  heated = false;
  realappearance: ClockworkOverlay | null = null;

  override initialize() {
    super.initialize();
    world.spawn("/obj/effect/temp_visual/ratvar/wall", this);
    world.spawn("/obj/effect/temp_visual/ratvar/beam", this);
    this.realappearance = world.spawn<ClockworkOverlay>("/obj/effect/clockwork/overlay/wall", this);
    this.realappearance.linked = this;
  }

  override destroy() {
    if (this.realappearance) {
      this.realappearance.qdel();
      this.realappearance = null;
    }
    if (this.heated) {
      const E = clockState.eminence as (Mob & { superheatedWalls: number }) | null;
      if (E) E.superheatedWalls--;
    }
    super.destroy();
  }

  /** ReplaceWithLattice(): the lattice left behind is Ratvar's */
  override replaceWithLattice(): Turf {
    const T = super.replaceWithLattice();
    for (const L of [...T.contents]) if (L.isType("/obj/structure/lattice")) ratvarAct(L);
    return T;
  }

  /** narsie_act(): if it survives as clockwork, it flashes red */
  narsieFlash() {
    const previouscolor = this.color;
    this.color = "#960000";
    this.addTimer(() => {
      this.color = previouscolor;
      this.updateAtomColour();
    }, 8);
  }

  /** dismantle_wall(): scraped away before what's on it is ejected */
  override dismantleWall(devastated = false, _explode = false): Turf {
    let T: Turf;
    if (devastated) {
      this.devastateWall();
      T = this.scrapeAway();
    } else {
      this.playSound("sound/items/welder.ogg", 100, true);
      const newgirder = this.breakWall();
      // maybe we want a gear!
      if (newgirder) transferFingerprints(this, newgirder);
      T = this.scrapeAway();
    }
    for (const O of [...T.contents]) {
      if (O.isType("/obj/structure/sign/poster")) (O as Atom & { rollAndDrop?(at: Atom): void }).rollAndDrop?.(T);
    }
    return T;
  }

  /** devastate_wall(): alloy shards */
  override devastateWall() {
    for (let i = 0; i < 2; i++) world.spawn("/obj/item/clockwork/alloy_shards/large", this);
    for (let i = 0; i < 2; i++) world.spawn("/obj/item/clockwork/alloy_shards/medium", this);
    for (let i = 0; i < 3; i++) world.spawn("/obj/item/clockwork/alloy_shards/small", this);
  }

  override attackHulk(user: Mob, doesAttackAnimation = false): boolean {
    const r = super.attackHulk(user, doesAttackAnimation);
    if (this.heated) {
      user.toChat("<span class='userdanger'>The wall is searing hot to the touch!</span>");
      (user as Mob & { adjustFireLoss?(n: number): unknown }).adjustFireLoss?.(5);
      this.playSound("sound/machines/fryer/deep_fryer_emerge.ogg", 50, true);
    }
    return r;
  }

  override mechMeleeAttack(M: Mecha): unknown {
    const r = super.mechMeleeAttack(M);
    if (this.heated) {
      M.occupant?.toChat(`<span class='userdanger'>The wall's intense heat completely reflects your ${e(M.name)}'s attack!</span>`);
      M.takeDamage(20, "burn");
    }
    return r;
  }

  /** turn_up_the_heat(): superheated, it's essentially impervious to smashing and much slower to cut */
  turnUpTheHeat() {
    if (!this.heated) {
      this.name = `superheated ${this.name}`;
      this.visibleMessage(`<span class='warning'>${e(this.name)} sizzles with heat!</span>`);
      this.playSound("sound/machines/fryer/deep_fryer_emerge.ogg", 50, true);
      this.heated = true;
      // Lower numbers are tougher
      this.hardness = -100;
      this.slicingDuration = 150;
      if (this.realappearance) this.realappearance.color = "#FFC3C3";
    } else {
      this.name = initial<string>(this.type, "name") ?? "clockwork wall";
      this.visibleMessage(`<span class='notice'>${e(this.name)} cools down.</span>`);
      this.heated = false;
      this.hardness = initial<number>(this.type, "hardness") ?? 10;
      this.slicingDuration = initial<number>(this.type, "slicingDuration") ?? 80;
      if (this.realappearance) this.realappearance.color = initial<string>(this.realappearance.type, "color") ?? null;
    }
  }
}

/** /turf/open/floor/engine/cult: the blood cult's engraved floor */
export class CultEngineFloor extends EngineFloor {
  override type = "/turf/open/floor/engine/cult";
  realappearance: ClockworkOverlay | null = null;

  override initialize() {
    super.initialize();
    world.spawn("/obj/effect/temp_visual/cult/turf/floor", this);
    this.realappearance = world.spawn<ClockworkOverlay>("/obj/effect/clockwork/overlay/floor/bloodcult", this);
    this.realappearance.linked = this;
  }

  override destroy() {
    this.beRemoved();
    super.destroy();
  }

  override changeTurf(path: string, vars?: Record<string, unknown>, flags = 0, newBaseturfs?: string | string[]): Turf {
    if (path !== this.type) this.beRemoved();
    return super.changeTurf(path, vars, flags, newBaseturfs);
  }

  /** be_removed() */
  beRemoved() {
    this.realappearance?.qdel();
    this.realappearance = null;
  }

  /** Conceal Presence leaves only the plating to see */
  conceal() {
    if (this.realappearance) this.realappearance.alpha = 0;
  }
  reveal() {
    if (this.realappearance) this.realappearance.alpha = 255;
  }
}

/** /turf/open/indestructible/clock_spawn_room: living servants standing on it are sent to the servant spawns */
export class ClockSpawnRoom extends IndestructibleOpenTurf {
  override type = "/turf/open/indestructible/clock_spawn_room";
  override entered(AM: Movable, oldLoc: Atom | null) {
    super.entered(AM, oldLoc);
    SSfastprocess.processing.add(this);
  }
  override destroy() {
    SSfastprocess.processing.delete(this);
    super.destroy();
  }
  process(): unknown {
    if (!this.portServants()) return PROCESS_KILL;
    return undefined;
  }
  /** port_servants() */
  portServants(): boolean {
    let any = false;
    for (const L of [...this.contents]) {
      if (!(L instanceof Living) || !isServant(L) || L.stat === Stat.Dead) continue;
      any = true;
      const dest = pick(clockState.servantSpawns);
      L.forceMove(dest ? dest.getTurf() : null);
      this.visibleMessage(`<span class='warning'>${e(L.name)} vanishes in a flash of red!</span>`);
      L.visibleMessage(`<span class='warning'>${e(L.name)} appears in a flash of red!</span>`, `<span class='bold cult'>sas'so c'arta forbici</span><br><span class='danger'>You're yanked away from ${e(this.name)}!</span>`);
      this.playSound("sound/magic/enter_blood.ogg", 50, true);
      L.playSound("sound/magic/exit_blood.ogg", 50, true);
      flashColor(L, "#C80000", 10);
    }
    return any;
  }
}

/** /turf/open/indestructible/reebe_void: forever falling, unless there's a lattice */
export class ReebeVoid extends IndestructibleOpenTurf {
  override type = "/turf/open/indestructible/reebe_void";
  override initialize() {
    super.initialize();
    this.iconState = "reebegame";
  }
  /** Enter(): projectiles always, windows never, and anything else only onto a lattice */
  override blockerFor(mover: Movable, from: Turf | null): Atom | null {
    const blocker = super.blockerFor(mover, from);
    if (blocker) return blocker;
    if (mover.isType("/obj/structure/window")) return this;
    if (mover.isType("/obj/item/projectile")) return null;
    if (this.locate("/obj/structure/lattice")) return null;
    return this;
  }
}

/** /turf/open/indestructible/reebe_void/spawning: alloy shards scattered at roundstart */
export class ReebeVoidSpawning extends ReebeVoid {
  override type = "/turf/open/indestructible/reebe_void/spawning";
  override initialize() {
    super.initialize();
    if (!world.mapload) return;
    for (let i = 0; i < 3; i++) {
      if (prob(1)) world.spawn("/obj/item/clockwork/alloy_shards/large", this);
      if (prob(2)) world.spawn("/obj/item/clockwork/alloy_shards/medium", this);
      if (prob(3)) world.spawn("/obj/item/clockwork/alloy_shards/small", this);
    }
  }
}

/** /turf/open/indestructible/reebe_void/spawning/lattices: and cog lattices */
export class ReebeVoidLattices extends ReebeVoidSpawning {
  override type = "/turf/open/indestructible/reebe_void/spawning/lattices";
  override initialize() {
    super.initialize();
    if (!world.mapload) return;
    if (prob(2.5)) world.spawn("/obj/structure/lattice/catwalk/clockwork", this);
    else if (prob(5)) world.spawn("/obj/structure/lattice/clockwork", this);
  }
}

registerType("/obj/effect/clockwork/overlay", ClockworkOverlay);
registerType("/obj/effect/clockwork/overlay/wall", ClockworkWallOverlay);
registerType("/turf/open/floor/clockwork", ClockworkFloor);
registerType("/turf/closed/wall/clockwork", ClockworkWall);
registerType("/turf/open/floor/engine/cult", CultEngineFloor);
registerType("/turf/open/indestructible/clock_spawn_room", ClockSpawnRoom);
registerType("/turf/open/indestructible/reebe_void", ReebeVoid);
registerType("/turf/open/indestructible/reebe_void/spawning", ReebeVoidSpawning);
registerType("/turf/open/indestructible/reebe_void/spawning/lattices", ReebeVoidLattices);
