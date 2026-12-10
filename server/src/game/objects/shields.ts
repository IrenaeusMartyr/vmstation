// anti-breach shield projectors and laser reflectors. Ported from machinery/shieldgen.dm and
// structures/reflector.dm. One keeps the air in, the other bounces emitter beams wherever you point it
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery, BROKEN } from "../machinery/machinery";
import { Structure } from "./structures";
import { Projectile } from "../combat/weapons";
import { ACCESS } from "../access";
import { registerUI } from "../ui";
import { pick, prob, theName } from "../util";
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
      if (!(await user.doAfter(30, this))) return true;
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

// ---- reflectors ----
export class Reflector extends Structure {
  /** singularity_act(): the admin's reflector is beyond it */
  override singularityAct(currentSize = 0, S: import("../../engine/atom").Atom | null = null): number {
    if (this.admin) return 0;
    return super.singularityAct(currentSize, S);
  }
  override type = "/obj/structure/reflector";
  override exAct(severity: number, target?: import("../../engine/atom").Atom) {
    if (this.admin) return;
    super.exAct(severity, target);
  }
  finished = false;
  admin = false;
  canRotate = true;
  rotationAngle = -1;
  deflectorIconState: string | null = null;
  override initialize() {
    super.initialize();
    if (this.rotationAngle === -1) this.rotationAngle = ({ 1: 0, 4: 90, 2: 180, 8: 270 } as Record<number, number>)[this.dir] ?? 0;
    if (this.admin) this.canRotate = false;
    this.iconState = "reflector_base";
    this.updateIcon();
  }
  override buildOverlays() {
    return this.deflectorIconState ? [{ icon: this.icon, state: this.deflectorIconState, turn: this.rotationAngle }] : [];
  }
  kind() {
    return this.isType("/obj/structure/reflector/box") ? "box" : this.isType("/obj/structure/reflector/double") ? "double" : "single";
  }
  /** Original bullet_act + auto_reflect. true = the beam carries on */
  reflect(p: Projectile): boolean {
    if (!this.finished || !p.isType("/obj/item/projectile/beam")) return false;
    const incoming = p.angle;
    if (this.kind() === "box") p.setAngle(this.rotationAngle);
    else {
      const incidence = mod(this.rotationAngle - (incoming + 180), 360);
      if (this.kind() === "single" && Math.abs(incidence) > 90 && Math.abs(incidence) < 270) return false;
      p.setAngle(mod(this.rotationAngle + incidence, 360));
    }
    p.firer = null; // Original ignore_source_check
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.finished) {
      l.push(`It is set to ${this.rotationAngle} degrees, and the rotation is ${this.canRotate ? "unlocked" : "locked"}.`);
      if (!this.admin) l.push(this.canRotate ? "<span class='notice'>Alt-click to adjust its direction.</span>" : "<span class='notice'>Use screwdriver to unlock the rotation.</span>");
    }
    return l;
  }
  override altClick(user: Mob) {
    if (!this.finished || !user.adjacent(this)) return false;
    if (!this.canRotate || this.admin) return user.toChat("<span class='warning'>The rotation is locked!</span>"), true;
    user.client?.openWindow({ id: `reflector${this.id}`, kind: "textinput", title: "Reflector Angle", width: 300, height: 160, data: { ui: "reflector", action: "angle", arg: "text", extra: { r: this.id }, prompt: "Input a new angle for primary reflection face.", maxLength: 4 } });
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    if (this.admin) return true;
    if (item.isTool("screwdriver")) {
      this.canRotate = !this.canRotate;
      user.toChat(`<span class='notice'>You ${this.canRotate ? "unlock" : "lock"} ${escapeHtml(this.name)}'s rotation.</span>`);
      return true;
    }
    if (item.isTool("wrench")) {
      if (this.anchored) return user.toChat(`<span class='warning'>Unweld ${escapeHtml(this.name)} from the floor first!</span>`), true;
      user.visibleMessage(`${escapeHtml(user.name)} starts to dismantle ${escapeHtml(this.name)}.`, `<span class='notice'>You start to dismantle ${escapeHtml(this.name)}...</span>`);
      if (!(await item.useTool(this, user, 80, 50))) return true;
      const t = this.getTurf();
      const give = (p: string, n: number) => { const s = world.spawn(p, t) as unknown as { amount: number }; s.amount = n; };
      give("/obj/item/stack/sheet/metal", 5);
      const k = this.kind();
      if (this.finished) give(k === "box" ? "/obj/item/stack/sheet/mineral/diamond" : k === "double" ? "/obj/item/stack/sheet/rglass" : "/obj/item/stack/sheet/glass", k === "box" ? 1 : k === "double" ? 10 : 5);
      this.qdel();
      return true;
    }
    if (item.isTool("welder")) {
      user.visibleMessage(`${escapeHtml(user.name)} starts to ${this.anchored ? "cut" : "weld"} ${escapeHtml(this.name)} ${this.anchored ? "free from" : "to"} the floor.`);
      if (!(await item.useTool(this, user, 20, 50))) return true;
      this.anchored = !this.anchored;
      user.toChat(`<span class='notice'>You ${this.anchored ? "weld" : "cut"} ${escapeHtml(this.name)} ${this.anchored ? "to" : "free from"} the floor.</span>`);
      return true;
    }
    if (!this.finished && item.isType("/obj/item/stack/sheet")) {
      const s = item as Item & { use(n: number): boolean };
      const [cost, result] = item.isType("/obj/item/stack/sheet/rglass") ? [10, "double"] : item.isType("/obj/item/stack/sheet/glass") ? [5, "single"] : item.isType("/obj/item/stack/sheet/mineral/diamond") ? [1, "box"] : [0, ""];
      if (!result) return super.attackBy(item, user);
      if (!s.use(cost)) return user.toChat(`<span class='warning'>You need ${cost} sheets to make that!</span>`), true;
      world.spawn(`/obj/structure/reflector/${result}`, this.getTurf());
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
}

registerUI("reflector", (p, _a, params) => {
  const r = world.get(Number(params.r));
  if (!(r instanceof Reflector) || !p.mob?.adjacent(r) || !r.canRotate) return;
  const a = Number(params.text);
  if (Number.isFinite(a)) {
    r.rotationAngle = mod(Math.round(a), 360);
    r.updateIcon();
  }
});

registerType("/obj/structure/emergency_shield", EmergencyShield);
registerType("/obj/structure/emergency_shield/sanguine", CultShield);
registerType("/obj/structure/emergency_shield/invoker", CultShield);
registerType("/obj/machinery/shieldgen", ShieldGen);
registerType("/obj/structure/reflector", Reflector);
