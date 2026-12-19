// Shield wall generators (machinery/shieldgen.dm's /obj/machinery/power/shieldwallgen and /obj/machinery/shieldwall).
// Two active generators in a line up to eight tiles apart raise an energy wall between them, powered from the cable
// under them. Xenobiology's slime pens use them as doors. Hitting the wall drains the generators' power instead of
// hurting it; projectiles get through one time in ten, glass-passing things one in five.
import { dirTo } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { type Movable, PASSGLASS } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { EMAGGED, FAILED_UNFASTEN, SUCCESSFUL_UNFASTEN, type ArmorType } from "../../engine/obj";
import { addFingerprint } from "../forensics";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { PowerMachine, updateCableIconsOnTurf } from "./power";
import { Living } from "../mobs/living";
import { Projectile } from "../combat/weapons";
import { prob } from "../util";

const e = escapeHtml;
const CARDINALS = [1, 2, 4, 8];
const ACTIVE_SETUPFIELDS = 1;
const ACTIVE_HASFIELDS = 2;
const opposite = (d: number) => ({ 1: 2, 2: 1, 4: 8, 8: 4 })[d] ?? d;

export class ShieldWallGen extends PowerMachine {
  override type = "/obj/machinery/power/shieldwallgen";
  /** 0 off, ACTIVE_SETUPFIELDS, ACTIVE_HASFIELDS */
  active = 0;
  locked = true;
  shieldRange = 8;
  override activePowerUsage = 50;

  override initialize() {
    super.initialize();
    this.usePower = 0;
    if (this.anchored) this.connectToNetwork();
  }
  override shouldHaveNode() {
    return this.anchored;
  }
  /** connect_to_network(): only while anchored */
  override connectToNetwork() {
    if (!this.anchored) return false;
    return super.connectToNetwork();
  }
  override destroy() {
    for (const d of CARDINALS) this.cleanupField(d);
    super.destroy();
  }
  /** The icon only changes as it processes: until then it's the map's Shield_Gen */
  override process() {
    if (this.active) {
      this.iconState = "shield_wall_gen_on";
      if (this.active === ACTIVE_SETUPFIELDS) {
        let fields = 0;
        for (const d of CARDINALS) if (this.setupField(d)) fields++;
        if (fields) this.active = ACTIVE_HASFIELDS;
      }
      if (!this.activePowerUsage || this.surplus() >= this.activePowerUsage) this.addLoad(this.activePowerUsage);
      else {
        this.visibleMessage(`<span class='danger'>The ${e(this.name)} shuts down due to lack of power!</span>`, undefined, "<span class='italics'>You hear heavy droning fade out.</span>");
        this.iconState = "shield_wall_gen";
        this.active = 0;
        for (const d of CARDINALS) this.cleanupField(d);
      }
    } else {
      this.iconState = "shield_wall_gen";
      for (const d of CARDINALS) this.cleanupField(d);
    }
    this.updateIcon();
    return undefined;
  }
  /** setup_field(): find an active generator up to shield_range away and fill the gap */
  setupField(direction: number) {
    let t: Turf | null = this.getTurf();
    let g: ShieldWallGen | undefined;
    let steps = 0;
    for (let i = 1; i <= this.shieldRange; i++) {
      t = t?.getStep(direction) ?? null;
      if (!t) return false;
      g = t.contents.find((c) => c instanceof ShieldWallGen) as ShieldWallGen | undefined;
      if (g) {
        if (!g.active) return false;
        g.cleanupField(opposite(direction));
        break;
      }
      steps++;
    }
    if (!g || !steps) return false;
    for (let i = 1; i <= steps; i++) {
      t = t!.getStep(opposite(direction));
      if (!t) break;
      const w = world.spawn<ShieldWall>("/obj/machinery/shieldwall", t);
      w.setGens(this, g);
    }
    return true;
  }
  /** cleanup_field(): remove our walls in that direction */
  cleanupField(direction: number) {
    let t: Turf | null = this.getTurf();
    for (let i = 1; i <= this.shieldRange; i++) {
      t = t?.getStep(direction) ?? null;
      if (!t) return;
      const g = t.contents.find((c) => c instanceof ShieldWallGen) as ShieldWallGen | undefined;
      if (g && !g.active) return;
      const f = t.contents.find((c) => c instanceof ShieldWall) as ShieldWall | undefined;
      if (f && (f.genPrimary === this || f.genSecondary === this)) f.qdel();
    }
  }
  override canBeUnfastenWrench(user: Mob, silent = false): number {
    if (this.active) {
      if (!silent) user.toChat("<span class='warning'>Turn off the shield generator first!</span>");
      return FAILED_UNFASTEN;
    }
    return super.canBeUnfastenWrench(user, silent);
  }
  override async wrenchAct(user: Mob, tool: Item) {
    const result = await this.defaultUnfastenWrench(user, tool, 0);
    const T = this.getTurf();
    if (T) updateCableIconsOnTurf(T);
    if (result === SUCCESSFUL_UNFASTEN && this.anchored) this.connectToNetwork();
    return true;
  }
  override attackBy(w: Item, user: Mob) {
    if ((w as Item & { getId?(): unknown }).getId?.()) {
      if (this.objFlags & EMAGGED) user.toChat("<span class='danger'>Error, access controller damaged!</span>");
      else if (this.allowed(user)) {
        this.locked = !this.locked;
        user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} the controls.</span>`);
      } else user.toChat("<span class='danger'>Access denied.</span>");
      return true;
    }
    addFingerprint(this, user);
    return super.attackBy(w, user);
  }
  override attackHand(user: Mob) {
    if (!this.anchored) return user.toChat(`<span class='warning'>${e(this.name)} needs to be firmly secured to the floor first!</span>`), true;
    if (this.locked && !user.isType("/mob/living/silicon")) return user.toChat("<span class='warning'>The controls are locked!</span>"), true;
    if (!this.powernet) return user.toChat(`<span class='warning'>${e(this.name)} needs to be powered by a wire!</span>`), true;
    if (this.active) {
      user.visibleMessage(`${e(user.name)} turned ${e(this.name)} off.`, `<span class='notice'>You turn off ${e(this.name)}.</span>`, "<span class='italics'>You hear heavy droning fade out.</span>");
      this.active = 0;
    } else {
      user.visibleMessage(`${e(user.name)} turned ${e(this.name)} on.`, `<span class='notice'>You turn on ${e(this.name)}.</span>`, "<span class='italics'>You hear heavy droning.</span>");
      this.active = ACTIVE_SETUPFIELDS;
    }
    addFingerprint(this, user);
    return true;
  }
  override attackAI(user: Mob) {
    return this.attackHand(user);
  }
  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED) {
      user?.toChat("<span class='warning'>The access controller is damaged!</span>");
      return false;
    }
    this.objFlags |= EMAGGED;
    this.locked = false;
    this.playSound("sparks", 100, true);
    user?.toChat("<span class='warning'>You short out the access controller.</span>");
    return true;
  }
}

/** The wall itself */
export class ShieldWall extends Machinery {
  override type = "/obj/machinery/shieldwall";
  needsPower = false;
  genPrimary: ShieldWallGen | null = null;
  genSecondary: ShieldWallGen | null = null;
  override initialize() {
    super.initialize();
    this.usePower = 0;
    this.lightRange = 3;
  }
  setGens(first: ShieldWallGen, second: ShieldWallGen) {
    this.genPrimary = first;
    this.genSecondary = second;
    this.needsPower = true;
    this.dir = dirTo(first.x, first.y, second.x, second.y);
    for (const l of [...(this.getTurf()?.contents ?? [])]) {
      if (!(l instanceof Living)) continue;
      this.visibleMessage(`<span class='danger'>${e(this.name)} is suddenly occupying the same space as ${e(l.name)}!</span>`);
      l.gib();
    }
  }
  override powerChange() {}
  override process() {
    if (this.needsPower) {
      if (!this.genPrimary?.active || !this.genSecondary?.active || this.genPrimary.destroyed || this.genSecondary.destroyed) {
        this.qdel();
        return undefined;
      }
      this.drainPower(10);
    }
    return undefined;
  }
  /** take_damage(): it doesn't break, it drains the generators */
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", _flag: ArmorType | null = "melee", sound = true) {
    if (sound) this.playSound("sound/effects/empulse.ogg", 75, true);
    if (damageType === "brute" || damageType === "burn") this.drainPower(amount);
    return 0;
  }
  drainPower(amount: number) {
    if (!this.needsPower || !this.genPrimary) return;
    this.genPrimary.addLoad(amount * 0.5);
    this.genSecondary?.addLoad(amount * 0.5);
  }
  override canPass(mover: Movable) {
    if (mover.passFlags & PASSGLASS) return prob(20);
    if (mover instanceof Projectile) return prob(10);
    return !this.density;
  }
  override exAct() {}
}

registerType("/obj/machinery/power/shieldwallgen", ShieldWallGen);
registerType("/obj/machinery/shieldwall", ShieldWall);
