// Pipe fittings and meter items, ported from game/machinery/pipe/construction.dm. A fitting carries the type of
// pipe or device it builds; wrench it down where nothing on its layer already connects the same way, and it
// becomes that machine and joins the pipe network. Wrenching an installed pipe off gives the fitting back
// (atmosmachinery.ts deconstruct()). A meter item fastens to a pipe on its layer, or with a screwdriver to the floor.
import { turnDir } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType, create } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { addFingerprint, transferFingerprints } from "../forensics";
import { AtmosMachinery, Pipe, PIPING_ALL_LAYER, PIPING_ONE_PER_TURF, PIPING_CARDINAL_AUTONORMALIZE, PIPING_LAYER_DEFAULT, PIPING_LAYER_P_X, PIPING_LAYER_P_Y, PIPING_LAYER_LCHANGE } from "./atmosmachinery";
import { rand } from "../util";
import { addSimpleRotation } from "../components/simple_rotation";

/** RPD_type: how a fitting can be oriented */
export const PIPE_STRAIGHT = 0;
export const PIPE_BENDABLE = 1;
export const PIPE_TRINARY = 2;
export const PIPE_TRIN_M = 3;
export const PIPE_UNARY = 4;
export const PIPE_ONEDIR = 5;
export const PIPE_UNARY_FLIPPABLE = 6;

const DIAGONALS = [5, 6, 9, 10];
const FIRE_PROOF = 2;
const LAVA_PROOF = 1;

/** SSair.get_init_dirs(): the connection directions a type would have facing `dir`, cached */
const initDirsCache = new Map<string, number>();
export function getInitDirs(type: string, dir: number): number {
  const key = `${type}|${dir}`;
  let v = initDirsCache.get(key);
  if (v === undefined) {
    const temp = create<AtmosMachinery>(type, { dir });
    temp.dir = dir;
    if (temp.pipeFlags & PIPING_CARDINAL_AUTONORMALIZE) temp.normalizeCardinalDirections();
    temp.setInitDirections();
    v = temp.getInitDirections();
    initDirsCache.set(key, v);
  }
  return v;
}

/** /obj/item/pipe: a fitting to build a pipe or atmos device from */
export class PipeItem extends Item {
  override type = "/obj/item/pipe";
  pipeType = "";
  pipename: string | null = null;
  pipingLayer = PIPING_LAYER_DEFAULT;
  RPDType = PIPE_BENDABLE;
  flipped = false;
  /** Set when made from an installed machine (deconstruct passes these) */
  pipeColor: string | null = null;

  override initialize() {
    super.initialize();
    this.update();
    this.pixelX += rand(-5, 5);
    this.pixelY += rand(-5, 5);
    // Flipping is a verb of their own, for the trinary pipes
    addSimpleRotation(this);
  }

  /** make_from_existing() */
  makeFromExisting(from: AtmosMachinery) {
    this.dir = from.dir;
    this.pipename = from.name;
    if (from.color) this.color = from.color;
    this.pipeType = from.type;
    if ((from as AtmosMachinery & { flipped?: boolean }).flipped && this.isType("/obj/item/pipe/trinary/flippable")) this.doAFlip();
    this.update();
  }

  /** dropped(): line up with the layer on the floor */
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.loc) this.setPipingLayer(this.pipingLayer);
  }

  setPipingLayer(newLayer = PIPING_LAYER_DEFAULT) {
    if (Number(initial(this.pipeType, "pipeFlags") ?? 0) & PIPING_ALL_LAYER) newLayer = PIPING_LAYER_DEFAULT;
    this.pipingLayer = newLayer;
    if (this.dir & (1 | 2)) this.pixelX = (this.pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_X;
    if (this.dir & (4 | 8)) this.pixelY = (this.pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_Y;
    this.layer = Number(initial(this.type, "layer") ?? 3) + (this.pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_LCHANGE;
  }

  /** update(): named and drawn after what it builds */
  update() {
    if (!this.pipeType) return;
    this.name = `${String(initial(this.pipeType, "name") ?? "pipe")} fitting`;
    this.iconState = String(initial(this.pipeType, "pipeState") ?? "simple");
    if (this.pipeType.startsWith("/obj/machinery/atmospherics/pipe/heat_exchanging")) this.resistanceFlags |= FIRE_PROOF | LAVA_PROOF;
  }

  contextVerbs(user: Mob) {
    return user.adjacent(this) ? [{ name: "flip", label: "Flip Pipe" }] : [];
  }
  runContextVerb(user: Mob, name: string) {
    if (name === "flip" && user.adjacent(this) && !user.incapacitated()) this.doAFlip();
  }
  doAFlip() {
    if (this.isType("/obj/item/pipe/trinary/flippable")) {
      this.dir = turnDir(this.dir, this.flipped ? -45 : 45);
      this.flipped = !this.flipped;
      return;
    }
    this.dir = turnDir(this.dir, 180);
  }

  /** fixed_dir(): the built machine's dir for this fitting's dir */
  fixedDir(): number {
    if (this.isType("/obj/item/pipe/binary")) {
      if (this.dir === 2) return 1;
      if (this.dir === 8) return 4;
      return this.dir;
    }
    if (this.isType("/obj/item/pipe/trinary/flippable") && DIAGONALS.includes(this.dir)) return turnDir(this.dir, -45);
    return this.dir;
  }

  /** attack_self(): rotate clockwise */
  override attackSelf(user: Mob) {
    void user;
    this.dir = turnDir(this.dir, 90);
  }
  override async wrenchAct(user: Mob, W: Item) {
    const T = this.loc;
    if (!T?.isTurf()) return true;
    addFingerprint(this, user);
    const flags = Number(initial(this.pipeType, "pipeFlags") ?? 0);
    for (const M of T.contents) {
      if (!(M instanceof AtmosMachinery)) continue;
      if (M.pipeFlags & flags & PIPING_ONE_PER_TURF) return void user.toChat("<span class='warning'>Something is hogging the tile!</span>"), true;
      if (M.pipingLayer !== this.pipingLayer && !((M.pipeFlags | flags) & PIPING_ALL_LAYER)) continue;
      if (M.getInitDirections() & getInitDirs(this.pipeType, this.fixedDir())) return void user.toChat("<span class='warning'>There is already a pipe at that location!</span>"), true;
    }
    const A = world.spawn<AtmosMachinery>(this.pipeType, T, { dir: this.fixedDir() });
    this.buildPipe(A);
    A.onConstruction(this.color, this.pipingLayer);
    transferFingerprints(this, A);
    W.playSound("sound/items/ratchet.ogg", 50, true);
    user.visibleMessage(`${e(user.name)} fastens ${e(this.name)}.`, `<span class='notice'>You fasten ${e(this.name)}.</span>`, "<span class='italics'>You hear ratcheting.</span>");
    this.qdel();
    return true;
  }

  /** build_pipe(): mapped-on subtypes don't switch on when wrenched */
  buildPipe(A: AtmosMachinery) {
    A.dir = this.fixedDir();
    A.setInitDirections();
    if (this.pipename) A.name = this.pipename;
    if (A.on) A.on = false;
    if (this.isType("/obj/item/pipe/trinary/flippable")) (A as AtmosMachinery & { flipped: boolean }).flipped = this.flipped;
  }
}

/** /obj/item/pipe_meter */
export class PipeMeterItem extends Item {
  override type = "/obj/item/pipe_meter";
  pipingLayer = PIPING_LAYER_DEFAULT;
  override async wrenchAct(user: Mob, W: Item) {
    const T = this.loc;
    const pipe = T?.isTurf() ? T.contents.find((P): P is Pipe => P instanceof Pipe && P.pipingLayer === this.pipingLayer) : undefined;
    if (!pipe) return void user.toChat("<span class='warning'>You need to fasten it to a pipe!</span>"), true;
    world.spawn("/obj/machinery/meter", T, { targetLayer: this.pipingLayer });
    W.playSound("sound/items/ratchet.ogg", 50, true);
    user.toChat("<span class='notice'>You fasten the meter to the pipe.</span>");
    this.qdel();
    return true;
  }
  override screwdriverAct(user: Mob, S: Item) {
    if (!this.loc?.isTurf()) return void user.toChat("<span class='warning'>You need to fasten it to the floor!</span>"), true;
    world.spawn("/obj/machinery/meter/turf", this.loc, { targetLayer: this.pipingLayer });
    S.playSound("sound/items/screwdriver.ogg", 50, true);
    user.toChat(`<span class='notice'>You fasten the meter to the ${e(this.loc.name)}.</span>`);
    this.qdel();
    return true;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.loc) this.setAttachLayer(this.pipingLayer);
  }
  setAttachLayer(newLayer = PIPING_LAYER_DEFAULT) {
    this.pipingLayer = newLayer;
    this.pixelX = (this.pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_X;
    this.pixelY = (this.pipingLayer - PIPING_LAYER_DEFAULT) * PIPING_LAYER_P_Y;
  }
}

registerType("/obj/item/pipe", PipeItem);
registerType("/obj/item/pipe_meter", PipeMeterItem);
