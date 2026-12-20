// The flash. Ported from modules/assembly/flash.dm.
//
// A flashbulb assembly: in hand it blinds and stuns one target (or overloads a cyborg's sensors), used on itself it
// flashes everyone around, and as an assembly it flashes when pulsed. Every use builds up heat that wears off over
// time; the more often it is used in a short span, the likelier the bulb burns out. A head revolutionary's flash
// converts whoever it blinds. The hypnotic flash sends a vulnerable mind into a trance instead.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { Silicon } from "../mobs/silicon";
import { Assembly } from "./assembly";
import { applyStatus, hypnosisVulnerable } from "../status_effects";
import { log, LogCategory } from "../../log";
import { prob, rand, pTheir, pTheyre } from "../util";
import { HeadRevolutionary } from "../antag/revolution";

const CONFUSION_STACK_MAX_MULTIPLIER = 2;
const FLASH_LIGHT_POWER = 3;
const FLASH_LIGHT_RANGE = 3.8;

/** flash_lighting_fx(): a moment of bright light */
export function flashLightingFx(A: Atom, range = FLASH_LIGHT_RANGE, power = FLASH_LIGHT_POWER, color = "#ffffff", duration = 200) {
  const T = A.getTurf();
  if (!T) return;
  const glow = world.spawn<Item>("/obj/effect/dummy/lighting_obj", T);
  glow.lightRange = range;
  glow.lightPower = power;
  glow.lightColor = color;
  glow.addTimer(() => glow.qdel(), duration);
}

/** /obj/item/assembly/flash */
export class Flash extends Assembly {
  override type = "/obj/item/assembly/flash";
  flashingOverlay = "flash-f";
  /** The number of times it's been used recently */
  timesUsed = 0;
  burntOut = false;
  burnoutResistance = 0;
  /** The last world.time it was used */
  lastUsed = 0;
  cooldown = 0;
  /** The last time it was successfully triggered */
  lastTrigger = 0;
  lightColour = "#ffffff";
  override initialize() {
    super.initialize();
    this.lightPower = FLASH_LIGHT_POWER;
  }

  override suicideAct(user: Mob): SuicideDamage {
    if (this.burntOut) {
      user.visibleMessage(`<span class='suicide'>${e(user.name)} raises ${e(this.name)} up to ${pTheir(user)} eyes and activates it ... but it's burnt out!</span>`);
      return SuicideDamage.Shame;
    }
    if (user instanceof Living && user.eyeBlind) {
      user.visibleMessage(`<span class='suicide'>${e(user.name)} raises ${e(this.name)} up to ${pTheir(user)} eyes and activates it ... but ${pTheyre(user)} blind!</span>`);
      return SuicideDamage.Shame;
    }
    user.visibleMessage(`<span class='suicide'>${e(user.name)} raises ${e(this.name)} up to ${pTheir(user)} eyes and activates it! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    this.attack(user, user);
    return SuicideDamage.Fire;
  }

  /** update_icon(flash): the burnt-out bulb, and the flare while it fires */
  flashIcon(flash = false) {
    this.attachedOverlays = [];
    if (this.burntOut) this.attachedOverlays.push("flashburnt");
    if (flash) {
      this.attachedOverlays.push(this.flashingOverlay);
      this.addTimer(() => this.flashIcon(false), 500);
    }
    this.updateIcon();
    this.pair?.updateIcon();
  }
  override buildOverlays() {
    return [...super.buildOverlays(), ...this.attachedOverlays.map((state) => ({ icon: this.icon, state }))];
  }

  /** clown_check(): a clumsy user flashes themselves half the time */
  clownCheck(user: Mob) {
    if (user instanceof Carbon && user.hasTrait(Trait.Clumsy) && prob(50)) {
      this.flashCarbon(user, user, 15, false);
      return false;
    }
    return true;
  }

  /** burn_out(): made separate so an invincible flash can override it */
  burnOut() {
    if (!this.burntOut) {
      this.burntOut = true;
      this.flashIcon();
    }
    const M = this.loc;
    if (M && M.isType("/mob")) M.visibleMessage(`<span class='danger'>${e(this.name)} burns out!</span>`, `<span class='userdanger'>${e(this.name)} burns out!</span>`);
    else this.getTurf()?.visibleMessage(`<span class='danger'>${e(this.name)} burns out!</span>`);
  }

  /** flash_recharge(): a charge back for every interval seconds since the last use, then the chance to burn out */
  flashRecharge(interval = 10) {
    const msPassed = world.time - this.lastUsed;
    for (let seconds = msPassed / 1000; seconds >= interval; seconds -= interval) this.timesUsed--;
    this.lastUsed = world.time;
    this.timesUsed = Math.max(0, this.timesUsed);
    // The more often it's used in a short span, the likelier it burns out
    if (Math.max(0, Number(prob(this.timesUsed * 3)) - this.burnoutResistance)) {
      this.burnOut();
      return false;
    }
    return true;
  }

  /** AOE_flash(): bypassing the checks also prevents burnout */
  aoeFlash(bypassChecks = false, range = 3, power = 5, targeted = false, user: Mob | null = null) {
    if (!bypassChecks && !this.tryUseFlash()) return false;
    const targets = this.getFlashTargets(this.getTurf(), range, false).filter((m) => m !== user);
    for (const C of targets) if (C instanceof Carbon) this.flashCarbon(C, user, power, targeted, true);
    return true;
  }

  /** get_flash_targets(): everyone who can see it, or everyone in the container it's in */
  getFlashTargets(targetLoc: Atom | null, range = 3, overrideVisionChecks = false): Mob[] {
    targetLoc ??= this.loc;
    if (!targetLoc) return [];
    if (overrideVisionChecks || targetLoc.isTurf() || (targetLoc.isType("/mob") && targetLoc.loc?.isTurf())) {
      const T = targetLoc.getTurf();
      return T ? world.mobsInView(T, range) : [];
    }
    const out: Mob[] = [];
    const walk = (A: Atom) => {
      for (const c of A.contents) {
        if (c instanceof Living) out.push(c);
        walk(c);
      }
    };
    walk(targetLoc);
    return out;
  }

  /** try_use_flash(): the cooldown, the sound, the light, the heat */
  tryUseFlash(user: Mob | null = null): boolean {
    if (this.burntOut || world.time < this.lastTrigger + this.cooldown) return false;
    this.lastTrigger = world.time;
    this.playSound("sound/weapons/flash.ogg", 100, true);
    flashLightingFx(this, FLASH_LIGHT_RANGE, this.lightPower, this.lightColour);
    this.timesUsed++;
    this.flashRecharge();
    this.flashIcon(true);
    if (user && !this.clownCheck(user)) return false;
    return true;
  }

  /** flash_carbon(): confusion stacking up to twice the power, and a stun when targeted */
  flashCarbon(M: Living, user: Mob | null, power = 15, targeted = true, genericMessage = false) {
    if (!(M instanceof Carbon)) return;
    if (user) log(LogCategory.Attack, `${user.userkey ?? "?"}/${user.name} ${targeted ? "flashed(targeted)" : "flashed(AOE)"} ${M.userkey ?? "npc"}/${M.name} with ${this.name}`);
    else log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} was ${targeted ? "flashed(targeted)" : "flashed(AOE)"}`);
    if (genericMessage && M !== user) M.toChat(`<span class='disarm'>${e(this.name)} emits a blinding light!</span>`);
    if (targeted) {
      if (M.flashAct(1, true)) {
        if (M.confused < power) {
          const diff = power * CONFUSION_STACK_MAX_MULTIPLIER - M.confused;
          M.confused += Math.min(power, diff);
        }
        if (user) {
          this.terribleConversionProc(M, user);
          this.visibleMessage(`<span class='disarm'>${e(user.name)} blinds ${e(M.name)} with the flash!</span>`);
          user.toChat(`<span class='danger'>You blind ${e(M.name)} with the flash!</span>`);
          M.toChat(`<span class='userdanger'>${e(user.name)} blinds you with the flash!</span>`);
        } else M.toChat(`<span class='userdanger'>You are blinded by ${e(this.name)}!</span>`);
        M.paralyze(rand(80, 120) * 100);
      } else if (user) {
        this.visibleMessage(`<span class='disarm'>${e(user.name)} fails to blind ${e(M.name)} with the flash!</span>`);
        user.toChat(`<span class='warning'>You fail to blind ${e(M.name)} with the flash!</span>`);
        M.toChat(`<span class='danger'>${e(user.name)} fails to blind you with the flash!</span>`);
      } else M.toChat(`<span class='danger'>${e(this.name)} fails to blind you!</span>`);
    } else if (M.flashAct()) {
      const diff = power * CONFUSION_STACK_MAX_MULTIPLIER - M.confused;
      M.confused += Math.min(power, diff);
    }
  }

  override attack(M: Mob, user: Mob) {
    if (!this.tryUseFlash(user)) return false;
    if (M instanceof Carbon) {
      this.flashCarbon(M, user, 5, true);
      return true;
    }
    if (M instanceof Silicon) {
      log(LogCategory.Attack, `${user.userkey ?? "?"}/${user.name} flashed ${M.userkey ?? "npc"}/${M.name} with ${this.name}`);
      this.flashIcon(true);
      M.paralyze(rand(80, 120) * 100);
      const diff = 5 * CONFUSION_STACK_MAX_MULTIPLIER - M.confused;
      M.confused += Math.min(5, diff);
      M.flashAct(1, false, true);
      user.visibleMessage(`<span class='disarm'>${e(user.name)} overloads ${e(M.name)}'s sensors with the flash!</span>`, `<span class='danger'>You overload ${e(M.name)}'s sensors with the flash!</span>`);
      return true;
    }
    user.visibleMessage(`<span class='disarm'>${e(user.name)} fails to blind ${e(M.name)} with the flash!</span>`, `<span class='warning'>You fail to blind ${e(M.name)} with the flash!</span>`);
    return true;
  }

  override attackSelf(user: Mob) {
    if (this.pair) return;
    if (!this.aoeFlash(false, 3, 5, false, user)) return;
    user.toChat(`<span class='danger'>${e(this.name)} emits a blinding light!</span>`);
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (!this.tryUseFlash()) return;
    this.aoeFlash();
    this.burnOut();
  }

  /** activate(): an area flash on a signal */
  override activate(): boolean {
    if (!super.activate()) return false;
    this.aoeFlash();
    return true;
  }

  /** terrible_conversion_proc(): a head revolutionary's flash converts */
  terribleConversionProc(H: Living, user: Mob) {
    if (!(H instanceof Carbon) || H.stat === Stat.Dead) return;
    const converter = user.mind?.hasAntagDatum(HeadRevolutionary);
    if (!converter) return;
    if (!H.client) return void user.toChat("<span class='warning'>This mind is so vacant that it is not susceptible to influence!</span>");
    if (H.stat !== Stat.Conscious) return void user.toChat("<span class='warning'>They must be conscious before you can convert them!</span>");
    // Head revolutionaries' flashes are less likely to burn out when used to convert
    if (H.mind && converter.addRevolutionary(H.mind)) this.timesUsed--;
    else user.toChat("<span class='warning'>This mind seems resistant to the flash!</span>");
  }
}

/** /obj/item/assembly/flash/cyborg: a flash of light from the borg, and no taking it apart */
export class CyborgFlash extends Flash {
  override type = "/obj/item/assembly/flash/cyborg";
  override attack(M: Mob, user: Mob) {
    const r = super.attack(M, user);
    world.spawn("/obj/effect/temp_visual/borgflash", this.getTurf());
    return r;
  }
  override attackSelf(user: Mob) {
    super.attackSelf(user);
    world.spawn("/obj/effect/temp_visual/borgflash", this.getTurf());
  }
  override attackBy() {
    return true;
  }
}

/** /obj/item/assembly/flash/armimplant: the photon projector, which overheats rather than burning out */
export class ArmImplantFlash extends Flash {
  override type = "/obj/item/assembly/flash/armimplant";
  flashcd = 2000;
  overheat = false;
  /** The arm implant it lives in */
  implant: (Item & { owner?: Mob | null; retract?(): void }) | null = null;
  override burnOut() {
    if (this.implant?.owner) {
      this.implant.owner.toChat("<span class='warning'>Your photon projector implant overheats and deactivates!</span>");
      this.implant.retract?.();
    }
    this.overheat = true;
    this.addTimer(() => (this.overheat = false), this.flashcd * 2);
  }
  override tryUseFlash(_user: Mob | null = null): boolean {
    if (this.overheat) {
      this.implant?.owner?.toChat("<span class='warning'>Your photon projector is running too hot to be used again so quickly!</span>");
      return false;
    }
    this.overheat = true;
    this.addTimer(() => (this.overheat = false), this.flashcd);
    this.playSound("sound/weapons/flash.ogg", 100, true);
    this.flashIcon(true);
    return true;
  }
}

/** /obj/item/assembly/flash/hypnotic: subliminal flashes that send a vulnerable mind into a trance */
export class HypnoticFlash extends Flash {
  override type = "/obj/item/assembly/flash/hypnotic";
  override flashingOverlay = "flash-hypno";
  override lightColour = "#ffc0cb";
  override cooldown = 2000;
  override burnOut() {}
  override flashCarbon(M: Living, user: Mob | null, _power = 15, targeted = true, genericMessage = false) {
    if (!(M instanceof Carbon)) return;
    if (user) log(LogCategory.Attack, `${user.userkey ?? "?"}/${user.name} ${targeted ? "hypno-flashed(targeted)" : "hypno-flashed(AOE)"} ${M.userkey ?? "npc"}/${M.name}`);
    else log(LogCategory.Attack, `${M.userkey ?? "npc"}/${M.name} was ${targeted ? "hypno-flashed(targeted)" : "hypno-flashed(AOE)"}`);
    if (genericMessage && M !== user) M.toChat(`<span class='disarm'>${e(this.name)} emits a soothing light...</span>`);
    if (targeted) {
      if (M.flashAct(1, true)) {
        const hypnosis = hypnosisVulnerable(M);
        if (user) user.visibleMessage(`<span class='disarm'>${e(user.name)} blinds ${e(M.name)} with the flash!</span>`, `<span class='danger'>You hypno-flash ${e(M.name)}!</span>`);
        if (!hypnosis) {
          M.toChat("<span class='notice'>The light makes you feel oddly relaxed...</span>");
          M.confused += Math.min(M.confused + 10, 20);
          M.dizziness += Math.min(M.dizziness + 10, 20);
          M.drowsyness += Math.min(M.drowsyness + 10, 20);
          applyStatus(M, "pacify", 100);
        } else applyStatus(M, "trance", 200, true);
      } else if (user) user.visibleMessage(`<span class='disarm'>${e(user.name)} fails to blind ${e(M.name)} with the flash!</span>`, `<span class='warning'>You fail to hypno-flash ${e(M.name)}!</span>`);
      else M.toChat(`<span class='danger'>${e(this.name)} fails to blind you!</span>`);
    } else if (M.flashAct()) {
      M.toChat("<span class='notice'>Such a pretty light...</span>");
      M.confused += Math.min(M.confused + 4, 20);
      M.dizziness += Math.min(M.dizziness + 4, 20);
      M.drowsyness += Math.min(M.drowsyness + 4, 20);
      applyStatus(M, "pacify", 40);
    }
  }
}

registerType("/obj/item/assembly/flash", Flash);
registerType("/obj/item/assembly/flash/cyborg", CyborgFlash);
registerType("/obj/item/assembly/flash/armimplant", ArmImplantFlash);
registerType("/obj/item/assembly/flash/hypnotic", HypnoticFlash);
