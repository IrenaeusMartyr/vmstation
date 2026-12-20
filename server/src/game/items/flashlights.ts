// The flashlight's kin (game/objects/items/devices/flashlight.dm): the penlight and its medical holosign, the desk lamps,
// flares and torches that are pulled once and burn red and hot until they're spent, the EMP flashlight, glowsticks that
// are cracked once and glow their colour for about an hour, the disco light, the flashdark and the eyelight.
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial, subtypesOf } from "../../engine/typetree";
import { DROPDEL } from "../../engine/item";
import { SSobj } from "../../controllers/subsystems";
import { Flashlight } from "./items";
import { openFlame } from "./smoking";
import { LootSpawner, TempVisual } from "../effects/effects";
import { Living } from "../mobs/living";
import { log, LogCategory } from "../../log";
import { rand } from "../util";
import { world } from "../../engine/world";

const e = escapeHtml;

/** /obj/item/flashlight/pen: at range, puts up a medical holosign over someone lying there */
export class Penlight extends Flashlight {
  override type = "/obj/item/flashlight/pen";
  holoCooldown = 0;
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (proximity) return;
    if (this.holoCooldown > world.time) {
      user.toChat(`<span class='warning'>${e(this.name)} is not ready yet!</span>`);
      return;
    }
    const T = target.getTurf();
    if (T && T.contents.some((c) => c instanceof Living)) {
      // produce a holographic glow
      world.spawn<MedicalHolosign>("/obj/effect/temp_visual/medical_holosign", T).created(user);
      this.holoCooldown = world.time + 10000;
    }
  }
}

/** /obj/effect/temp_visual/medical_holosign */
export class MedicalHolosign extends TempVisual {
  override type = "/obj/effect/temp_visual/medical_holosign";
  override duration = 3000;
  override initialize() {
    super.initialize();
    // make some noise!
    this.loc?.playSound("sound/machines/ping.ogg", 50, false);
  }
  created(creator: Mob | null) {
    if (creator) this.visibleMessage(`<span class='danger'>${e(creator.name)} created a medical hologram!</span>`);
  }
}

/** /obj/item/flashlight/lamp: the desk lamps, on from the start, and switched from the tile next to them too */
export class DeskLamp extends Flashlight {
  override type = "/obj/item/flashlight/lamp";
  /** verb/toggle_light(): set src in oview(1) */
  contextVerbs(user: Mob) {
    return user !== this.loc && user.getTurf() !== this.getTurf() && user.adjacent(this) ? [{ name: "toggle_light", label: "Toggle light" }] : [];
  }
  runContextVerb(user: Mob, name: string) {
    if (name !== "toggle_light" || !user.adjacent(this) || user.getTurf() === this.getTurf()) return;
    if (!user.stat) this.attackSelf(user);
  }
}

/** /obj/item/flashlight/flare: pulled once, it burns until the fuel's gone */
export class Flare extends Flashlight {
  override type = "/obj/item/flashlight/flare";
  protected override readonly clicks: boolean = false;
  protected override readonly hasToggleAction: boolean = false;
  fuel = 0;
  onDamage = 7;
  produceHeat = 1500;
  override initialize() {
    super.initialize();
    this.fuel = rand(800, 1000);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  process() {
    openFlame(this, this.heat);
    this.fuel = Math.max(this.fuel - 1, 0);
    if (!this.fuel || !this.on) {
      this.turnOff();
      if (!this.fuel) this.iconState = `${initial(this.type, "iconState")}-empty`;
      SSobj.processing.delete(this);
    }
  }
  override ignitionEffect(A: Atom, user: Mob): string {
    if (this.fuel && this.on) return `<span class='notice'>${e(user.name)} lights ${e(A.name)} with ${e(this.name)} like a real badass.</span>`;
    return "";
  }
  turnOff() {
    this.on = false;
    this.force = Number(initial(this.type, "force") ?? 0);
    this.damtype = (initial<string>(this.type, "damtype") ?? "brute") as typeof this.damtype;
    this.updateBrightness(this.loc?.isType("/mob") ? (this.loc as Mob) : null);
  }
  override updateBrightness(user: Mob | null = null) {
    super.updateBrightness(user);
    const base = String(initial(this.type, "itemState") ?? "");
    this.itemState = this.on ? `${base}-on` : base;
  }
  override attackSelf(user: Mob): unknown {
    // Usual checks
    if (!this.fuel) {
      user.toChat(`<span class='warning'>${e(this.name)} is out of fuel!</span>`);
      return undefined;
    }
    if (this.on) {
      user.toChat(`<span class='notice'>${e(this.name)} is already on.</span>`);
      return undefined;
    }
    const r = super.attackSelf(user);
    // All good, turn it on
    if (r) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} lights the ${e(this.name)}.</span>`, `<span class='notice'>You light the ${e(this.name)}!</span>`);
      this.force = this.onDamage;
      this.damtype = "fire";
      SSobj.processing.add(this);
    }
    return r;
  }
  /** is_hot(): on * heat */
  override isHot() {
    return this.on ? this.heat : 0;
  }
}

/** /obj/item/flashlight/emp: four blinks of EMP, one back every ten ticks */
export class EmpFlashlight extends Flashlight {
  override type = "/obj/item/flashlight/emp";
  empMaxCharges = 4;
  empCurCharges = 4;
  chargeTick = 0;
  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  process() {
    this.chargeTick++;
    if (this.chargeTick < 10) return false;
    this.chargeTick = 0;
    this.empCurCharges = Math.min(this.empCurCharges + 1, this.empMaxCharges);
    return true;
  }
  /** attack(): only the eye and mouth checks; it never hits anyone */
  override attack(M: Mob, user: Mob) {
    if (this.on && (user.zoneSelected === "eyes" || user.zoneSelected === "mouth")) super.attack(M, user);
  }
  override afterAttack(A: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(A, user, proximity, params);
    if (!proximity) return;
    if (this.empCurCharges <= 0) {
      user.toChat(`<span class='warning'>The ${e(this.name)} needs time to recharge!</span>`);
      return;
    }
    this.empCurCharges -= 1;
    if (A.isType("/mob")) {
      log(LogCategory.Attack, `${user.userkey ?? user.name} attacked ${(A as Mob).userkey ?? A.name} with an EMP-light`);
      A.visibleMessage(`<span class='danger'>${e(user.name)} blinks the ${e(this.name)} at the ${e(A.name)}.</span>`, `<span class='userdanger'>${e(user.name)} blinks the ${e(this.name)} at you.</span>`);
    } else A.visibleMessage(`<span class='danger'>${e(user.name)} blinks the ${e(this.name)} at the ${e(A.name)}.</span>`);
    user.toChat(`The ${e(this.name)} now has ${this.empCurCharges} charge${this.empCurCharges === 1 ? "" : "s"}.</span>`);
    A.empAct(1);
  }
}

/** /obj/item/flashlight/glowstick: cracked once, it glows its colour until the fuel's gone */
export class Glowstick extends Flashlight {
  override type = "/obj/item/flashlight/glowstick";
  protected override readonly clicks: boolean = false;
  fuel = 0;
  override initialize() {
    this.fuel = rand(1600, 2000);
    // light_color = color
    this.lightColor = String(initial(this.type, "color") ?? this.color ?? "#64C864");
    super.initialize();
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  process() {
    this.fuel = Math.max(this.fuel - 1, 0);
    if (!this.fuel) {
      this.turnOff();
      SSobj.processing.delete(this);
      this.glowUpdateIcon();
    }
  }
  turnOff() {
    this.on = false;
    this.glowUpdateIcon();
  }
  /** update_icon(): the glow overlay in its colour while lit, spent when the fuel's gone. Cracking it doesn't call
   * this, so a lit glowstick shows its -on sprite without the glow until something does */
  glowUpdateIcon() {
    this.itemState = "glowstick";
    this.cutOverlays();
    if (!this.fuel) {
      this.iconState = "glowstick-empty";
      this.lightRange = 0;
    } else if (this.on) {
      this.addOverlay({ icon: this.icon, state: "glowstick-glow", color: this.color ?? undefined });
      this.itemState = "glowstick-on";
      this.lightRange = this.brightnessOn;
    } else this.iconState = "glowstick";
    this.changed();
  }
  override attackSelf(user: Mob): unknown {
    if (!this.fuel) {
      user.toChat(`<span class='notice'>${e(this.name)} is spent.</span>`);
      return undefined;
    }
    if (this.on) {
      user.toChat(`<span class='notice'>${e(this.name)} is already lit.</span>`);
      return undefined;
    }
    const r = super.attackSelf(user);
    if (r) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} cracks and shakes ${e(this.name)}.</span>`, `<span class='notice'>You crack and shake ${e(this.name)}, turning it on!</span>`);
      SSobj.processing.add(this);
    }
    return r;
  }
}

/** /obj/effect/spawner/lootdrop/glowstick: any glowstick */
export class GlowstickSpawner extends LootSpawner {
  override type = "/obj/effect/spawner/lootdrop/glowstick";
  override initialize() {
    this.loot = ["/obj/item/flashlight/glowstick", ...subtypesOf("/obj/item/flashlight/glowstick")];
    super.initialize();
  }
}

/** /obj/item/flashlight/eyelight: lives in someone's head, and is deleted when it leaves */
export class Eyelight extends Flashlight {
  override type = "/obj/item/flashlight/eyelight";
  protected override readonly clicks: boolean = false;
  protected override readonly hasToggleAction: boolean = false;
  override initialize() {
    super.initialize();
    this.itemFlags |= DROPDEL;
  }
}

registerType("/obj/item/flashlight/pen", Penlight);
registerType("/obj/effect/temp_visual/medical_holosign", MedicalHolosign);
registerType("/obj/item/flashlight/lamp", DeskLamp);
registerType("/obj/item/flashlight/flare", Flare);
registerType("/obj/item/flashlight/emp", EmpFlashlight);
registerType("/obj/item/flashlight/glowstick", Glowstick);
registerType("/obj/effect/spawner/lootdrop/glowstick", GlowstickSpawner);
registerType("/obj/item/flashlight/eyelight", Eyelight);
