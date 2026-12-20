// anti-breach shield projectors and laser reflectors. Ported from machinery/shieldgen.dm and
// structures/reflector.dm. One keeps the air in, the other bounces emitter beams wherever you point it
import { world } from "../../engine/world";
import { BulletAct, escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { CARDINALS } from "@vmstation/shared";
import { Machinery, BROKEN } from "../machinery/machinery";
import { Structure } from "./structures";
import type { Projectile } from "../combat/weapons";
import { ACCESS } from "../access";
import { prompts } from "../input";
import { Living } from "../mobs/living";
import { dir2angle, pick, prob, theName } from "../util";
import { initial } from "../../engine/typetree";
import { MOVE_FORCE_NORMAL } from "../../engine/movable";
import { NODECONSTRUCT_1, type ArmorType } from "../../engine/obj";

const mod = (x: number, y: number) => x - y * Math.floor(x / y);

export class EmergencyShield extends Structure {
  override type = "/obj/structure/emergency_shield";
  override initialize() {
    super.initialize();
    this.dir = pick([1, 2, 4, 8]);
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (severity === 1) this.qdel();
    else if (severity === 2) this.takeDamage(50, "brute", "energy", false);
  }
  override playAttackSound(_amount: number, _damageType: "brute" | "burn") {
    this.playSound("sound/effects/empulse.ogg", 75, true);
  }
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: ArmorType | null = "melee", sound = true): number {
    const dealt = super.takeDamage(amount, damageType, flag, sound);
    // Damage was dealt
    if (dealt) world.spawn("/obj/effect/temp_visual/impact_effect/ion", this.loc);
    return dealt;
  }
}
/** The sanguine barrier and the Invoker's Shield: cult shields that an EMP doesn't touch */
export class CultShield extends EmergencyShield {
  override type = "/obj/structure/emergency_shield/sanguine";
  override empAct(_severity: number) {}
}

export class ShieldGen extends Machinery {
  override type = "/obj/machinery/shieldgen";
  active = false;
  locked = false;
  shieldRange = 4;
  shields: EmergencyShield[] = [];
  override initialize() {
    super.initialize();
    if (this.active && this.anchored) this.shieldsUp();
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `${this.active ? "shieldon" : "shieldoff"}${this.stat & BROKEN ? "br" : ""}`;
  }
  shieldsUp() {
    this.active = true;
    this.updateIcon();
    this.moveResist = Infinity;
    for (const t of world.turfsInRange(this.getTurf()!, this.shieldRange)) {
      if (!t.isType("/turf/open/space") || t.contents.some((c) => c instanceof EmergencyShield)) continue;
      if (!(this.stat & BROKEN) || prob(33)) this.shields.push(world.spawn<EmergencyShield>("/obj/structure/emergency_shield", t));
    }
  }
  shieldsDown() {
    this.active = false;
    this.moveResist = Number(initial(this.type, "moveResist") ?? MOVE_FORCE_NORMAL);
    for (const s of this.shields) s.qdel();
    this.shields = [];
    this.updateIcon();
  }
  override process(seconds: number) {
    super.process(seconds);
    if (this.stat & BROKEN && this.active && this.shields.length && prob(5)) {
      const s = pick(this.shields);
      s.qdel();
      this.shields = this.shields.filter((x) => x !== s);
    }
    return undefined;
  }
  override attackHand(user: Mob) {
    if (this.locked && !user.isType("/mob/living/silicon")) return user.toChat("<span class='warning'>The machine is locked, you are unable to use it!</span>"), true;
    if (this.panelOpen) return user.toChat("<span class='warning'>The panel must be closed before operating this machine!</span>"), true;
    if (this.active) {
      user.visibleMessage(`${escapeHtml(user.name)} deactivated ${escapeHtml(theName(this.name))}.`, `<span class='notice'>You deactivate ${escapeHtml(theName(this.name))}.</span>`, "<span class='italics'>You hear heavy droning fade out.</span>");
      this.shieldsDown();
    } else if (this.anchored) {
      user.visibleMessage(`${escapeHtml(user.name)} activated ${escapeHtml(theName(this.name))}.`, `<span class='notice'>You activate ${escapeHtml(theName(this.name))}.</span>`, "<span class='italics'>You hear heavy droning.</span>");
      this.shieldsUp();
    } else user.toChat("<span class='warning'>The device must first be secured to the floor!</span>");
    return true;
  }
  override screwdriverAct(user: Mob, tool: Item) {
    this.panelOpen = !this.panelOpen;
    tool.playSound("sound/items/screwdriver.ogg", 100, true);
    user.toChat(`<span class='notice'>${this.panelOpen ? "You open the panel and expose the wiring." : "You close the panel."}</span>`);
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/stack/cable_coil") && this.stat & BROKEN && this.panelOpen) {
      const coil = item as Item & { amount: number; use(n: number): boolean };
      if (coil.amount < 1) return user.toChat(`<span class='warning'>You need one length of cable to repair ${escapeHtml(this.name)}!</span>`), true;
      user.toChat("<span class='notice'>You begin to replace the wires...</span>");
      if (!(await user.doAfter(3000, this))) return true;
      if (coil.amount < 1) return true;
      coil.use(1);
      this.stat &= ~BROKEN;
      this.objIntegrity = this.maxIntegrity;
      user.toChat(`<span class='notice'>You repair ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
      return true;
    }
    if (item.isTool("wrench")) {
      if (this.locked) return user.toChat("<span class='warning'>The bolts are covered! Unlocking this would retract the covers.</span>"), true;
      if (!this.anchored && this.getTurf()?.isType("/turf/open/space")) return true;
      item.playSound("sound/items/ratchet.ogg", 100, true);
      this.anchored = !this.anchored;
      user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${escapeHtml(this.name)} ${this.anchored ? "to" : "from"} the floor!</span>`);
      if (!this.anchored && this.active) {
        user.toChat(`<span class='notice'>${escapeHtml(this.name)} shuts off!</span>`);
        this.shieldsDown();
      }
      return true;
    }
    if ((item as Item & { getId?(): { access: number[] } | null }).getId?.()) {
      if (this.emagged) return user.toChat("<span class='danger'>Error, access controller damaged!</span>"), true;
      if (user.getAccess().includes(ACCESS.engine) || user.hasUnlimitedAccess()) {
        this.locked = !this.locked;
        user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} the controls.</span>`);
      } else user.toChat("<span class='danger'>Access denied.</span>");
      return true;
    }
    return super.attackBy(item, user);
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return user?.toChat("<span class='warning'>The access controller is damaged!</span>"), false;
    this.emagged = true;
    this.locked = false;
    this.playSound("sparks", 100, true);
    user?.toChat("<span class='warning'>You short out the access controller.</span>");
    return true;
  }
  /** deconstruct(): `stat && BROKEN` is true for any stat at all, so only a machine with none breaks, and it is never taken apart */
  override deconstruct(_disassembled = true) {
    if (this.flags1 & NODECONSTRUCT_1) return;
    if (!this.stat) {
      this.stat |= BROKEN;
      this.locked = pick([false, true]);
      this.updateIcon();
    }
  }
  override destroy() {
    for (const s of this.shields) s.qdel();
    this.shields = [];
    super.destroy();
  }
}

// ---- reflectors (structures/reflector.dm) ----
/** GET_ANGLE_OF_INCIDENCE(face, input) */
const angleOfIncidence = (face: number, input: number) => mod(face - input, 360);

/** /obj/structure/reflector: the base, until it has a mirror */
export class Reflector extends Structure {
  override type = "/obj/structure/reflector";
  deflectorIconState: string | null = null;
  finished = false;
  /** admin: can't be rotated or deconstructed */
  admin = false;
  canRotate = true;
  framebuildstacktype = "/obj/item/stack/sheet/metal";
  framebuildstackamount = 5;
  buildstacktype = "/obj/item/stack/sheet/metal";
  buildstackamount = 0;
  rotationAngle = -1;

  override initialize() {
    super.initialize();
    this.iconState = "reflector_base";
    this.setAngle(this.rotationAngle === -1 ? dir2angle(this.dir) : this.rotationAngle);
    if (this.admin) this.canRotate = false;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.finished) {
      l.push(`It is set to ${this.rotationAngle} degrees, and the rotation is ${this.canRotate ? "unlocked" : "locked"}.`);
      if (!this.admin) l.push(this.canRotate ? "<span class='notice'>Alt-click to adjust its direction.</span>" : "<span class='notice'>Use screwdriver to unlock the rotation.</span>");
    }
    return l;
  }
  /** setAngle() */
  setAngle(newAngle: number) {
    if (!this.canRotate) return;
    this.rotationAngle = newAngle;
    this.updateIcon();
  }
  override buildOverlays() {
    return this.deflectorIconState ? [{ icon: this.icon, state: this.deflectorIconState, turn: this.rotationAngle }] : [];
  }

  /** bullet_act(): a beam flying straight at a finished reflector goes on its way along a new angle */
  override bulletAct(P: Projectile, defZone: string | null = null) {
    if (!this.finished || !P.isType("/obj/item/projectile/beam") || !(CARDINALS as readonly number[]).includes(P.dir)) return super.bulletAct(P, defZone);
    if (!this.autoReflect(P)) return super.bulletAct(P, defZone);
    return BulletAct.ForcePierce;
  }
  /** auto_reflect(): false when the beam hits it from a side that doesn't reflect. The range it had when fired is
   *  restored */
  protected autoReflect(P: Projectile): boolean {
    P.ignoreSourceCheck = true;
    P.range = P.decayedRange;
    return true;
  }

  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (this.admin) return true;
    if (W.toolBehaviour === "screwdriver") {
      this.canRotate = !this.canRotate;
      user.toChat(`<span class='notice'>You ${this.canRotate ? "unlock" : "lock"} ${theName(this.name)}'s rotation.</span>`);
      W.playToolSound(this);
      return true;
    }
    if (W.toolBehaviour === "wrench") {
      if (this.anchored) {
        user.toChat(`<span class='warning'>Unweld ${theName(this.name)} from the floor first!</span>`);
        return true;
      }
      user.visibleMessage(`${escapeHtml(user.name)} starts to dismantle ${theName(this.name)}.`, `<span class='notice'>You start to dismantle ${theName(this.name)}...</span>`);
      if (await W.useTool(this, user, 8000, 50)) {
        user.toChat(`<span class='notice'>You dismantle ${theName(this.name)}.</span>`);
        const T = this.getTurf();
        world.spawn(this.framebuildstacktype, T, { amount: this.framebuildstackamount });
        if (this.buildstackamount) world.spawn(this.buildstacktype, T, { amount: this.buildstackamount });
        this.qdel();
      }
      return true;
    }
    if (W.toolBehaviour === "welder") return this.weld(W, user);
    if (W.isType("/obj/item/stack/sheet")) {
      if (!this.finished) this.finishFrame(W as Item & { use(n: number): boolean }, user);
      return true;
    }
    return super.attackBy(W, user, params);
  }
  /** The welder repairs a damaged one, then fixes it to the floor or cuts it free */
  private async weld(W: Item, user: Mob): Promise<boolean> {
    if (!W.toolStartCheck(user, 0)) return true;
    const it = theName(this.name);
    const who = escapeHtml(user.name);
    const hear = "<span class='italics'>You hear welding.</span>";
    if (this.objIntegrity < this.maxIntegrity) {
      user.visibleMessage(`${who} starts to repair ${it}.`, `<span class='notice'>You begin repairing ${it}...</span>`, hear);
      if (await W.useTool(this, user, 4000, 40)) {
        this.objIntegrity = this.maxIntegrity;
        user.visibleMessage(`${who} has repaired ${it}.`, `<span class='notice'>You finish repairing ${it}.</span>`);
      }
      return true;
    }
    const weld = !this.anchored;
    user.visibleMessage(`${who} starts to ${weld ? `weld ${it} to` : `cut ${it} free from`} the floor.`, `<span class='notice'>You start to ${weld ? `weld ${it} to` : `cut ${it} free from`} the floor...</span>`, hear);
    if (await W.useTool(this, user, 2000, 50)) {
      this.anchored = weld;
      user.toChat(`<span class='notice'>You ${weld ? `weld ${it} to` : `cut ${it} free from`} the floor.</span>`);
    }
    return true;
  }
  /** Finishing the frame: glass for a mirror, reinforced glass for a double sided one, a diamond for a box */
  private finishFrame(S: Item & { use(n: number): boolean }, user: Mob) {
    const [path, cost, refusal] = S.isType("/obj/item/stack/sheet/glass")
      ? ["single", 5, "You need five sheets of glass to create a reflector!"]
      : S.isType("/obj/item/stack/sheet/rglass")
        ? ["double", 10, "You need ten sheets of reinforced glass to create a double reflector!"]
        : S.isType("/obj/item/stack/sheet/mineral/diamond")
          ? ["box", 1, null]
          : [null, 0, null];
    if (!path) return;
    if (!S.use(cost as number)) {
      if (refusal) user.toChat(`<span class='warning'>${refusal}</span>`);
      return;
    }
    world.spawn(`/obj/structure/reflector/${path}`, this.getTurf());
    this.qdel();
  }

  /** rotate() */
  async rotate(user: Mob) {
    if (!this.canRotate || this.admin) {
      user.toChat("<span class='warning'>The rotation is locked!</span>");
      return;
    }
    const newAngle = await prompts.num(user, "Reflector Angle", "Input a new angle for primary reflection face.", this.rotationAngle);
    if (this.destroyed || newAngle === null || !(user instanceof Living) || !user.canUseTopic(this, true, user.isType("/mob/living/carbon/monkey"))) return;
    this.setAngle(mod(newAngle, 360));
  }
  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, user.isType("/mob/living/carbon/monkey"))) return true;
    if (this.finished) void this.rotate(user);
    return true;
  }

  override exAct(severity: number, target?: Atom) {
    if (this.admin) return;
    super.exAct(severity, target);
  }
  override singularityAct(currentSize = 0, S: Atom | null = null): number {
    if (this.admin) return 0;
    return super.singularityAct(currentSize, S);
  }
}

/** An angled mirror: a beam that comes at its back isn't reflected */
class SingleReflector extends Reflector {
  override type = "/obj/structure/reflector/single";
  protected override autoReflect(P: Projectile): boolean {
    const incidence = angleOfIncidence(this.rotationAngle, P.angle + 180);
    if (incidence > 90 && incidence < 270) return false;
    P.setAngle(mod(this.rotationAngle + incidence, 360));
    return super.autoReflect(P);
  }
}

/** A mirror with two faces */
class DoubleReflector extends Reflector {
  override type = "/obj/structure/reflector/double";
  protected override autoReflect(P: Projectile): boolean {
    P.setAngle(mod(this.rotationAngle + angleOfIncidence(this.rotationAngle, P.angle + 180), 360));
    return super.autoReflect(P);
  }
}

/** A box of mirrors: everything leaves the same way */
class BoxReflector extends Reflector {
  override type = "/obj/structure/reflector/box";
  protected override autoReflect(P: Projectile): boolean {
    P.setAngle(this.rotationAngle);
    return super.autoReflect(P);
  }
}

registerType("/obj/structure/emergency_shield", EmergencyShield);
registerType("/obj/structure/emergency_shield/sanguine", CultShield);
registerType("/obj/structure/emergency_shield/invoker", CultShield);
registerType("/obj/machinery/shieldgen", ShieldGen);
registerType("/obj/structure/reflector", Reflector);
registerType("/obj/structure/reflector/single", SingleReflector);
registerType("/obj/structure/reflector/double", DoubleReflector);
registerType("/obj/structure/reflector/box", BoxReflector);
