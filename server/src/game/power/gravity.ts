// The gravity generator. Ported from modules/power/gravitygenerator.dm. Station areas don't have gravity of
// their own: it comes from an active generator on the z-level. Flip the breaker and everyone starts floating
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN, IDLE_POWER_USE, ACTIVE_POWER_USE } from "../machinery/machinery";
import { Living } from "../mobs/living";
import { openUI, updateUIs, type UIHost } from "../ui";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { prob } from "../util";

enum Charging { Idle, Up, Down }
/** z -> active generators. A z-level nobody ever put a generator on just has gravity (lavaland, centcom...) */
const generators = new Map<number, Set<GravityGenerator>>();

/** Original atom/has_gravity for turfs */
export function hasGravity(t: Turf | null): boolean {
  if (!t || t.isType("/turf/open/space")) return false;
  if (initial(t.area.type, "hasGravity")) return true;
  const g = generators.get(t.z);
  return !g || g.size > 0;
}

export class GravityPart extends Machinery {
  override type = "/obj/machinery/gravity_generator/part";
  main: GravityGenerator | null = null;
  spriteNumber = 0;
  override updateIconState() {
    this.iconState = `${this.main?.status() ?? "on"}_${this.spriteNumber}`;
  }
  override attackBy(item: Item, user: Mob) {
    return this.main ? this.main.attackBy(item, user) : super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    return this.main ? this.main.attackHand(user) : false;
  }
  override exAct(severity: number) {
    if (severity === 1) this.main?.setBroken();
  }
}

export class GravityGenerator extends Machinery implements UIHost {
  override type = "/obj/machinery/gravity_generator/main";
  /** blob_act() */
  override blobAct() {
    if (prob(20)) this.setBroken();
    return undefined;
  }
  on = true;
  breaker = true;
  charging = Charging.Idle;
  chargeCount = 100;
  brokenState = 0;
  setting = 1;
  parts: GravityPart[] = [];
  middle: GravityPart | null = null;
  spriteNumber = 8;
  uiKind = "gravgen";
  uiSize: [number, number] = [340, 220];
  override initialize() {
    super.initialize();
    this.usePower = IDLE_POWER_USE;
    if (this.isType("/obj/machinery/gravity_generator/main/station")) this.setupParts();
    this.updateList();
    this.updateIcon();
  }
  /** The 3x3 block above and beside us */
  setupParts() {
    const t = this.getTurf();
    if (!t) return;
    let count = 10;
    for (let y = t.y + 2; y >= t.y; y--) for (let x = t.x - 1; x <= t.x + 1; x++) {
      count--;
      const at = world.turfAt(x, y, t.z);
      if (!at || at === t) continue;
      const p = world.spawn<GravityPart>("/obj/machinery/gravity_generator/part", at);
      p.main = this;
      p.spriteNumber = count;
      if (count === 5) this.middle = p;
      if (count <= 3) p.density = false;
      this.parts.push(p);
      p.updateIcon();
    }
    this.updateOverlay();
  }
  status() {
    if (this.stat & BROKEN) return `fix[Math.min(this.brokenState, 3)]`;
    return this.on || this.charging !== Charging.Idle ? "on" : "off";
  }
  override updateIconState() {
    this.iconState = `${this.status()}_${this.spriteNumber}`;
    for (const p of this.parts) p.updateIcon();
  }
  updateOverlay() {
    const m = this.middle;
    if (!m) return;
    const c = this.chargeCount;
    const state = this.stat & BROKEN ? null : c <= 20 ? null : c <= 40 ? "startup" : c <= 60 ? "idle" : c <= 80 ? "activating" : "activated";
    m.buildOverlays = () => (state ? [{ icon: m.icon, state }] : []);
    m.updateIcon();
  }
  updateList() {
    const z = this.getTurf()?.z;
    if (z === undefined) return;
    if (!generators.has(z)) generators.set(z, new Set());
    if (this.on && !(this.stat & BROKEN)) generators.get(z)!.add(this);
    else generators.get(z)!.delete(this);
  }
  override powerChange() {
    super.powerChange();
    this.setPower();
  }
  setPower() {
    this.charging = this.stat & (NOPOWER | BROKEN) || !this.breaker ? Charging.Down : Charging.Up;
    this.updateIcon();
  }
  setState(on: boolean) {
    this.charging = Charging.Idle;
    const z = this.getTurf()?.z;
    const before = z !== undefined ? (generators.get(z)?.size ?? 0) : 0;
    this.on = on;
    this.usePower = on ? ACTIVE_POWER_USE : IDLE_POWER_USE;
    this.updateIcon();
    this.updateList();
    updateUIs(this);
    const after = z !== undefined ? (generators.get(z)?.size ?? 0) : 0;
    if ((before === 0) !== (after === 0)) {
      messageAdmins(`The gravity generator was brought ${on ? "online" : "offline"}${on ? "" : " with no backup generator"} at ${this.x},${this.y},${this.z}.`);
      log(LogCategory.Game, `gravity generator brought ${on ? "online" : "offline"} at ${this.x},${this.y},${this.z}`);
      this.shakeEveryone();
    }
  }
  /** Everyone on the z-level feels it */
  shakeEveryone() {
    for (const p of world.players) {
      const m = p.mob;
      if (!m || m.z !== this.z) continue;
      p.sendSound({ file: "sound/effects/alert", volume: 100 });
      m.toChat(this.on ? "<span class='notice'>You feel gravity settle back in.</span>" : "<span class='warning'>You feel your feet leave the floor!</span>");
    }
  }
  setBroken() {
    if (this.stat & BROKEN) return;
    this.stat |= BROKEN;
    this.brokenState = 0;
    this.chargeCount = 0;
    this.breaker = false;
    this.setPower();
    this.setState(false);
    this.updateOverlay();
    log(LogCategory.Game, "the gravity generator broke down");
  }
  setFix() {
    this.stat &= ~BROKEN;
    this.brokenState = 0;
    this.updateIcon();
    this.setPower();
  }
  override process(seconds: number) {
    super.process(seconds);
    if (this.stat & BROKEN || this.charging === Charging.Idle) return undefined;
    if (this.charging === Charging.Up && this.chargeCount >= 100) this.setState(true);
    else if (this.charging === Charging.Down && this.chargeCount <= 0) this.setState(false);
    else {
      this.chargeCount += this.charging === Charging.Up ? 2 : -2;
      if (this.chargeCount % 4 === 0 && prob(75)) this.playSound("sound/effects/empulse.ogg", 100, true);
      // charging makes the room glow a little. Original radiation_pulse(200)
      if (prob(25)) for (const m of world.mobsInView(this, 5)) if (m instanceof Living) m.radiation += 10;
      this.updateOverlay();
      updateUIs(this);
    }
    return undefined;
  }
  override attackBy(item: Item, user: Mob) {
    const step = () => {
      this.brokenState++;
      this.updateIcon();
    };
    if (this.stat & BROKEN) {
      switch (this.brokenState) {
        case 0:
          if (!item.isTool("screwdriver")) break;
          user.toChat("<span class='notice'>You secure the screws of the framework.</span>");
          item.playSound("sound/items/screwdriver.ogg", 50, true);
          return step(), true;
        case 1:
          if (!item.isTool("welder") || !(item as Item & { welding?: boolean }).welding) break;
          user.toChat("<span class='notice'>You mend the damaged framework.</span>");
          return step(), true;
        case 2: {
          if (!item.isType("/obj/item/stack/sheet/plasteel")) break;
          const s = item as Item & { amount: number; use(n: number): boolean };
          if (s.amount < 10 || !s.use(10)) return user.toChat("<span class='warning'>You need 10 sheets of plasteel!</span>"), true;
          user.toChat("<span class='notice'>You add the plating to the framework.</span>");
          this.playSound("sound/machines/click.ogg", 75, true);
          return step(), true;
        }
        case 3:
          if (!item.isTool("wrench")) break;
          user.toChat("<span class='notice'>You secure the plating to the framework.</span>");
          item.playSound("sound/items/ratchet.ogg", 50, true);
          this.setFix();
          return true;
      }
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (this.stat & BROKEN) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is broken. It needs repairs.</span>`), true;
    openUI(user, this);
    return true;
  }
  override exAct(severity: number) {
    if (severity === 1) this.setBroken(); // Very sturdy
  }
  uiData() {
    return { breaker: this.breaker, charging: this.charging === Charging.Up ? "Charging..." : this.charging === Charging.Down ? "Discharging..." : null, on: this.on, charge: this.chargeCount };
  }
  uiAct(user: Mob, action: string) {
    if (action !== "toggle" || this.stat & BROKEN) return false;
    this.breaker = !this.breaker;
    log(LogCategory.Game, `${user.ckey} toggled the gravity generator ${this.breaker ? "ON" : "OFF"}`);
    this.setPower();
    return true;
  }
  override qdel() {
    this.on = false;
    this.updateList();
    for (const p of this.parts) if (!p.destroyed) p.qdel();
    super.qdel();
  }
}

registerType("/obj/machinery/gravity_generator/main", GravityGenerator);
registerType("/obj/machinery/gravity_generator/part", GravityPart);
