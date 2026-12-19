// Dueling pistols (guns/energy/dueling.dm): a paired set in the captain's case. Both duelists hold one, walk five
// clear steps apart, confirm with a pull of the trigger and wait out the countdown; then each gets one shot, at
// their opponent only. Each picks wide, cone or pinpoint, paper-rock-scissors: the beam is stopped by the chaff
// of the setting that beats it, and otherwise takes the head off
import { BulletAct, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Datum } from "../../engine/datum";
import { EnergyCasing, EnergyGun, Projectile } from "./weapons";
import { Living } from "../mobs/living";
import { Carbon, isBlockedTurf } from "../mobs/human";
import { getBodypart } from "../mobs/bodyparts";
import { TempVisual } from "../effects/effects";
import { SSobj } from "../../controllers/subsystems";
import { getLine } from "../util";
import type { Turf } from "../../engine/turf";
import { Lockbox } from "../items/secure_storage";
import { escapeHtml } from "../../engine/atom";

const enum DuelState {
  Idle = 1,
  Preparation = 2,
  Ready = 3,
  Countdown = 4,
  Firing = 5,
}

/** paper rock scissors */
const enum DuelSetting {
  A = "wide",
  B = "cone",
  C = "pinpoint",
}

const SETTING_COLORS: Record<DuelSetting, string> = { [DuelSetting.A]: "red", [DuelSetting.B]: "green", [DuelSetting.C]: "blue" };
/** What each setting is stopped by */
const COUNTER_SETTING: Record<DuelSetting, DuelSetting> = { [DuelSetting.A]: DuelSetting.B, [DuelSetting.B]: DuelSetting.C, [DuelSetting.C]: DuelSetting.A };

/** get_dist() */
const distBetween = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** /datum/duel */
class Duel extends Datum {
  gunA: DuelingPistol | null = null;
  gunB: DuelingPistol | null = null;
  state = DuelState.Idle;
  requiredDistance = 5;
  readonly confirmations = new Set<DuelingPistol>();
  readonly fired = new Set<DuelingPistol>();
  countdownLength = 10;
  countdownStep = 0;

  /** try_begin(): check if both guns are held and if so begin */
  tryBegin() {
    const A = this.getDuelist(this.gunA);
    const B = this.getDuelist(this.gunB);
    if (!A || !B) {
      this.messageDuelists("<span class='warning'>To begin the duel, both participants need to be holding paired dueling pistols.</span>");
      return;
    }
    this.begin();
  }
  begin() {
    this.state = DuelState.Preparation;
    this.confirmations.clear();
    this.fired.clear();
    this.countdownStep = this.countdownLength;
    this.messageDuelists(`<span class='notice'>Set your gun setting and move ${this.requiredDistance} steps away from your opponent.</span>`);
    SSobj.processing.add(this);
  }
  /** get_duelist() */
  getDuelist(gun: DuelingPistol | null): Living | null {
    const G = gun?.loc;
    if (!(G instanceof Living) || !G.isHolding(gun!)) return null;
    return G;
  }
  messageDuelists(message: string) {
    this.getDuelist(this.gunA)?.toChat(message);
    this.getDuelist(this.gunB)?.toChat(message);
  }
  otherGun(G: DuelingPistol) {
    return G === this.gunA ? this.gunB : this.gunA;
  }
  end() {
    this.messageDuelists("<span class='notice'>Duel finished. Re-engaging safety.</span>");
    SSobj.processing.delete(this);
    this.state = DuelState.Idle;
  }
  process() {
    switch (this.state) {
      case DuelState.Preparation:
        if (this.checkPositioning()) this.confirmPositioning();
        else if (!this.getDuelist(this.gunA) && !this.getDuelist(this.gunB)) this.end();
        break;
      case DuelState.Ready:
        if (!this.checkPositioning()) this.backToPrep();
        else if (this.confirmations.size === 2) this.confirmReady();
        break;
      case DuelState.Countdown:
        if (!this.checkPositioning()) this.backToPrep();
        else this.countdown();
        break;
      case DuelState.Firing:
        if (this.checkFired()) this.end();
        break;
    }
  }
  backToPrep() {
    this.messageDuelists(`<span class='notice'>Positions invalid. Please move to valid positions ${this.requiredDistance} steps aways from each other to continue.</span>`);
    this.state = DuelState.Preparation;
    this.confirmations.clear();
    this.countdownStep = this.countdownLength;
  }
  confirmPositioning() {
    this.messageDuelists("<span class='notice'>Position confirmed. Confirm readiness by pulling the trigger once.</span>");
    this.state = DuelState.Ready;
  }
  confirmReady() {
    this.messageDuelists("<span class='notice'>Readiness confirmed. Starting countdown. Commence firing at zero mark.</span>");
    this.state = DuelState.Countdown;
  }
  /** countdown_step() */
  countdown() {
    this.countdownStep--;
    if (this.countdownStep === 0) {
      this.state = DuelState.Firing;
      this.messageDuelists("<span class='userdanger'>Fire!</span>");
    } else this.messageDuelists(`<span class='userdanger'>${this.countdownStep}!</span>`);
  }
  checkFired() {
    if (this.fired.size === 2) return true;
    // Let's say if gun was dropped/stowed the user is finished
    if (!this.getDuelist(this.gunA)) return true;
    if (!this.getDuelist(this.gunB)) return true;
    return false;
  }
  checkPositioning() {
    const A = this.getDuelist(this.gunA);
    const B = this.getDuelist(this.gunB);
    if (!A || !B) return false;
    if (!A.loc?.isTurf() || !B.loc?.isTurf()) return false;
    if (distBetween(A, B) !== this.requiredDistance) return false;
    for (const T of getLine(A.loc as Turf, B.loc as Turf)) if (isBlockedTurf(T, true)) return false;
    return true;
  }
}

/** /obj/item/gun/energy/dueling */
export class DuelingPistol extends EnergyGun {
  override type = "/obj/item/gun/energy/dueling";
  unlocked = false;
  setting = DuelSetting.A;
  duel: Duel | null = null;
  settingIconstate() {
    switch (this.setting) {
      case DuelSetting.A:
        return "duel_red";
      case DuelSetting.B:
        return "duel_green";
      case DuelSetting.C:
        return "duel_blue";
    }
    return "duel_red";
  }
  override attackSelf(user: Mob) {
    super.attackSelf(user);
    if (this.duel!.state === DuelState.Idle) this.duel!.tryBegin();
    else this.toggleSetting(user);
  }
  toggleSetting(user: Mob) {
    this.setting = COUNTER_SETTING[this.setting];
    user.toChat(`<span class='notice'>You switch ${escapeHtml(this.name)} setting to ${this.setting} mode.</span>`);
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), { icon: this.icon, state: this.settingIconstate(), layer: 0.6 }];
  }
  override destroy() {
    super.destroy();
    if (this.duel!.gunA === this) this.duel!.gunA = null;
    if (this.duel!.gunB === this) this.duel!.gunB = null;
    this.duel = null;
  }
  override canTriggerGun(user: Mob) {
    const ok = super.canTriggerGun(user);
    switch (this.duel!.state) {
      case DuelState.Firing:
        return ok && !this.duel!.fired.has(this);
      case DuelState.Ready:
        return ok;
      default:
        user.toChat(`<span class='warning'>${escapeHtml(this.name)} is locked. Wait for FIRE signal before shooting.</span>`);
        return false;
    }
  }
  isDuelist(L: Atom) {
    if (!(L instanceof Living)) return false;
    const other = this.duel!.otherGun(this);
    if (!other || !L.isHolding(other)) return false;
    return true;
  }
  override processFire(target: Atom, user: Mob, message = true, params: Record<string, unknown> | null = null, zoneOverride: string | null = "", bonusSpread = 0) {
    if (this.duel!.state === DuelState.Ready) {
      this.duel!.confirmations.add(this);
      user.toChat("<span class='notice'>You confirm your readiness.</span>");
      return;
    } else if (!this.isDuelist(target)) {
      // I kinda want to leave this out just to see someone shoot a bystander or missing.
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} safety system prevents shooting anyone but your designated opponent.</span>`);
      return;
    }
    this.duel!.fired.add(this);
    return super.processFire(target, user, message, params, zoneOverride, bonusSpread);
  }
  override beforeFiring() {
    (this.chambered as DuelCasing).setting = this.setting;
  }
}

/** /obj/effect/temp_visual/dueling_chaff */
export class DuelingChaff extends TempVisual {
  override type = "/obj/effect/temp_visual/dueling_chaff";
  setting: DuelSetting | null = null;
  override updateIconState() {
    super.updateIconState();
    if (this.setting) this.color = SETTING_COLORS[this.setting];
  }
}

/** /obj/item/ammo_casing/energy/duel */
export class DuelCasing extends EnergyCasing {
  override type = "/obj/item/ammo_casing/energy/duel";
  setting: DuelSetting | null = null;
  override readyProj(target: Atom, user: Mob, quiet: boolean, zoneOverride = "", firedFrom: Atom | null = null) {
    super.readyProj(target, user, quiet, zoneOverride, firedFrom);
    const D = this.BB as DuelBeam;
    D.setting = this.setting;
    D.updateIcon();
  }
  override fireCasing(target: Atom, user: Mob, params: Record<string, unknown> | null, distro: number, quiet: boolean, zoneOverride: string, spread: number, firedFrom: Atom | null) {
    const r = super.fireCasing(target, user, params, distro, quiet, zoneOverride, spread, firedFrom);
    const C = world.spawn<DuelingChaff>("/obj/effect/temp_visual/dueling_chaff", user.getTurf());
    C.setting = this.setting;
    C.updateIcon();
    return r;
  }
}

/** /obj/item/projectile/energy/duel */
export class DuelBeam extends Projectile {
  override type = "/obj/item/projectile/energy/duel";
  setting: DuelSetting | null = null;
  override updateIconState() {
    super.updateIconState();
    if (this.setting) this.color = SETTING_COLORS[this.setting];
  }
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    const T = target.getTurf();
    const C = T?.contents.find((x): x is DuelingChaff => x instanceof DuelingChaff);
    if (C && this.setting && C.setting === COUNTER_SETTING[this.setting]) return BulletAct.Block;
    if (!(target instanceof Living)) return BulletAct.Block;
    const B = target instanceof Carbon ? getBodypart(target, "head") : null;
    // a target without a head runtimes here, after the hit
    if (!B) return r;
    B.dismember();
    B.qdel();
    return r;
  }
}

/** /obj/item/storage/lockbox/dueling: let's solve this like gentlespacemen */
export class DuelingCase extends Lockbox {
  override type = "/obj/item/storage/lockbox/dueling";
  override updateIconState() {
    if (this.locked) this.iconState = "medalbox+l";
    else {
      this.iconState = "medalbox";
      if (this.open) this.iconState += "open";
      if (this.broken) this.iconState += "+b";
    }
  }
  populateContents() {
    const [gunA, gunB] = this.contents.filter((I): I is DuelingPistol => I instanceof DuelingPistol);
    const D = new Duel();
    gunA.duel = D;
    gunB.duel = D;
    D.gunA = gunA;
    D.gunB = gunB;
  }
}

registerType("/obj/item/gun/energy/dueling", DuelingPistol);
registerType("/obj/effect/temp_visual/dueling_chaff", DuelingChaff);
registerType("/obj/item/ammo_casing/energy/duel", DuelCasing);
registerType("/obj/item/projectile/energy/duel", DuelBeam);
registerType("/obj/item/storage/lockbox/dueling", DuelingCase);
