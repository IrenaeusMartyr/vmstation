// the engine. supermatter crystal + emitters + radiation collectors. ported (simplified) from
// modules/power/supermatter, singularity/emitter.dm, singularity/collector.dm.
// emitters pump energy into the crystal, the crystal glows and radiates, collectors with plasma
// tanks turn that into power. no cooling = it heats the room, takes damage, and delaminates. classic
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { PowerMachine } from "./power";
import { Projectile, fireProjectile } from "../combat/weapons";
import { Tank } from "../atmos/machines";
import { airOf, SSair } from "../atmos/air";
import { Living } from "../mobs/living";
import { broadcast, FREQS, Radio } from "../radio";
import { explosion } from "../explosion";
import { log, LogCategory } from "../../log";
import { prob } from "../util";

const EXPLOSION_POINT = 900;
const WARNING_POINT = 50;
const EMERGENCY_POINT = 700;

export class Supermatter extends PowerMachine {
  override type = "/obj/machinery/power/supermatter_crystal";
  power = 0;
  damage = 0;
  lastWarning = 0;
  radio: Radio | null = null;
  override initialize() {
    super.initialize();
    this.usePower = 0;
    this.radio = world.spawn<Radio>("/obj/item/radio", null);
    this.radio.forceMove(this);
    this.radio.channels.Engineering = true;
  }
  override powerChange() {}
  integrity() {
    return Math.max(0, Math.round(100 - (this.damage / EXPLOSION_POINT) * 100));
  }
  /** emitter beams (and bullets) feed it */
  override bulletAct(p: any) {
    if (p instanceof Projectile) {
      if (p.flag === "energy" || p.flag === "laser" || p.type.includes("emitter")) this.power += p.damage * 2;
      else this.damage += p.damage;
    }
    return true;
  }
  override attackHand(user: Mob) {
    // touching the supermatter. please don't
    if (user instanceof Living) {
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} reaches out and touches ${escapeHtml(this.name)}, inducing a resonance... ${escapeHtml(user.name)}'s body starts to glow and burst into flames before flashing into dust!</span>`);
      log(LogCategory.Attack, `${user.ckey}/${user.name} touched the supermatter and was dusted`);
      this.playSound("sound/effects/supermatter.ogg", 50, true);
      user.dust();
      this.power += 200;
    }
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    user.toChat(`<span class='danger'>As you touch ${escapeHtml(item.name)} to ${escapeHtml(this.name)}, it flashes into dust!</span>`);
    user.unequip(item);
    item.qdel();
    this.power += 50;
    return true;
  }
  override bumpedBy(thing: any) {
    if (thing instanceof Living) this.attackHand(thing);
  }
  override process(seconds: number) {
    const t = this.getTurf();
    if (!t) return undefined;
    const air = airOf(t);
    // power decays on its own, faster the hotter it runs
    this.power = Math.max(0, this.power - Math.pow(this.power / 500, 3) - 1);
    if (air) {
      // heat output into the room, cooled by whatever gas is around (n2 is the good stuff)
      const heat = this.power * 0.5;
      const cap = Math.max(1, air.heatCapacity());
      air.temperature += heat / cap * 100;
      const n2 = air.get("n2");
      if (n2 > 10) air.temperature = Math.max(293, air.temperature - n2 * 0.05);
      SSair.active.add(t as any);
      // damage: too hot or too much power
      if (air.temperature > 1500) this.damage += (air.temperature - 1500) / 150;
      else if (this.damage > 0) this.damage = Math.max(0, this.damage - 1);
    } else if (this.power > 300) this.damage += 2; // vacuum: no way to shed heat
    if (this.power > 5000) this.damage += (this.power - 5000) / 500;
    this.lightRange = Math.min(8, 2 + this.power / 300);
    this.lightColor = this.damage > WARNING_POINT ? "#ff6040" : "#ffe080";
    // radiation feeds the collectors
    for (const c of world.inRange(this, 6)) if (c instanceof RadCollector) c.receive(this.power);
    // Original radiation_pulse: everyone in sight soaks up rads, falling off with distance. rad suits help a lot
    if (this.power > 0) for (const m of world.mobsInView(this, 8)) if (m instanceof Living) {
      const d = Math.max(1, Math.max(Math.abs(m.x - this.x), Math.abs(m.y - this.y)));
      const suit = (m as Living & { slots?: Record<string, { isType(p: string): boolean } | null> }).slots?.wear_suit;
      const shield = suit?.isType("/obj/item/clothing/suit/radiation") || suit?.isType("/obj/item/clothing/suit/space/hardsuit/engine") ? 0.1 : 1;
      m.radiation += ((this.power * 0.2) / (d * d)) * shield;
    }
    this.warn();
    if (this.damage >= EXPLOSION_POINT) this.delaminate();
    return undefined;
  }
  warn() {
    if (this.damage < WARNING_POINT || Date.now() - this.lastWarning < 15_000 || !this.radio) return;
    this.lastWarning = Date.now();
    const crit = this.damage >= EMERGENCY_POINT;
    const msg = crit ? `CRYSTAL DELAMINATION IMMINENT. Integrity: ${this.integrity()}%` : `Danger! Crystal hyperstructure integrity faltering! Integrity: ${this.integrity()}%`;
    broadcast(this.radio, this, msg, "galactic_common", crit ? FREQS.Common : FREQS.Engineering);
  }
  delaminate() {
    log(LogCategory.Game, `SUPERMATTER DELAMINATED at ${this.getTurf()?.area.name}`);
    const t = this.getTurf();
    this.qdel();
    if (t) explosion(t, 8, 16, 24, 30);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>Integrity: ${this.integrity()}%.</span>`);
    return l;
  }
}

export class Emitter extends PowerMachine {
  override type = "/obj/machinery/power/emitter";
  active = false;
  locked = false;
  lastShot = 0;
  fireDelay = 40; // deciseconds, the original maximum_fire_delay ~ 4s
  override attackHand(user: Mob) {
    if (!this.anchored) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} needs to be secured to the floor first!</span>`);
      return true;
    }
    if (this.locked) {
      user.toChat("<span class='warning'>The controls are locked!</span>");
      return true;
    }
    this.active = !this.active;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} turns ${this.active ? "on" : "off"} ${escapeHtml(this.name)}.</span>`);
    log(LogCategory.Game, `${user.ckey} turned ${this.active ? "on" : "off"} an emitter at ${this.x},${this.y}`);
    this.updateIcon();
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench") && !this.active) {
      this.anchored = !this.anchored;
      item.playSound("sound/items/ratchet.ogg", 50, true);
      user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    if ((item as any).getId?.()) {
      if (this.allowed(user)) {
        this.locked = !this.locked;
        user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} the controls.</span>`);
      } else user.toChat("<span class='warning'>Access denied.</span>");
      return true;
    }
    return super.attackBy(item, user);
  }
  override updateIconState() {
    this.iconState = this.active ? "emitter_+a" : "emitter";
  }
  override process(seconds: number) {
    if (!this.active || !this.anchored) return undefined;
    // emitters need a powered cable under them
    if (!this.powernet || this.powernet.draw(300) < 300) return undefined;
    if (Date.now() - this.lastShot < this.fireDelay * 100) return undefined;
    this.lastShot = Date.now();
    const t = this.getTurf()!;
    const target = t.getStep(this.dir)?.getStep(this.dir)?.getStep(this.dir) ?? t.getStep(this.dir);
    if (target) fireProjectile("/obj/item/projectile/beam/emitter", t, target, null);
    this.playSound("sound/weapons/emitter.ogg", 25, true);
    return undefined;
  }
}

export class RadCollector extends PowerMachine {
  override type = "/obj/machinery/power/rad_collector";
  loadedTank: Tank | null = null;
  active = false;
  storedEnergy = 0;
  receive(power: number) {
    if (!this.active || !this.loadedTank) return;
    const plasma = this.loadedTank.air.get("plasma");
    if (plasma <= 0) {
      this.active = false;
      this.updateIcon();
      return;
    }
    // the original burned a tiny bit of plasma per pulse and produced power from the radiation
    this.loadedTank.air.set("plasma", plasma - 0.001 * power / 100);
    this.storedEnergy += power * 4;
  }
  override process(seconds: number) {
    if (this.storedEnergy > 0 && this.powernet) {
      this.addAvail(this.storedEnergy);
      this.storedEnergy = 0;
    }
    return undefined;
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Tank && item.isType("/obj/item/tank/internals/plasma") && !this.loadedTank) {
      if (!user.transferItemTo(item, this)) return true;
      this.loadedTank = item;
      this.updateIcon();
      return true;
    }
    if (item.isTool("wrench")) {
      this.anchored = !this.anchored;
      item.playSound("sound/items/ratchet.ogg", 50, true);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (!this.anchored) return false;
    this.active = !this.active;
    user.toChat(`<span class='notice'>You turn ${this.active ? "on" : "off"} ${escapeHtml(this.name)}.</span>`);
    this.updateIcon();
    return true;
  }
  override updateIconState() {
    this.iconState = this.active ? "ca_on" : "ca";
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.loadedTank ? `It has a plasma tank with ${this.loadedTank.air.get("plasma").toFixed(1)} moles of plasma.` : "It has no plasma tank loaded.");
    return l;
  }
  /** this is a power generator, SSpower should tick it */
  generatesPower = true;
  powerTick() {}
}

registerType("/obj/machinery/power/supermatter_crystal", Supermatter);
registerType("/obj/machinery/power/emitter", Emitter);
registerType("/obj/machinery/power/rad_collector", RadCollector);
