// Disposals, ported from modules/recycling/disposal (holder, pipes, sorting pipes, bins and chutes, outlets, the
// loose pipe segment) and the mail side of it (sortingmachinery.dm, stacks/wrap.dm). A bin charges an internal
// gas reservoir from the room; once it's at pressure, pulling the handle (or the automatic flush) packs its contents
// and air into a holder that travels pipe to pipe through the trunk. Junctions split, mail sorters send tagged
// parcels down their side, and the holder comes out of an outlet, back up a bin, or out of a broken pipe.
import { STAGE_FIVE } from "../../engine/singularity_stage";
import { Fullscreen } from "../../engine/fullscreen";
import type { Overlay } from "@vmstation/shared";
import { turnDir } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Movable, type ThrownThing } from "../../engine/movable";
import { Item } from "../../engine/item";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { NODECONSTRUCT_1 } from "../machinery/construction";
import { Structure, Closet } from "./structures";
import { Stack } from "../items/items";
import { Living } from "../mobs/living";
import { Subsystem, Master } from "../../controllers/master";
import { openUI, registerUI, updateUIs, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { Intent, Stat, SEE_MOBS, SEE_OBJS } from "../../engine/mob";
import { prob, rand } from "../util";
import { GasMixture, ONE_ATMOSPHERE, R_IDEAL_GAS_EQUATION } from "../atmos/gas";
import { returnAir, assumeAir, airUpdate } from "../atmos/air";
import { addFingerprint, transferFingerprints } from "../forensics";
import { prompts } from "../input";

const N = 1, S = 2, E = 4, W = 8, DOWN = 32;
const CARDINALS = [N, S, E, W];
const DIAGONALS = [5, 6, 9, 10];
const SEND_PRESSURE = 0.05 * ONE_ATMOSPHERE;
// __DEFINES/pipe_construction.dm
export const DISP_DIR_LEFT = 1;
export const DISP_DIR_RIGHT = 2;
export const DISP_DIR_FLIP = 4;
export const DISP_DIR_NONE = 8;
const INVISIBILITY_MAXIMUM = 101;
/** STAGE_FIVE: the singularity size at which loose pipes are torn up */
const MOB_SIZE_HUMAN = 2;

/** GLOB.TAGGERLOCATIONS (1-based in the original; the map's sortType numbers index it) */
export const TAGGER_LOCATIONS = ["Disposals", "Cargo Bay", "QM Office", "Engineering", "CE Office", "Atmospherics", "Security", "HoS Office", "Medbay",
  "CMO Office", "Chemistry", "Research", "RD Office", "Robotics", "HoP Office", "Library", "Chapel", "Theatre", "Bar", "Kitchen", "Hydroponics",
  "Janitor Closet", "Genetics", "Testing Range", "Toxins", "Dormitories", "Virology", "Xenobiology", "Law Office", "Detective's Office"];

/** get_ranged_target_turf(): `range` steps in a direction, stopping at the map edge */
function rangedTarget(T: Turf, dir: number, range: number): Turf {
  const lvl = world.level(T.z)!;
  let x = T.x, y = T.y;
  if (dir & N) y = Math.min(lvl.height, y + range);
  if (dir & S) y = Math.max(1, y - range);
  if (dir & E) x = Math.min(lvl.width, x + range);
  if (dir & W) x = Math.max(1, x - range);
  return world.turfAt(x, y, T.z) ?? T;
}
/** get_edge_target_turf() */
function edgeTarget(T: Turf, dir: number): Turf {
  const lvl = world.level(T.z)!;
  let x = T.x, y = T.y;
  if (dir & N) y = lvl.height;
  if (dir & S) y = 1;
  if (dir & E) x = lvl.width;
  if (dir & W) x = 1;
  return world.turfAt(x, y, T.z) ?? T;
}
/** get_offset_target_turf() */
function offsetTarget(T: Turf, dx: number, dy: number): Turf {
  const lvl = world.level(T.z)!;
  return world.turfAt(Math.max(1, Math.min(lvl.width, T.x + dx)), Math.max(1, Math.min(lvl.height, T.y + dy)), T.z) ?? T;
}
/** CanEnterDisposals(): projectiles, effects and mechs stay out */
function canEnterDisposals(AM: Atom) {
  return !AM.isType("/obj/item/projectile") && !AM.isType("/obj/effect") && !AM.isType("/obj/mecha");
}
/** pipe_eject(): gibs spray a streak out the way they came */
function pipeEject(AM: Atom, direction: number) {
  (AM as Atom & { pipeEject?(d: number): void }).pipeEject?.(direction);
}

// ---- the holder (holder.dm) ----

/** /obj/structure/disposalholder: what travels through the pipes, carrying everything that was flushed */
export class DisposalHolder extends Obj {
  override allowDrop() {
    return true;
  }
  override type = "/obj/structure/disposalholder";
  /** The gas used to flush, released at the exit */
  gas: GasMixture | null = null;
  active = false;
  /** Steps left before giving up, in case of loops */
  count = 1000;
  destinationTag = 0;
  tomail = false;
  hasmob = false;
  override initialize() {
    super.initialize();
    this.invisibility = INVISIBILITY_MAXIMUM;
    this.resistanceFlags = 0xff;
    this.dir = 0;
  }
  override destroy() {
    this.gas = null;
    this.active = false;
    moving.delete(this);
    super.destroy();
  }
  /** init(): take the bin's air and everything in it; tagged parcels set the destination unless a mob is along */
  init(D: DisposalBin) {
    this.gas = D.airContents;
    for (const M of D.contents) if (M instanceof Living) this.hasmob = true;
    for (const O of D.contents) if (O.isType("/obj") && O.contents.some((c) => c instanceof Living)) {
      this.hasmob = true;
      break;
    }
    for (const AM of [...D.contents]) {
      if (AM === this || !(AM instanceof Movable)) continue;
      world.events.emit("movableDisposing", AM, this, D);
      AM.forceMove(this);
      if ((AM.isType("/obj/structure/bigDelivery") || AM.isType("/obj/item/smallDelivery")) && !this.hasmob) this.destinationTag = Number((AM as Movable & { sortTag?: number }).sortTag ?? 0);
      else if (AM.isType("/mob/living/silicon/robot")) {
        const tagger = [...AM.contents].find((c) => c.isType("/obj/item/destTagger/borg")) as (Atom & { currTag?: number }) | undefined;
        if (tagger) this.destinationTag = tagger.currTag ?? 0;
      }
    }
  }
  /** start(): down into the trunk, or straight back out if there isn't one */
  start(D: DisposalBin) {
    if (!D.trunk) return void D.expel(this);
    this.forceMove(D.trunk);
    this.active = true;
    this.dir = DOWN;
    moving.add(this);
  }
  nextloc() {
    return this.getTurf()?.getStep(this.dir) ?? null;
  }
  /** findpipe(): a pipe on that turf with an opening back towards us */
  findpipe(T: Turf | null): DisposalPipe | null {
    if (!T) return null;
    const fdir = turnDir(this.dir, 180);
    return T.contents.find((P): P is DisposalPipe => P instanceof DisposalPipe && !!(fdir & P.dpdir)) ?? null;
  }
  /** merge(): pick up a stuck holder's contents */
  merge(other: DisposalHolder) {
    for (const AM of [...other.contents]) if (AM instanceof Movable) AM.forceMove(this);
    other.qdel();
  }
  /** relaymove(): banging on the pipes */
  relaymove(user: Mob) {
    if (user.incapacitated()) return;
    const T = this.getTurf();
    if (!T) return;
    for (const M of world.mobs) {
      const MT = M.getTurf();
      if (!MT || MT.z !== T.z) continue;
      const d = Math.max(Math.abs(MT.x - T.x), Math.abs(MT.y - T.y));
      if (d > 5) continue;
      M.toChat(`<FONT size=${Math.max(0, 5 - d)}>CLONG, clong!</FONT>`);
    }
    this.playSound("sound/effects/clang.ogg", 50, false);
  }
  ventGas(T: Turf | null) {
    if (!T) return;
    assumeAir(T, this.gas);
    airUpdate(T, false);
  }
  override exAct() {}
}

/** move(): every holder takes a step each tick, until it stops or runs out of steps */
const moving = new Set<DisposalHolder>();
class DisposalsSubsystem extends Subsystem {
  override name = "Disposals";
  override wait = 0.5;
  override fire() {
    for (const H of [...moving]) {
      if (!H.active || H.destroyed) {
        moving.delete(H);
        continue;
      }
      const last = H.loc as DisposalPipe;
      if (!(last instanceof DisposalPipe)) {
        moving.delete(H);
        continue;
      }
      const curr = last.transfer(H);
      if (!curr && H.active) last.expel(H, H.getTurf(), H.dir);
      if (!H.count--) H.active = false;
      if (!H.active) moving.delete(H);
    }
  }
}
export const SSdisposals = Master.add(new DisposalsSubsystem());

// ---- pipes (pipe.dm, pipe_sorting.dm) ----

/** /obj/structure/disposalpipe */
export class DisposalPipe extends Structure {
  override type = "/obj/structure/disposalpipe";
  override anchored = true;
  override density = false;
  override level = 1;
  override maxIntegrity = 200;
  /** Bitmask of the pipe's openings */
  dpdir = 0;
  /** Openings added at init, relative to dir (DISP_DIR_*) */
  initializeDirs = 0;
  /** The type this becomes when flipped */
  flipType: string | null = null;
  /** The loose segment this pipe was welded from (made on demand for mapped pipes) */
  stored: DisposalConstruct | null = null;

  override initialize() {
    super.initialize();
    this.armor = { melee: 25, bullet: 10, laser: 10, energy: 100, bomb: 0, bio: 100, rad: 100, fire: 90, acid: 30 };
    this.computeDpdir();
    this.update();
  }
  /** Initialize(mapload, make_from): a pipe welded from a segment keeps it */
  takeConstruct(makeFrom: DisposalConstruct) {
    this.dir = makeFrom.dir;
    makeFrom.forceMove(this);
    this.stored = makeFrom;
    this.computeDpdir();
    this.update();
  }
  computeDpdir() {
    let init = this.initializeDirs;
    if (DIAGONALS.includes(this.dir)) init = 0;
    if (init !== DISP_DIR_NONE) {
      this.dpdir = this.dir;
      if (init & DISP_DIR_LEFT) this.dpdir |= turnDir(this.dir, -90);
      if (init & DISP_DIR_RIGHT) this.dpdir |= turnDir(this.dir, 90);
      if (init & DISP_DIR_FLIP) this.dpdir |= turnDir(this.dir, 180);
    }
  }
  override destroy() {
    const H = this.contents.find((c): c is DisposalHolder => c instanceof DisposalHolder);
    if (H) {
      H.active = false;
      this.expel(H, this.getTurf(), 0);
    }
    this.stored?.qdel();
    this.stored = null;
    super.destroy();
  }
  /** nextdir(): by default every other opening */
  nextdir(H: DisposalHolder) {
    return this.dpdir & ~turnDir(H.dir, 180);
  }
  transfer(H: DisposalHolder): DisposalPipe | null {
    return this.transferToDir(H, this.nextdir(H));
  }
  transferToDir(H: DisposalHolder, nextdir: number): DisposalPipe | null {
    const oldDir = H.dir;
    H.dir = nextdir;
    // COMSIG_ATOM_DIR_CHANGE
    world.events.emit("atomDirChange", H, oldDir, nextdir);
    const P = H.findpipe(H.nextloc());
    if (P) {
      const H2 = P.contents.find((c): c is DisposalHolder => c instanceof DisposalHolder);
      if (H2 && !H2.active) H.merge(H2);
      H.forceMove(P);
      return P;
    }
    H.forceMove(this.getTurf());
    return null;
  }
  /** update(): hidden under intact floor (space never hides pipes) */
  update() {
    const T = this.getTurf() as (Turf & { intact?: boolean }) | null;
    this.hide(!!T?.intact && !T.isType("/turf/open/space"));
  }
  hide(intact: boolean) {
    this.invisibility = intact ? INVISIBILITY_MAXIMUM : 0;
  }
  /** expel(): a break in the line; pops the floor tile and throws everything out */
  expel(H: DisposalHolder, T: Turf | null, direction: number) {
    T ??= this.getTurf();
    if (!T) return;
    let target: Turf | null = null;
    let ejectRange = 5;
    let floorturf = false;
    if (T.isType("/turf/open/floor")) {
      floorturf = true;
      const F = T as Turf & { floorTile?: string | null; makePlating?(): Turf };
      if (F.floorTile) world.spawn(F.floorTile, T);
      T = F.makePlating?.() ?? T.changeTurf("/turf/open/floor/plating");
    }
    if (direction) {
      target = T.isType("/turf/open/space") ? edgeTarget(T, direction) : rangedTarget(T, direction, 10);
      ejectRange = 10;
    } else if (floorturf) target = offsetTarget(T, rand(0, 5) - rand(0, 5), rand(0, 5) - rand(0, 5));
    this.playSound("sound/machines/hiss.ogg", 50, false);
    for (const AM of [...H.contents]) {
      if (!(AM instanceof Movable)) continue;
      AM.forceMove(this.getTurf());
      pipeEject(AM, direction);
      if (target) AM.throwAt(target, ejectRange, 1, null);
    }
    H.ventGas(T);
    H.qdel();
  }
  override exAct(severity: number) {
    const H = this.contents.find((c): c is DisposalHolder => c instanceof DisposalHolder);
    for (const AM of H?.contents ?? []) AM.exAct(severity);
    super.exAct(severity);
  }
  /** run_obj_armor(): light melee hits do nothing */
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: import("../../engine/obj").ArmorType = "melee", sound = true) {
    if (flag === "melee" && amount < 10) return 0;
    return super.takeDamage(amount, damageType, flag, sound);
  }
  override async welderAct(user: Mob, I: Item) {
    if (!this.canBeDeconstructed(user)) return true;
    if (!(I as Item & { isOn?(): boolean }).isOn?.()) return true;
    user.toChat(`<span class='notice'>You start slicing ${e(this.name)}...</span>`);
    if (await I.useTool(this, user, 30, 50)) {
      this.deconstruct(true);
      user.toChat(`<span class='notice'>You slice ${e(this.name)}.</span>`);
    }
    return true;
  }
  canBeDeconstructed(_user: Mob) {
    return true;
  }
  /** deconstruct(): welded off gives the segment back; destroyed leaves broken stubs */
  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      const T = this.getTurf();
      if (disassembled) {
        const stored = this.stored ?? makeConstructFor(this);
        stored.forceMove(T);
        transferFingerprints(this, stored);
        stored.dir = this.dir;
        stored.anchored = true;
        stored.updateIcon();
        this.stored = null;
      } else {
        for (const D of CARDINALS) {
          if (!(D & this.dpdir)) continue;
          const P = world.spawn<DisposalPipe>("/obj/structure/disposalpipe/broken", T);
          P.dir = D;
        }
      }
    }
    this.qdel();
  }
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_FIVE) this.deconstruct();
  }
}

/** pipe/junction: from the main line, a 50/50 pick of the side exits; from a side, out the main line */
export class DisposalJunction extends DisposalPipe {
  override type = "/obj/structure/disposalpipe/junction";
  override nextdir(H: DisposalHolder) {
    const flipdir = turnDir(H.dir, 180);
    if (flipdir !== this.dir) return this.dir;
    const mask = this.dpdir & ~this.dir;
    let secdir = 0;
    for (const D of CARDINALS) if (D & mask) {
      secdir = D;
      break;
    }
    return prob(50) ? secdir : mask & ~secdir;
  }
}

/** pipe/trunk: under a bin, chute or outlet */
export class DisposalTrunk extends DisposalPipe {
  override type = "/obj/structure/disposalpipe/trunk";
  linked: DisposalBin | DisposalOutlet | null = null;
  override initialize() {
    super.initialize();
    this.getlinked();
  }
  override destroy() {
    if (this.linked) this.linked.trunk = null;
    super.destroy();
  }
  getlinked() {
    this.linked = null;
    const T = this.getTurf();
    const D = T?.contents.find((c): c is DisposalBin => c instanceof DisposalBin);
    if (D) {
      this.linked = D;
      if (!D.trunk) D.trunk = this;
    }
    const O = T?.contents.find((c): c is DisposalOutlet => c instanceof DisposalOutlet);
    if (O) this.linked = O;
  }
  override canBeDeconstructed(user: Mob) {
    if (this.linked) {
      user.toChat("<span class='warning'>You need to deconstruct disposal machinery above this pipe!</span>");
      return false;
    }
    return true;
  }
  /** transfer(): fresh from a bin, down the line; otherwise out of whatever's on top */
  override transfer(H: DisposalHolder) {
    if (H.dir === DOWN) return super.transfer(H);
    if (this.linked) this.linked.expel(H);
    return null;
  }
  override nextdir(H: DisposalHolder) {
    return H.dir === DOWN ? this.dir : 0;
  }
}

/** pipe/broken: no openings, so holders treat it like an empty tile */
export class BrokenDisposalPipe extends DisposalPipe {
  override type = "/obj/structure/disposalpipe/broken";
  override deconstruct() {
    this.qdel();
  }
}

/** pipe/sorting: sends what passes check_sorting() out its side */
export class DisposalSorter extends DisposalPipe {
  override type = "/obj/structure/disposalpipe/sorting";
  override nextdir(H: DisposalHolder) {
    const sortdir = this.dpdir & ~(this.dir | turnDir(this.dir, 180));
    if (H.dir !== sortdir && this.checkSorting(H)) return sortdir;
    return this.dir;
  }
  checkSorting(_H: DisposalHolder) {
    return false;
  }
}

/** sorting/mail: matches the holder's destination tag against its filters (set on the map or with a tagger) */
export class MailSorter extends DisposalSorter {
  override type = "/obj/structure/disposalpipe/sorting/mail";
  sortType: number | string = 0;
  sortTypes = new Set<number>();
  override initialize() {
    super.initialize();
    if (this.sortType) {
      if (typeof this.sortType === "number") this.sortTypes.add(this.sortType);
      else for (const x of String(this.sortType).split(";")) if (Number(x)) this.sortTypes.add(Number(x));
    }
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.sortTypes.size) l.push("It is tagged with the following tags:", ...[...this.sortTypes].map((t) => `\t${TAGGER_LOCATIONS[t - 1]}.`));
    else l.push("It has no sorting tags set.");
    return l;
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I instanceof DestTagger) {
      if (I.currTag) {
        if (this.sortTypes.has(I.currTag)) {
          this.sortTypes.delete(I.currTag);
          user.toChat(`<span class='notice'>Removed "${TAGGER_LOCATIONS[I.currTag - 1]}" filter.</span>`);
        } else {
          this.sortTypes.add(I.currTag);
          user.toChat(`<span class='notice'>Added "${TAGGER_LOCATIONS[I.currTag - 1]}" filter.</span>`);
        }
        this.playSound("sound/machines/twobeep_high.ogg", 100, true);
      }
      return true;
    }
    return super.attackBy(I, user, params);
  }
  override checkSorting(H: DisposalHolder) {
    return this.sortTypes.has(H.destinationTag);
  }
}

/** sorting/wrap: wrapped parcels (bound for the mail office) go out the side */
export class WrapSorter extends DisposalSorter {
  override type = "/obj/structure/disposalpipe/sorting/wrap";
  override checkSorting(H: DisposalHolder) {
    return H.tomail;
  }
}

// ---- bins and chutes (bin.dm) ----

/** /obj/machinery/disposal */
export class DisposalBin extends Machinery implements UIHost {
  override type = "/obj/machinery/disposal";
  /** get_dumping_location() */
  override getDumpingLocation(): Atom | null {
    return this;
  }
  /** storage_contents_dump_act(): everything goes in, setting off what waits to be found unless you're looking inside */
  override async storageContentsDumpAct(srcObject: Atom, user: Mob): Promise<boolean> {
    if (await super.storageContentsDumpAct(srcObject, user)) return true;
    for (const I of [...srcObject.contents]) {
      if (!(I instanceof Item)) continue;
      if (user.viewingStorage !== srcObject && (I as Item & { onFound?(finder: Mob | null): boolean }).onFound?.(user)) return false;
      I.forceMove(this);
    }
    updateUIs(srcObject as Atom & UIHost);
    return true;
  }
  override density = true;
  override maxIntegrity = 200;
  airContents = new GasMixture();
  fullPressure = false;
  pressureCharging = true;
  /** The flush handle is pulled */
  flush = false;
  trunk: DisposalTrunk | null = null;
  flushing = false;
  flushEveryTicks = 30;
  flushCount = 0;
  lastSound = 0;
  stored: DisposalConstruct | null = null;
  uiKind = "tgui_page";
  uiSize: [number, number] = [300, 200];
  binOverlaysList: Overlay[] = [];

  override initialize() {
    super.initialize();
    this.armor = { melee: 25, bullet: 10, laser: 10, energy: 100, bomb: 0, bio: 100, rad: 100, fire: 90, acid: 30 };
    this.trunkCheck();
    this.airContents = new GasMixture();
    this.updateIcon();
  }
  /** Initialize(mapload, make_from): a bin welded down from a segment starts with its pump off */
  takeConstruct(makeFrom: DisposalConstruct) {
    this.dir = makeFrom.dir;
    makeFrom.forceMove(null);
    this.stored = makeFrom;
    this.pressureCharging = false;
  }
  trunkCheck() {
    this.trunk = this.getTurf()?.contents.find((c): c is DisposalTrunk => c instanceof DisposalTrunk) ?? null;
    if (!this.trunk) {
      this.pressureCharging = false;
      this.flush = false;
    } else {
      if (initial(this.type, "pressureCharging") !== false) this.pressureCharging = true;
      this.flush = !!initial(this.type, "flush");
      this.trunk.linked = this;
    }
  }
  override destroy() {
    this.eject();
    if (this.trunk) this.trunk.linked = null;
    super.destroy();
  }
  /** LateInitialize(): a little of the room's air to start with */
  lateInitialize() {
    const T = this.getTurf();
    if (T) {
      const env = new GasMixture();
      env.copyFrom(returnAir(T));
      this.airContents.merge(env.remove(SEND_PRESSURE + 1));
    }
    this.trunkCheck();
  }
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_FIVE) this.deconstruct();
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    addFingerprint(this, user);
    if (!this.pressureCharging && !this.fullPressure && !this.flush) {
      if (I.isTool("screwdriver")) {
        this.panelOpen = !this.panelOpen;
        I.playSound("sound/items/screwdriver.ogg", 50, true);
        user.toChat(`<span class='notice'>You ${this.panelOpen ? "remove" : "attach"} the screws around the power connection.</span>`);
        return true;
      }
      if (I.isTool("welder") && this.panelOpen) return this.sliceFloorweld(user, I);
    }
    if (user.intent !== Intent.Harm) {
      if ((I as Item & { abstract?: boolean }).abstract || !user.unequip(I)) return true;
      this.placeItemInDisposal(I, user);
      this.updateIcon();
      return true;
    }
    return super.attackBy(I, user, params);
  }
  private async sliceFloorweld(user: Mob, I: Item) {
    if (!(I as Item & { isOn?(): boolean }).isOn?.()) return true;
    user.toChat(`<span class='notice'>You start slicing the floorweld off ${e(this.name)}...</span>`);
    if ((await I.useTool(this, user, 20, 100)) && this.panelOpen) {
      user.toChat(`<span class='notice'>You slice the floorweld off ${e(this.name)}.</span>`);
      this.deconstruct();
    }
    return true;
  }
  placeItemInDisposal(I: Item, user: Mob) {
    I.forceMove(this);
    user.visibleMessage(`${e(user.name)} places ${e(I.name)} into ${e(this.name)}.`, `<span class='notice'>You place ${e(I.name)} into ${e(this.name)}.</span>`);
  }
  /** MouseDrop_T(): put someone (or yourself) in */
  async mouseDrop(target: Atom, user: Mob) {
    if (!(target instanceof Living) || !(user instanceof Living)) return false;
    await this.stuffMobIn(target, user);
    return true;
  }
  async stuffMobIn(target: Living, user: Living) {
    if (!user.isType("/mob/living/carbon") && !user.ventcrawler) {
      if (user.isType("/mob/living/silicon/robot")) {
        const module = (user as Living & { module?: { canDispose?: boolean } }).module;
        if (!module?.canDispose) return;
      } else return;
    }
    if (!user.loc?.isTurf()) return;
    if (target.buckledTo || target.buckledMobs.length) return;
    if (target.mobSize > MOB_SIZE_HUMAN) return void user.toChat(`<span class='warning'>${e(target.name)} doesn't fit inside ${e(this.name)}!</span>`);
    addFingerprint(this, user);
    if (user === target) user.visibleMessage(`${e(user.name)} starts climbing into ${e(this.name)}.`, `<span class='notice'>You start climbing into ${e(this.name)}...</span>`);
    else target.visibleMessage(`<span class='danger'>${e(user.name)} starts putting ${e(target.name)} into ${e(this.name)}.</span>`, `<span class='userdanger'>${e(user.name)} starts putting you into ${e(this.name)}!</span>`);
    if (!(await user.doMob(target, 20))) return;
    if (!this.loc) return;
    target.forceMove(this);
    if (user === target) user.visibleMessage(`${e(user.name)} climbs into ${e(this.name)}.`, `<span class='notice'>You climb into ${e(this.name)}.</span>`);
    else {
      target.visibleMessage(`<span class='danger'>${e(user.name)} has placed ${e(target.name)} in ${e(this.name)}.</span>`, `<span class='userdanger'>${e(user.name)} has placed you in ${e(this.name)}.</span>`);
      log(LogCategory.Attack, `${user.ckey} stuffed ${target.ckey ?? "npc"}/${target.name} into ${this.name}`);
      target.lAssailant = user;
    }
    this.updateIcon();
  }
  relaymove(user: Mob) {
    this.attemptEscape(user);
  }
  containerResist(user: Living) {
    this.attemptEscape(user);
  }
  attemptEscape(user: Mob) {
    if (this.flushing) return;
    this.goOut(user);
  }
  goOut(user: Mob) {
    user.forceMove(this.loc);
    this.updateIcon();
  }
  /** eject(): everything out onto the floor */
  eject() {
    const T = this.getTurf();
    for (const AM of [...this.contents]) {
      if (!(AM instanceof Movable)) continue;
      AM.forceMove(T);
      pipeEject(AM, 0);
    }
    this.updateIcon();
  }
  /** flush(): a second to build up, then everything goes down the trunk */
  doFlush() {
    if (this.flushing) return;
    this.flushing = true;
    this.flushAnimation();
    this.addTimer(() => {
      if (this.lastSound < world.time + 1) {
        this.playSound("sound/machines/disposalflush.ogg", 50, false);
        this.lastSound = world.time;
      }
      this.addTimer(() => {
        if (this.destroyed) return;
        const H = world.spawn<DisposalHolder>("/obj/structure/disposalholder", this);
        this.newHolderDestination(H);
        H.init(this);
        this.airContents = new GasMixture();
        H.start(this);
        this.flushing = false;
        this.flush = false;
        this.afterFlush();
      }, 5);
    }, 10);
  }
  afterFlush() {}
  newHolderDestination(H: DisposalHolder) {
    if (this.contents.some((c) => c.isType("/obj/item/smallDelivery"))) H.tomail = true;
  }
  flushAnimation() {
    this.flick(`${this.iconState}-flush`);
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  /** expel(): a holder coming back up through us */
  expel(H: DisposalHolder) {
    H.active = false;
    const T = this.getTurf();
    this.playSound("sound/machines/hiss.ogg", 50, false);
    for (const AM of [...H.contents]) {
      if (!(AM instanceof Movable) || !T) continue;
      const target = offsetTarget(T, rand(0, 5) - rand(0, 5), rand(0, 5) - rand(0, 5));
      AM.forceMove(T);
      pipeEject(AM, 0);
      AM.throwAt(target, 5, 1, null);
    }
    H.ventGas(T);
    H.qdel();
  }
  override deconstruct() {
    const T = this.getTurf();
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      const stored = this.stored ?? makeConstructFor(this);
      stored.forceMove(T);
      transferFingerprints(this, stored);
      stored.anchored = false;
      stored.density = true;
      stored.updateIcon();
      this.stored = null;
    }
    for (const AM of [...this.contents]) if (AM instanceof Movable) AM.forceMove(T);
    this.qdel();
  }
  override updateIconState() {}
  override buildOverlays() {
    return this.binOverlaysList;
  }
  uiData(_user: Mob): unknown {
    return { html: "" };
  }
  uiAct(_user: Mob, _action: string): boolean {
    return false;
  }
}

/** disposal/bin: the pneumatic waste unit */
export class DisposalUnit extends DisposalBin {
  /** get_remote_view_fullscreens(): the dead, or those who can't see through it, look out impaired */
  override getRemoteViewFullscreens(user: Mob) {
    if (user.stat === Stat.Dead || !(user.sight & (SEE_OBJS | SEE_MOBS))) user.overlayFullscreen("remote_view", Fullscreen.Impaired, 2);
  }
  override type = "/obj/machinery/disposal/bin";
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I.isType("/obj/item/storage/bag/trash")) {
      user.toChat("<span class='warning'>You empty the bag.</span>");
      for (const O of [...I.contents]) if (O instanceof Item) O.forceMove(this);
      I.updateIcon();
      this.updateIcon();
      return true;
    }
    return super.attackBy(I, user, params);
  }
  /** notcontained_state: not from inside it */
  uiCanUse(user: Mob) {
    if (user.loc === this) return false;
    if (user.isType("/mob/living/silicon")) return true;
    return user.adjacent(this) && !user.incapacitated();
  }
  override attackHand(user: Mob) {
    if (this.stat & BROKEN || user.loc === this) return true;
    openUI(user, this);
    return true;
  }
  override uiData(user: Mob) {
    const per = Math.round(Math.max(0, Math.min(100, (100 * this.airContents.pressure()) / SEND_PRESSURE)));
    const b = (act: string, label: string, on = false) => `<a href='#' class='${on ? "linkOn" : ""}' data-act='${act}'>${label}</a>`;
    const row = (l: string, v: string) => `<div class='line'><div class='statusLabel'>${l}:</div><div class='statusValue'>${v}</div></div>`;
    const state = this.fullPressure ? "Ready" : this.panelOpen ? "Power Disabled" : this.pressureCharging ? "Pressurizing" : "Off";
    return {
      html: `<div class='statusDisplay'>${row("State", state)}${row("Pressure", `${per}%`)}${row("Handle", `${b("handle-0", "Disengaged", !this.flush)} ${b("handle-1", "Engaged", this.flush)}`)}${user.isType("/mob/living/silicon/ai") ? "" : row("Eject", b("eject", "Eject Contents"))}${row("Compressor", `${b("pump-0", "Off", !this.pressureCharging)} ${b("pump-1", "On", this.pressureCharging)}`)}<div class='clearBoth'></div></div>`,
    };
  }
  override uiAct(_user: Mob, action: string) {
    switch (action) {
      case "handle-0":
        this.flush = false;
        break;
      case "handle-1":
        if (!this.panelOpen) this.flush = true;
        break;
      case "pump-0":
        if (this.pressureCharging) this.pressureCharging = false;
        break;
      case "pump-1":
        if (!this.pressureCharging) this.pressureCharging = true;
        break;
      case "eject":
        this.eject();
        break;
      default:
        return false;
    }
    this.updateIcon();
    return true;
  }
  /** hitby(): thrown items land in it three times out of four */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (AM instanceof Item && canEnterDisposals(AM)) {
      if (prob(75)) {
        AM.forceMove(this);
        this.visibleMessage(`<span class='notice'>${e(AM.name)} lands in ${e(this.name)}.</span>`);
        this.updateIcon();
        return false;
      }
      this.visibleMessage(`<span class='notice'>${e(AM.name)} bounces off of ${e(this.name)}'s rim!</span>`);
    }
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }
  override afterFlush() {
    this.fullPressure = false;
    this.pressureCharging = true;
    this.updateIcon();
  }
  override updateIconState() {
    const o: Overlay[] = [];
    const ov = (state: string) => o.push({ icon: this.icon, state });
    this.binOverlaysList = o;
    if (this.stat & BROKEN) {
      this.pressureCharging = false;
      this.flush = false;
      return;
    }
    if (this.flush) ov("dispover-handle");
    if (this.stat & NOPOWER || this.panelOpen) return;
    if (this.contents.length > 0) ov("dispover-full");
    if (this.pressureCharging) ov("dispover-charge");
    else if (this.fullPressure) ov("dispover-ready");
  }
  /** process(): charge the reservoir from the room, and flush when ready */
  override process() {
    if (this.stat & BROKEN) return undefined;
    this.flushCount++;
    if (this.flushCount >= this.flushEveryTicks) {
      if (this.contents.length && this.fullPressure) this.doFlush();
      this.flushCount = 0;
    }
    if (this.flush && this.airContents.pressure() >= SEND_PRESSURE) this.doFlush();
    if (this.stat & NOPOWER) return undefined;
    this.usePowerOnce(100);
    if (!this.pressureCharging) return undefined;
    this.usePowerOnce(500);
    const T = this.getTurf();
    if (!T) return undefined;
    const env = returnAir(T);
    const pressureDelta = SEND_PRESSURE * 1.01 - this.airContents.pressure();
    if (env.temperature > 0) {
      const transferMoles = (0.1 * pressureDelta * this.airContents.volume) / (env.temperature * R_IDEAL_GAS_EQUATION);
      this.airContents.merge(env.remove(transferMoles));
      airUpdate(this, false);
    }
    if (this.airContents.pressure() >= SEND_PRESSURE) {
      this.fullPressure = true;
      this.pressureCharging = false;
      this.updateIcon();
    }
    return undefined;
  }
}

/** disposal/deliveryChute: no pump; anything pushed in from the front goes straight down */
export class DeliveryChute extends DisposalBin {
  override type = "/obj/machinery/disposal/deliveryChute";
  override pressureCharging = false;
  override initialize() {
    super.initialize();
    this.trunk = this.getTurf()?.contents.find((c): c is DisposalTrunk => c instanceof DisposalTrunk) ?? null;
    if (this.trunk) this.trunk.linked = this;
  }
  override placeItemInDisposal(I: Item, user: Mob) {
    if (!canEnterDisposals(I)) return;
    super.placeItemInDisposal(I, user);
    this.doFlush();
  }
  override bumpedBy(AM: Movable) {
    if (AM.destroyed || !canEnterDisposals(AM)) return;
    const from = AM.loc;
    if (!from) return;
    const need: Record<number, [number, number]> = { 1: [0, 1], 4: [1, 0], 2: [0, -1], 8: [-1, 0] };
    const [dx, dy] = need[this.dir] ?? [0, -1];
    if (dx && from.x !== this.x + dx) return;
    if (dy && from.y !== this.y + dy) return;
    if (AM.isType("/mob") && prob(2)) return void (AM as Mob).toChat("<span class='warning'>You hit the edge of the chute.</span>");
    AM.forceMove(this);
    this.doFlush();
  }
  override newHolderDestination(H: DisposalHolder) {
    H.destinationTag = 1;
  }
}

// The bin also tags its trash for the disposals room (bin.dm overrides newHolderDestination at the end of the file)
DisposalUnit.prototype.newHolderDestination = function (H: DisposalHolder) {
  H.destinationTag = 1;
};

// ---- outlets (outlet.dm) ----

/** /obj/structure/disposaloutlet: throws what arrives out of its front */
export class DisposalOutlet extends Structure {
  override type = "/obj/structure/disposaloutlet";
  override density = true;
  override anchored = true;
  active = false;
  target: Turf | null = null;
  trunk: DisposalTrunk | null = null;
  stored: DisposalConstruct | null = null;
  startEject = -Infinity;
  ejectRange = 2;
  override initialize() {
    super.initialize();
    const T = this.getTurf();
    this.target = T ? rangedTarget(T, this.dir, 10) : null;
    this.trunk = T?.contents.find((c): c is DisposalTrunk => c instanceof DisposalTrunk) ?? null;
    if (this.trunk) this.trunk.linked = this;
  }
  takeConstruct(makeFrom: DisposalConstruct) {
    this.dir = makeFrom.dir;
    makeFrom.forceMove(this);
    this.stored = makeFrom;
    const T = this.getTurf();
    this.target = T ? rangedTarget(T, this.dir, 10) : null;
  }
  override destroy() {
    if (this.trunk) {
      this.trunk.linked = null;
      this.trunk = null;
    }
    this.stored?.qdel();
    this.stored = null;
    super.destroy();
  }
  expel(H: DisposalHolder) {
    H.active = false;
    this.flick("outlet-open");
    if (this.startEject + 30 < world.time) {
      this.startEject = world.time;
      this.playSound("sound/machines/warning-buzzer.ogg", 50, false);
      this.addTimer(() => this.expelHolder(H, true), 20);
    } else this.addTimer(() => this.expelHolder(H), 20);
  }
  expelHolder(H: DisposalHolder, sound = false) {
    if (sound) this.playSound("sound/machines/hiss.ogg", 50, false);
    if (!H || H.destroyed) return;
    const T = this.getTurf();
    for (const AM of [...H.contents]) {
      if (!(AM instanceof Movable)) continue;
      AM.forceMove(T);
      pipeEject(AM, this.dir);
      if (this.target) AM.throwAt(this.target, this.ejectRange, 1, null);
    }
    H.ventGas(T);
    H.qdel();
  }
  override async welderAct(user: Mob, I: Item) {
    if (!(I as Item & { isOn?(): boolean }).isOn?.()) return true;
    this.playSound("sound/items/welder2.ogg", 100, true);
    user.toChat(`<span class='notice'>You start slicing the floorweld off ${e(this.name)}...</span>`);
    if (await I.useTool(this, user, 20)) {
      user.toChat(`<span class='notice'>You slice the floorweld off ${e(this.name)}.</span>`);
      const stored = this.stored ?? makeConstructFor(this);
      stored.forceMove(this.getTurf());
      transferFingerprints(this, stored);
      this.stored = null;
      this.qdel();
    }
    return true;
  }
}

// ---- the loose segment (construction.dm) ----

/** A segment matching an existing pipe, bin or outlet (made when a mapped one is taken apart) */
function makeConstructFor(A: Atom & { flipType?: string | null }): DisposalConstruct {
  const C = world.spawn<DisposalConstruct>("/obj/structure/disposalconstruct", null, { pipeType: A.type, dir: A.dir });
  C.pipeType = A.type;
  C.dir = A.dir;
  C.anchored = true;
  C.updateIcon();
  return C;
}

/** /obj/structure/disposalconstruct: the pipe you drag around; wrench it to the plating, then weld it in */
export class DisposalConstruct extends Obj {
  override type = "/obj/structure/disposalconstruct";
  override anchored = false;
  override density = false;
  override pressureResistance = 5 * ONE_ATMOSPHERE;
  override level = 2;
  override maxIntegrity = 200;
  pipeType = "/obj/structure/disposalpipe/segment";
  pipename = "";
  flipped = false;

  override initialize() {
    super.initialize();
    this.pipename = String(initial(this.pipeType, "name") ?? "pipe");
    if (this.flipped) this.rotateFlip();
    this.updateIcon();
  }
  /** Move(): a moved segment keeps its direction */
  override afterMove(oldLoc: Atom | null, dir: number) {
    const keep = this.dir;
    super.afterMove(oldLoc, dir);
    this.dir = keep;
  }
  override updateIconState() {
    this.iconState = String(initial(this.pipeType, "iconState") ?? "pipe");
    if (this.isPipe()) {
      this.iconState = `con${this.iconState}`;
      if (this.anchored) {
        this.level = Number(initial(this.pipeType, "level") ?? 1);
        this.layer = Number(initial(this.pipeType, "layer") ?? 2.3);
      } else {
        this.level = Number(initial(this.type, "level") ?? 2);
        this.layer = Number(initial(this.type, "layer") ?? 3);
      }
    } else if (this.pipeType.startsWith("/obj/machinery/disposal/bin")) this.iconState = this.anchored ? "disposal" : "condisposal";
  }
  hide(intact: boolean) {
    this.invisibility = intact && this.level === 1 ? INVISIBILITY_MAXIMUM : 0;
    this.updateIcon();
  }
  getDisposalDir() {
    if (!this.isPipe()) return 0;
    const initDirs = Number(initial(this.pipeType, "initializeDirs") ?? 0);
    if (DIAGONALS.includes(this.dir)) return this.dir;
    let dpdir = 0;
    if (initDirs !== DISP_DIR_NONE) {
      dpdir = this.dir;
      if (initDirs & DISP_DIR_LEFT) dpdir |= turnDir(this.dir, -90);
      if (initDirs & DISP_DIR_RIGHT) dpdir |= turnDir(this.dir, 90);
      if (initDirs & DISP_DIR_FLIP) dpdir |= turnDir(this.dir, 180);
    }
    return dpdir;
  }
  // simple_rotation: alt-click and the verbs rotate it, the flip verb flips it, all only while unfastened
  canBeRotated(user: Mob) {
    if (this.anchored) {
      user.toChat("<span class='warning'>You must unfasten the pipe before rotating it!</span>");
      return false;
    }
    return true;
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) || user.incapacitated() || !this.canBeRotated(user)) return false;
    this.dir = turnDir(this.dir, 90);
    this.afterRot(false);
    return true;
  }
  flipVerb(user: Mob) {
    if (!this.canBeRotated(user)) return;
    this.rotateFlip();
  }
  rotateFlip() {
    this.dir = turnDir(this.dir, 180);
    this.afterRot(true);
  }
  afterRot(flip: boolean) {
    if (flip) {
      const flipType = initial(this.pipeType, "flipType") as unknown;
      const path = flipType && typeof flipType === "object" ? String((flipType as { $type?: string }).$type ?? "") : flipType ? String(flipType) : "";
      if (path) {
        if (DIAGONALS.includes(this.dir)) this.dir = turnDir(this.dir, -45);
        this.pipeType = path;
      }
    }
    this.updateIcon();
  }
  /** wrench: (un)fasten to the plating, if nothing in the way */
  override wrenchAct(user: Mob, I: Item) {
    if (this.anchored) {
      this.anchored = false;
      this.density = false;
      user.toChat(`<span class='notice'>You detach the ${e(this.pipename)} from the underfloor.</span>`);
    } else {
      const ispipe = this.isPipe();
      const T = this.getTurf() as (Turf & { intact?: boolean }) | null;
      if (!T) return true;
      if (T.intact && T.isType("/turf/open/floor")) return void user.toChat(`<span class='warning'>You can only attach the ${e(this.pipename)} if the floor plating is removed!</span>`), true;
      if (!ispipe && T.isType("/turf/closed/wall")) return void user.toChat(`<span class='warning'>You can't build ${e(this.pipename)}s on walls, only disposal pipes!</span>`), true;
      if (ispipe) {
        const dpdir = this.getDisposalDir();
        for (const CP of T.contents) {
          if (!(CP instanceof DisposalPipe)) continue;
          const pdir = CP instanceof BrokenDisposalPipe ? CP.dir : CP.dpdir;
          if (pdir & dpdir) return void user.toChat("<span class='warning'>There is already a disposal pipe at that location!</span>"), true;
        }
      } else if (!T.contents.some((CP) => CP instanceof DisposalTrunk)) return void user.toChat(`<span class='warning'>The ${e(this.pipename)} requires a trunk underneath it in order to work!</span>`), true;
      this.anchored = true;
      this.density = !!initial(this.pipeType, "density");
      user.toChat(`<span class='notice'>You attach the ${e(this.pipename)} to the underfloor.</span>`);
    }
    I.playSound("sound/items/ratchet.ogg", 100, true);
    this.updateIcon();
    return true;
  }
  /** welder: weld a fastened segment into the real thing */
  override async welderAct(user: Mob, I: Item) {
    if (!this.anchored) return void user.toChat("<span class='warning'>You need to attach it to the plating first!</span>"), true;
    if (!(I as Item & { isOn?(): boolean }).isOn?.()) return true;
    user.toChat(`<span class='notice'>You start welding the ${e(this.pipename)} in place...</span>`);
    if (await I.useTool(this, user, 8, 50)) {
      user.toChat(`<span class='notice'>The ${e(this.pipename)} has been welded in place.</span>`);
      const O = world.spawn<Atom & { takeConstruct?(c: DisposalConstruct): void }>(this.pipeType, this.getTurf(), { dir: this.dir });
      O.takeConstruct?.(this);
      transferFingerprints(this, O);
      for (const c of O.getTurf()?.contents ?? []) if (c instanceof DisposalTrunk) c.getlinked();
    }
    return true;
  }
  isPipe() {
    return this.pipeType.startsWith("/obj/structure/disposalpipe");
  }
  /** can_place(): one bin, chute or outlet per tile */
  canPlace() {
    if (this.isPipe()) return true;
    for (const DC of this.getTurf()?.contents ?? []) {
      if (DC === this || !(DC instanceof DisposalConstruct)) continue;
      if (!DC.isPipe()) return false;
    }
    return true;
  }
}

// turf/levelupdate(): taking up the floor tile shows the pipes
world.events.on("turfChanged", (fresh: Turf) => {
  for (const c of fresh.contents) if (c instanceof DisposalPipe) c.update();
});

// ---- mail (sortingmachinery.dm, stacks/wrap.dm) ----

/** weightclass2text() */
const weightClassText = (w: number) => ["", "tiny", "small", "normal-sized", "bulky", "huge", "gigantic"][Math.max(0, Math.min(6, w))] ?? "";

/** /obj/item/stack/packageWrap: one sheet wraps an item into a parcel, three wrap a closet or crate */
export class PackageWrap extends Stack {
  override type = "/obj/item/stack/packageWrap";
  override use(n: number) {
    const T = this.getTurf();
    const r = super.use(n);
    if (this.destroyed && T) world.spawn("/obj/item/c_tube", T);
    return r;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !target.isType("/obj") || (target as Obj).anchored) return;
    if (target instanceof Item) {
      if (!canBePackageWrapped(target)) return;
      if (user.isHolding(target)) {
        if (!user.dropItem(target)) return;
      } else if (!target.loc?.isTurf()) return;
      if (this.use(1)) {
        const P = world.spawn<SmallDelivery>("/obj/item/smallDelivery", target.loc?.getTurf?.() ?? target.getTurf());
        if (user.adjacent(target)) {
          addFingerprint(P, user);
          addFingerprint(target, user);
          user.putInHands(P);
        }
        target.forceMove(P);
        let size = Math.round(target.wClass);
        P.name = `${weightClassText(size)} parcel`;
        P.wClass = size;
        size = Math.min(size, 5);
        P.iconState = `deliverypackage${size}`;
      }
    } else if (target instanceof Closet) {
      if (target.opened) return;
      const icon = (target as Closet & { deliveryIcon?: string | null }).deliveryIcon;
      if (!icon) return void user.toChat("<span class='warning'>You can't wrap this!</span>");
      if (!this.use(3)) return void user.toChat("<span class='warning'>You need more paper!</span>");
      const P = world.spawn<BigDelivery>("/obj/structure/bigDelivery", target.getTurf());
      P.iconState = icon;
      target.forceMove(P);
      addFingerprint(P, user);
      addFingerprint(target, user);
    } else return void user.toChat("<span class='warning'>The object you are trying to wrap is unsuitable for the sorting machinery!</span>");
    user.visibleMessage(`<span class='notice'>${e(user.name)} wraps ${e(target.name)}.</span>`);
    log(LogCategory.Attack, `${user.ckey} has used ${this.name} on ${target.name}`);
  }
}
/** can_be_package_wrapped(): not storage (boxes are fine), not parcels */
function canBePackageWrapped(I: Item) {
  if (I.isType("/obj/item/smallDelivery")) return false;
  if (I.isType("/obj/item/storage") && !I.isType("/obj/item/storage/box")) return false;
  return true;
}

/** The pen and tagger handling both parcels share */
async function labelOrTag(pkg: Movable & { sortTag: number; giftwrapped: boolean | number }, W: Item, user: Mob, bigWrapCost: number): Promise<boolean> {
  if (W instanceof DestTagger) {
    if (pkg.sortTag !== W.currTag) {
      user.toChat(`<span class='notice'>*${(TAGGER_LOCATIONS[W.currTag - 1] ?? "").toUpperCase()}*</span>`);
      pkg.sortTag = W.currTag;
      pkg.playSound("sound/machines/twobeep_high.ogg", 100, true);
    }
    return true;
  }
  if (W.isType("/obj/item/pen")) {
    if (!user.isLiterate()) return void user.toChat(`<span class='notice'>You scribble illegibly on the side of ${e(pkg.name)}!</span>`), true;
    const raw = await prompts.text(user, "Set label", "Label text?", 42);
    if (!user.adjacent(pkg) || user.incapacitated()) return true;
    const str = (raw ?? "").replace(/[<>]/g, "").trim().slice(0, 42);
    if (!str) return void user.toChat("<span class='warning'>Invalid text!</span>"), true;
    user.visibleMessage(`${e(user.name)} labels ${e(pkg.name)} as ${e(str)}.`);
    pkg.name = `${pkg.name} (${str})`;
    return true;
  }
  if (W.isType("/obj/item/stack/wrapping_paper") && !pkg.giftwrapped) {
    if ((W as Stack).use(bigWrapCost)) {
      user.visibleMessage(`${e(user.name)} wraps the package in festive paper!`);
      pkg.giftwrapped = true;
      pkg.iconState = `gift${pkg.iconState}`;
    } else user.toChat("<span class='warning'>You need more paper!</span>");
    return true;
  }
  return false;
}

/** /obj/item/smallDelivery: a wrapped item; open it in hand */
export class SmallDelivery extends Item {
  /** attack_self_tk(): unwrapped from a distance */
  override attackSelfTk(_user: Mob) {
    const M = this.loc;
    if (M && M.isType("/mob")) {
      const holder = M as Mob;
      holder.unequip(this, true);
      for (const AM of [...this.contents]) holder.putInHands(AM as Item);
    } else for (const AM of [...this.contents]) (AM as Item).forceMove(this.loc);
    this.playSound("sound/items/poster_ripped.ogg", 50, true);
    this.qdel();
  }
  override type = "/obj/item/smallDelivery";
  giftwrapped: boolean | number = 0;
  sortTag = 0;
  override exAct(severity: number) {
    for (const AM of this.contents) AM.exAct(severity);
    super.exAct(severity);
  }
  override attackSelf(user: Mob) {
    user.unequip(this, true);
    for (const AM of [...this.contents]) if (AM instanceof Item) user.putInHands(AM);
    else (AM as Movable).forceMove(user.getTurf());
    this.playSound("sound/items/poster_ripped.ogg", 50, true);
    this.qdel();
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    void labelOrTag(this, W, user, 1);
    if (W instanceof DestTagger || W.isType("/obj/item/pen") || W.isType("/obj/item/stack/wrapping_paper")) return true;
    return super.attackBy(W, user, params);
  }
}

/** /obj/structure/bigDelivery: a wrapped closet or crate; tear it open by hand */
export class BigDelivery extends Structure {
  override type = "/obj/structure/bigDelivery";
  override density = true;
  giftwrapped = false;
  sortTag = 0;
  override attackHand(user: Mob) {
    void user;
    this.playSound("sound/items/poster_ripped.ogg", 50, true);
    this.qdel();
    return true;
  }
  override destroy() {
    const T = this.getTurf();
    for (const AM of [...this.contents]) if (AM instanceof Movable) AM.forceMove(T);
    super.destroy();
  }
  override exAct(severity: number) {
    for (const AM of this.contents) AM.exAct(severity);
    super.exAct(severity);
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    void labelOrTag(this, W, user, 3);
    if (W instanceof DestTagger || W.isType("/obj/item/pen") || W.isType("/obj/item/stack/wrapping_paper")) return true;
    return super.attackBy(W, user, params);
  }
  /** relay_container_resist(): someone in the wrapped closet pushes their way out */
  async relayContainerResist(user: Living, O: Atom) {
    if (this.loc instanceof Movable) return void (this.loc as Movable & { relayContainerResist?(u: Living, o: Atom): void }).relayContainerResist?.(user, O);
    user.toChat(`<span class='notice'>You lean on the back of ${e(O.name)} and start pushing to rip the wrapping around it.</span>`);
    if (await user.doAfter(50, O, { ignoreMove: true })) {
      if (user.stat !== 0 || user.loc !== O || O.loc !== this) return;
      user.toChat(`<span class='notice'>You successfully removed ${e(O.name)}'s wrapping !</span>`);
      (O as Movable).forceMove(this.loc);
      this.playSound("sound/items/poster_ripped.ogg", 50, true);
      this.qdel();
    } else if (user.loc === this) user.toChat(`<span class='warning'>You fail to remove ${e(O.name)}'s wrapping!</span>`);
  }
}

/** /obj/item/destTagger: picks the destination a parcel is tagged for */
export class DestTagger extends Item implements UIHost {
  override type = "/obj/item/destTagger";
  currTag = 0;
  lockedDestination = false;
  uiKind = "browse";
  uiSize: [number, number] = [450, 350];
  override attackSelf(user: Mob) {
    if (!this.lockedDestination) openUI(user, this);
  }
  uiCanUse(user: Mob) {
    return this.loc === user || user.adjacent(this);
  }
  uiData() {
    let dat = "<tt><center><h1><b>TagMaster 2.2</b></h1></center><table style='width:100%; padding:4px;'><tr>";
    TAGGER_LOCATIONS.forEach((loc, i) => {
      dat += `<td><a href='#' data-act='nextTag' data-p='${e(JSON.stringify({ tag: i + 1 }))}'>${e(loc)}</a></td>`;
      if ((i + 1) % 4 === 0) dat += "</tr><tr>";
    });
    dat += `</tr></table><br>Current Selection: ${this.currTag ? e(TAGGER_LOCATIONS[this.currTag - 1]) : "None"}</tt>`;
    return { html: dat };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    addFingerprint(this, user);
    if (action !== "nextTag") return false;
    const n = Number(params.tag);
    if (!n || n > TAGGER_LOCATIONS.length) return false;
    this.currTag = n;
    return true;
  }
}

// The old label window (kept so open windows from before still resolve)
registerUI("delivery", () => {});

registerType("/obj/structure/disposalholder", DisposalHolder);
registerType("/obj/structure/disposalpipe", DisposalPipe);
registerType("/obj/structure/disposalpipe/junction", DisposalJunction);
registerType("/obj/structure/disposalpipe/trunk", DisposalTrunk);
registerType("/obj/structure/disposalpipe/broken", BrokenDisposalPipe);
registerType("/obj/structure/disposalpipe/sorting", DisposalSorter);
registerType("/obj/structure/disposalpipe/sorting/mail", MailSorter);
registerType("/obj/structure/disposalpipe/sorting/wrap", WrapSorter);
registerType("/obj/machinery/disposal", DisposalBin);
registerType("/obj/machinery/disposal/bin", DisposalUnit);
registerType("/obj/machinery/disposal/deliveryChute", DeliveryChute);
registerType("/obj/structure/disposaloutlet", DisposalOutlet);
registerType("/obj/structure/disposalconstruct", DisposalConstruct);
registerType("/obj/item/stack/packageWrap", PackageWrap);
registerType("/obj/item/smallDelivery", SmallDelivery);
registerType("/obj/structure/bigDelivery", BigDelivery);
registerType("/obj/item/destTagger", DestTagger);
