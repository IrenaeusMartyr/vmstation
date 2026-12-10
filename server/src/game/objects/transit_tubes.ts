// Transit tubes (structures/transit_tubes/*.dm). Pods ride the tubes between stations: walk into an open station from
// its boarding side to climb into the pod, then move along the tube to launch. Stations close, send the pod off, and
// it slides tile by tile through straights, curves, diagonals and junctions until the next station opens to let you
// out. Termini turn the pod around. The pod carries its own air, so the trip through space is safe.
// Unattached segments and pods can be rotated, flipped and wrenched down; crowbars take pods back out
import { STAGE_FIVE } from "../../engine/singularity_stage";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { PASSGLASS, type Movable } from "../../engine/movable";
import type { Item } from "../../engine/item";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { resolvedVars, initial } from "../../engine/typetree";
import { Structure } from "./structures";
import { Living } from "../mobs/living";
import { GasMixture, MOLES_O2STANDARD, MOLES_N2STANDARD, T20C } from "../atmos/gas";
import { airOf, airUpdate } from "../atmos/air";
import { SSobj } from "../../controllers/subsystems";

const e = escapeHtml;
const N = 1, S = 2, E = 4, W = 8, NE = 5, NW = 9, SE = 6, SW = 10;
const DIAGONALS = [NE, NW, SE, SW];
const CCW = [N, NW, W, SW, S, SE, E, NE];
/** BYOND turn(): positive angles go anticlockwise */
export function turn(dir: number, angle: number) {
  const i = CCW.indexOf(dir);
  if (i < 0) return dir;
  const steps = ((Math.round(angle / 45) % 8) + 8) % 8;
  return CCW[(i + steps) % 8];
}
const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));
const GRAB_AGGRESSIVE = 1;

const STATION_TUBE_OPEN = 0;
const STATION_TUBE_OPENING = 1;
const STATION_TUBE_CLOSED = 2;
const STATION_TUBE_CLOSING = 3;

const tubesAt = (t: Atom | null | undefined) => (t?.contents ?? []).filter((c): c is TransitTube => c instanceof TransitTube);
const podsAt = (t: Atom | null | undefined) => (t?.contents ?? []).filter((c): c is TransitTubePod => c instanceof TransitTubePod);

export class TransitTube extends Structure {
  override type = "/obj/structure/transit_tube";
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_FIVE) this.deconstruct(false);
  }
  override density = true;
  tubeConstruction = "/obj/structure/c_transit_tube";
  tubeDirs: number[] = [];
  exitDelay = 1;
  enterDelay = 0;
  override initialize() {
    super.initialize();
    this.tubeConstruction = String(resolvedVars(this.type).tubeConstruction ?? this.tubeConstruction);
    this.initTubeDirs();
    this.updateIcon();
  }
  /** init_tube_dirs() */
  initTubeDirs() {
    const d = this.dir;
    const t = this.type;
    if (t.includes("/diagonal")) this.tubeDirs = d === N || d === S ? [NE, SW] : [NW, SE];
    else if (t.includes("/curved/flipped")) this.tubeDirs = ({ [N]: [N, SE], [S]: [S, NW], [E]: [E, SW], [W]: [NE, W] } as Record<number, number[]>)[d] ?? [];
    else if (t.includes("/curved")) this.tubeDirs = ({ [N]: [N, SW], [S]: [S, NE], [E]: [E, NW], [W]: [SE, W] } as Record<number, number[]>)[d] ?? [];
    else if (t.includes("/junction/flipped")) this.tubeDirs = ({ [N]: [N, SW, SE], [S]: [S, NE, NW], [E]: [E, NW, SW], [W]: [W, SE, NE] } as Record<number, number[]>)[d] ?? [];
    else if (t.includes("/junction")) this.tubeDirs = ({ [N]: [N, SE, SW], [S]: [S, NW, NE], [E]: [E, SW, NW], [W]: [W, NE, SE] } as Record<number, number[]>)[d] ?? [];
    else this.tubeDirs = d === N || d === S ? [N, S] : [E, W];
  }
  /** generate_tube_overlays(): the glass sleeves reaching into the next tiles */
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    for (const d of this.tubeDirs) {
      if (DIAGONALS.includes(d)) {
        if (d & N) {
          o.push({ icon: this.icon, state: "decorative_diag", dir: d ^ 3, py: 32, layer: 0.1 });
          o.push({ icon: this.icon, state: "decorative_diag", dir: d ^ 12, px: d & E ? 32 : -32, layer: 0.1 });
        } else {
          o.push({ icon: this.icon, state: "decorative_diag", dir: d ^ 3, py: -32, layer: 0.1 });
          o.push({ icon: this.icon, state: "decorative_diag", dir: d ^ 12, px: d & E ? 32 : -32, layer: 0.1 });
        }
      } else o.push({ icon: this.icon, state: "decorative", dir: d, layer: 0.1 });
    }
    return o;
  }
  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (mover.passFlags & 2) return true; // PASSGLASS
    return super.canPass(mover, target, from);
  }
  hasEntrance(fromDir: number) {
    return this.tubeDirs.includes(turn(fromDir, 180));
  }
  hasExit(inDir: number) {
    return this.tubeDirs.includes(inDir);
  }
  /** get_exit(): straight on, or within 45 degrees */
  getExit(inDir: number) {
    let near = 0;
    const cw = turn(inDir, -45);
    const ccw = turn(inDir, 45);
    for (const d of this.tubeDirs) {
      if (d === inDir) return d;
      if (d === cw || d === ccw) near = d;
    }
    return near;
  }
  shouldStopPod(_pod: TransitTubePod, _fromDir: number) {
    return false;
  }
  podStopped(_pod: TransitTubePod, _fromDir: number) {}
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench") && this.tubeConstruction) {
      if (podsAt(this.loc).length) {
        user.toChat("<span class='warning'>Remove the pod first!</span>");
        return true;
      }
      void (async () => {
        user.visibleMessage(`${e(user.name)} starts to detach \\the ${e(this.name)}.`, `<span class='notice'>You start to detach the ${e(this.name)}...</span>`);
        item.playSound("sound/items/ratchet.ogg", 50, true);
        if (!(await user.doAfter(20, this)) || this.destroyed) return;
        user.toChat(`<span class='notice'>You detach the ${e(this.name)}.</span>`);
        const r = world.spawn<Atom>(this.tubeConstruction, this.getTurf());
        r.dir = this.dir;
        this.qdel();
      })();
      return true;
    }
    if (item.isTool("crowbar")) {
      for (const pod of podsAt(this.loc)) pod.attackBy(item, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  override destroy() {
    for (const p of podsAt(this.loc)) p.deconstructPod(false);
    super.destroy();
  }
}

export class TransitTubeStation extends TransitTube {
  override type = "/obj/structure/transit_tube/station";
  openStatus = STATION_TUBE_CLOSED;
  podMoving = false;
  cooldownDelay = 50;
  launchCooldown = 0;
  reverseLaunch = false;
  baseIcon = "station0";
  boardingDir = 0;
  override initialize() {
    const v = resolvedVars(this.type);
    this.baseIcon = String(v.baseIcon ?? "station0");
    this.reverseLaunch = !!v.reverseLaunch;
    this.exitDelay = 1;
    this.enterDelay = 2;
    super.initialize();
    SSobj.processing.add(this);
  }
  override initTubeDirs() {
    const d = this.dir;
    if (this.type.includes("/reverse")) this.tubeDirs = [({ [N]: E, [S]: W, [E]: S, [W]: N } as Record<number, number>)[d] ?? E];
    else this.tubeDirs = d === N || d === S ? [E, W] : [N, S];
    this.boardingDir = this.type.endsWith("/flipped") ? d : turn(d, 180);
  }
  override updateIconState() {
    this.iconState = `${["open", "opening", "closed", "closing"][this.openStatus]}_${this.baseIcon}`;
  }
  override shouldStopPod() {
    return true;
  }
  /** Bumped(): walk in from the boarding side while it's open */
  override bumpedBy(thing: Movable) {
    if (this.podMoving || this.openStatus !== STATION_TUBE_OPEN || !(thing as Mob).isMob?.() || thing.dir !== this.boardingDir) return;
    const pod = podsAt(this.loc).find((p) => !p.moving);
    if (pod) {
      thing.forceMove(pod);
      pod.updateIcon();
    }
  }
  /** MouseDrop_T(): put a loose pod in */
  override async mouseDrop(dropped: Atom, user: Mob) {
    if (!dropped.isType("/obj/structure/c_transit_tube_pod")) return super.mouseDrop(dropped, user);
    if (user.incapacitated() || !user.adjacent(this) || !user.adjacent(dropped)) return false;
    if (podsAt(this.loc).length) return true;
    const pod = world.spawn<TransitTubePod>("/obj/structure/transit_tube_pod", this.getTurf());
    pod.dir = turn(this.dir, -90);
    user.visibleMessage(`${e(user.name)} inserts ${e(dropped.name)}.`, `<span class='notice'>You insert ${e(dropped.name)}.</span>`);
    dropped.qdel();
    return true;
  }
  override attackHand(user: Mob) {
    if (this.podMoving) return true;
    const pulled = user.pulling;
    if (pulled instanceof Living && user.intent === Intent.Grab) {
      if (this.openStatus !== STATION_TUBE_OPEN) return true;
      if ((user as Living).grabState < GRAB_AGGRESSIVE) return true;
      if (pulled.buckledTo || pulled.buckledMobs.length) {
        user.toChat(`<span class='warning'>${e(pulled.name)} is attached to something!</span>`);
        return true;
      }
      const pod = podsAt(this.loc)[0];
      if (!pod) return true;
      pod.visibleMessage(`<span class='warning'>${e(user.name)} starts putting ${e(pulled.name)} into the ${e(pod.name)}!</span>`);
      void user.doAfter(15, this).then((ok) => {
        if (!ok || this.openStatus !== STATION_TUBE_OPEN || user.pulling !== pulled || (user as Living).grabState < GRAB_AGGRESSIVE || pulled.buckledTo) return;
        pulled.paralyze(100);
        pulled.dir = this.boardingDir;
        this.bumpedBy(pulled);
      });
      return true;
    }
    const pod = podsAt(this.loc)[0];
    if (!pod || pod.moving || !this.tubeDirs.includes(pod.dir)) return true;
    if (this.openStatus === STATION_TUBE_CLOSED) this.openAnimation();
    else if (this.openStatus === STATION_TUBE_OPEN) {
      if (pod.contents.length && user.loc !== pod) {
        user.visibleMessage(`${e(user.name)} starts emptying ${e(pod.name)}'s contents onto the floor.`, `<span class='notice'>You start emptying ${e(pod.name)}'s contents onto the floor...</span>`);
        void user.doAfter(10, this).then((ok) => {
          if (!ok || pod.loc !== this.loc) return;
          for (const a of [...pod.contents]) (a as Movable).forceMove(user.getTurf());
          pod.updateIcon();
        });
      } else this.closeAnimation();
    }
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("crowbar")) {
      for (const p of podsAt(this.loc)) p.deconstructPod(false, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  openAnimation() {
    if (this.openStatus !== STATION_TUBE_CLOSED) return;
    this.openStatus = STATION_TUBE_OPENING;
    this.updateIcon();
    this.addTimer(() => {
      if (this.openStatus !== STATION_TUBE_OPENING) return;
      this.openStatus = STATION_TUBE_OPEN;
      this.updateIcon();
    }, 6);
  }
  closeAnimation() {
    if (this.openStatus !== STATION_TUBE_OPEN) return;
    this.openStatus = STATION_TUBE_CLOSING;
    this.updateIcon();
    this.addTimer(() => {
      if (this.openStatus !== STATION_TUBE_CLOSING) return;
      this.openStatus = STATION_TUBE_CLOSED;
      this.updateIcon();
    }, 6);
  }
  /** launch_pod() */
  async launchPod() {
    if (this.launchCooldown >= Date.now()) return false;
    const pod = podsAt(this.loc).find((p) => !p.moving);
    if (!pod) return false;
    this.podMoving = true;
    this.closeAnimation();
    await sleep(8);
    if (this.openStatus === STATION_TUBE_CLOSED && pod.loc === this.loc && !pod.destroyed) void pod.followTube();
    this.podMoving = false;
    return true;
  }
  process() {
    if (!this.podMoving) void this.launchPod();
    return undefined;
  }
  /** pod_stopped(): open up, and share the pod's air with the room */
  override podStopped(pod: TransitTubePod) {
    this.podMoving = true;
    this.addTimer(async () => {
      if (this.reverseLaunch) pod.dir = this.tubeDirs[0];
      this.launchCooldown = Date.now() + this.cooldownDelay * 100;
      this.openAnimation();
      await sleep(8);
      this.podMoving = false;
      if (pod.destroyed) return;
      const floor = airOf(this.getTurf());
      if (floor) {
        // share(floor_mixture, 1): one neighbour, so the two even out
        pod.airContents.share(floor, 0.5);
        airUpdate(this);
      }
    }, 5);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
}

export class TransitTubePod extends Structure {
  override type = "/obj/structure/transit_tube_pod";
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_FIVE) this.deconstruct(false);
  }
  override density = true;
  moving = false;
  airContents = new GasMixture(2500);
  override initialize() {
    super.initialize();
    this.airContents.gases = { o2: MOLES_O2STANDARD, n2: MOLES_N2STANDARD };
    this.airContents.temperature = T20C;
  }
  returnAir() {
    return this.airContents;
  }
  override updateIconState() {
    this.iconState = this.contents.length ? "pod_occupied" : "pod";
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("crowbar")) {
      if (this.moving) return true;
      item.playSound("sound/items/crowbar.ogg", 50, true);
      if (this.contents.length) {
        user.visibleMessage(`${e(user.name)} empties \\the ${e(this.name)}.`, `<span class='notice'>You empty \\the ${e(this.name)}.</span>`);
        this.emptyPod();
      } else this.deconstructPod(true, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  deconstructPod(_disassembled = true, user?: Mob) {
    let loc: Atom | null = this.getTurf();
    if (user) {
      loc = user.loc;
      user.visibleMessage(`${e(user.name)} removes ${e(this.name)}.`, `<span class='notice'>You remove ${e(this.name)}.</span>`);
    }
    const r = world.spawn<Atom>("/obj/structure/c_transit_tube_pod", loc);
    r.dir = this.dir;
    this.emptyPod(loc);
    this.qdel();
  }
  override exAct(severity: number) {
    super.exAct(severity);
    for (const a of [...this.contents]) a.exAct(severity);
    if (!this.destroyed) this.emptyPod();
  }
  emptyPod(loc?: Atom | null) {
    const to = loc ?? this.getTurf();
    for (const a of [...this.contents]) (a as Movable).forceMove(to);
    this.updateIcon();
  }
  containerResist(user: Living) {
    if (!user.incapacitated()) return this.emptyPod();
    if (this.moving) return;
    user.toChat("<span class='notice'>You start trying to escape from the pod...</span>");
    void user.doAfter(600, this).then((ok) => {
      if (!ok) return;
      user.toChat("<span class='notice'>You manage to open the pod.</span>");
      this.emptyPod();
    });
  }
  /** follow_tube(): slide along until a station stops us or the tube runs out */
  async followTube() {
    if (this.moving) return;
    this.moving = true;
    try {
      let current: TransitTube | null = tubesAt(this.loc).find((t) => t.hasExit(this.dir)) ?? null;
      while (current && !this.destroyed) {
        const nextDir = current.getExit(this.dir);
        if (!nextDir) break;
        await sleep(current.exitDelay);
        const here = this.getTurf();
        const nextLoc = here && stepDiag(here, nextDir);
        current = tubesAt(nextLoc).find((t) => t.hasEntrance(nextDir)) ?? null;
        if (!current) {
          // Off the end: collide with whatever's there
          this.dir = nextDir;
          this.anchored = false;
          this.step(nextDir);
          this.anchored = true;
          break;
        }
        await sleep(current.enterDelay);
        this.dir = nextDir;
        this.glideMs = 100;
        this.setLoc(nextLoc, true);
        this.density = current.density;
        if (current.shouldStopPod(this, nextDir)) {
          current.podStopped(this, this.dir);
          break;
        }
      }
    } finally {
      this.density = true;
      this.moving = false;
    }
    // Landed somewhere without a tube going our way: the pod comes apart
    const tt = tubesAt(this.loc)[0];
    if (!this.destroyed && (!tt || (!tt.tubeDirs.includes(this.dir) && !tt.tubeDirs.includes(turn(this.dir, 180))))) this.deconstructPod(false);
  }
  /** relaymove(): choose a way to go, or climb out of an open station */
  relaymove(m: Mob, direction: number) {
    if (!m.client || this.moving) return 500;
    const station = tubesAt(this.loc).find((t): t is TransitTubeStation => t instanceof TransitTubeStation);
    if (station) {
      if (station.podMoving) return 500;
      if (direction === turn(station.boardingDir, 180)) {
        if (station.openStatus === STATION_TUBE_OPEN) {
          m.forceMove(this.loc);
          this.updateIcon();
        } else station.openAnimation();
      } else if (station.tubeDirs.includes(direction)) {
        this.dir = direction;
        void station.launchPod();
      }
      return 500;
    }
    for (const tt of tubesAt(this.loc)) if (tt.tubeDirs.includes(this.dir) && tt.hasExit(direction)) {
      this.dir = direction;
      break;
    }
    return 500;
  }
  override destroy() {
    this.emptyPod();
    super.destroy();
  }
}
function stepDiag(t: Turf, dir: number): Turf | null {
  const dx = dir & E ? 1 : dir & W ? -1 : 0;
  const dy = dir & N ? 1 : dir & S ? -1 : 0;
  return world.turfAt(t.x + dx, t.y + dy, t.z) ?? null;
}

// ---- unattached segments and pods ----
export class TransitTubeConstruct extends Structure {
  override type = "/obj/structure/c_transit_tube";
  override anchored = false;
  override density = false;
  flipped = false;
  buildType = "/obj/structure/transit_tube";
  flippedBuildType: string | null = null;
  baseIcon = "";
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.buildType = String((v.buildType as { $type?: string })?.$type ?? v.buildType ?? this.buildType);
    const f = v.flippedBuildType as { $type?: string } | string | undefined;
    this.flippedBuildType = f ? String(typeof f === "string" ? f : f.$type) : null;
    this.baseIcon = String(v.baseIcon ?? "");
    this.flipped = !!v.flipped;
  }
  contextVerbs() {
    const v = [{ name: "rotate", label: "Rotate Clockwise" }, { name: "rotate_ccw", label: "Rotate Counter-Clockwise" }];
    if (this.flippedBuildType) v.push({ name: "flip", label: "Flip" });
    return v;
  }
  runContextVerb(user: Mob, name: string) {
    if (!user.adjacent(this) || user.incapacitated() || this.anchored) return;
    if (name === "rotate") this.dir = turn(this.dir, -90);
    else if (name === "rotate_ccw") this.dir = turn(this.dir, 90);
    else if (name === "flip" && this.flippedBuildType) {
      // after_rot(): flipping swaps which way it's built rather than turning it
      this.flipped = !this.flipped;
      const initialFlip = !!initial(this.type, "flipped");
      const cur = initialFlip ? !this.flipped : this.flipped;
      this.buildType = cur ? this.flippedBuildType : String((resolvedVars(this.type).buildType as { $type?: string })?.$type ?? resolvedVars(this.type).buildType);
      this.iconState = `${this.baseIcon}${this.flipped ? 1 : 0}`;
    }
    this.changed();
  }
  override altClick(user: Mob) {
    this.runContextVerb(user, "rotate");
    return true;
  }
  /** can_wrench_in_loc(): two tubes to a tile at most */
  canWrenchHere(user: Mob) {
    if (tubesAt(this.getTurf()).length >= 2) {
      user.toChat("<span class='warning'>You cannot wrench any more transit tubes!</span> ");
      return false;
    }
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (!item.isTool("wrench")) return super.attackBy(item, user);
    if (!this.canWrenchHere(user)) return true;
    user.toChat(`<span class='notice'>You start attaching the ${e(this.name)}...</span>`);
    item.playSound("sound/items/ratchet.ogg", 50, true);
    void user.doAfter(20, this).then((ok) => {
      if (!ok || this.destroyed || !this.canWrenchHere(user)) return;
      user.toChat(`<span class='notice'>You attach the ${e(this.name)}.</span>`);
      const r = world.spawn<TransitTube>(this.buildType, this.getTurf(), { dir: this.dir } as never);
      r.dir = this.dir;
      r.initTubeDirs();
      r.updateIcon();
      this.qdel();
    });
    return true;
  }
}

registerType("/obj/structure/transit_tube", TransitTube);
registerType("/obj/structure/transit_tube/station", TransitTubeStation);
registerType("/obj/structure/transit_tube_pod", TransitTubePod);
registerType("/obj/structure/c_transit_tube", TransitTubeConstruct);
