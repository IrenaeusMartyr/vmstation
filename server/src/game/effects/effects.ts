// /obj/effect - decals, landmarks, spawners, blood, sparks. Stuff that isn't really "stuff"
import type { Mecha } from "../mecha/mecha";
import { Obj, FIRE_PROOF } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { TimerFlag, globalProc, type TimerId } from "../../engine/datum";
import { ALL_DIRS, CARDINALS } from "@vmstation/shared";
import { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { initial, resolvedVars, typeExists } from "../../engine/typetree";
import type { Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { OpenTurf } from "../turfs/turfs";
import { Reagents } from "../reagents/holder";
import { pick, pickWeight, prob } from "../util";
import { maintenanceLoot } from "./maintenance_loot";
import { isStationLevel } from "../levels";
import { BloodState } from "../blood_states";
import { SSblackbox, FeedbackType } from "../blackbox";
import { SMOOTH_MORE } from "../smoothing";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { logCombat } from "../../log";

/** The effects whose own singularity_act() returns without a thing: the abstract, the visual and the magical */
const SINGULARITY_PROOF_EFFECTS = [
  "/obj/effect/abstract", "/obj/effect/dummy", "/obj/effect/overlay", "/obj/effect/temp_visual", "/obj/effect/projectile", "/obj/effect/portal",
  "/obj/effect/landmark", "/obj/effect/beam", "/obj/effect/ebeam", "/obj/effect/countdown", "/obj/effect/bump_teleporter", "/obj/effect/step_trigger",
  "/obj/effect/light_emitter", "/obj/effect/hallucination", "/obj/effect/sound_emitter", "/obj/effect/nettingportal", "/obj/effect/snare",
  "/obj/effect/immovablerod", "/obj/effect/cross_action", "/obj/effect/chronos_cam", "/obj/effect/gateway", "/obj/effect/clockwork/general_marker",
  "/obj/effect/clockwork/city_of_cogs_rift", "/obj/effect/clockwork/servant_blocker", "/obj/effect/clockwork/judicial_marker",
  "/obj/effect/clockwork/overlay", "/obj/effect/clockwork/spatial_gateway",
];

export class Effect extends Obj {
  /** singularity_act(): gone, and worth nothing */
  override singularityAct(): number {
    if (SINGULARITY_PROOF_EFFECTS.some((p) => this.isType(p))) return 0;
    this.qdel();
    return 0;
  }
  /** acid_act(): effects aren't eaten */
  override acidAct(_acidpwr: number, _acidVolume: number): boolean {
    return false;
  }
  /** mech_melee_attack(): effects can't be punched */
  override mechMeleeAttack(_M: Mecha): unknown {
    return 0;
  }
  /** fire_act(): effects don't burn */
  override fireAct(_exposedTemperature: number, _exposedVolume: number) {}
  /** ConveyorMove(): belts don't carry effects */
  override conveyorMove(_movedir: number) {}
  /** attack_hulk(): effects aren't smashed */
  override attackHulk(_user: import("../../engine/mob").Mob, _doesAttackAnimation = false): boolean {
    return false;
  }
  override type = "/obj/effect";
  override anchored = true;
  override density = false;

  override takeDamage() {
    return 0;
  }
  /** ex_act(): whatever set the blast off goes, anything else may be blown away */
  override exAct(severity: number, target?: import("../../engine/atom").Atom): void {
    if (target === this) {
      this.qdel();
      return;
    }
    if (severity === 1 || (severity === 2 && prob(60)) || (severity === 3 && prob(25))) this.qdel();
  }
  /** blob_act(): effects are left alone, but decals (except chem puffs) under a blob are eaten */
  override blobAct(B: import("../../engine/atom").Atom | null): unknown {
    if (this.isType("/obj/effect/decal") && !this.isType("/obj/effect/decal/chempuff") && B && B.loc === this.loc) this.qdel();
    return undefined;
  }
  /** Effects aren't blown about by spacewind */
  override experiencePressureDifference() {}
}

/** Floor decals. They paint themselves onto the turf and then vanish, like the original element did */
export class TurfDecal extends Effect {
  override type = "/obj/effect/turf_decal";
  override initialize() {
    super.initialize();
    const t = this.loc;
    if (t instanceof OpenTurf) {
      t.decals.push({ icon: this.icon, state: this.iconState, dir: this.dir, color: this.color ?? undefined, alpha: this.alpha !== 255 ? this.alpha : undefined, layer: 0.1 + t.decals.length * 0.001 });
      t.updateIcon();
    }
    this.qdel();
  }
}

/** Invisible markers. Job spawns, carp spawns, the lot */
export class Landmark extends Effect {
  override type = "/obj/effect/landmark";
  override exAct() {}
  override initialize() {
    super.initialize();
    this.invisibility = 101;
  }
}

/** /obj/effect/landmark/start: where a job's crew stand at round start; most are deleted once the round starts */
export class StartLandmark extends Landmark {
  override type = "/obj/effect/landmark/start";
  /** primary_ai: where an AI made during the round starts */
  primaryAi = false;
  /** used: someone has started here */
  used = false;

  /** latejoin_active, set on the secondary AI starts for an AI Triumvirate */
  latejoinOverride = false;
  get latejoinActive(): boolean {
    return this.latejoinOverride || !!resolvedVars(this.type).latejoinActive;
  }

  /** jobspawn_override: the job always starts on one of these */
  get jobspawnOverride(): boolean {
    return !!resolvedVars(this.type).jobspawnOverride;
  }

  get deleteAfterRoundstart(): boolean {
    return !!resolvedVars(this.type).deleteAfterRoundstart;
  }

  /** after_round_start() */
  afterRoundStart(): void {
    if (this.deleteAfterRoundstart) this.qdel();
  }
}

/** Spawners pick random loot from a weighted list then delete themselves. Maint loot lives here */
export class LootSpawner extends Effect {
  override type = "/obj/effect/spawner/lootdrop";
  loot: Record<string, number> | string[] = {};
  lootcount = 1;
  lootdoubles = true;
  /** Whether the items are spread out, or all at the spawner's own offset */
  fanOutItems = false;

  /** The loot table this spawner picks from */
  protected lootTable(): Map<string, number> {
    const entries: [string, number][] = Array.isArray(this.loot) ? this.loot.map((p) => [p, 1]) : Object.entries(this.loot ?? {}).map(([p, w]) => [p, Number(w) || 1]);
    return new Map(entries);
  }

  override initialize() {
    super.initialize();
    const loot = this.lootTable();
    if (loot.size) {
      const t = this.getTurf();
      let lootSpawned = 0;
      while (this.lootcount - lootSpawned && loot.size) {
        const lootspawn = pickWeight(Object.fromEntries(loot));
        // Without doubles the pick leaves the table, which for maintenance loot is the global one
        if (!this.lootdoubles && lootspawn !== null) loot.delete(lootspawn);
        if (lootspawn && lootspawn !== "null" && typeExists(lootspawn) && t) {
          const spawnedLoot = world.spawn<Movable>(lootspawn, t);
          if (!this.fanOutItems) {
            if (this.pixelX !== 0) spawnedLoot.pixelX = this.pixelX;
            if (this.pixelY !== 0) spawnedLoot.pixelY = this.pixelY;
          } else if (lootSpawned) {
            spawnedLoot.pixelX = spawnedLoot.pixelY = (lootSpawned % 2 ? 0 : lootSpawned / 2) * -1 + (lootSpawned % 2 ? (lootSpawned + 1) / 2 : 0);
          }
        }
        lootSpawned++;
      }
    }
    this.qdel();
  }
}

/** /obj/effect/spawner/lootdrop/maintenance: GLOB.maintenance_loot, taken by reference */
export class MaintenanceLootSpawner extends LootSpawner {
  override type = "/obj/effect/spawner/lootdrop/maintenance";
  protected override lootTable(): Map<string, number> {
    return maintenanceLoot;
  }
}

/** /obj/effect/spawner/structure (window spawners on maps). spawn the list and go */
export class StructureSpawner extends Effect {
  override type = "/obj/effect/spawner/structure";
  spawnList: string[] = [];
  override initialize() {
    super.initialize();
    const t = this.getTurf();
    for (const p of this.spawnList ?? []) if (typeExists(p) && t) world.spawn(p, t, { dir: this.dir });
    this.qdel();
  }
}

/** /obj/effect/abstract: effects that are part of something else, untouched by explosions */
export class AbstractEffect extends Effect {
  override type = "/obj/effect/abstract";
  override exAct() {}
}

/** GLOB.turfs_without_ground */
const TURFS_WITHOUT_GROUND = ["/turf/open/space", "/turf/open/chasm", "/turf/open/lava", "/turf/open/water"];
/** isgroundlessturf() */
export function isGroundlessTurf(T: Atom): boolean {
  return TURFS_WITHOUT_GROUND.some((p) => T.isType(p));
}

/** /obj/effect/decal: anything an explosion reaches is wiped away */
export class Decal extends Effect {
  override type = "/obj/effect/decal";
  turfLocCheck = true;
  override initialize() {
    super.initialize();
    const T = this.loc;
    if (this.turfLocCheck && (!T?.isTurf() || this.neverShouldHaveComeHere(T as Turf))) queueMicrotask(() => this.qdel());
  }
  /** NeverShouldHaveComeHere(): no decals on walls or where there's no ground */
  neverShouldHaveComeHere(T: Turf): boolean {
    return T.isType("/turf/closed") || isGroundlessTurf(T);
  }
  override handleTurfChange(T: Turf) {
    super.handleTurfChange(T);
    if (T === this.loc && this.neverShouldHaveComeHere(T)) this.qdel();
  }
  /** fire_act(): non fire proof decal or being burned by lava */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    if (!(this.resistanceFlags & FIRE_PROOF)) this.qdel();
    super.fireAct(exposedTemperature, exposedVolume);
  }
  override exAct(_severity?: number) {
    this.qdel();
  }
}

/** Blood, vomit, oil, dirt. Janitors exist for these */
export class Cleanable extends Decal {
  override type = "/obj/effect/decal/cleanable";
  randomIconStates: string[] | null = null;
  /** blood_state: the kind of mess it is ("I'm sorry but cleanable/blood code is ass, and so is blood_DNA") */
  bloodState = "";
  /** bloodiness: 0-100, amount of blood in this decal, used for making footprints and affecting the alpha of bloody
   *  footprints */
  bloodiness = 0;
  /** mergeable_decal: a second one on a tile joins the first */
  mergeableDecal = true;
  /** What can be scooped up off the floor */
  reagents!: Reagents;
  override initialize() {
    super.initialize();
    if (this.randomIconStates?.length && this.iconState === initial(this.type, "iconState")) this.iconState = pick(this.randomIconStates);
    this.reagents = new Reagents(300, this);
    const T = this.loc;
    if (T?.isTurf()) {
      for (const C of [...T.contents]) {
        if (C !== this && C.type === this.type && !C.destroyed && this.replaceDecal(C as Cleanable)) {
          this.qdel();
          return;
        }
      }
    }
    const t = this.getTurf();
    if (t && isStationLevel(t.z)) SSblackbox.recordFeedback(FeedbackType.Tally, "station_mess_created", 1, this.name);
  }
  override destroy() {
    const T = this.getTurf();
    if (T && isStationLevel(T.z)) SSblackbox.recordFeedback(FeedbackType.Tally, "station_mess_destroyed", 1, this.name);
    super.destroy();
  }
  /** replace_decal(): true if we should give up in favor of the pre-existing decal */
  replaceDecal(_C: Cleanable): boolean {
    return this.mergeableDecal;
  }
  /** Crossed(): add "bloodiness" of this blood's type to a human's shoes ("This is on /cleanable because fuck this
   *  ancient mess"); the shoes and the blood are objects/cleanables.ts's */
  override crossed(O: Movable, oldLoc: Atom | null) {
    super.crossed(O, oldLoc);
    Cleanable.bloodyShoes(this, O);
  }
  /** Set by objects/cleanables.ts */
  static bloodyShoes: (C: Cleanable, O: Movable) => void = () => {};
  /** can_bloodcrawl_in(): blood (not oil) holds a slaughter demon */
  canBloodcrawlIn(): boolean {
    return this.bloodState !== BloodState.Oil && this.bloodState !== BloodState.NotBloody ? !!this.bloodiness : false;
  }
  /** attackby(): scooped up into a glass, or heated with something hot */
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    let handled = false;
    const into = (W as Item & { reagents?: Reagents }).reagents;
    if (into && (W.isType("/obj/item/reagent_containers/glass") || W.isType("/obj/item/reagent_containers/food/drinks"))) {
      // so the containers don't splash their content on it while scooping
      handled = true;
      if (!this.reagents.total) {
        user.toChat(`<span class='notice'>${escapeHtml(this.name)} isn't thick enough to scoop up!</span>`);
        return true;
      }
      if (into.total >= into.maxVolume) {
        user.toChat(`<span class='notice'>${escapeHtml(W.name)} is full!</span>`);
        return true;
      }
      user.toChat(`<span class='notice'>You scoop up ${escapeHtml(this.name)} into ${escapeHtml(W.name)}!</span>`);
      this.reagents.transferTo(into, this.reagents.total);
      if (!this.reagents.total) {
        this.qdel();
        return true;
      }
    }
    const heat = W.isHot();
    if (!heat) return handled || super.attackBy(W, user, params);
    if (W.isType("/obj/item/clothing/mask/cigarette")) return handled;
    this.reagents.exposeTemperature(heat);
    user.toChat(`<span class='notice'>You heat ${escapeHtml(this.name)} with ${escapeHtml(W.name)}!</span>`);
    return handled;
  }
  /** fire_act(): what's in it heats up, then it goes */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    this.reagents?.exposeTemperature(exposedTemperature);
    super.fireAct(exposedTemperature, exposedVolume);
  }
  /** The reagents react to the blast (black powder goes off) before the decal is wiped away */
  override exAct(severity?: number) {
    for (const R of [...this.reagents.list]) R.onExAct(0);
    super.exAct(severity);
  }
}

/** /obj/effect/particle_effect/sparks: replays its animation, crackles, and is hot enough to light what's in the air
 * where it starts, everywhere it drifts and where it goes out */
export class Sparks extends Effect {
  override type = "/obj/effect/particle_effect/sparks";
  override initialize() {
    super.initialize();
    // INITIALIZE_HINT_LATELOAD
    queueMicrotask(() => this.lateInitialize());
  }
  lateInitialize() {
    if (this.destroyed) return;
    // Replay the animation
    this.flick(this.iconState);
    this.playSound("sparks", 100, true);
    const T = this.loc;
    if (T?.isTurf()) world.events.emit("hotspotExpose", T, 1000, 100);
    globalProc.addTimer(() => this.qdel(), 2000);
  }
  override destroy() {
    const T = this.loc;
    if (T?.isTurf()) world.events.emit("hotspotExpose", T, 1000, 100);
    super.destroy();
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    const T = this.loc;
    if (T?.isTurf()) world.events.emit("hotspotExpose", T, 1000, 100);
  }
}

/** /obj/effect/particle_effect/steam (effects_water.dm): a puff that clears away after two seconds */
export class Steam extends Effect {
  override type = "/obj/effect/particle_effect/steam";
  override initialize() {
    super.initialize();
    this.addTimer(() => this.qdel(), 2000);
  }
}

/**
 * /datum/effect_system (effect_system.dm): spawns `number` effects at a location (or wherever its holder is),
 * each drifting one to three steps a random way, half a second apart.
 */
export class EffectSystem {
  protected number = 3;
  protected cardinals = false;
  protected location: Turf | null = null;
  protected holder: Atom | null = null;
  private totalEffects = 0;
  /** Will delete itself after use */
  autocleanup = false;
  destroyed = false;
  constructor(protected readonly effectType: string) {}

  /** set_up(): at most ten */
  setUp(n = 3, c = false, loca: Atom | null) {
    this.number = Math.min(n, 10);
    this.cardinals = c;
    this.location = loca?.isTurf() ? (loca as Turf) : loca?.getTurf() ?? null;
    return this;
  }

  attach(atom: Atom) {
    this.holder = atom;
    return this;
  }

  start() {
    for (let i = 1; i <= this.number; i++) {
      if (this.totalEffects > 20) return;
      this.generateEffect();
    }
  }

  /** generate_effect(): one effect, stepping one to three times in a random direction half a second apart */
  protected generateEffect() {
    if (this.holder) this.location = this.holder.getTurf();
    const E = world.spawn(this.effectType, this.location);
    this.totalEffects++;
    const direction = pick<number>(this.cardinals ? [...CARDINALS] : [...ALL_DIRS]);
    const stepsAmt = pick([1, 2, 3]);
    let j = 0;
    const stepOnce = () => {
      if (E instanceof Movable && !E.destroyed) E.step(direction);
      if (++j < stepsAmt) globalProc.addTimer(stepOnce, 500);
      else globalProc.addTimer(() => this.decrementTotalEffect(), 2000);
    };
    globalProc.addTimer(stepOnce, 500);
  }

  /** decrement_total_effect() */
  private decrementTotalEffect() {
    this.totalEffects--;
    if (this.autocleanup && this.totalEffects <= 0) this.destroy();
  }

  destroy() {
    this.destroyed = true;
    this.holder = null;
    this.location = null;
  }
}

/** /datum/effect_system/spark_spread (and its quantum and lightning kinds, by effect type) */
export function sparkSpread(n: number, c: boolean, loca: Atom | null, effectType = "/obj/effect/particle_effect/sparks"): EffectSystem {
  return new EffectSystem(effectType).setUp(n, c, loca);
}

/** /datum/effect_system/steam_spread */
export function steamSpread(n: number, cardinals: boolean, loc: Atom | null): EffectSystem {
  const steam = new EffectSystem("/obj/effect/particle_effect/steam");
  steam.setUp(n, cardinals, loc);
  return steam;
}

/** do_sparks(n, c, source): a spark_spread that cleans itself up; another kind of sparks for the quantum ones */
export function doSparks(n: number, c: boolean, source: Atom | null, sparkType = "/obj/effect/particle_effect/sparks") {
  const sparks = sparkSpread(n, c, source, sparkType);
  sparks.autocleanup = true;
  sparks.start();
}

/** temp_visual: a short-lived effect that clears itself up after `duration` milliseconds, facing a random way */
export class TempVisual extends Effect {
  override type = "/obj/effect/temp_visual";
  duration = 1000;
  randomdir = true;
  /** timerid: its deletion when the duration is up, which subtypes may cancel and replace */
  protected timerid: TimerId | null = null;
  override exAct() {}
  override initialize() {
    super.initialize();
    if (this.randomdir) this.dir = pick([1, 2, 4, 8]);
    // A duration of 0 means the effect manages its own lifetime
    if (this.duration > 0) this.timerid = this.addTimer(() => this.destroyed || this.qdel(), this.duration, TimerFlag.Stoppable);
  }
}

/** temp_visual/decoy: a copy of something's appearance left behind for a moment */
export class Decoy extends TempVisual {
  override type = "/obj/effect/temp_visual/decoy";
  override duration = 1500;
  private mimicOverlays: Overlay[] = [];
  /** Initialize(mapload, mimiced_atom): looks just like the atom, facing its way, and can't be clicked */
  mimic(A: Atom) {
    this.name = A.name;
    this.desc = A.desc;
    this.icon = A.icon;
    this.iconState = A.iconState;
    this.mimicOverlays = [...A.overlays];
    this.color = A.color;
    this.alpha = A.alpha;
    this.layer = A.layer;
    this.plane = A.plane;
    this.pixelX = A.pixelX;
    this.pixelY = A.pixelY;
    this.turn = A.turn;
    this.dir = A.dir;
    this.mouseOpacity = 0;
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return this.mimicOverlays;
  }
}

/** temp_visual/decoy/fading: the copy fades out over its duration */
export class FadingDecoy extends Decoy {
  override type = "/obj/effect/temp_visual/decoy/fading";
  override initialize() {
    super.initialize();
    world.fx({ kind: "animate", id: this.id, offsets: [{ px: 0, py: 0, alpha: 0, ms: this.duration }] }, this);
  }
}

registerType("/obj/effect", Effect);
registerType("/obj/effect/temp_visual", TempVisual);
registerType("/obj/effect/temp_visual/decoy", Decoy);
registerType("/obj/effect/temp_visual/decoy/fading", FadingDecoy);
registerType("/obj/effect/turf_decal", TurfDecal);
registerType("/obj/effect/landmark", Landmark);
registerType("/obj/effect/landmark/start", StartLandmark);
registerType("/obj/effect/spawner/lootdrop", LootSpawner);
registerType("/obj/effect/spawner/lootdrop/maintenance", MaintenanceLootSpawner);
registerType("/obj/effect/spawner/structure", StructureSpawner);
/** Glowing goo survives the blast that made it */
class ExplosionProofCleanable extends Cleanable {
  override exAct() {}
}
/** /obj/effect/decal/cleanable/shreds: only a devastating blast clears them, so the shreds it makes stay */
class Shreds extends Cleanable {
  override type = "/obj/effect/decal/cleanable/shreds";
  override exAct(severity?: number) {
    if (severity === 1) this.qdel();
  }
}

/** /obj/effect/decal/cleanable/dirt: on a tiled floor it joins up into patches with the dirt and walls around it */
class Dirt extends Cleanable {
  override type = "/obj/effect/decal/cleanable/dirt";
  override initialize() {
    super.initialize();
    if (this.destroyed) return;
    if (this.getTurf()?.tiledDirt) {
      this.smooth = SMOOTH_MORE;
      this.icon = "icons/effects/dirt";
      this.iconState = "";
      world.queueSmooth(this);
    }
    world.queueSmoothNeighbors(this);
  }
  override destroy() {
    world.queueSmoothNeighbors(this);
    super.destroy();
  }
}

/** The temperature oil catches fire at */
const OIL_IGNITION = 480;

/**
 * A spill's worth of oil to tread in. A departure: the original's BLOOD_AMOUNT_PER_DECAL (20) is used up by the first
 * step's BLOOD_LOSS_PER_STEP before a print can be made (which needs more than BLOOD_LOSS_IN_SPREAD), and oil, unlike
 * blood, never pools, so oily shoes left no prints. Sixty leaves a trail of about seven
 */
const OIL_BLOODINESS = 60;

/** robots.dm's oil: hot enough, it catches */
class Oil extends Cleanable {
  override type = "/obj/effect/decal/cleanable/oil";
  override initialize() {
    super.initialize();
    if (this.destroyed) return;
    this.reagents.add("/datum/reagent/oil", 30);
    this.bloodiness = Math.max(this.bloodiness, OIL_BLOODINESS);
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const heat = I.isHot();
    if (!heat) return super.attackBy(I, user, params);
    this.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} tries to ignite ${escapeHtml(this.name)} with ${escapeHtml(I.name)}!</span>`, `<span class='warning'>You try to ignite ${escapeHtml(this.name)} with ${escapeHtml(I.name)}.</span>`);
    logCombat(user, this, heat < OIL_IGNITION ? "tried to ignite" : "ignited", I);
    this.fireAct(heat, 0);
    return false;
  }
  override fireAct(exposedTemperature: number, _exposedVolume: number) {
    if (exposedTemperature < OIL_IGNITION) return;
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} catches fire!</span>`);
    const T = this.getTurf();
    this.qdel();
    world.spawn("/obj/effect/hotspot", T);
  }
}

registerType("/obj/effect/abstract", AbstractEffect);
/** /obj/effect/decal/remains: acid dissolves them to glowing goop */
export class Remains extends Decal {
  override acidAct(): boolean {
    this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} dissolve${this.examinePlural() ? "" : "s"} into a puddle of sizzling goop!</span>`);
    this.playSound("sound/items/welder.ogg", 150, true);
    world.spawn("/obj/effect/decal/cleanable/greenglow", this.dropLocation());
    this.qdel();
    return false;
  }
}

registerType("/obj/effect/decal", Decal);
registerType("/obj/effect/decal/remains", Remains);
registerType("/obj/effect/decal/cleanable", Cleanable);
registerType("/obj/effect/decal/cleanable/greenglow", ExplosionProofCleanable);
registerType("/obj/effect/decal/cleanable/shreds", Shreds);
registerType("/obj/effect/decal/cleanable/oil", Oil);
registerType("/obj/effect/decal/cleanable/dirt", Dirt);
registerType("/obj/effect/particle_effect/sparks", Sparks);
registerType("/obj/effect/particle_effect/steam", Steam);
registerType("/obj/effect/particle_effect/sparks/quantum", Sparks);
