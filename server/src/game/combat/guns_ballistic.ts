// The ballistic guns with procs of their own (guns/ballistic/automatic.dm, pistol.dm, shotgun.dm, toy.dm,
// laser_gatling.dm and the grenade launchers of launchers.dm): burst or semi-auto by the firemode button, the M-90's
// underbarrel grenades, the L6's dust cover, the pump and dual-tube shotguns, the improvised shotgun's sling, the
// hook shotgun, the shotpistol that falls apart, foam toys and the minigun on its backpack
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Mob } from "../../engine/mob";
import { Item, SLOT_BACK } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, resolvedVars, pathOf } from "../../engine/typetree";
import { world } from "../../engine/world";
import { ItemAction } from "../action";
import { AmmoBox, AmmoCasing, BallisticGun, Gun, Suppressor } from "./weapons";
import { Revolver } from "./revolvers";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { SSobj } from "../../controllers/subsystems";
import { prob, rand } from "../util";
import type { CableCoil } from "../power/power";

const e = escapeHtml;

/** /datum/action/item_action/toggle_firemode */
class ToggleFiremodeAction extends ItemAction {
  override name = "Toggle Firemode";
}

/** /obj/item/gun/ballistic/automatic */
export class AutomaticGun extends BallisticGun {
  override type = "/obj/item/gun/ballistic/automatic";
  select = 1;
  override initialize() {
    super.initialize();
    const types = (resolvedVars(this.type).actionsTypes as unknown[] | undefined) ?? [];
    if (types.some((t) => pathOf(t) === "/datum/action/item_action/toggle_firemode")) this.itemActions.push(new ToggleFiremodeAction(this));
  }
  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    if (!this.select) out.push({ icon: this.icon, state: `${initial(this.type, "iconState")}_semi`, layer: 0.6 });
    if (this.select === 1) out.push({ icon: this.icon, state: `${initial(this.type, "iconState")}_burst`, layer: 0.6 });
    return out;
  }
  override uiActionClick(user: Mob, action: ItemAction) {
    if (action instanceof ToggleFiremodeAction) this.burstSelect(user);
    else super.uiActionClick(user, action);
  }
  /** burst_select() */
  burstSelect(user: Mob) {
    this.select = this.select ? 0 : 1;
    if (!this.select) {
      this.burstSize = 1;
      this.fireDelay = 0;
      user.toChat("<span class='notice'>You switch to semi-automatic.</span>");
    } else {
      this.burstSize = Number(initial(this.type, "burstSize"));
      this.fireDelay = Number(initial(this.type, "fireDelay"));
      user.toChat(`<span class='notice'>You switch to ${this.burstSize}-rnd burst.</span>`);
    }
    user.playSound("sound/weapons/empty.ogg", 100, true);
    this.updateIcon();
    for (const A of this.itemActions) A.updateButtonIcon();
  }
}

/** /obj/item/gun/ballistic/automatic/c20r */
export class C20r extends AutomaticGun {
  override type = "/obj/item/gun/ballistic/automatic/c20r";
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
}

/** /obj/item/gun/ballistic/automatic/m90: burst, semi, or the underbarrel grenade launcher */
export class M90 extends AutomaticGun {
  override type = "/obj/item/gun/ballistic/automatic/m90";
  underbarrel: GrenadeLauncher | null = null;
  /** update_icon() never cuts its overlays, so every mode it's been in stays drawn */
  private readonly modeOverlays = new Set<string>();
  override initialize() {
    super.initialize();
    this.underbarrel = world.spawn<GrenadeLauncher>("/obj/item/gun/ballistic/revolver/grenadelauncher", this);
    this.updateIcon();
  }
  override afterAttack(target: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>) {
    if (this.select === 2) this.underbarrel!.afterAttack(target, user, flag, params);
    else super.afterAttack(target, user, flag, params);
  }
  override attackBy(A: Item, user: Mob, params?: Record<string, unknown>) {
    if (A instanceof AmmoCasing) {
      const ub = this.underbarrel!;
      if (A.isType(ub.magazine!.ammoType)) {
        ub.attackSelf(user);
        return ub.attackBy(A, user, params);
      }
      return false;
    }
    return super.attackBy(A, user, params);
  }
  override updateIcon() {
    const base = initial(this.type, "iconState");
    switch (this.select) {
      case 0:
        this.modeOverlays.add(`${base}_semi`);
        break;
      case 1:
        this.modeOverlays.add(`${base}_burst`);
        break;
      case 2:
        this.modeOverlays.add(`${base}_gren`);
        break;
    }
    this.changed();
  }
  override buildOverlays(): Overlay[] {
    return [...this.modeOverlays].map((state, i) => ({ icon: this.icon, state, layer: 0.6 + i * 0.01 }));
  }
  override burstSelect(user: Mob) {
    switch (this.select) {
      case 0:
        this.select = 1;
        this.burstSize = Number(initial(this.type, "burstSize"));
        this.fireDelay = Number(initial(this.type, "fireDelay"));
        user.toChat(`<span class='notice'>You switch to ${this.burstSize}-rnd burst.</span>`);
        break;
      case 1:
        this.select = 2;
        user.toChat("<span class='notice'>You switch to grenades.</span>");
        break;
      case 2:
        this.select = 0;
        this.burstSize = 1;
        this.fireDelay = 0;
        user.toChat("<span class='notice'>You switch to semi-auto.</span>");
        break;
    }
    user.playSound("sound/weapons/empty.ogg", 100, true);
    this.updateIcon();
  }
}

/** /obj/item/gun/ballistic/automatic/m90/unrestricted: its own launcher made after the restricted one */
export class UnrestrictedM90 extends M90 {
  override type = "/obj/item/gun/ballistic/automatic/m90/unrestricted";
  override initialize() {
    super.initialize();
    this.underbarrel = world.spawn<GrenadeLauncher>("/obj/item/gun/ballistic/revolver/grenadelauncher/unrestricted", this);
    this.updateIcon();
  }
}

/** /obj/item/gun/ballistic/automatic/l6_saw: the dust cover has to be open to swap the box and shut to fire */
export class L6Saw extends AutomaticGun {
  override type = "/obj/item/gun/ballistic/automatic/l6_saw";
  coverOpen = false;
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<b>alt + click</b> to ${this.coverOpen ? "close" : "open"} the dust cover.`);
    if (this.coverOpen && this.magazine) out.push("<span class='notice'>It seems like you could use an <b>empty hand</b> to remove the magazine.</span>");
    return out;
  }
  override altClick(user: Mob) {
    this.coverOpen = !this.coverOpen;
    user.toChat(`<span class='notice'>You ${this.coverOpen ? "open" : "close"} ${e(this.name)}'s cover.</span>`);
    user.playSound("sound/weapons/sawopen.ogg", 60, true);
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), { icon: this.icon, state: `l6_door_${this.coverOpen ? "open" : "closed"}`, layer: 0.7 }];
  }
  override afterAttack(target: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>) {
    if (this.coverOpen) {
      user.toChat(`<span class='warning'>${e(this.name)}'s cover is open! Close it before firing!</span>`);
      return;
    }
    super.afterAttack(target, user, flag, params);
    this.updateIcon();
  }
  /** attack_hand(), ignoring the parent's return */
  override attackHand(user: Mob) {
    if (this.loc !== user) {
      super.attackHand(user);
      return true;
    }
    if (!this.coverOpen) {
      user.toChat(`<span class='warning'>${e(this.name)}'s cover is closed! Open it before trying to remove the magazine!</span>`);
      return true;
    }
    super.attackHand(user);
    return true;
  }
  override attackBy(A: Item, user: Mob, params?: Record<string, unknown>) {
    if (!this.coverOpen && A.isType(this.magType)) {
      user.toChat(`<span class='warning'>${e(this.name)}'s dust cover prevents a magazine from being fit.</span>`);
      return false;
    }
    return super.attackBy(A, user, params);
  }
}

/** /obj/item/gun/ballistic/automatic/pistol/suppressed: comes with one screwed on */
export class SuppressedPistol extends AutomaticGun {
  override type = "/obj/item/gun/ballistic/automatic/pistol/suppressed";
  override initialize() {
    super.initialize();
    const S = world.spawn<Suppressor>("/obj/item/suppressor", this);
    this.installSuppressor(S);
  }
}

/** /obj/item/gun/ballistic/automatic/pistol/stickman: the flat gun, gone half the time you reach for it */
export class FlatGun extends AutomaticGun {
  override type = "/obj/item/gun/ballistic/automatic/pistol/stickman";
  override pickup(user: Mob) {
    user.toChat(`<span class='notice'>As you try to pick up ${e(this.name)}, it slips out of your grip..</span>`);
    if (prob(50)) {
      user.toChat("<span class='notice'>..and vanishes from your vision! Where the hell did it go?</span>");
      this.qdel();
      user.updateInhands();
    } else {
      user.toChat("<span class='notice'>..and falls into view. Whew, that was a close one.</span>");
      user.dropItemToGround(this);
    }
  }
}

/** /obj/item/gun/ballistic/automatic/toy */
export class ToyAutomatic extends AutomaticGun {
  override type = "/obj/item/gun/ballistic/automatic/toy";
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), { icon: this.icon, state: `${this.iconState}_toy`, layer: 0.7 }];
  }
}
/** /obj/item/gun/ballistic/automatic/toy/pistol/riot: the riot magazine made before anything else */
export class RiotToyPistol extends ToyAutomatic {
  override type = "/obj/item/gun/ballistic/automatic/toy/pistol/riot";
  override initialize() {
    this.magazine = world.spawn<AmmoBox>("/obj/item/ammo_box/magazine/toy/pistol/riot", this);
    super.initialize();
  }
}

// ---- shotguns ----
/** /obj/item/gun/ballistic/shotgun */
export class Shotgun extends BallisticGun {
  override type = "/obj/item/gun/ballistic/shotgun";
  override blowUp(user: Mob) {
    if (this.chambered && this.chambered.BB) {
      this.processFire(user, user, false);
      return true;
    }
    return false;
  }
}
/** /obj/item/gun/ballistic/shotgun/automatic: pumps itself after every shot */
export class AutomaticShotgun extends Shotgun {
  override type = "/obj/item/gun/ballistic/shotgun/automatic";
  override shootLiveShot(user: Mob, pointblank = false, pbtarget: Atom | null = null, message = true) {
    super.shootLiveShot(user, pointblank, pbtarget, message);
    this.rack();
  }
}
/** /obj/item/gun/ballistic/shotgun/automatic/dual_tube: two tubes, one fed at a time */
export class DualTubeShotgun extends AutomaticShotgun {
  override type = "/obj/item/gun/ballistic/shotgun/automatic/dual_tube";
  toggled = false;
  alternateMagazine: AmmoBox | null = null;
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push("<span class='notice'>Alt-click to pump it.</span>");
    return out;
  }
  override initialize() {
    super.initialize();
    if (!this.alternateMagazine) this.alternateMagazine = world.spawn<AmmoBox>(this.magType, this);
  }
  override attackSelf(user: Mob) {
    if (!this.chambered && this.magazine!.contents.length) this.rack();
    else this.toggleTube(user);
  }
  /** toggle_tube() */
  toggleTube(user: Mob) {
    const currentMag = this.magazine;
    this.magazine = this.alternateMagazine;
    this.alternateMagazine = currentMag;
    this.toggled = !this.toggled;
    user.toChat(this.toggled ? "You switch to tube B." : "You switch to tube A.");
  }
  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, user.isType("/mob/living/carbon/monkey"))) return;
    this.rack();
  }
}

/** /obj/item/gun/ballistic/shotgun/doublebarrel/improvised: ten lengths of cable make a sling */
export class ImprovisedShotgun extends Shotgun {
  override type = "/obj/item/gun/ballistic/shotgun/doublebarrel/improvised";
  slung = false;
  override attackBy(A: Item, user: Mob, params?: Record<string, unknown>) {
    const after = () => {
      if (A.isType("/obj/item/stack/cable_coil") && !this.sawnOff) {
        const C = A as CableCoil;
        if (C.use(10)) {
          this.slotFlags = SLOT_BACK;
          user.toChat("<span class='notice'>You tie the lengths of cable to the shotgun, making a sling.</span>");
          this.slung = true;
          this.updateIcon();
        } else user.toChat("<span class='warning'>You need at least ten lengths of cable if you want to make a sling!</span>");
      }
      return false;
    };
    const r = super.attackBy(A, user, params);
    return r instanceof Promise ? r.then(after) : after();
  }
  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    if (this.slung) out.push({ icon: this.icon, state: "improvised_sling", layer: 0.7 });
    return out;
  }
  override sawoff(user: Mob, saw: Item) {
    const r = super.sawoff(user, saw);
    return (
      r?.then((done) => {
        // sawing off the gun removes the sling
        if (done && this.slung) {
          world.spawn("/obj/item/stack/cable_coil", this.getTurf(), { amount: 10 });
          this.slung = false;
          this.updateIcon();
        }
        return done;
      }) ?? null
    );
  }
}

/** /obj/item/gun/ballistic/shotgun/doublebarrel/hook: a bounty hunter's shotgun with a hook in it */
export class HookShotgun extends Shotgun {
  override type = "/obj/item/gun/ballistic/shotgun/doublebarrel/hook";
  hook: Gun | null = null;
  toggled = false;
  override initialize() {
    super.initialize();
    this.hook = world.spawn<Gun>("/obj/item/gun/magic/hook/bounty", this);
  }
  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, user.isType("/mob/living/carbon/monkey"))) return;
    if (this.toggled) {
      user.toChat("<span class='notice'>You switch to the shotgun.</span>");
      this.fireSound = String(initial(this.type, "fireSound"));
    } else {
      user.toChat("<span class='notice'>You switch to the hook.</span>");
      this.fireSound = "sound/weapons/batonextend.ogg";
    }
    this.toggled = !this.toggled;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(this.toggled ? "<span class='notice'>Alt-click to switch to the shotgun.</span>" : "<span class='notice'>Alt-click to switch to the hook.</span>");
    return out;
  }
  override afterAttack(target: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>) {
    if (this.toggled) this.hook!.afterAttack(target, user, flag, params);
    else super.afterAttack(target, user, flag, params);
  }
}

/** /obj/item/gun/ballistic/doublebarrel/improvisedshotpistol: one shot and it falls apart in your burnt hand */
export class ImprovisedShotpistol extends BallisticGun {
  override type = "/obj/item/gun/ballistic/doublebarrel/improvisedshotpistol";
  override shootLiveShot(user: Mob, pointblank = false, pbtarget: Atom | null = null, message = true) {
    super.shootLiveShot(user, pointblank, pbtarget, message);
    user.toChat(`<span class='italics'>The ${e(this.name)} falls apart!</span>`);
    world.spawn("/obj/item/assembly/igniter", this.loc);
    world.spawn("/obj/item/grenade/chem_grenade", this.loc);
    // Make it break on firing.
    this.qdel();
    // also burn the player's hand and tell them so.
    if (user instanceof Living) user.applyDamage(rand(0, 6), "burn");
  }
}

/** /obj/item/gun/ballistic/shotgun/toy: spent darts don't stay in it */
export class ToyShotgun extends Shotgun {
  override type = "/obj/item/gun/ballistic/shotgun/toy";
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), { icon: this.icon, state: `${this.iconState}_toy`, layer: 0.7 }];
  }
  override processChamber(emptyChamber = false, fromFiring = true, chamberNextRound = true) {
    super.processChamber(emptyChamber, fromFiring, chamberNextRound);
    if (this.chambered && !this.chambered.BB) this.chambered.qdel();
  }
}

// ---- grenade launchers (launchers.dm) ----
/** /obj/item/gun/ballistic/revolver/grenadelauncher: only used for underbarrel grenade launchers, but admins can
 *  still spawn it if they feel like being assholes */
export class GrenadeLauncher extends Revolver {
  override type = "/obj/item/gun/ballistic/revolver/grenadelauncher";
  override attackBy(A: Item, user: Mob, params?: Record<string, unknown>) {
    const after = () => {
      if (A instanceof AmmoBox || A instanceof AmmoCasing) this.chamberRound();
      return false;
    };
    const r = super.attackBy(A, user, params);
    return r instanceof Promise ? r.then(after) : after();
  }
}
/** /obj/item/gun/ballistic/revolver/grenadelauncher/cyborg */
export class CyborgGrenadeLauncher extends GrenadeLauncher {
  override type = "/obj/item/gun/ballistic/revolver/grenadelauncher/cyborg";
  override attackSelf() {}
}

// ---- the minigun (laser_gatling.dm) ----
/** /obj/item/minigunpack: the ammo and the gun are stored in a back slot item */
export class MinigunPack extends Item {
  override type = "/obj/item/minigunpack";
  gun: Minigun | null = null;
  /** whether the gun is attached, 0 is attached, 1 is the gun is wielded */
  armed = 0;
  overheat = 0;
  overheatMax = 40;
  heatDiffusion = 1;
  override initialize() {
    super.initialize();
    this.gun = world.spawn<Minigun>("/obj/item/gun/ballistic/minigun", this);
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  process() {
    this.overheat = Math.max(0, this.overheat - this.heatDiffusion);
  }
  /** attack_hand(), ignoring the parent's return */
  override attackHand(user: Mob) {
    if (this.loc === user) {
      if (!this.armed) {
        if (user instanceof Carbon && user.getSlot("back") === this) {
          this.armed = 1;
          if (!user.putInHands(this.gun!)) {
            this.armed = 0;
            user.toChat("<span class='warning'>You need a free hand to hold the gun!</span>");
            return true;
          }
          this.updateIcon();
          user.updateInhands();
        }
      } else user.toChat("<span class='warning'>You are already holding the gun!</span>");
      return true;
    }
    return super.attackHand(user);
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    // Don't need armed check, because if you have the gun assume its armed.
    if (W === this.gun) {
      user.dropItemToGround(this.gun);
      return false;
    }
    return super.attackBy(W, user, params);
  }
  override dropped(user: Mob) {
    if (this.armed) user.dropItemToGround(this.gun!);
  }
  /** MouseDrop(): into a hand only with the gun put away */
  override allowMouseDropToHand(user: Mob) {
    return !this.armed && super.allowMouseDropToHand(user);
  }
  override updateIconState() {
    this.iconState = this.armed ? "notholstered" : "holstered";
  }
  /** attach_gun() */
  attachGun(user: Mob | null) {
    if (!this.gun) this.gun = world.spawn<Minigun>("/obj/item/gun/ballistic/minigun", this);
    this.gun.forceMove(this);
    this.armed = 0;
    if (user) user.toChat(`<span class='notice'>You attach the ${e(this.gun.name)} to the ${e(this.name)}.</span>`);
    else this.visibleMessage(`<span class='warning'>The ${e(this.gun.name)} snaps back onto the ${e(this.name)}!</span>`);
    this.updateIcon();
    user!.updateInhands();
  }
}

/** /obj/item/gun/ballistic/minigun: no pack, no gun */
export class Minigun extends BallisticGun {
  override type = "/obj/item/gun/ballistic/minigun";
  ammoPack: MinigunPack | null = null;
  override initialize() {
    // We should spawn inside an ammo pack so let's use that one.
    if (this.loc instanceof MinigunPack) this.ammoPack = this.loc;
    else {
      this.qdel();
      return;
    }
    super.initialize();
  }
  override attackSelf() {}
  override processFire(target: Atom, user: Mob, message = true, params: Record<string, unknown> | null = null, zoneOverride: string | null = "", bonusSpread = 0) {
    const pack = this.ammoPack;
    if (pack) {
      if (pack.overheat < pack.overheatMax) {
        pack.overheat += this.burstSize;
        super.processFire(target, user, message, params, zoneOverride, bonusSpread);
      } else user.toChat("<span class='warning'>The gun's heat sensor locked the trigger to prevent lens damage!</span>");
    }
  }
  override afterAttack(target: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>) {
    if (!this.ammoPack || this.ammoPack.loc !== user) user.toChat("<span class='warning'>You need the backpack power source to fire the gun!</span>");
    super.afterAttack(target, user, flag, params);
  }
  override dropped(user: Mob) {
    this.ammoPack!.attachGun(user);
  }
}

registerType("/obj/item/gun/ballistic/automatic", AutomaticGun);
registerType("/obj/item/gun/ballistic/automatic/c20r", C20r);
registerType("/obj/item/gun/ballistic/automatic/m90", M90);
registerType("/obj/item/gun/ballistic/automatic/m90/unrestricted", UnrestrictedM90);
registerType("/obj/item/gun/ballistic/automatic/l6_saw", L6Saw);
registerType("/obj/item/gun/ballistic/automatic/pistol/suppressed", SuppressedPistol);
registerType("/obj/item/gun/ballistic/automatic/pistol/stickman", FlatGun);
registerType("/obj/item/gun/ballistic/automatic/toy", ToyAutomatic);
registerType("/obj/item/gun/ballistic/automatic/toy/pistol/riot", RiotToyPistol);
registerType("/obj/item/gun/ballistic/shotgun", Shotgun);
registerType("/obj/item/gun/ballistic/shotgun/automatic", AutomaticShotgun);
registerType("/obj/item/gun/ballistic/shotgun/automatic/dual_tube", DualTubeShotgun);
registerType("/obj/item/gun/ballistic/shotgun/doublebarrel/improvised", ImprovisedShotgun);
registerType("/obj/item/gun/ballistic/shotgun/doublebarrel/hook", HookShotgun);
registerType("/obj/item/gun/ballistic/doublebarrel/improvisedshotpistol", ImprovisedShotpistol);
registerType("/obj/item/gun/ballistic/shotgun/toy", ToyShotgun);
registerType("/obj/item/gun/ballistic/revolver/grenadelauncher", GrenadeLauncher);
registerType("/obj/item/gun/ballistic/revolver/grenadelauncher/cyborg", CyborgGrenadeLauncher);
registerType("/obj/item/minigunpack", MinigunPack);
registerType("/obj/item/gun/ballistic/minigun", Minigun);
