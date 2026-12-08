// Flares and glowsticks (game/objects/items/devices/flashlight.dm). A flare is pulled once: it burns red and hot
// for a quarter of an hour or so, lights fires, and then it's spent. A glowstick is cracked once and glows its
// colour for about an hour
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Flashlight } from "./items";
import { rand } from "../util";

const e = escapeHtml;

export class Flare extends Flashlight {
  override type = "/obj/item/flashlight/flare";
  fuel = 0;
  onDamage = 7;
  override initialize() {
    super.initialize();
    this.fuel = rand(800, 1000);
    const v = resolvedVars(this.type);
    this.heat = 0;
    this.onDamage = Number(v.onDamage ?? 7);
    // LIGHT_COLOR_FLARE, LIGHT_COLOR_ORANGE for torches
    if (typeof v.lightColor === "string") this.lightColor = v.lightColor;
  }
  /** process(): open_flame(heat) and burn down */
  process() {
    const t = this.getTurf();
    if (t && this.on) world.events.emit("heatSource", t, Number(resolvedVars(this.type).heat ?? 1000));
    this.fuel = Math.max(this.fuel - 1, 0);
    if (!this.fuel || !this.on) {
      this.turnOff();
      if (!this.fuel) this.iconState = `${String(resolvedVars(this.type).iconState ?? "flare")}-empty`;
      return PROCESS_KILL;
    }
    return undefined;
  }
  /** ignition_effect(): only while it's burning */
  override ignitionEffect(A: Atom, user: Mob): string {
    if (!this.fuel || !this.on) return "";
    return `<span class='notice'>${e(user.name)} lights ${e(A.name)} with ${e(this.name)} like a real badass.</span>`;
  }
  turnOff() {
    this.on = false;
    const v = resolvedVars(this.type);
    this.force = Number(v.force ?? 0);
    this.damtype = (v.damtype ?? "brute") as typeof this.damtype;
    // is_hot(): only while it burns
    this.heat = 0;
    this.updateBrightness();
    this.itemState = String(v.itemState ?? this.itemState);
  }
  override attackSelf(user: Mob) {
    if (!this.fuel) return user.toChat(`<span class='warning'>${e(this.name)} is out of fuel!</span>`);
    if (this.on) return user.toChat(`<span class='notice'>${e(this.name)} is already on.</span>`);
    this.on = true;
    this.updateBrightness();
    this.itemState = `${String(resolvedVars(this.type).itemState ?? this.itemState)}-on`;
    user.updateInhands();
    user.visibleMessage(`<span class='notice'>${e(user.name)} lights ${e(this.name)}.</span>`, `<span class='notice'>You light ${e(this.name)}!</span>`);
    this.force = this.onDamage;
    this.damtype = "fire";
    this.heat = Number(resolvedVars(this.type).heat ?? 1000);
    SSobj.processing.add(this);
  }
}

export class Glowstick extends Flashlight {
  override type = "/obj/item/flashlight/glowstick";
  fuel = 0;
  override initialize() {
    this.fuel = rand(1600, 2000);
    // light_color = color
    this.lightColor = String(resolvedVars(this.type).color ?? "#64C864");
    super.initialize();
    this.updateGlow();
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  process() {
    this.fuel = Math.max(this.fuel - 1, 0);
    if (!this.fuel) {
      this.on = false;
      this.updateGlow();
      return PROCESS_KILL;
    }
    return undefined;
  }
  /** update_icon(): the glow overlay in its colour while lit, spent when the fuel's gone */
  updateGlow() {
    this.itemState = "glowstick";
    if (!this.fuel) {
      this.iconState = "glowstick-empty";
      this.lightRange = 0;
    } else if (this.on) {
      this.iconState = "glowstick";
      this.itemState = "glowstick-on";
      this.lightRange = this.brightnessOn;
    } else {
      this.iconState = "glowstick";
      this.lightRange = 0;
    }
    this.updateIcon();
  }
  override updateBrightness() {
    // The glowstick draws its own glow
    this.updateGlow?.();
  }
  override buildOverlays() {
    return this.on && this.fuel ? [{ icon: this.icon, state: "glowstick-glow", color: this.lightColor }] : [];
  }
  override attackSelf(user: Mob) {
    if (!this.fuel) return user.toChat(`<span class='notice'>${e(this.name)} is spent.</span>`);
    if (this.on) return user.toChat(`<span class='notice'>${e(this.name)} is already lit.</span>`);
    this.on = true;
    this.updateGlow();
    user.updateInhands();
    user.visibleMessage(`<span class='notice'>${e(user.name)} cracks and shakes ${e(this.name)}.</span>`, `<span class='notice'>You crack and shake ${e(this.name)}, turning it on!</span>`);
    SSobj.processing.add(this);
  }
}

registerType("/obj/item/flashlight/flare", Flare);
registerType("/obj/item/flashlight/glowstick", Glowstick);
