// Turfs! Space, floors, walls, lava, the whole floor plan.
// Ported from code/game/turfs/** (the parts that actually do things)
import { STAGE_THREE, STAGE_FOUR, STAGE_FIVE } from "../../engine/singularity_stage";
import { turnDir, UP, DOWN, CARDINALS, type Overlay } from "@vmstation/shared";
import { log, LogCategory } from "../../log";
import { Turf, ChangeTurfFlag } from "../../engine/turf";
import { TimerFlag } from "../../engine/datum";
import { ChasmComponent } from "../effects/chasm";
import type { Mecha } from "../mecha/mecha";
import { MovementType, type Movable } from "../../engine/movable";
import type { Item } from "../../engine/item";
import type { Stack } from "../items/items";
import type { Mob } from "../../engine/mob";
import { escapeHtml } from "../../engine/atom";
import { HULK_SHOUTS, Obj, LAVA_PROOF, INDESTRUCTIBLE, ON_FIRE, FLAMMABLE, FIRE_PROOF } from "../../engine/obj";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { registerType } from "../../engine/registry";
import { resolvedVars, initial, isSubtype } from "../../engine/typetree";
import type { Atom } from "../../engine/atom";
import { world } from "../../engine/world";
import { smoothIcon, smoothNeighbors, type Smoothable } from "../smoothing";
import { Living } from "../mobs/living";
import { WetFloor, TurfWet, MAXIMUM_WET_TIME } from "./wet_floor";
import { prob, pick, pickWeight } from "../util";
import { gameOptions } from "../gamemodes/game_options";
import type { GasMixture } from "../atmos/gas";
import { Trait } from "../../engine/traits";
import { Intent } from "../../engine/mob";
import { SSblackbox, FeedbackType } from "../blackbox";
import type { Rcd } from "../items/rcd";
import { RcdMode, type RcdVals } from "../rcd_defines";
import type { Airlock } from "../machinery/airlock";
import type { AirlockElectronics } from "../machinery/door_assembly";
import type { MachineFrame, ComputerFrame } from "../machinery/construction";

/** environment_smash flags: what a simple animal can break */
export const ENVIRONMENT_SMASH_STRUCTURES = 1 << 0;
export const ENVIRONMENT_SMASH_WALLS = 1 << 1;
export const ENVIRONMENT_SMASH_RWALLS = 1 << 2;

/** How a floor is wet (TURF_WET_*): each is slipperier than the last */
export class OpenTurf extends Turf {
  override type = "/turf/open";

  /** get_dumping_location() */
  override getDumpingLocation(): Atom | null {
    return this;
  }

  /** /turf's storage_contents_dump_act(): two seconds of tipping it out, then everything scattered here */
  override async storageContentsDumpAct(srcObject: Atom, user: Mob): Promise<boolean> {
    if (await super.storageContentsDumpAct(srcObject, user)) return true;
    const S = srcObject as Atom & { massRemoveFromStorage?(target: Atom, things: Atom[]): void };
    if (!S.massRemoveFromStorage) return false;
    if (srcObject.contents.length) {
      user.toChat("<span class='notice'>You start dumping out the contents...</span>");
      if (!(await user.doAfter(20, srcObject))) return false;
    }
    S.massRemoveFromStorage(this, [...srcObject.contents]);
    return true;
  }
  override density = false;
  /** decals (tiles, warning stripes) baked onto the floor. The original used an element for this */
  decals: Overlay[] = [];
  /** wet: kept wet forever from the start */
  override wet = TurfWet.Dry;
  /** The wet floor component, while the floor is wet */
  wetFloor: WetFloor | null = null;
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

  /** turf/open/Entered(): anything not already falling drops through if it can */
  override entered(thing: Movable, oldLoc: Atom | null) {
    super.entered(thing, oldLoc);
    if (!thing.zfalling) this.zFall(thing);
  }

  /** zPassIn(): things come into an open turf from above, falling */
  override zPassIn(_A: Movable | null, direction: number, _source: Turf | null): boolean {
    return direction === DOWN;
  }

  /** zPassOut(): and leave it going up */
  override zPassOut(_A: Movable | null, direction: number, _destination: Turf | null): boolean {
    return direction === UP;
  }

  override zAirIn(direction: number, _source: Turf): boolean {
    return direction === DOWN;
  }

  override zAirOut(direction: number, _source: Turf): boolean {
    return direction === UP;
  }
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
    if (this.wetFloor?.currentOverlay) o.push(this.wetFloor.currentOverlay);
    return o;
  }

  /** ComponentInitialize(): a floor that's wet from the start stays wet */
  override initialize() {
    super.initialize();
    if (this.wet) this.addWetFloor(this.wet, Infinity, 0, Infinity, true);
  }

  /** AddComponent(/datum/component/wet_floor, ...): a second one passes its arguments to the first */
  private addWetFloor(strength: number, durationMinimum: number, durationAdd: number, durationMaximum: number, permanent: boolean) {
    if (this.wetFloor && !this.wetFloor.destroyed) this.wetFloor.addWet(strength, durationMinimum, durationAdd, durationMaximum, permanent);
    else new WetFloor(this, strength, durationMinimum, durationAdd, durationMaximum, permanent);
  }

  /** MakeSlippery() */
  makeSlippery(wetSetting: number = TurfWet.Water, minWetTime = 0, wetTimeToAdd = 0, maxWetTime = MAXIMUM_WET_TIME, permanent = false) {
    this.addWetFloor(wetSetting, minWetTime, wetTimeToAdd, maxWetTime, permanent);
  }

  /** MakeDry(): COMSIG_TURF_MAKE_DRY */
  makeDry(wetSetting: number = TurfWet.Water, immediate = false, amount = Infinity) {
    this.wetFloor?.dry(wetSetting, immediate, amount);
  }

  /** ClearWet(): the nuclear option of immediately removing slipperyness from the tile */
  clearWet() {
    this.wetFloor?.qdel();
  }

  /** COMSIG_TURF_IS_WET: the kinds of wet it has */
  isWet(): number {
    return this.wetFloor?.isWet() ?? TurfWet.Dry;
  }

  /** GetTemperature() */
  getTemperature() {
    return this.air?.temperature ?? 0;
  }

  override examine(user: Mob): string[] {
    const l = super.examine(user);
    if (this.broken) l.push("<span class='warning'>It looks broken.</span>");
    if (this.burnt) l.push("<span class='warning'>It looks burnt.</span>");
    return l;
  }
}

/** space. Cold, dark, and full of carp */
export class Space extends OpenTurf {
  /** acid_act(): nothing in space to eat */
  override acidAct(_acidpwr: number, _acidVolume: number): boolean {
    return false;
  }
  override type = "/turf/open/space";
  override singularityAct(): number {
    return 0;
  }
  /** CanBuildHere() */
  protected canBuildHere() {
    return true;
  }
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    if (!this.canBuildHere()) return false;
    if (rcd.mode === RcdMode.FloorWall) return { mode: RcdMode.FloorWall, delay: 0, cost: this.locate("/obj/structure/lattice") ? 1 : 3 };
    return false;
  }
  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    if (passedMode !== RcdMode.FloorWall) return false;
    user.toChat("<span class='notice'>You build a floor.</span>");
    this.placeOnTop("/turf/open/floor/plating");
    return true;
  }
  override makeSlippery() {}
  /** Near a linked level's edge: where drifting on takes you (set by setup_map_transitions) */
  destinationX = 0;
  destinationY = 0;
  destinationZ = 0;
  override footstep = null;
  override intact = false;
  override temperature = 2.7;

  override initialize() {
    super.initialize();
    // Same as SPACE_ICON_STATE in the original
    this.iconState = spaceIconState(this);
    this.icon = "icons/turf/space";
    this.plane = -95;
    this.layer = 1.8;
  }

  /** Entered(): drifting into the edge of a linked level carries you (and what you pull) on to where it leads */
  override entered(A: Movable, oldLoc: import("../../engine/atom").Atom | null) {
    super.entered(A, oldLoc);
    if (A.loc !== this) return;
    if (!this.destinationZ || !this.destinationX || !this.destinationY || A.pulledBy || !A.canBeZMoved) return;
    let tx = this.destinationX;
    let ty = this.destinationY;
    let DT = world.turfAt(tx, ty, this.destinationZ);
    let itercount = 0;
    // Extend towards the centre of the map, looking for a better place to arrive
    while (DT && (DT.density || DT.area.isType("/area/shuttle"))) {
      if (itercount++ >= 100) {
        log(LogCategory.Game, `SPACE Z-TRANSIT ERROR: Could not find a safe place to land ${A.name} within 100 iterations.`);
        break;
      }
      tx += tx < 128 ? 1 : -1;
      ty += ty < 128 ? 1 : -1;
      DT = world.turfAt(tx, ty, this.destinationZ);
    }
    if (!DT) return;
    const AM = A.pulling;
    A.forceMove(DT);
    if (AM) {
      const T = A.getTurf()?.getStep(turnDir(A.dir, 180));
      AM.canBeZMoved = false;
      if (T) AM.forceMove(T);
      (A as Movable & { startPulling?(t: Movable): void }).startPulling?.(AM);
      AM.canBeZMoved = true;
    }
    // On the new level, carry on drifting once a diagonal move has finished
    setTimeout(() => A.newtonianMove(A.inertiaDir), 0);
  }

  /** attack_ghost(): a ghost clicking the edge goes where it leads */
  override attackGhost(user: Mob): boolean {
    if (this.destinationZ) {
      const T = world.turfAt(this.destinationX, this.destinationY, this.destinationZ);
      if (T) user.forceMove(T);
    }
    return false;
  }

  /** attackby(): rods make a lattice, then a catwalk; a floor tile on a lattice makes plating */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean {
    super.attackBy(item, user, params);
    if (!this.canBuildHere()) return false;
    if (item.isType("/obj/item/stack/rods")) {
      const R = item as Stack;
      const L = this.locate("/obj/structure/lattice");
      if (this.locate("/obj/structure/lattice/catwalk")) {
        user.toChat("<span class='warning'>There is already a catwalk here!</span>");
        return false;
      }
      if (L) {
        if (R.use(1)) {
          user.toChat("<span class='notice'>You construct a catwalk.</span>");
          this.playSound("sound/weapons/genhit.ogg", 50, true);
          world.spawn("/obj/structure/lattice/catwalk", this);
        } else user.toChat("<span class='warning'>You need two rods to build a catwalk!</span>");
        return false;
      }
      if (R.use(1)) {
        user.toChat("<span class='notice'>You construct a lattice.</span>");
        this.playSound("sound/weapons/genhit.ogg", 50, true);
        this.replaceWithLattice();
      } else user.toChat("<span class='warning'>You need one rod to build a lattice.</span>");
      return false;
    }
    if (item.isType("/obj/item/stack/tile/plasteel")) {
      const L = this.locate("/obj/structure/lattice");
      if (L) {
        if ((item as Stack).use(1)) {
          L.qdel();
          this.playSound("sound/weapons/genhit.ogg", 50, true);
          user.toChat("<span class='notice'>You build a floor.</span>");
          this.placeOnTop("/turf/open/floor/plating");
        } else user.toChat("<span class='warning'>You need one floor tile to build a floor!</span>");
      } else user.toChat("<span class='warning'>The plating is going to need some support! Place metal rods first.</span>");
    }
    return false;
  }

  /** attack_paw() */
  override attackPaw(user: Mob): boolean {
    return this.attackHand(user);
  }

  /** RemoveLattice(): space keeps its lattice */
  override removeLattice() {}

  /** levelupdate(): space never hides anything */
  override levelupdate() {
    for (const O of this.contents) if (O.isType("/obj") && (O as Obj).level === 1) (O as Obj).hide(false);
  }

  /** can_have_cabling(): only on a catwalk */
  override canHaveCabling(): boolean {
    return !!this.locate("/obj/structure/lattice/catwalk");
  }

  override isTransitionTurf(): boolean {
    return !!(this.destinationX || this.destinationY || this.destinationZ);
  }

  override getSmoothUnderlayIcon(underlay: Overlay, _askingTurf?: Turf, _adjacencyDir?: number): boolean {
    underlay.icon = "icons/turf/space";
    underlay.state = spaceIconState(this);
    underlay.plane = -95;
    return true;
  }

  /** ReplaceWithLattice(): the edge keeps leading where it led */
  override replaceWithLattice(): Turf {
    const { destinationX: x, destinationY: y, destinationZ: z } = this;
    const T = super.replaceWithLattice() as Space;
    T.destinationX = x;
    T.destinationY = y;
    T.destinationZ = z;
    return T;
  }

  /** update_starlight(): starlight on with a non-space neighbour */
  updateStarlight() {
    if (!gameOptions.starlight) return;
    for (const t of world.turfsInRange(this, 1)) {
      if (t.isType("/turf/open/space")) continue;
      this.lightRange = 2;
      return;
    }
    this.lightRange = 0;
  }
}

// ChangeTurf(): the space around a changed turf updates its starlight
world.events.on("turfChanged", (fresh: Turf) => {
  for (const S of world.turfsInRange(fresh, 1)) if (S instanceof Space) S.updateStarlight();
});

/** SPACE_ICON_STATE */
function spaceIconState(T: Turf): string {
  return String(Math.abs((T.x + T.y) ^ (~(T.x * T.y) + T.z)) % 25);
}

/** CAN_BE_DIRTY_1: turfs and areas that can be made dirty at roundstart */
const CAN_BE_DIRTY_1 = 1 << 2;
/** So damaged or burnt tiles or platings don't get remembered as the default tile */
const ICONS_TO_IGNORE_AT_FLOOR_INIT = new Set(["foam_plating", "plating", "light_on", "light_on_flicker1", "light_on_flicker2",
  "light_on_clicker3", "light_on_clicker4", "light_on_clicker5", "light_on_broken", "light_off", "wall_thermite", "grass", "sand",
  "asteroid", "asteroid_dug", "asteroid0", "asteroid1", "asteroid2", "asteroid3", "asteroid4", "asteroid5", "asteroid6", "asteroid7",
  "asteroid8", "asteroid9", "asteroid10", "asteroid11", "asteroid12", "basalt", "basalt_dug", "basalt0", "basalt1", "basalt2", "basalt3",
  "basalt4", "basalt5", "basalt6", "basalt7", "basalt8", "basalt9", "basalt10", "basalt11", "basalt12", "oldburning", "light-on-r",
  "light-on-y", "light-on-g", "light-on-b", "wood", "carpetsymbol", "carpetstar", "carpetcorner", "carpetside", "carpet", "ironsand1",
  "ironsand2", "ironsand3", "ironsand4", "ironsand5", "ironsand6", "ironsand7", "ironsand8", "ironsand9", "ironsand10", "ironsand11",
  "ironsand12", "ironsand13", "ironsand14", "ironsand15"]);
// dirtystation.dm's area lists
const HIGH_DIRT_AREAS = ["/area/science/test_area", "/area/mine/production", "/area/mine/living_quarters", "/area/vacant_room/office", "/area/ruin/space"];
const ENGINE_DIRT_AREAS = ["/area/engine", "/area/crew_quarters/heads/chief", "/area/science/robotics", "/area/maintenance", "/area/construction", "/area/vacant_room/commissary", "/area/survivalpod"];
const BATHROOM_DIRT_AREAS = ["/area/crew_quarters/toilet", "/area/awaymission/research/interior/bathroom"];
const GIB_COVERED_AREAS = ["/area/ai_monitored/turret_protected", "/area/security", "/area/crew_quarters/heads/hos"];
const KITCHEN_DIRT_AREAS = ["/area/crew_quarters/kitchen", "/area/crew_quarters/cafeteria"];
const MEDICAL_DIRT_AREAS = ["/area/medical", "/area/crew_quarters/heads/cmo"];
const SCIENCE_DIRT_AREAS = ["/area/science", "/area/crew_quarters/heads/hor"];

export class Floor extends OpenTurf {
  /** acid_melt(): eaten down a layer */
  override acidMelt() {
    this.scrapeAway();
  }
  override type = "/turf/open/floor";
  /** singularity_pull(): the tiles come up, more often the bigger it is, and from STAGE_FIVE bare floor goes to lattice */
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize === STAGE_THREE) {
      if (prob(30) && this.floorTile) this.ripUpTile();
    } else if (currentSize === STAGE_FOUR) {
      if (prob(50) && this.floorTile) this.ripUpTile();
    } else if (currentSize >= STAGE_FIVE) {
      if (this.floorTile) {
        if (prob(70)) this.ripUpTile();
      } else if (prob(50)) this.replaceWithLattice();
    }
  }
  /** new floor_tile(src); make_plating() */
  protected ripUpTile() {
    world.spawn(this.floorTile!, this);
    this.makePlating();
  }
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    switch (rcd.mode) {
      case RcdMode.FloorWall:
        return { mode: RcdMode.FloorWall, delay: 20, cost: 16 };
      case RcdMode.Airlock:
        return { mode: RcdMode.Airlock, delay: 50, cost: rcd.airlockGlass ? 20 : 16 };
      case RcdMode.Deconstruct:
        return { mode: RcdMode.Deconstruct, delay: 50, cost: 33 };
      case RcdMode.WindowGrille:
        return { mode: RcdMode.WindowGrille, delay: 10, cost: 4 };
      case RcdMode.Machine:
        return { mode: RcdMode.Machine, delay: 20, cost: 25 };
      case RcdMode.Computer:
        return { mode: RcdMode.Computer, delay: 20, cost: 25 };
    }
    return false;
  }
  override rcdAct(user: Mob, rcd: Rcd, passedMode: number) {
    switch (passedMode) {
      case RcdMode.FloorWall:
        user.toChat("<span class='notice'>You build a wall.</span>");
        this.placeOnTop("/turf/closed/wall");
        return true;
      case RcdMode.Airlock: {
        if (this.locate("/obj/machinery/door/airlock")) return false;
        user.toChat("<span class='notice'>You build an airlock.</span>");
        const A = world.spawn<Airlock>(rcd.airlockType, this);
        const electronics = world.spawn<AirlockElectronics>("/obj/item/electronics/airlock", A);
        A.electronics = electronics;
        if (rcd.confAccess) electronics.accesses = [...rcd.confAccess];
        electronics.oneAccess = rcd.useOneAccess;
        if (electronics.oneAccess) A.reqOneAccess = electronics.accesses;
        else A.reqAccess = electronics.accesses;
        A.autoclose = true;
        return true;
      }
      case RcdMode.Deconstruct: {
        const before = this.type;
        if (this.scrapeAway().type === before) return false;
        user.toChat(`<span class='notice'>You deconstruct ${escapeHtml(this.name)}.</span>`);
        return true;
      }
      case RcdMode.WindowGrille: {
        if (this.locate("/obj/structure/grille")) return false;
        user.toChat("<span class='notice'>You construct the grille.</span>");
        const G = world.spawn<Obj>("/obj/structure/grille", this);
        G.anchored = true;
        return true;
      }
      case RcdMode.Machine: {
        if (this.locate("/obj/structure/frame/machine")) return false;
        const M = world.spawn<MachineFrame>("/obj/structure/frame/machine", this);
        M.frameState = 2;
        M.iconState = "box_1";
        M.anchored = true;
        return true;
      }
      case RcdMode.Computer: {
        if (this.locate("/obj/structure/frame/computer")) return false;
        const C = world.spawn<ComputerFrame>("/obj/structure/frame/computer", this);
        C.anchored = true;
        C.frameState = 1;
        C.dir = rcd.computerDir;
        return true;
      }
    }
    return false;
  }
  /** The tile item you get back when you pry it */
  floorTile: string | null = null;
  /** The icon the tile has by default, so a broken or burnt one can be put right */
  iconRegularFloor = "floor";
  iconPlating = "plating";
  brokenStates: string[] | null = null;
  burntStates: string[] | null = null;

  override initialize() {
    if (!this.brokenStates) this.brokenStates = ["damaged1", "damaged2", "damaged3", "damaged4", "damaged5"];
    if (!this.broken && this.brokenStates.includes(this.iconState)) this.broken = true;
    if (!this.burnt && this.burntStates?.includes(this.iconState)) this.burnt = true;
    super.initialize();
    // So damaged or burnt tiles or platings aren't remembered as the default tile
    if (this.broken || this.burnt || ICONS_TO_IGNORE_AT_FLOOR_INIT.has(this.iconState)) this.iconRegularFloor = "floor";
    else this.iconRegularFloor = this.iconState;
    if (world.mapload && prob(33)) this.makeDirty();
  }

  /** update_icon(): update_visuals(); plasteel goes back to its regular look unless broken or burnt */
  override updateIconState() {
    if (this.isType("/turf/open/floor/plasteel") && !this.broken && !this.burnt) this.iconState = this.iconRegularFloor;
  }

  /** MakeDirty() (dirtystation.dm): a third of mapped floors roll for a mess fitting their area */
  makeDirty() {
    if (!(this.flags1 & CAN_BE_DIRTY_1)) return;
    if (this.locate("/obj/structure/grille")) return;
    const A = this.area;
    if (A && !(A.flags1 & CAN_BE_DIRTY_1)) return;
    const isIn = (paths: string[]) => !!A && paths.some((p) => A.isType(p));
    // High dirt: 1/3
    if (isIn(HIGH_DIRT_AREAS)) {
      world.spawn("/obj/effect/decal/cleanable/dirt", this);
      return;
    }
    // Mid dirt: 1/15
    if (prob(80)) return;
    // Construction zones. Blood, sweat, and oil. Oh, and dirt.
    if (isIn(ENGINE_DIRT_AREAS)) {
      if (prob(3)) world.spawn("/obj/effect/decal/cleanable/blood/old", this);
      else if (prob(35)) world.spawn(prob(4) ? "/obj/effect/decal/cleanable/robot_debris/old" : "/obj/effect/decal/cleanable/oil", this);
      else world.spawn("/obj/effect/decal/cleanable/dirt", this);
      return;
    }
    // Bathrooms. Blood, vomit, and shavings in the sinks.
    if (isIn(BATHROOM_DIRT_AREAS)) {
      if (prob(40)) world.spawn(prob(90) ? "/obj/effect/decal/cleanable/vomit/old" : "/obj/effect/decal/cleanable/blood/old", this);
      return;
    }
    // Hangars and pods covered in oil.
    if (isIn(["/area/quartermaster"])) {
      if (prob(25)) world.spawn("/obj/effect/decal/cleanable/oil", this);
      return;
    }
    // Low dirt: 1/60
    if (prob(75)) return;
    // Areas where gibs will be present. Robusting probably happened some time ago.
    if (isIn(GIB_COVERED_AREAS)) {
      if (prob(20)) world.spawn(prob(5) ? "/obj/effect/decal/cleanable/blood/gibs/old" : "/obj/effect/decal/cleanable/blood/old", this);
      return;
    }
    // Kitchen areas. Broken eggs, flour, spilled milk (no crying allowed.)
    if (isIn(KITCHEN_DIRT_AREAS)) {
      if (prob(60)) world.spawn(prob(50) ? "/obj/effect/decal/cleanable/food/egg_smudge" : "/obj/effect/decal/cleanable/food/flour", this);
      return;
    }
    // Medical areas. Mostly clean by space-OSHA standards, but has some blood and oil spread about.
    if (isIn(MEDICAL_DIRT_AREAS)) {
      if (prob(66)) world.spawn(prob(5) ? "/obj/effect/decal/cleanable/blood/gibs/old" : "/obj/effect/decal/cleanable/blood/old", this);
      else if (prob(30)) world.spawn(A!.isType("/area/medical/morgue") ? "/obj/item/ectoplasm" : "/obj/effect/decal/cleanable/vomit/old", this);
      return;
    }
    // Science messes. Mostly green glowy stuff -WHICH YOU SHOULD NOT INJEST-.
    if (isIn(SCIENCE_DIRT_AREAS)) {
      if (prob(20)) world.spawn("/obj/effect/decal/cleanable/greenglow/filled", this);
    }
  }

  /** gets_drilled() */
  getsDrilled() {}

  /** break_tile_to_plating() */
  breakTileToPlating() {
    const T = this.makePlating();
    if (T instanceof Floor) T.breakTile();
  }
  /** break_tile() */
  breakTile() {
    if (this.broken) return;
    this.iconState = pick(this.brokenStates ?? []);
    this.broken = true;
  }
  /** burn_tile() */
  burnTile() {
    if (this.broken || this.burnt) return;
    this.iconState = pick(this.burntStates?.length ? this.burntStates : this.brokenStates ?? []);
    this.burnt = true;
  }

  /** make_plating(): the tile comes off, leaving the plating under it */
  makePlating(): Turf | null {
    return this.scrapeAway();
  }

  /** ChangeTurf(): a floor becoming another floor keeps its regular look and its facing */
  override changeTurf(newType: string, vars?: Record<string, unknown>, flags = 0, newBaseturfs?: string | string[]): Turf {
    if (!isSubtype(newType, "/turf/open/floor")) return super.changeTurf(newType, vars, flags, newBaseturfs);
    const oldIcon = this.iconRegularFloor;
    const oldDir = this.dir;
    const W = super.changeTurf(newType, vars, flags, newBaseturfs);
    if (W instanceof Floor) {
      W.iconRegularFloor = oldIcon;
      W.dir = oldDir;
      W.updateIcon();
    }
    return W;
  }

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!item || !user) return true;
    const r = super.attackBy(item, user, params);
    if (r === true) return true;
    if (this.intact && item.isType("/obj/item/stack/tile")) void this.tryReplaceTile(item, user, params);
    return false;
  }

  override crowbarAct(user: Mob, tool: Item): boolean | Promise<boolean> {
    return !!(this.intact && this.pryTile(tool, user));
  }

  /** try_replace_tile(): with a crowbar in the other hand, swap this tile for the one used */
  async tryReplaceTile(T: Item, user: Mob, params?: Record<string, unknown>) {
    if ((T as Item & { turfType?: string }).turfType === this.type) return;
    const CB = user.held.find((h): h is Item => !!h && h.isType("/obj/item/crowbar"));
    if (!CB) return;
    const P = this.pryTile(CB, user, true);
    if (!(P instanceof Plating)) return;
    await P.attackBy(T, user, params);
  }

  /** pry_tile() */
  pryTile(I: Item, user: Mob, silent = false): Turf | null {
    I.playToolSound(this, 80);
    return this.removeTile(user, silent);
  }

  /** remove_tile() */
  removeTile(user: Mob | null, silent = false, makeTile = true): Turf | null {
    if (this.broken || this.burnt) {
      this.broken = false;
      this.burnt = false;
      if (user && !silent) user.toChat("<span class='notice'>You remove the broken plating.</span>");
    } else {
      if (user && !silent) user.toChat("<span class='notice'>You remove the floor tile.</span>");
      if (this.floorTile && makeTile) world.spawn(this.floorTile, this);
    }
    return this.makePlating();
  }

  /** is_shielded(): a level 3 structure on the tile (a shield wall generator's field) protects it */
  override isShielded(): boolean {
    return this.contents.some((A) => A.isType("/obj/structure") && ((A as Atom & { level?: number }).level ?? initial<number>(A.type, "level")) === 3);
  }

  /**
   * floor/ex_act(): devastation strips the floor and plating, a heavy blast strips one or both layers (leaving a lattice
   * over space, and maybe some metal) or breaks the tile and starts a fire, and a light one may break and scorch it.
   * A charge planted on the floor itself takes off the top layer; one planted on something else only does light damage.
   */
  override exAct(severity: number, target?: Atom) {
    const shielded = this.isShielded();
    super.exAct(severity, target);
    if (severity !== 1 && shielded && target !== this) return;
    if (target === this) {
      this.scrapeAway();
      return;
    }
    if (target != null) severity = 3;
    switch (severity) {
      case 1:
        this.scrapeAway(2);
        break;
      case 2:
        // pick(1, 2;75, 3): entries without a weight count as 100
        switch (pickWeight({ 1: 100, 2: 75, 3: 100 } as Record<string, number>)) {
          case "1": {
            const bt = this.baseturfs;
            let T: Turf;
            if (!Array.isArray(bt) || !bt.length || !isSubtype(bt[bt.length - 2] ?? "", "/turf/open/floor")) T = this.replaceWithLattice();
            else T = this.scrapeAway(2);
            if (prob(33)) world.spawn("/obj/item/stack/sheet/metal", T);
            break;
          }
          case "2":
            this.scrapeAway(2);
            break;
          case "3": {
            let T: Turf = this;
            if (prob(80)) T = this.scrapeAway();
            else this.breakTile();
            world.events.emit("heatSource", T, 1000);
            if (prob(33)) world.spawn("/obj/item/stack/sheet/metal", T);
            break;
          }
        }
        break;
      case 3:
        if (prob(50)) {
          this.breakTile();
          world.events.emit("heatSource", this, 1000);
        }
        break;
    }
  }
}

export class Plating extends Floor {
  override type = "/turf/open/floor/plating";
  override intact = false;
  attachmentHoles = true;

  override initialize() {
    if (!this.brokenStates) this.brokenStates = ["platingdmg1", "platingdmg2", "platingdmg3"];
    if (!this.burntStates) this.burntStates = ["panelscorched"];
    super.initialize();
    if (!this.attachmentHoles || (!this.broken && !this.burnt)) this.iconPlating = this.iconState;
    else this.iconPlating = String(initial(this.type, "iconState") ?? "plating");
  }

  /** update_icon(): back to bare plating (asteroids are platings too) unless broken or burnt */
  override updateIconState() {
    if (!this.broken && !this.burnt) this.iconState = this.iconPlating;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.broken || this.burnt) {
      l.push("<span class='notice'>It looks like the dents could be <i>welded</i> smooth.</span>");
      return l;
    }
    if (this.attachmentHoles) l.push("<span class='notice'>There are a few attachment holes for a new <i>tile</i> or reinforcement <i>rods</i>.</span>");
    else l.push("<span class='notice'>You might be able to build ontop of it with some <i>tiles</i>...</span>");
    return l;
  }

  /** Plating is already as bare as a floor gets */
  override makePlating(): Turf | null {
    return null;
  }

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (super.attackBy(item, user, params) === true) return true;
    if (item.isType("/obj/item/stack/rods") && this.attachmentHoles) {
      if (this.broken || this.burnt) {
        user.toChat("<span class='warning'>Repair the plating first!</span>");
        return true;
      }
      const R = item as Item & { getAmount(): number; use(n: number): boolean };
      if (R.getAmount() < 2) {
        user.toChat("<span class='warning'>You need two rods to make a reinforced floor!</span>");
        return true;
      }
      user.toChat("<span class='notice'>You begin reinforcing the floor...</span>");
      void user.doAfter(30, this).then((ok) => {
        if (!ok || R.getAmount() < 2 || this.isType("/turf/open/floor/engine")) return;
        this.placeOnTop("/turf/open/floor/engine");
        this.playSound("sound/items/deconstruct.ogg", 80, true);
        R.use(2);
        user.toChat("<span class='notice'>You reinforce the floor.</span>");
      });
      return true;
    }
    if (item.isType("/obj/item/stack/tile")) {
      if (this.broken || this.burnt) {
        user.toChat("<span class='warning'>This section is too damaged to support a tile! Use a welder to fix the damage.</span>");
        return true;
      }
      // Ex. pipes laid underneath a tile
      for (const O of this.contents) {
        if (!(O instanceof Obj) || O.level !== 1) continue;
        for (const M of O.buckledMobs) {
          user.toChat(`<span class='warning'>Someone is buckled to the ${escapeHtml(O.name)}! Unbuckle ${escapeHtml(M.name)} to move them out of the way.</span>`);
          return true;
        }
      }
      const W = item as Item & { turfType: string; use(n: number): boolean; state?: number };
      if (!W.use(1)) return true;
      const T = this.placeOnTop(W.turfType) as Turf & { state?: number };
      if (W.isType("/obj/item/stack/tile/light")) T.state = W.state;
      this.playSound("sound/weapons/genhit.ogg", 50, true);
      return true;
    }
    return false;
  }

  override async welderAct(user: Mob, tool: Item) {
    if ((this.broken || this.burnt) && (await tool.useTool(this, user, 0, 80))) {
      user.toChat("<span class='danger'>You fix some dents on the broken plating.</span>");
      this.iconState = this.iconPlating;
      this.burnt = false;
      this.broken = false;
    }
    return true;
  }
}

/** Asteroid sand, volcanic floor, snow: dig it with a shovel or pickaxe for a pile of sand (asteroid.dm) */
/** LIGHT_COLOR_LAVA */
const LIGHT_COLOR_LAVA = "#C48A18";
/** set_basalt_light(): the glowing basalt frames light up */
function setBasaltLight(B: Floor) {
  switch (B.iconState) {
    case "basalt1":
    case "basalt2":
    case "basalt3":
      // more light
      B.lightRange = 2;
      B.lightPower = 0.6;
      B.lightColor = LIGHT_COLOR_LAVA;
      break;
    case "basalt5":
    case "basalt9":
      // barely anything!
      B.lightRange = 1.4;
      B.lightPower = 0.6;
      B.lightColor = LIGHT_COLOR_LAVA;
      break;
  }
}
export class AsteroidFloor extends Plating {
  override type = "/turf/open/floor/plating/asteroid";
  override makeSlippery() {}
  override makeDry() {}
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
    if (this.isType("/turf/open/floor/plating/asteroid/basalt")) setBasaltLight(this);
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
  override attackBy(item: Item, user: Mob): boolean | Promise<boolean> {
    if (item.toolBehaviour === "shovel" || item.toolBehaviour === "mining") {
      if (!this.canDig(user) || !user.loc?.isTurf()) return true;
      user.toChat("<span class='notice'>You start digging...</span>");
      item.playSound(item.usesound ?? "sound/effects/shovel_dig.ogg", 50, true);
      void user.doAfter(40, this).then((ok) => {
        if (!ok || !this.canDig(user)) return;
        user.toChat("<span class='notice'>You dig a hole.</span>");
        this.getDug();
        SSblackbox.recordFeedback(FeedbackType.Tally, "pick_used_mining", 1, item.type);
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
  /** asteroid/ex_act(): the ground itself shrugs it off; only what's on it is hit */
  override exAct(severity: number, target?: Atom) {
    this.contentsExplosion(severity, target);
  }
}

/** Reinforced floor: rods wrenched into the plating. Doesn't break, burn or pry; wrench the rods back out (reinf_floor.dm) */
export class EngineFloor extends Floor {
  /** acid_act(): we reduce the power so reinf floor never get melted */
  override acidAct(acidpwr: number, acidVolume: number, bodyzoneHit: string | null = null): boolean {
    return super.acidAct(Math.min(acidpwr, 50), acidVolume, bodyzoneHit);
  }
  override type = "/turf/open/floor/engine";
  /** singularity_pull(): the floor's own pull first, then from STAGE_FIVE another go at the rods */
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_FIVE) {
      if (this.floorTile) {
        if (prob(30)) this.ripUpTile();
      } else if (prob(30)) this.replaceWithLattice();
    }
  }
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
  override wrenchAct(user: Mob, tool: Item) {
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
  /** engine/ex_act(): reinforced floor only gives way to devastation (or, half the time, a heavy blast) */
  override exAct(severity: number, target?: Atom) {
    const shielded = this.isShielded();
    this.contentsExplosion(severity, target);
    if (severity !== 1 && shielded && target !== this) return;
    if (target === this) {
      this.scrapeAway();
      return;
    }
    switch (severity) {
      case 1:
        if (prob(80)) {
          const bt = this.baseturfs;
          if (!Array.isArray(bt) || !bt.length || !isSubtype(bt[bt.length - 2] ?? "", "/turf/open/floor")) this.replaceWithLattice();
          else this.scrapeAway(2);
        } else if (prob(50)) this.scrapeAway(2);
        else this.scrapeAway();
        break;
      case 2:
        if (prob(50)) this.scrapeAway();
        break;
    }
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
  override wrenchAct() {
    return true;
  }
  override screwdriverAct() {
    return true;
  }
  override welderAct() {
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
  override neighbourChanged() {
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
  /** acid_act(): we reduce the power so strong walls never get melted */
  override acidAct(acidpwr: number, acidVolume: number, bodyzoneHit: string | null = null): boolean {
    if (this.explosionBlock >= 2) acidpwr = Math.min(acidpwr, 50);
    return super.acidAct(acidpwr, acidVolume, bodyzoneHit);
  }
  override acidMelt() {
    this.dismantleWall(true);
  }
  override type = "/turf/closed/wall";
  /** singularity_pull(): from STAGE_FOUR the wall may come apart */
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_FIVE) {
      if (prob(50)) this.dismantleWall();
      return;
    }
    if (currentSize === STAGE_FOUR && prob(30)) this.dismantleWall();
  }
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    if (rcd.mode === RcdMode.Deconstruct) return { mode: RcdMode.Deconstruct, delay: 40, cost: 26 };
    return false;
  }
  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    if (passedMode !== RcdMode.Deconstruct) return false;
    user.toChat("<span class='notice'>You deconstruct the wall.</span>");
    this.scrapeAway();
    return true;
  }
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

  override neighbourChanged() {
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
    l.push(this.deconstructionHints());
    return l;
  }
  /** deconstruction_hints() */
  deconstructionHints(): string {
    return "<span class='notice'>The outer plating is <b>welded</b> firmly in place.</span>";
  }
  /** attack_tk(): nothing */
  override attackTk() {}


  /** dent_decals: bullet holes and impact marks, at most MAX_DENT_DECALS (15) */
  dentDecals: Overlay[] = [];
  /** add_dent(): WALL_DENT_HIT (1) leaves an impact mark, WALL_DENT_SHOT (2) a bullet hole */
  addDent(denttype: number, x = Math.floor(Math.random() * 17) - 8, y = Math.floor(Math.random() * 17) - 8) {
    if (this.dentDecals.length >= 15) return;
    const decal: Overlay = { icon: "icons/effects/effects", state: denttype === 2 ? "bullet_hole" : `impact${1 + Math.floor(Math.random() * 3)}`, px: x, py: y, layer: 0.5 };
    this.dentDecals.push(decal);
    this.addOverlay(decal);
  }

  /** mech_melee_attack(): a strong enough punch can bring it down, otherwise a dent */
  override mechMeleeAttack(M: Mecha): unknown {
    M.doAttackAnimation(this);
    switch (M.damtype) {
      case "brute":
        this.playSound("sound/weapons/punch4.ogg", 50, true);
        M.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} hits ${escapeHtml(this.name)}!</span>`, `<span class='danger'>You hit ${escapeHtml(this.name)}!</span>`);
        if (prob(this.hardness + M.force) && M.force > 20) {
          this.dismantleWall(true);
          this.playSound("sound/effects/meteorimpact.ogg", 100, true);
        } else this.addDent(1);
        break;
      case "fire":
        this.playSound("sound/items/welder.ogg", 100, true);
        break;
      case "tox":
        this.playSound("sound/effects/spray2.ogg", 100, true);
        return false;
    }
    return undefined;
  }

  /** blob_act(): half the time the wall comes down, otherwise it's dented */
  override blobAct() {
    if (prob(50)) this.dismantleWall();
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
      this.dismantleWall(true);
    } else {
      T.playSound("sound/effects/bang.ogg", 50, true);
      this.addDent(1);
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} smashes ${escapeHtml(T.name)}!</span>`, `<span class='danger'>You smash ${escapeHtml(T.name)}!</span>`, "<span class='italics'>You hear a booming smash!</span>");
    }
    return true;
  }
  /**
   * dismantle_wall(): a devastated wall leaves its sheets and some metal, otherwise it's cut apart into its sheets and
   * girder. Posters on it are rolled up and dropped. The wall becomes the turf under it.
   */
  dismantleWall(devastated = false, _explode = false) {
    if (devastated) this.devastateWall();
    else {
      this.playSound("sound/items/welder.ogg", 100, true);
      this.breakWall();
    }
    for (const O of [...this.contents]) {
      if (O.isType("/obj/structure/sign/poster")) (O as Atom & { rollAndDrop?(T: Turf): void }).rollAndDrop?.(this);
    }
    const fresh = this.scrapeAway();
    smoothNeighbors(fresh);
    return fresh;
  }
  /** break_wall(): its sheets and a girder */
  breakWall() {
    const sheet = world.spawn(this.sheetType, this) as Atom & { amount?: number };
    if ("amount" in sheet) sheet.amount = this.sheetAmount;
    return this.girderType ? world.spawn(this.girderType, this) : null;
  }
  /** devastate_wall(): its sheets, and a sheet of metal if it had a girder */
  devastateWall() {
    const sheet = world.spawn(this.sheetType, this) as Atom & { amount?: number };
    if ("amount" in sheet) sheet.amount = this.sheetAmount;
    if (this.girderType) world.spawn("/obj/item/stack/sheet/metal", this);
  }
  /**
   * wall/ex_act(): a charge planted on the wall itself always brings it down. Otherwise devastation removes it
   * outright, a heavy blast takes it apart or devastates it, and a light one has a chance in its hardness. Once the
   * wall is gone, what's on the tile takes the explosion too.
   */
  override exAct(severity: number, target?: Atom) {
    const { x, y, z } = this;
    if (target === this) {
      this.dismantleWall(true, true);
      return;
    }
    switch (severity) {
      case 1: {
        const NT = this.scrapeAway();
        smoothNeighbors(NT);
        NT.contentsExplosion(severity, target);
        return;
      }
      case 2:
        if (prob(50)) this.dismantleWall(false, true);
        else this.dismantleWall(true, true);
        break;
      case 3:
        if (prob(this.hardness)) this.dismantleWall(false, true);
        break;
    }
    // The turf on the tile now: if the wall came down, its contents take the explosion
    const now = world.turfAt(x, y, z);
    if (now && !now.density) now.contentsExplosion(severity, target);
  }

  /** attack_paw() */
  override attackPaw(user: Mob) {
    user.changeNextMove(8);
    return this.attackHand(user);
  }
  /** attack_animal(): creatures that smash walls tear it down */
  override attackAnimal(M: Mob & { environmentSmash?: number }) {
    M.changeNextMove(8);
    M.doAttackAnimation(this);
    if ((M.environmentSmash ?? 0) & (ENVIRONMENT_SMASH_WALLS | ENVIRONMENT_SMASH_RWALLS)) {
      this.playSound("sound/effects/meteorimpact.ogg", 100, true);
      this.dismantleWall(true);
    }
    return true;
  }

  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    user.changeNextMove(8);
    user.toChat("<span class='notice'>You push the wall but nothing happens!</span>");
    this.playSound("sound/weapons/genhit.ogg", 25, true);
    return false;
  }

  /** attackby(): fixing dents, mounting frames, taking it apart, or smashing through it, in that order */
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    user.changeNextMove(8);
    if (!user.isAdvancedToolUser()) {
      user.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
      return true;
    }
    // Can't do this from inside something
    if (!user.loc?.isTurf()) return true;
    const T = user.loc as Turf;
    const tried = this.tryAll(W, user, T);
    if (tried instanceof Promise) return tried.then((done) => done || false);
    return tried || super.attackBy(W, user, params);
  }
  private tryAll(W: Item, user: Mob, T: Turf): boolean | Promise<boolean> {
    if (this.tryClean(W, user, T) || this.tryWallmount(W, user, T)) return true;
    const decon = this.tryDecon(W, user, T);
    if (decon instanceof Promise) return decon.then((d) => d || this.tryDestroy(W, user, T));
    if (decon) return true;
    return this.tryDestroy(W, user, T);
  }
  /** try_clean(): a welder on help intent fixes the dents */
  tryClean(W: Item, user: Mob, _T: Turf): boolean {
    if (user.intent !== Intent.Help || !this.dentDecals.length) return false;
    if (!W.isTool("welder") || !W.toolStartCheck(user, 0)) return false;
    user.toChat("<span class='notice'>You begin fixing dents on the wall...</span>");
    void W.useTool(this, user, 0, 100).then((ok) => {
      if (!ok || this.destroyed || !this.dentDecals.length) return;
      user.toChat("<span class='notice'>You fix some dents on the wall.</span>");
      for (const d of this.dentDecals) this.cutOverlay(d);
      this.dentDecals = [];
    });
    return true;
  }
  /** try_wallmount(): wall-mounted frames go up here (posters are put up before this) */
  tryWallmount(W: Item, user: Mob, _T: Turf): boolean {
    const F = W as Item & { tryBuild?(onWall: Turf, user: Mob): boolean; attach?(onWall: Turf, user: Mob): void };
    if (!W.isType("/obj/item/wallframe") || !F.tryBuild) return false;
    if (F.tryBuild(this, user)) F.attach?.(this, user);
    return true;
  }
  /** try_decon(): a welder slices off the outer plating */
  tryDecon(I: Item, user: Mob, _T: Turf): boolean | Promise<boolean> {
    if (!I.isTool("welder") || !I.toolStartCheck(user, 0)) return false;
    user.toChat("<span class='notice'>You begin slicing through the outer plating...</span>");
    return I.useTool(this, user, this.slicingDuration, 100).then((ok) => {
      if (ok && !this.destroyed) {
        user.toChat("<span class='notice'>You remove the outer plating.</span>");
        this.dismantleWall();
      }
      return true;
    });
  }
  /** try_destroy(): a jackhammer smashes straight through, if you stand still */
  tryDestroy(I: Item, user: Mob, T: Turf): boolean | Promise<boolean> {
    if (!I.isType("/obj/item/pickaxe/drill/jackhammer")) return false;
    if (this.destroyed) return true;
    if (user.loc !== T) return false;
    I.playToolSound(this);
    this.dismantleWall();
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} smashes through ${escapeHtml(this.name)} with ${escapeHtml(I.name)}!</span>`, `<span class='warning'>You smash through ${escapeHtml(this.name)} with ${escapeHtml(I.name)}!</span>`, "<span class='italics'>You hear the grinding of metal.</span>");
    return true;
  }
  /** get_dumping_location(): nothing gets dumped into a wall */
  override getDumpingLocation() {
    return null;
  }
}

/** The reinforced wall's deconstruction states */
export const INTACT = 0;
export const SUPPORT_LINES = 1;
export const COVER = 2;
export const CUT_COVER = 3;
export const ANCHOR_BOLTS = 4;
export const SUPPORT_RODS = 5;
export const SHEATH = 6;

/**
 * The reinforced wall (reinf_walls.dm): seven steps to take it apart, each of which can be undone. Wirecutters cut the
 * grille, a screwdriver unsecures the support lines, a welder slices the cover, a crowbar pries it off, a wrench
 * loosens the anchor bolts, a welder slices the support rods, and a crowbar pries off the outer sheath.
 */
export class RWall extends Wall {
  override type = "/turf/closed/wall/r_wall";
  /** singularity_pull(): the wall's chances, then another 30% from STAGE_FIVE; once the wall's own pull has made it
   *  a floor, the original's dismantle_wall() on a floor runtimes, so that's the end of it */
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (world.turfAt(this.x, this.y, this.z) !== this) return;
    if (currentSize >= STAGE_FIVE && prob(30)) this.dismantleWall();
  }
  /** Only an RCD that can take reinforced walls; anything else gets nothing back, so nothing happens */
  override rcdVals(user: Mob, rcd: Rcd): RcdVals | false {
    if (rcd.canRturf) return super.rcdVals(user, rcd);
    return false;
  }
  override rcdAct(user: Mob, rcd: Rcd, passedMode: number) {
    if (rcd.canRturf) return super.rcdAct(user, rcd, passedMode);
    return false;
  }
  override sheetType = "/obj/item/stack/sheet/plasteel";
  override sheetAmount = 1;
  override girderType = "/obj/structure/girder/reinforced";
  override hardness = 10;
  override explosionBlock = 2;
  dState = INTACT;

  /** deconstruction_hints() */
  override deconstructionHints(): string {
    switch (this.dState) {
      case INTACT:
        return "<span class='notice'>The outer <b>grille</b> is fully intact.</span>";
      case SUPPORT_LINES:
        return "<span class='notice'>The outer <i>grille</i> has been cut, and the support lines are <b>screwed</b> securely to the outer cover.</span>";
      case COVER:
        return "<span class='notice'>The support lines have been <i>unscrewed</i>, and the metal cover is <b>welded</b> firmly in place.</span>";
      case CUT_COVER:
        return "<span class='notice'>The metal cover has been <i>sliced through</i>, and is <b>connected loosely</b> to the girder.</span>";
      case ANCHOR_BOLTS:
        return "<span class='notice'>The outer cover has been <i>pried away</i>, and the bolts anchoring the support rods are <b>wrenched</b> in place.</span>";
      case SUPPORT_RODS:
        return "<span class='notice'>The bolts anchoring the support rods have been <i>loosened</i>, but are still <b>welded</b> firmly to the girder.</span>";
      case SHEATH:
        return "<span class='notice'>The support rods have been <i>sliced through</i>, and the outer sheath is <b>connected loosely</b> to the girder.</span>";
    }
    return "";
  }
  /** devastate_wall(): its plasteel and two sheets of metal */
  override devastateWall() {
    const sheet = world.spawn(this.sheetType, this) as Atom & { amount?: number };
    if ("amount" in sheet) sheet.amount = this.sheetAmount;
    const metal = world.spawn("/obj/item/stack/sheet/metal", this) as Atom & { amount?: number };
    if ("amount" in metal) metal.amount = 2;
  }
  /** attack_animal(): only creatures that smash reinforced walls get through */
  override attackAnimal(M: Mob & { environmentSmash?: number }) {
    M.changeNextMove(8);
    M.doAttackAnimation(this);
    if (!M.environmentSmash) return true;
    if (M.environmentSmash & ENVIRONMENT_SMASH_RWALLS) {
      this.dismantleWall(true);
      this.playSound("sound/effects/meteorimpact.ogg", 100, true);
    } else {
      this.playSound("sound/effects/bang.ogg", 50, true);
      M.toChat("<span class='warning'>This wall is far too strong for you to destroy.</span>");
    }
    return true;
  }
  /** try_destroy(): a jackhammer takes five seconds to get through */
  override tryDestroy(I: Item, user: Mob, _T: Turf): boolean | Promise<boolean> {
    if (!I.isType("/obj/item/pickaxe/drill/jackhammer")) return false;
    user.toChat(`<span class='notice'>You begin to smash though ${escapeHtml(this.name)}...</span>`);
    return user.doAfter(50, this).then((ok) => {
      if (!ok || this.destroyed) return true;
      I.playToolSound(this);
      this.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} smashes through ${escapeHtml(this.name)} with ${escapeHtml(I.name)}!</span>`, "<span class='italics'>You hear the grinding of metal.</span>");
      this.dismantleWall();
      return true;
    });
  }
  /** One step of the deconstruction: the tool, how long it takes, and the state it leads to */
  private step(W: Item, user: Mob, from: number, to: number, start: string | null, done: string, delay: number, volume: number | null = 100) {
    if (start) user.toChat(`<span class='notice'>${start}</span>`);
    if (!delay) {
      W.playToolSound(this, 100);
      this.dState = to;
      this.updateRwallIcon();
      user.toChat(`<span class='notice'>${done}</span>`);
      return true;
    }
    return W.useTool(this, user, delay, volume ?? 0).then((ok) => {
      if (!ok || this.destroyed || this.dState !== from) return true;
      if (to < 0) {
        user.toChat(`<span class='notice'>${done}</span>`);
        this.dismantleWall();
        return true;
      }
      this.dState = to;
      this.updateRwallIcon();
      user.toChat(`<span class='notice'>${done}</span>`);
      return true;
    });
  }
  /** try_decon(): the seven deconstruction steps, and putting each back */
  override tryDecon(W: Item, user: Mob, _T: Turf): boolean | Promise<boolean> {
    const tool = (b: string) => W.isTool(b);
    const welder = () => tool("welder") && W.toolStartCheck(user, 0);
    switch (this.dState) {
      case INTACT:
        if (tool("wirecutter")) return this.step(W, user, INTACT, SUPPORT_LINES, null, "You cut the outer grille.", 0);
        break;
      case SUPPORT_LINES:
        if (tool("screwdriver")) return this.step(W, user, SUPPORT_LINES, COVER, "You begin unsecuring the support lines...", "You unsecure the support lines.", 40);
        if (tool("wirecutter")) return this.step(W, user, SUPPORT_LINES, INTACT, null, "You repair the outer grille.", 0);
        break;
      case COVER:
        if (tool("welder")) return welder() ? this.step(W, user, COVER, CUT_COVER, "You begin slicing through the metal cover...", "You press firmly on the cover, dislodging it.", 60) : false;
        if (tool("screwdriver")) return this.step(W, user, COVER, SUPPORT_LINES, "You begin securing the support lines...", "The support lines have been secured.", 40);
        break;
      case CUT_COVER:
        if (tool("crowbar")) return this.step(W, user, CUT_COVER, ANCHOR_BOLTS, "You struggle to pry off the cover...", "You pry off the cover.", 100);
        if (tool("welder")) return welder() ? this.step(W, user, CUT_COVER, COVER, "You begin welding the metal cover back to the frame...", "The metal cover has been welded securely to the frame.", 60) : false;
        break;
      case ANCHOR_BOLTS:
        if (tool("wrench")) return this.step(W, user, ANCHOR_BOLTS, SUPPORT_RODS, "You start loosening the anchoring bolts which secure the support rods to their frame...", "You remove the bolts anchoring the support rods.", 40);
        if (tool("crowbar")) return this.step(W, user, ANCHOR_BOLTS, CUT_COVER, "You start to pry the cover back into place...", "The metal cover has been pried back into place.", 20);
        break;
      case SUPPORT_RODS:
        if (tool("welder")) return welder() ? this.step(W, user, SUPPORT_RODS, SHEATH, "You begin slicing through the support rods...", "You slice through the support rods.", 100) : false;
        if (tool("wrench")) {
          W.playToolSound(this, 100);
          return this.step(W, user, SUPPORT_RODS, ANCHOR_BOLTS, "You start tightening the bolts which secure the support rods to their frame...", "You tighten the bolts anchoring the support rods.", 40, null);
        }
        break;
      case SHEATH:
        if (tool("crowbar")) return this.step(W, user, SHEATH, -1, "You struggle to pry off the outer sheath...", "You pry off the outer sheath.", 100);
        if (tool("welder")) return welder() ? this.step(W, user, SHEATH, SUPPORT_RODS, "You begin welding the support rods back together...", "You weld the support rods back together.", 100) : false;
        break;
    }
    return false;
  }
  /** update_icon(): a wall partway taken apart stops smoothing and shows its state */
  updateRwallIcon() {
    if (this.dState !== INTACT) {
      this.smooth = 0;
      this.smoothCorners = undefined;
      this.iconState = `r_wall-${this.dState}`;
    } else {
      this.smooth = 1;
      this.iconState = "r_wall";
      smoothIcon(this);
      smoothNeighbors(this);
    }
    this.updateIcon();
  }
}

/** /turf/closed/wall/r_wall/syndicate: the hull no RCD touches */
export class SyndicateRWall extends RWall {
  override type = "/turf/closed/wall/r_wall/syndicate";
  override rcdVals(): RcdVals | false {
    return false;
  }
}

/** /turf/closed/mineral: rock. Mine it with a pickaxe or drill */
/** /turf/closed/mineral/Initialize()'s canSmoothWith when the type gives none */
const MINERAL_SMOOTHS_WITH: readonly string[] = ["/turf/closed/mineral", "/turf/closed/indestructible"];

export class Mineral extends ClosedTurf implements Smoothable {
  override type = "/turf/closed/mineral";
  smooth = 1;
  canSmoothWith: string[] | null = null;
  smoothCorners?: Overlay[];
  environmentType = "asteroid";
  turfType = "/turf/open/floor/plating/asteroid/airless";
  mineralType: string | null = null;
  mineralAmt = 3;
  /** will the seam spread? */
  spread = 0;
  /** the percentual chance of an ore spreading to the neighbouring tiles */
  spreadChance = 0;
  lastAct = 0;
  /** What a mining scanner pings this rock as ("rock_Iron" etc). Empty = boring rock */
  scanState = "";
  /** Sheet the scan state is on, when it isn't icons/effects/ore_visuals (clay and adamantine) */
  scanIcon: string | null = null;
  deferChange = 0;

  /** Initialize(): rock smooths with rock and the indestructible walls unless told otherwise; the smoothing sheet
   *  (smooth_icon) is 40 pixels a side, so it's drawn four pixels down and left to overlap each neighbour */
  override initialize() {
    if (!this.canSmoothWith) this.canSmoothWith = [...MINERAL_SMOOTHS_WITH];
    this.pixelX = -4;
    this.pixelY = -4;
    const sheet = resolvedVars(this.type).smoothIcon;
    if (typeof sheet === "string" && sheet) this.icon = sheet;
    super.initialize();
    smoothIcon(this);
    if (this.mineralType && this.mineralAmt && this.spread && this.spreadChance) {
      for (const dir of CARDINALS) {
        if (!prob(this.spreadChance)) continue;
        const T = this.getStep(dir);
        if (T?.isType("/turf/closed/mineral/random")) this.spreadTo(T);
      }
    }
  }
  override neighbourChanged() {
    smoothIcon(this);
  }
  override updateIconState() {
    if (this.smoothCorners) this.iconState = "";
  }
  override buildOverlays(): Overlay[] {
    return [...(this.smoothCorners ?? [])];
  }

  /** get_smooth_underlay_icon(): the floor it'd be dug out into */
  override getSmoothUnderlayIcon(underlay: Overlay, askingTurf: Turf, adjacencyDir: number): boolean {
    if (this.turfType) {
      underlay.icon = initial<string>(this.turfType, "icon") ?? "";
      underlay.state = initial<string>(this.turfType, "iconState") ?? "";
      return true;
    }
    return super.getSmoothUnderlayIcon(underlay, askingTurf, adjacencyDir);
  }

  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    if (!user.isAdvancedToolUser()) {
      user.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
      return false;
    }
    if (I.isTool("mining")) {
      const T = user.loc;
      if (!T?.isTurf()) return false;
      // prevents message spam
      if (this.lastAct + 40 * I.toolspeed > world.time) return false;
      this.lastAct = world.time;
      user.toChat("<span class='notice'>You start picking...</span>");
      // Dwarfs (their alcohol vessel) dig twice as fast, tgstation PR #27761
      const dwarf = user.contents.some((c) => c.isType("/obj/item/organ/alcoholvessel"));
      if (await I.useTool(this, user, dwarf ? 20 : 40, 50)) {
        if (!this.destroyed) {
          user.toChat("<span class='notice'>You finish cutting into the rock.</span>");
          this.getsDrilled(user);
          SSblackbox.recordFeedback(FeedbackType.Tally, "pick_used_mining", 1, I.type);
        }
      }
      return false;
    }
    return this.attackHand(user);
  }

  /** gets_drilled(): the ore drops, the rock is scraped away, and the new turf's AfterChange() follows a tick later */
  getsDrilled(_user: Mob | null = null, _byExplosion = false) {
    if (this.mineralType && this.mineralAmt > 0) {
      const ore = this.mineralType;
      world.spawn(ore, this, { amount: this.mineralAmt });
      SSblackbox.recordFeedback(FeedbackType.Tally, "ore_mined", this.mineralAmt, ore);
    }
    world.events.emit("mineralDrilled", this, this.mineralType, _user);
    for (const M of [...this.contents]) if (M.isType("/obj/effect/temp_visual/mining_overlay")) M.qdel();
    const flags = this.deferChange ? ChangeTurfFlag.DeferChange : 0;
    const T = this.scrapeAway(1, flags);
    T.addTimer(() => T.afterChange(0), 1, TimerFlag.Unique, "AfterChange");
    // beautiful destruction
    T.playSound("sound/effects/break_stone.ogg", 50, true);
  }

  /** attack_animal(): mobs that smash walls dig straight through */
  override attackAnimal(user: Mob): boolean {
    const smash = (user as Mob & { environmentSmash?: number }).environmentSmash ?? 0;
    if (smash & ENVIRONMENT_SMASH_WALLS || smash & ENVIRONMENT_SMASH_RWALLS) this.getsDrilled();
    return super.attackAnimal(user);
  }

  /** attack_alien(): tunnelling takes four seconds */
  override attackAlien(M: Mob): void {
    M.toChat("<span class='notice'>You start digging into the rock...</span>");
    this.playSound("sound/effects/break_stone.ogg", 50, true);
    void M.doAfter(40, this).then((ok) => {
      if (!ok) return;
      M.toChat("<span class='notice'>You tunnel into the rock.</span>");
      this.getsDrilled(M);
    });
  }

  /** Bumped(): walking into it with a mining tool in hand digs */
  override bumpedBy(AM: Movable) {
    super.bumpedBy(AM);
    if (AM.isType("/mob/living/carbon/human")) {
      const H = AM as unknown as Mob;
      const I = H.held.find((h): h is Item => !!h && h.isTool("mining"));
      if (I) void this.attackBy(I, H);
      return;
    }
    if (AM.isType("/mob/living/silicon/robot")) {
      const R = AM as unknown as Mob & { moduleActive: Item | null };
      if (R.moduleActive?.isTool("mining")) void this.attackBy(R.moduleActive, R);
    }
  }

  override acidMelt() {
    this.scrapeAway();
  }

  /** mineral/ex_act(): a light blast mines it three times in four, a heavy one nine in ten, devastation always */
  override exAct(severity: number, target?: Atom) {
    super.exAct(severity, target);
    switch (severity) {
      case 3:
        if (prob(75)) this.getsDrilled(null, true);
        break;
      case 2:
        if (prob(90)) this.getsDrilled(null, true);
        break;
      case 1:
        this.getsDrilled(null, true);
        break;
    }
  }

  /** Spread(): the seam carries on into the random rock next to it */
  spreadTo(T: Turf) {
    T.changeTurf(this.type);
  }
}

/** clothing_flags LAVAPROTECT */
const LAVAPROTECT = 1 << 0;

/** lava. don't. (lava.dm) */
/** /turf/open/floor/noslip: nothing makes it slippery */
class NoslipFloor extends Floor {
  override type = "/turf/open/floor/noslip";
  override makeSlippery() {}
}

/** /turf/open/floor/plating/ice: permafrost, forever */
class IcePlating extends Plating {
  override type = "/turf/open/floor/plating/ice";
  override initialize() {
    super.initialize();
    this.makeSlippery(TurfWet.Permafrost, Infinity, 0, Infinity, true);
  }
}

export class Lava extends OpenTurf {
  override type = "/turf/open/lava";
  override melt(): Turf {
    this.toBeDestroyed = false;
    return this;
  }
  override singularityAct(): number {
    return 0;
  }
  override singularityPull(_S: Atom, _currentSize: number) {}
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    if (rcd.mode === RcdMode.FloorWall) return { mode: RcdMode.FloorWall, delay: 0, cost: 3 };
    return false;
  }
  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    if (passedMode !== RcdMode.FloorWall) return false;
    user.toChat("<span class='notice'>You build a floor.</span>");
    this.placeOnTop("/turf/open/floor/plating");
    return true;
  }
  override getTemperature() {
    return 5000;
  }
  override makeSlippery() {}
  override makeDry() {}
  /** lava/ex_act(): only what's in the lava is hit */
  override exAct(severity: number, target?: Atom) {
    this.contentsExplosion(severity, target);
  }
  override footstep: string | null = "lava";
  /** acid_act(): nothing */
  override acidAct(_acidpwr: number, _acidVolume: number): boolean {
    return false;
  }
  /** Entered(): what comes in burns, and it keeps burning while anything is in it */
  override entered(thing: Movable, oldLoc: Atom | null) {
    super.entered(thing, oldLoc);
    if (this.burnStuff(thing)) SSobj.processing.add(this);
  }
  /** Exited(): a mob leaving for somewhere that isn't lava and isn't alight has its fire overlay redrawn */
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (thing instanceof Living && !(newLoc instanceof Lava) && !thing.onFire) thing.updateIcon();
  }
  /** hitby(): what lands in it burns */
  override hitby(AM: Movable): boolean {
    if (this.burnStuff(AM)) SSobj.processing.add(this);
    return false;
  }
  process() {
    if (!this.burnStuff()) return PROCESS_KILL;
    return undefined;
  }
  /** is_safe(): a catwalk or a stone tile that hasn't fallen keeps what's on it from burning */
  isSafe(): boolean {
    return this.contents.some((c) => c.isType("/obj/structure/lattice/catwalk") || (c.isType("/obj/structure/stone_tile") && !(c as Atom & { fallen?: boolean }).fallen));
  }
  /** burn_stuff(): everything in it, or just what came in; true while there's something it can burn */
  burnStuff(AM: Movable | null = null): boolean {
    let burning = false;
    if (this.isSafe()) return false;
    for (const thing of AM ? [AM] : [...this.contents]) {
      if (thing instanceof Obj) {
        const O = thing;
        if (O.resistanceFlags & (LAVA_PROOF | INDESTRUCTIBLE) || O.throwing) continue;
        burning = true;
        if (O.resistanceFlags & ON_FIRE) continue;
        // Even fireproof things burn up in lava
        if (!(O.resistanceFlags & FLAMMABLE)) O.resistanceFlags |= FLAMMABLE;
        if (O.resistanceFlags & FIRE_PROOF) O.resistanceFlags &= ~FIRE_PROOF;
        // obj with 100% fire armor still get slowly burned away.
        if ((O.armor?.fire ?? 0) > 50) O.armor = { ...O.armor, fire: 50 };
        O.fireAct(10000, 1000);
      } else if (thing instanceof Living) {
        burning = true;
        const L = thing;
        // YOU'RE FLYING OVER IT
        if (L.movementType & MovementType.Flying) continue;
        const buckleCheck = L.buckledTo;
        if (buckleCheck instanceof Obj) {
          if (buckleCheck.resistanceFlags & LAVA_PROOF) continue;
        } else if (buckleCheck instanceof Living && buckleCheck.weatherImmunities.includes("lava")) continue;
        if (!L.onFire) L.updateIcon();
        // a carbon in a lava-proof suit and helmet: the original returns here, leaving the rest unburnt
        const worn = (L as Living & { slots?: Partial<Record<string, (Item & { clothingFlags?: number }) | null>> }).slots;
        const S = worn?.wear_suit;
        const H = worn?.head;
        if (S && H && (S.clothingFlags ?? 0) & LAVAPROTECT && (H.clothingFlags ?? 0) & LAVAPROTECT) return burning;
        if (L.weatherImmunities.includes("lava")) continue;
        L.adjustFireLoss(20);
        // mobs turning into object corpses could get deleted here.
        if (!L.destroyed) {
          L.adjustFireStacks(20);
          L.igniteMob();
        }
      }
    }
    return burning;
  }
}

/** /turf/open/chasm: falls to the level below, or into oblivion */
export class Chasm extends OpenTurf {
  override type = "/turf/open/chasm";
  chasm: ChasmComponent | null = null;
  override initialize() {
    super.initialize();
    this.chasm = new ChasmComponent(this, world.turfBelow(this));
  }
  override destroy() {
    if (this.chasm) this.chasm.destroyed = true;
    this.chasm = null;
    super.destroy();
  }
  /** set_target() */
  setTarget(target: Turf | null) {
    if (this.chasm) this.chasm.targetTurf = target;
  }
  /** drop() */
  drop(AM: Movable) {
    void this.chasm?.drop(AM);
  }
  override makeSlippery() {}
  override makeDry() {}
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    if (rcd.mode === RcdMode.FloorWall) return { mode: RcdMode.FloorWall, delay: 0, cost: 3 };
    return false;
  }
  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    if (passedMode !== RcdMode.FloorWall) return false;
    user.toChat("<span class='notice'>You build a floor.</span>");
    this.placeOnTop("/turf/open/floor/plating");
    return true;
  }
  override getSmoothUnderlayIcon(underlay: Overlay): boolean {
    underlay.icon = "icons/turf/floors";
    underlay.state = this.isType("/turf/open/chasm/jungle") ? "dirt" : "basalt";
    return true;
  }
  /** attackby(): rods make a lattice without reverting to the baseturf, a floor tile on it makes plating over the chasm */
  override attackBy(C: Item, user: Mob, params?: Record<string, unknown>): boolean {
    super.attackBy(C, user, params);
    if (C.isType("/obj/item/stack/rods")) {
      const L = this.locate("/obj/structure/lattice");
      if (!L) {
        if ((C as Stack).use(1)) {
          user.toChat("<span class='notice'>You construct a lattice.</span>");
          this.playSound("sound/weapons/genhit.ogg", 50, true);
          world.spawn("/obj/structure/lattice", this);
        } else user.toChat("<span class='warning'>You need one rod to build a lattice.</span>");
        return false;
      }
    }
    if (C.isType("/obj/item/stack/tile/plasteel")) {
      const L = this.locate("/obj/structure/lattice");
      if (L) {
        if ((C as Stack).use(1)) {
          L.qdel();
          this.playSound("sound/weapons/genhit.ogg", 50, true);
          user.toChat("<span class='notice'>You build a floor.</span>");
          this.placeOnTop("/turf/open/floor/plating");
        } else user.toChat("<span class='warning'>You need one floor tile to build a floor!</span>");
      } else user.toChat("<span class='warning'>The plating is going to need some support! Place metal rods first.</span>");
    }
    return false;
  }
  /** CanPass(): dense, so hostile mobs don't path in, but anything can walk onto it */
  override canPass(): boolean {
    return true;
  }
  override entered(AM: Movable, oldLoc: Atom | null) {
    super.entered(AM, oldLoc);
    this.chasm?.entered(AM);
  }
}

/** /turf/open/indestructible: floors nothing can break, the singularity included */
export class IndestructibleOpenTurf extends OpenTurf {
  override type = "/turf/open/indestructible";
  override singularityAct(): number {
    return 0;
  }
  override melt(): Turf {
    this.toBeDestroyed = false;
    return this;
  }
  override terraformTurf(): Turf | null {
    return null;
  }
}
/** /turf/closed/indestructible: walls nothing can break, the singularity included */
export class IndestructibleClosedTurf extends ClosedTurf {
  override acidAct(_acidpwr: number, _acidVolume: number): boolean {
    return false;
  }
  override type = "/turf/closed/indestructible";
  override singularityAct(): number {
    return 0;
  }
  override melt(): Turf {
    this.toBeDestroyed = false;
    return this;
  }
  override terraformTurf(): Turf | null {
    return null;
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
registerType("/turf/closed/wall/r_wall/syndicate", SyndicateRWall);
registerType("/turf/closed/wall/r_wall", RWall);
registerType("/turf/closed/mineral", Mineral);
registerType("/turf/open/lava", Lava);
registerType("/turf/open/indestructible", IndestructibleOpenTurf);
registerType("/turf/closed/indestructible", IndestructibleClosedTurf);
registerType("/turf/open/floor/noslip", NoslipFloor);
registerType("/turf/open/floor/plating/ice", IcePlating);
registerType("/turf/open/chasm", Chasm);
void pick;
