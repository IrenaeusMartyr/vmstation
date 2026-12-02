// Conveyor belts, switches and their construction items, ported from modules/recycling/conveyor2.dm. The recycler
// (game/machinery/recycler.dm) and the photocopier (paperwork/photocopier.dm) here are still the short versions:
// they are re-ported once the material container component exists.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { SSfastprocess, SSmachines } from "../../controllers/subsystems";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { dirTo, turnDir } from "@vmstation/shared";
import { hasGravity } from "../power/gravity";
import { addFingerprint, transferFingerprints } from "../forensics";
import { Living } from "../mobs/living";
import { Paper } from "../items/paperwork";
import { log, LogCategory } from "../../log";

/** GLOB.conveyors_by_id: belts and switches by their id */
const conveyorsById = new Map<string, Set<Conveyor | ConveyorSwitch>>();
const idList = (id: string) => {
  let l = conveyorsById.get(id);
  if (!l) conveyorsById.set(id, (l = new Set()));
  return l;
};
const conveyorId = (m: Machinery) => String(m.mapId ?? "");

/** ConveyorMove(): loose things step along; flying living things don't */
function conveyorMove(A: Movable, movedir: number) {
  if (A instanceof Living && (A as Living & { flying?: boolean }).flying && !A.stat) return;
  if (!A.anchored && hasGravity(A.getTurf())) A.step(movedir);
}

/** /obj/machinery/conveyor: corner pieces move things clockwise going forward, anticlockwise going back */
export class Conveyor extends Machinery {
  override type = "/obj/machinery/conveyor";
  /** 1 forward, -1 backwards, 0 off */
  operating = 0;
  /** Can operate (no broken segment in this run) */
  operable = 1;
  forwards = 0;
  backwards = 0;
  movedir = 0;
  /** 1, or -1 to swap forwards and backwards */
  verted = 1;
  override speedProcess = true;
  override initialize() {
    super.initialize();
    SSmachines.processing.delete(this);
    SSfastprocess.processing.add(this);
    if (this.isType("/obj/machinery/conveyor/auto")) this.operating = 1;
    this.updateMoveDirection();
    idList(conveyorId(this)).add(this);
  }
  override destroy() {
    SSfastprocess.processing.delete(this);
    idList(conveyorId(this)).delete(this);
    super.destroy();
  }
  setDir(newdir: number) {
    this.dir = newdir;
    this.updateMoveDirection();
  }
  updateMoveDirection() {
    const map: Record<number, [number, number]> = { 1: [1, 2], 2: [2, 1], 4: [4, 8], 8: [8, 4], 5: [4, 2], 9: [1, 4], 6: [2, 8], 10: [8, 1] };
    [this.forwards, this.backwards] = map[this.dir] ?? [2, 1];
    if (this.verted === -1) [this.forwards, this.backwards] = [this.backwards, this.forwards];
    this.movedir = this.operating === 1 ? this.forwards : this.backwards;
    this.update();
  }
  update() {
    if (this.isType("/obj/machinery/conveyor/auto")) {
      // conveyor/auto: always on unless broken or unpowered
      if (this.stat & BROKEN) {
        this.iconState = "conveyor-broken";
        this.operating = 0;
        return;
      }
      this.operating = !this.operable || this.stat & NOPOWER ? 0 : 1;
      this.iconState = `conveyor${this.operating * this.verted}`;
      return;
    }
    if (this.stat & BROKEN) {
      this.iconState = "conveyor-broken";
      this.operating = 0;
      return;
    }
    if (!this.operable) this.operating = 0;
    if (this.stat & NOPOWER) this.operating = 0;
    this.iconState = `conveyor${this.operating * this.verted}`;
  }
  override updateIconState() {}
  override process() {
    if (this.stat & (BROKEN | NOPOWER)) return undefined;
    if (!this.operating) return undefined;
    this.usePowerOnce(6);
    const affecting = (this.loc?.contents ?? []).filter((c): c is Movable => c !== this && c instanceof Movable);
    this.addTimer(() => this.convey(affecting), 1);
    return undefined;
  }
  convey(affecting: Movable[]) {
    for (const A of affecting) if (A.loc === this.loc && hasGravity(A.getTurf())) conveyorMove(A, this.movedir);
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (I.isTool("crowbar")) return this.pryUp(user, I);
    if (I.isTool("wrench")) {
      if (!(this.stat & BROKEN)) {
        I.playSound("sound/items/ratchet.ogg", 50, true);
        this.setDir(turnDir(this.dir, 45));
        user.toChat(`<span class='notice'>You rotate ${escapeHtml(this.name)}.</span>`);
      }
      return true;
    }
    if (I.isTool("screwdriver")) {
      if (!(this.stat & BROKEN)) {
        this.verted *= -1;
        this.updateMoveDirection();
        user.toChat(`<span class='notice'>You reverse ${escapeHtml(this.name)}'s direction.</span>`);
      }
      return true;
    }
    if (user.intent !== "harm") {
      user.transferItemTo(I, this.getTurf()!);
      return true;
    }
    return super.attackBy(I, user, params);
  }
  private async pryUp(user: Mob, I: Item) {
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} struggles to pry up ${escapeHtml(this.name)} with ${escapeHtml(I.name)}.</span>`, `<span class='notice'>You struggle to pry up ${escapeHtml(this.name)} with ${escapeHtml(I.name)}.</span>`);
    if (await I.useTool(this, user, 40, 40)) {
      if (!(this.stat & BROKEN)) {
        const C = world.spawn<ConveyorConstruct>("/obj/item/conveyor_construct", this.getTurf());
        C.mapId = conveyorId(this);
        transferFingerprints(this, C);
      }
      user.toChat("<span class='notice'>You remove the conveyor belt.</span>");
      this.qdel();
    }
    return true;
  }
  /** attack_hand(): put what you're pulling onto the belt */
  override attackHand(user: Mob) {
    const pulled = user.pulling;
    const T = this.getTurf();
    if (pulled && T && !T.blockerFor(pulled, pulled.getTurf())) pulled.setLoc(T, true);
    return true;
  }
  /** broken(): a broken segment stops the belt on both sides */
  broken() {
    this.stat |= BROKEN;
    this.update();
    const ahead = this.getTurf()?.getStep(this.dir)?.contents.find((c): c is Conveyor => c instanceof Conveyor);
    ahead?.setOperable(this.dir, conveyorId(this), 0);
    const back = turnDir(this.dir, 180);
    const behind = this.getTurf()?.getStep(back)?.contents.find((c): c is Conveyor => c instanceof Conveyor);
    behind?.setOperable(back, conveyorId(this), 0);
  }
  setOperable(stepdir: number, matchId: string, op: number) {
    if (conveyorId(this) !== matchId) return;
    this.operable = op;
    this.update();
    const C = this.getTurf()?.getStep(stepdir)?.contents.find((c): c is Conveyor => c instanceof Conveyor);
    C?.setOperable(stepdir, matchId, op);
  }
  override objBreak() {
    this.broken();
  }
  override powerChange() {
    super.powerChange();
    this.update();
  }
}

/** /obj/machinery/conveyor_switch: off, forward, off, reverse; every switch with the id follows */
export class ConveyorSwitch extends Machinery {
  override type = "/obj/machinery/conveyor_switch";
  /** 0 off, -1 reverse, 1 forward */
  position = 0;
  lastPos = -1;
  operated = 1;
  oneway: boolean | number = false;
  invertIcon = false;
  override speedProcess = true;
  override initialize() {
    super.initialize();
    SSmachines.processing.delete(this);
    SSfastprocess.processing.add(this);
    if (this.isType("/obj/machinery/conveyor_switch/oneway") && (this.dir === 1 || this.dir === 8)) this.invertIcon = true;
    this.updateIcon();
    idList(conveyorId(this)).add(this);
  }
  override destroy() {
    SSfastprocess.processing.delete(this);
    idList(conveyorId(this)).delete(this);
    super.destroy();
  }
  override updateIconState() {
    if (this.position < 0) this.iconState = this.invertIcon ? "switch-fwd" : "switch-rev";
    else if (this.position > 0) this.iconState = this.invertIcon ? "switch-rev" : "switch-fwd";
    else this.iconState = "switch-off";
  }
  override process() {
    if (!this.operated) return undefined;
    this.operated = 0;
    for (const C of idList(conveyorId(this))) {
      if (!(C instanceof Conveyor)) continue;
      C.operating = this.position;
      C.updateMoveDirection();
    }
    return undefined;
  }
  override attackHand(user: Mob) {
    addFingerprint(this, user);
    if (this.position === 0) {
      if (this.oneway) this.position = Number(this.oneway);
      else if (this.lastPos < 0) {
        this.position = 1;
        this.lastPos = 0;
      } else {
        this.position = -1;
        this.lastPos = 0;
      }
    } else {
      this.lastPos = this.position;
      this.position = 0;
    }
    this.operated = 1;
    this.updateIcon();
    for (const S of idList(conveyorId(this))) {
      if (!(S instanceof ConveyorSwitch)) continue;
      S.invertIcon = this.invertIcon;
      S.position = this.position;
      S.updateIcon();
    }
    return true;
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I.isTool("crowbar")) {
      const C = world.spawn<ConveyorSwitchConstruct>("/obj/item/conveyor_switch_construct", this.getTurf());
      C.mapId = conveyorId(this);
      transferFingerprints(this, C);
      user.toChat("<span class='notice'>You detach the conveyor switch.</span>");
      this.qdel();
      return true;
    }
    return super.attackBy(I, user, params);
  }
}

const canBuildConveyorOn = (A: Atom, user: Mob) => !user.stat && A.isType("/turf/open/floor") && !(A as Turf).area?.isType("/area/shuttle");

/** /obj/item/conveyor_construct */
export class ConveyorConstruct extends Item {
  override type = "/obj/item/conveyor_construct";
  /** id: inherited by the belt */
  mapId: string | number | null = null;
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I instanceof ConveyorSwitchConstruct) {
      user.toChat("<span class='notice'>You link the switch to the conveyor belt assembly.</span>");
      this.mapId = I.mapId;
      return true;
    }
    return super.attackBy(I, user, params);
  }
  build(A: Atom, user: Mob, dir: number) {
    if (!canBuildConveyorOn(A, user)) return;
    const C = world.spawn<Conveyor>("/obj/machinery/conveyor", A, { dir, id: this.mapId ?? "" });
    C.setDir(dir);
    transferFingerprints(this, C);
    this.qdel();
  }
  override afterAttack(A: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !canBuildConveyorOn(A, user)) return;
    if (A === user.loc) return void user.toChat("<span class='warning'>You cannot place a conveyor belt under yourself!</span>");
    this.build(A, user, dirTo(A.x, A.y, user.x, user.y));
  }
}

/** /obj/item/conveyor_switch_construct: gets a random id; use it in hand to link the belt assemblies in view */
export class ConveyorSwitchConstruct extends Item {
  override type = "/obj/item/conveyor_switch_construct";
  /** id: inherited by the switch */
  mapId: string | number | null = null;
  override initialize() {
    super.initialize();
    this.mapId = String(Math.random());
  }
  override attackSelf(user: Mob) {
    for (const C of viewTurfs(user)) for (const c of C.contents) if (c instanceof ConveyorConstruct) c.mapId = this.mapId;
    user.toChat("<span class='notice'>You have linked all nearby conveyor belt assemblies to this switch.</span>");
  }
  build(A: Atom, user: Mob) {
    if (!canBuildConveyorOn(A, user)) return;
    const found = viewTurfs(user).some((T) => T.contents.some((c) => c instanceof Conveyor && conveyorId(c) === String(this.mapId ?? "")));
    if (!found) return void user.toChat("<span class=notice>The conveyor switch did not detect any linked conveyor belts in range.</span>");
    const NC = world.spawn("/obj/machinery/conveyor_switch", A, { id: this.mapId ?? "" });
    transferFingerprints(this, NC);
    this.qdel();
  }
  override afterAttack(A: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    this.build(A, user);
  }
}
/** view(): the turfs the user can see */
function viewTurfs(user: Mob): Turf[] {
  const T = user.getTurf();
  if (!T) return [];
  return [...world.turfsInRange(T, 7)].filter((t) => world.lineOfSight(T, t));
}

export class Recycler extends Machinery {
  override type = "/obj/machinery/recycler";
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    user?.toChat("<span class='warning'>You silently disable the recycler's safety sensors.</span>");
    return true;
  }
  /** Stuff crossing it gets eaten. People only if someone emagged it */
  override bumpedBy(thing: Movable) {
    this.eat(thing);
  }
  eat(thing: Movable) {
    if (this.stat & (NOPOWER | BROKEN)) return;
    if (thing instanceof Living) {
      if (!this.emagged) {
        thing.toChat("<span class='warning'>The recycler's safety sensors stop it from grinding you.</span>");
        return;
      }
      log(LogCategory.Attack, `${thing.ckey ?? "npc"}/${thing.name} was eaten by an emagged recycler`);
      thing.gib();
      return;
    }
    if (thing instanceof Item) {
      this.playSound("sound/items/welder.ogg", 30, true);
      thing.qdel();
    }
  }
}

export class Photocopier extends Machinery {
  override type = "/obj/machinery/photocopier";
  original: Paper | null = null;
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Paper && !this.original) {
      if (!user.transferItemTo(item, this)) return true;
      this.original = item;
      user.toChat(`<span class='notice'>You put ${escapeHtml(item.name)} in ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (!this.original) return user.toChat("<span class='notice'>There's nothing in it to copy.</span>"), true;
    if (this.stat & (NOPOWER | BROKEN)) return false;
    const copy = world.spawn<Paper>("/obj/item/paper", this.getTurf());
    copy.info = this.original.info;
    copy.name = this.original.name;
    copy.color = "#e0e0e0";
    this.playSound("sound/machines/copier.ogg", 50, true);
    // Second click with nothing to copy gives the original back
    this.original.forceMove(this.getTurf());
    this.original = null;
    return true;
  }
}

registerType("/obj/machinery/conveyor", Conveyor);
registerType("/obj/machinery/conveyor_switch", ConveyorSwitch);
registerType("/obj/item/conveyor_construct", ConveyorConstruct);
registerType("/obj/item/conveyor_switch_construct", ConveyorSwitchConstruct);
registerType("/obj/machinery/recycler", Recycler);
registerType("/obj/machinery/photocopier", Photocopier);
