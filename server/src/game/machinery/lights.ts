// Light fixtures and switches. The client does the actual lighting, we just say who glows how much
import { isEthereal, etherealStomach } from "../mobs/ethereal_charge";
import { Machinery } from "./machinery";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { doSparks } from "../effects/effects";
import { prob } from "../util";
import { world } from "../../engine/world";
import { explosion } from "../explosion";
import { Intent } from "../../engine/mob";

export const LIGHT_OK = 0;
export const LIGHT_EMPTY = 1;
export const LIGHT_BROKEN = 2;
export const LIGHT_BURNED = 3;

export class Light extends Machinery {
  override type = "/obj/machinery/light";
  baseState = "tube";
  on = false;
  brightness = 8;
  nightshiftEnabled = false;
  nightshiftAllowed = true;
  nightshiftBrightness = 8;
  nightshiftLightPower = 0.45;
  nightshiftLightColor = "#FFDDCC";
  bulbPower = 1;
  bulbColour = "#FFFFFF";
  bulbEmergencyColour = "#FF3232";
  status = LIGHT_OK;
  fitting = "tube";
  lightType = "/obj/item/light/tube";
  switchcount = 0;
  flickering = false;

  override initialize() {
    super.initialize();
    this.addTimer(() => {
      // sync up with the area's night lighting (lights built mid-shift)
      const apc = this.getTurf()?.area?.apc as (object & { nightshiftLights?: boolean }) | null | undefined;
      if (apc?.nightshiftLights) this.nightshiftEnabled = true;
      this.updateLight();
    }, 1);
  }

  override powerChange() {
    super.powerChange();
    this.updateLight();
  }

  updateLight() {
    const area = this.getTurf()?.area;
    const shouldBeOn = this.status === LIGHT_OK && !!area && area.lightswitch && this.powered("light");
    if (shouldBeOn !== this.on) {
      this.on = shouldBeOn;
      if (this.on && prob(Math.min(60, this.switchcount * this.switchcount * 0.01))) {
        // Bulbs burn out if you flick them on and off too much. Old school
        this.status = LIGHT_BURNED;
        this.on = false;
      }
      this.switchcount++;
      if (this.on && this.rigged) return void this.explode();
    }
    // Night shift: dimmer and warmer, unless a fire alarm has them on emergency red
    const night = this.nightshiftEnabled && this.nightshiftAllowed && !area?.fireAlarm;
    this.lightRange = this.on ? (night ? this.nightshiftBrightness : this.brightness) : 0;
    this.lightPower = night ? this.nightshiftLightPower : this.bulbPower;
    // A fire alarm in the area turns the lights emergency red
    this.lightColor = area?.fireAlarm ? this.bulbEmergencyColour : night ? this.nightshiftLightColor : this.bulbColour;
    this.updateIcon();
  }

  override updateIconState() {
    const suffix = ["", "-empty", "-broken", "-burned"][this.status];
    this.iconState = this.status === LIGHT_OK && this.getTurf()?.area?.fireAlarm ? `${this.baseState}_emergency` : `${this.baseState}${suffix}`;
  }

  override process() {
    if (this.on) this.usePowerOnce(this.brightness * 2, "light");
    return undefined;
  }

  override attackHand(user: Mob) {
    if (this.status === LIGHT_EMPTY) {
      user.toChat("<span class='warning'>There is no " + this.fitting + " in this light!</span>");
      return true;
    }
    // Ethereals drink the power through the fitting instead of pulling the bulb
    if (this.on && isEthereal(user)) {
      user.toChat(`<span class='notice'>You start channeling some power through the ${this.fitting} into your body.</span>`);
      void user.doAfter(50, this).then((ok) => {
        if (!ok) return;
        const s = etherealStomach(user);
        if (!s) return user.toChat(`<span class='warning'>You can't receive charge from the ${this.fitting}!</span>`);
        user.toChat(`<span class='notice'>You receive some charge from the ${this.fitting}.</span>`);
        s.adjustCharge(5);
      });
      return true;
    }
    if (this.on && user instanceof Living && !((user as any).slots?.gloves?.heatProtection)) {
      user.toChat("<span class='warning'>You try to remove the light " + this.fitting + ", but you burn your hand on it!</span>");
      user.adjustFireLoss(5);
      return true;
    }
    user.toChat(`<span class='notice'>You remove the light ${this.fitting}.</span>`);
    const bulb = this.dropBulb();
    if (bulb) user.putInActiveHand(bulb);
    return true;
  }

  dropBulb(): Item | null {
    if (this.status === LIGHT_EMPTY) return null;
    const t = this.getTurf();
    if (!t) return null;
    const b = world.spawn<Item>(this.lightType, t);
    (b as any).status = this.status;
    (b as any).rigged = this.rigged;
    (b as any).update?.();
    this.rigged = false;
    this.status = LIGHT_EMPTY;
    this.updateLight();
    return b;
  }

  /** rigged: set by an emagged light replacer; it blows when switched on */
  rigged = false;
  /** explode(): break first as a warning, then blow */
  explode() {
    const t = this.getTurf();
    this.breakLight();
    this.addTimer(() => {
      if (t) explosion(t, 0, 0, 2, 2);
      this.qdel();
    }, 2);
  }

  override attackBy(item: Item, user: Mob) {
    // Light replacer code
    if (item.isType("/obj/item/lightreplacer")) {
      (item as Item & { replaceLight(l: Light, u: Mob): void }).replaceLight(this, user);
      return true;
    }
    if (item.isType("/obj/item/light")) {
      if (this.status !== LIGHT_EMPTY) {
        user.toChat("<span class='warning'>There is a " + this.fitting + " already inserted!</span>");
        return true;
      }
      if (!item.isType(this.lightType)) {
        user.toChat("<span class='warning'>This type of light requires a " + this.fitting + "!</span>");
        return true;
      }
      const st = (item as any).status ?? LIGHT_OK;
      // A bulb with plasma injected goes into the fixture rigged
      if ((item as any).rigged) this.rigged = true;
      user.unequip(item);
      item.qdel();
      this.status = st;
      user.toChat(`<span class='notice'>You insert the ${escapeHtml(item.name)}.</span>`);
      this.switchcount = 0;
      this.updateLight();
      return true;
    }
    if (this.status === LIGHT_OK && item.force > 0 && user.intent === Intent.Harm) {
      if (prob(1 + item.force * 5)) {
        user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} smashed the light!</span>`);
        this.breakLight();
      } else user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} hits the light.</span>`);
      return true;
    }
    return false;
  }

  breakLight() {
    if (this.status === LIGHT_EMPTY || this.status === LIGHT_BROKEN) return;
    this.playSound("sound/effects/glasshit.ogg", 75, true);
    if (this.on) doSparks(3, this);
    this.status = LIGHT_BROKEN;
    this.updateLight();
  }

  override exAct(severity: number) {
    if (severity <= 2 || prob(75)) this.breakLight();
  }

  /** flicker on and off a few times. spooky. Used by ghosts and events */
  flicker(times = 10) {
    if (this.flickering || !this.on) return;
    this.flickering = true;
    let n = 0;
    const tick = () => {
      if (n++ >= times || this.status !== LIGHT_OK) {
        this.flickering = false;
        this.updateLight();
        return;
      }
      this.lightRange = this.lightRange ? 0 : this.brightness;
      this.addTimer(tick, 1 + Math.random() * 3);
    };
    tick();
  }
}

export class LightSwitch extends Machinery {
  override type = "/obj/machinery/light_switch";
  override updateIconState() {
    const a = this.getTurf()?.area;
    this.iconState = this.stat & 2 ? "light-p" : a?.lightswitch ? "light1" : "light0";
  }
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    const area = this.getTurf()?.area;
    if (!area) return false;
    area.lightswitch = !area.lightswitch;
    this.playSound("sound/machines/click.ogg", 30, true);
    for (const t of area.turfs) for (const c of t.contents) {
      if (c instanceof Light) c.updateLight();
      if (c instanceof LightSwitch) c.updateIcon();
    }
    return true;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
}

registerType("/obj/machinery/light", Light);
registerType("/obj/machinery/light_switch", LightSwitch);

// set_fire_alarm_effect: every light in the area updates
world.events.on("areaFireChanged", (area: { turfs: { contents: unknown[] }[] }) => {
  for (const t of area.turfs) for (const c of t.contents) if (c instanceof Light) c.updateLight();
});
