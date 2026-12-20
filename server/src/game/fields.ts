// Movable fields (modules/fields/fields.dm and turf_objects.dm): an area of effect around a host, made of an invisible
// checker on every field turf and every edge turf. The checkers hand what crosses them to the field, and the field
// moves with its host, setting up the turfs it gains and cleaning up those it loses.
import { Datum } from "../engine/datum";
import type { Atom } from "../engine/atom";
import { escapeHtml, INVISIBILITY_ABSTRACT, ON_BORDER_1 } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { initial } from "../engine/typetree";
import { SSobj } from "../controllers/subsystems";
import { Multitool } from "./items/multitool";
import type { Movable } from "../engine/movable";
import type { Turf } from "../engine/turf";
import { world } from "../engine/world";
import { registerType } from "../engine/registry";
import { Master, ProcessingSubsystem } from "../controllers/master";
import { dirTo, EAST, NORTH, SOUTH, WEST } from "@vmstation/shared";
import { AbstractEffect } from "./effects/effects";
import { addForcedGravity } from "./power/gravity";

/** SSfields: the fields that process, every 0.2 seconds */
export const SSfields = Master.add(new ProcessingSubsystem("Fields", 200, 30));

/** Field shapes */
export enum FieldShape {
  /** Does not update turfs automatically */
  None,
  /** current_range and square_depth_up/down */
  RadiusSquare,
  /** square_height, square_width and square_depth_up/down */
  CustomSquare,
}

/** What is_turf_in_field() finds */
export enum FieldPart {
  None,
  Turf,
  Edge,
}

/** /datum/proximity_monitor/advanced */
export abstract class AdvancedField extends Datum {
  name = "Energy Field";
  host: Atom | null = null;
  currentRange = 0;
  fieldShape = FieldShape.None;
  squareHeight = 0;
  squareWidth = 0;
  squareDepthUp = 0;
  squareDepthDown = 0;
  /** Don't do this unless it's absolutely necessary */
  processInnerTurfs = false;
  processEdgeTurfs = false;
  requiresProcessing = false;
  setupEdgeTurfs = false;
  setupFieldTurfs = false;
  /** For fields from items carried on mobs: the turf counts as moving, not the loc */
  useHostTurf = false;
  readonly fieldTurfs = new Map<Turf, FieldChecker>();
  readonly edgeTurfs = new Map<Turf, FieldChecker>();
  private fieldTurfsNew: Turf[] = [];
  private edgeTurfsNew: Turf[] = [];
  private lastHostLoc: Atom | null = null;

  /** New() */
  protected startProcessing() {
    if (this.requiresProcessing) SSfields.processing.add(this);
  }

  /** check_variables(): a field with no shape, a negative size or no host doesn't start */
  checkVariables(): boolean {
    if (this.fieldShape === FieldShape.None) return false;
    if (this.currentRange < 0 || this.squareHeight < 0 || this.squareWidth < 0 || this.squareDepthUp < 0 || this.squareDepthDown < 0) return false;
    return !!this.host;
  }

  /** Initialize() */
  start() {
    this.setupField();
    this.postSetupField();
  }

  override destroy() {
    this.fullCleanup();
    SSfields.processing.delete(this);
    super.destroy();
  }

  /** full_cleanup(): for when something changes that needs a complete reset */
  fullCleanup() {
    for (const T of [...this.edgeTurfs.keys()]) this.cleanupEdgeTurf(T);
    for (const T of [...this.fieldTurfs.keys()]) this.cleanupFieldTurf(T);
  }

  private checkMovement(): boolean {
    const now = this.useHostTurf ? (this.host?.getTurf() ?? null) : (this.host?.loc ?? null);
    if (now === this.lastHostLoc) return false;
    this.lastHostLoc = now;
    return true;
  }

  /** recalculate_field(): called every time the field moves or a setup specification changes */
  recalculateField(ignoreMovementCheck = false) {
    if (!(ignoreMovementCheck || this.checkMovement()) && this.fieldShape !== FieldShape.None) return;
    this.updateNewTurfs();
    const needsSetup = new Set(this.fieldTurfsNew);
    if (this.setupFieldTurfs) {
      for (const T of [...this.fieldTurfs.keys()]) {
        if (!needsSetup.has(T)) this.cleanupFieldTurf(T);
        else needsSetup.delete(T);
      }
      for (const T of needsSetup) this.setupFieldTurf(T);
    }
    if (this.setupEdgeTurfs) {
      for (const T of [...this.edgeTurfs.keys()]) this.cleanupEdgeTurf(T);
      for (const T of this.edgeTurfsNew) this.setupEdgeTurf(T);
    }
  }

  fieldTurfCanpass(_AM: Movable, _F: FieldChecker, _entering: Turf): boolean {
    return true;
  }
  fieldTurfCrossed(_AM: Movable, _F: FieldChecker, _oldLoc: Atom | null): void {}
  fieldTurfUncrossed(_AM: Movable, _F: FieldChecker): void {}
  fieldEdgeCanpass(_AM: Movable, _F: FieldChecker, _entering: Turf): boolean {
    return true;
  }
  fieldEdgeCrossed(_AM: Movable, _F: FieldChecker, _oldLoc: Atom | null): void {}
  fieldEdgeUncrossed(_AM: Movable, _F: FieldChecker): void {}

  /** HandleMove(): the host moved */
  handleMove() {
    if (this.lastHostLoc !== (this.host?.loc ?? null)) this.recalculateField();
  }

  process(): void {
    if (this.processInnerTurfs) for (const T of this.fieldTurfs.keys()) this.processInnerTurf(T);
    if (this.processEdgeTurfs) for (const T of this.edgeTurfs.keys()) this.processEdgeTurf(T);
  }
  processInnerTurf(_T: Turf) {}
  processEdgeTurf(_T: Turf) {}

  postSetupField() {}

  /** setup_field() */
  private setupField() {
    this.updateNewTurfs();
    if (this.setupFieldTurfs) for (const T of this.fieldTurfsNew) this.setupFieldTurf(T);
    if (this.setupEdgeTurfs) for (const T of this.edgeTurfsNew) this.setupEdgeTurf(T);
  }

  cleanupFieldTurf(T: Turf) {
    this.fieldTurfs.get(T)?.qdel();
    this.fieldTurfs.delete(T);
  }
  cleanupEdgeTurf(T: Turf) {
    this.edgeTurfs.get(T)?.qdel();
    this.edgeTurfs.delete(T);
  }
  setupFieldTurf(T: Turf) {
    this.fieldTurfs.set(T, makeChecker(FieldTurfChecker, T, this));
  }
  setupEdgeTurf(T: Turf) {
    this.edgeTurfs.set(T, makeChecker(FieldEdgeChecker, T, this));
  }

  /** update_new_turfs(): the square of turfs about the host, and the ring at its edge */
  private updateNewTurfs(): boolean {
    if (!this.host) return false;
    const center = this.host.getTurf();
    this.fieldTurfsNew = [];
    this.edgeTurfsNew = [];
    if (!center) return false;
    let w: number;
    let h: number;
    if (this.fieldShape === FieldShape.RadiusSquare) w = h = this.currentRange;
    else if (this.fieldShape === FieldShape.CustomSquare) {
      w = this.squareWidth;
      h = this.squareHeight;
    } else return false;
    const block = (dw: number, dh: number) => {
      const out: Turf[] = [];
      for (let z = center.z - this.squareDepthDown; z <= center.z + this.squareDepthUp; z++)
        for (let y = center.y - dh; y <= center.y + dh; y++)
          for (let x = center.x - dw; x <= center.x + dw; x++) {
            const T = world.turfAt(x, y, z);
            if (T) out.push(T);
          }
      return out;
    };
    this.fieldTurfsNew = block(w, h);
    this.edgeTurfsNew = [...this.fieldTurfsNew];
    if (w >= 1 && h >= 1) {
      const centerTurfs = new Set(block(w - 1, h - 1));
      this.edgeTurfsNew = this.edgeTurfsNew.filter((T) => !centerTurfs.has(T));
    }
    return true;
  }

  /** get_edgeturf_direction(): which side or corner of the square an edge turf is on */
  getEdgeturfDirection(T: Turf, centerOverride: Turf | null = null): number {
    const from = centerOverride ?? this.host?.getTurf();
    if (!from || !this.edgeTurfs.has(T)) return 0;
    let w: number;
    let h: number;
    if (this.fieldShape === FieldShape.RadiusSquare) w = h = this.currentRange;
    else if (this.fieldShape === FieldShape.CustomSquare) {
      w = this.squareWidth;
      h = this.squareHeight;
    } else return 0;
    if ((T.x === from.x + w || T.x === from.x - w) && (T.y === from.y + h || T.y === from.y - h)) return dirTo(from.x, from.y, T.x, T.y);
    if (T.x === from.x + w) return EAST;
    if (T.x === from.x - w) return WEST;
    if (T.y === from.y - h) return SOUTH;
    if (T.y === from.y + h) return NORTH;
    return 0;
  }
}

/**
 * make_field(): the field with its parameters, started unless a parameter was wrong. A field whose variables don't
 * check out is destroyed and nothing is returned
 */
export function makeField<F extends AdvancedField>(make: () => F, params: Partial<F>): F | null {
  const F = make();
  Object.assign(F, params);
  F["startProcessing"]();
  if (!F.checkVariables()) {
    F.qdel();
    return null;
  }
  F.start();
  return F;
}

/** /obj/effect/abstract/proximity_checker/advanced: what each field and edge turf holds */
export abstract class FieldChecker extends AbstractEffect {
  parent: AdvancedField | null = null;
  override initialize() {
    super.initialize();
    this.alpha = 0;
    this.invisibility = INVISIBILITY_ABSTRACT;
    this.flags1 |= ON_BORDER_1;
  }
}
function makeChecker(kind: typeof FieldTurfChecker | typeof FieldEdgeChecker, T: Turf, parent: AdvancedField): FieldChecker {
  const F = world.spawn<FieldChecker>(kind === FieldTurfChecker ? "/obj/effect/abstract/proximity_checker/advanced/field_turf" : "/obj/effect/abstract/proximity_checker/advanced/field_edge", T);
  F.parent = parent;
  return F;
}

/** field_turf: "Get off my turf!" */
export class FieldTurfChecker extends FieldChecker {
  override type = "/obj/effect/abstract/proximity_checker/advanced/field_turf";
  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    return this.parent ? this.parent.fieldTurfCanpass(mover, this, target) : super.canPass(mover, target, from);
  }
  override crossed(AM: Movable, oldLoc: Atom | null) {
    this.parent?.fieldTurfCrossed(AM, this, oldLoc);
  }
  override uncrossed(AM: Movable) {
    this.parent?.fieldTurfUncrossed(AM, this);
  }
}

/** field_edge */
export class FieldEdgeChecker extends FieldChecker {
  override type = "/obj/effect/abstract/proximity_checker/advanced/field_edge";
  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    return this.parent ? this.parent.fieldEdgeCanpass(mover, this, target) : super.canPass(mover, target, from);
  }
  override crossed(AM: Movable, oldLoc: Atom | null) {
    this.parent?.fieldEdgeCrossed(AM, this, oldLoc);
  }
  override uncrossed(AM: Movable) {
    this.parent?.fieldEdgeUncrossed(AM, this);
  }
}

/** is_turf_in_field() */
export function isTurfInField(T: Turf | null, F: AdvancedField): FieldPart {
  if (!T) return FieldPart.None;
  for (const O of T.contents) {
    if (!(O instanceof FieldChecker) || O.parent !== F) continue;
    return O instanceof FieldEdgeChecker ? FieldPart.Edge : FieldPart.Turf;
  }
  return FieldPart.None;
}

registerType("/obj/effect/abstract/proximity_checker/advanced/field_turf", FieldTurfChecker);
registerType("/obj/effect/abstract/proximity_checker/advanced/field_edge", FieldEdgeChecker);

/** /datum/proximity_monitor/advanced/gravity: every turf in the field has its gravity forced */
export class GravityField extends AdvancedField {
  override name = "modified gravity zone";
  override setupFieldTurfs = true;
  override fieldShape = FieldShape.RadiusSquare;
  gravityValue = 0;
  private readonly gravComponents = new Map<Turf, () => void>();

  override setupFieldTurf(T: Turf) {
    super.setupFieldTurf(T);
    this.gravComponents.set(T, addForcedGravity(T, this.gravityValue));
  }
  override cleanupFieldTurf(T: Turf) {
    super.cleanupFieldTurf(T);
    const G = this.gravComponents.get(T);
    this.gravComponents.delete(T);
    G?.();
  }
}

// ---- the debug field and its strange multitool ----
/** /datum/proximity_monitor/advanced/debug: field turfs and edge turfs coloured */
export class DebugField extends AdvancedField {
  override name = "Color Matrix Field";
  override fieldShape = FieldShape.RadiusSquare;
  override currentRange = 5;
  setFieldturfColor = "#aaffff";
  setEdgeturfColor = "#ffaaff";
  override setupFieldTurfs = true;
  override setupEdgeTurfs = true;

  override setupEdgeTurf(T: Turf) {
    T.color = this.setEdgeturfColor;
    super.setupEdgeTurf(T);
  }
  override cleanupEdgeTurf(T: Turf) {
    T.color = initialColour(T);
    super.cleanupEdgeTurf(T);
    if (this.fieldTurfs.has(T)) T.color = this.setFieldturfColor;
  }
  override setupFieldTurf(T: Turf) {
    T.color = this.setFieldturfColor;
    super.setupFieldTurf(T);
  }
  override cleanupFieldTurf(T: Turf) {
    T.color = initialColour(T);
    super.cleanupFieldTurf(T);
  }
}
const initialColour = (T: Turf): string | null => {
  const c = initial(T.type, "color");
  return typeof c === "string" ? c : null;
};

/** /obj/item/multitool/field_debug: "Seems to project a colored field!" */
export class FieldDebugMultitool extends Multitool {
  override type = "/obj/item/multitool/field_debug";
  fieldParams: Partial<DebugField> = { fieldShape: FieldShape.RadiusSquare, currentRange: 5, setFieldturfColor: "#aaffff", setEdgeturfColor: "#ffaaff" };
  operating = false;
  current: DebugField | null = null;
  private listeningTo: Mob | null = null;

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    this.current?.qdel();
    this.current = null;
    this.listenTo(null);
    super.destroy();
  }
  private setupDebugField() {
    this.current = makeField(() => new DebugField(), { ...this.fieldParams, host: this });
  }
  private readonly moveListener = (M: Movable) => {
    if (M === this.listeningTo) this.onMobMove();
  };
  /** RegisterSignal()/UnregisterSignal() for COMSIG_MOVABLE_MOVED on whoever turned it on */
  private listenTo(M: Mob | null) {
    if (this.listeningTo) world.events.off("movableMoved", this.moveListener);
    this.listeningTo = M;
    if (M) world.events.on("movableMoved", this.moveListener);
  }
  override attackSelf(user: Mob) {
    this.operating = !this.operating;
    user.toChat(`You turn ${escapeHtml(this.name)} ${this.operating ? "on" : "off"}.`);
    this.listenTo(null);
    if (!this.current && this.operating) {
      this.listenTo(user);
      this.setupDebugField();
    } else if (!this.operating) {
      this.current?.qdel();
      this.current = null;
    }
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.listenTo(null);
  }
  /** on_mob_move() */
  private onMobMove() {
    this.checkTurf();
  }
  process() {
    this.checkTurf();
  }
  /** check_turf(): a field never made (or turned off) is a null current, and the original runtimes on it */
  private checkTurf() {
    this.current?.handleMove();
  }
}

registerType("/obj/item/multitool/field_debug", FieldDebugMultitool);
