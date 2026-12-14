// The radioisotope thermoelectric generator, from modules/power/rtg.dm: a simple generator that puts out power
// forever (and radiation, with its panel open), and the abductors' Void Core, which puts out far more and explodes
// when mistreated.
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { globalProc } from "../../engine/datum";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { PowerMachine } from "./power";
import { componentParts } from "../machinery/construction";
import { radiationPulse } from "../radiation";
import { teslaZap } from "./singularity";
import { explosion } from "../explosion";
import { logBomber } from "../../admin/secrets_logs";

export class Rtg extends PowerMachine {
  override type = "/obj/machinery/power/rtg";
  /** enough to power a single APC; 4000 with a tier-four capacitor */
  powerGen = 1000;
  /** RTGs irradiate their surroundings, but only with the panel open */
  irradiate = true;
  override initialize() {
    super.initialize();
    this.connectToNetwork();
  }
  /** RefreshParts(): output scales with the sum of the stock part ratings */
  refreshParts() {
    const level = componentParts(this)
      .filter((p) => p.isType("/obj/item/stock_parts"))
      .reduce((n, p) => n + (Number(initial(p.type, "rating")) || 1), 0);
    this.powerGen = Number(initial(this.type, "powerGen") ?? 1000) * level;
  }
  override process() {
    this.addAvail(this.powerGen);
    if (this.panelOpen && this.irradiate) radiationPulse(this, 60);
    return undefined;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead")) l.push(`<span class='notice'>The status display reads: Power generation now at <b>${this.powerGen * 0.001}</b>kW.</span>`);
    return l;
  }
  override screwdriverAct(user: Mob, tool: Item) {
    const r = super.screwdriverAct(user, tool);
    const base = String(initial(this.type, "iconState") ?? "rtg");
    this.iconState = this.panelOpen ? `${base}-open` : base;
    this.updateIcon();
    return r;
  }
}

export class VoidCore extends Rtg {
  override type = "/obj/machinery/power/rtg/abductor";
  /** blob_act(): it overloads */
  override blobAct() {
    this.overload();
    return undefined;
  }
  override irradiate = false;
  /** is it about to explode? */
  goingKaboom = false;
  overload() {
    if (this.goingKaboom) return;
    this.goingKaboom = true;
    this.visibleMessage(`<span class='danger'>${e(this.name)} lets out a shower of sparks as it starts to lose stability!</span>`, undefined, "<span class='italics'>You hear a loud electrical crack!</span>");
    world.playSound(this, "sound/magic/lightningshock.ogg", 100, true, 5);
    teslaZap(this, 5, this.powerGen * 0.05);
    const t = this.getTurf();
    // A global timer, so the blast still comes if the core itself is destroyed first
    globalProc.addTimer(() => explosion(t, 2, 3, 4, 8), 100);
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(P, defZone);
    if (!this.goingKaboom && !P.nodamage && (P.damageType === "fire" || P.damageType === "brute")) {
      logBomber(`${(P.firer instanceof Mob ? P.firer.userkey : null) ?? "?"} triggered a ${this.name} explosion via projectile at (${this.x},${this.y},${this.z})`);
      this.overload();
    }
    return r;
  }
  override exAct() {
    if (this.goingKaboom) this.qdel();
    else this.overload();
  }
  override fireAct() {
    this.overload();
  }
  /** tesla_act(): extend the zap, then overload */
  override teslaAct(power: number, teslaFlags: number, shockedTargets: Set<Atom>) {
    super.teslaAct(power, teslaFlags, shockedTargets);
    this.overload();
  }
}


registerType("/obj/machinery/power/rtg", Rtg);
registerType("/obj/machinery/power/rtg/abductor", VoidCore);
