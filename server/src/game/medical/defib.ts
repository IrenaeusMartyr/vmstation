// Defibrillators (objects/items/defib.dm): the backpack and belt units with their cell, safety and paddles, and the
// paddles themselves, the unit's or a cyborg's or the syndicate's. On the chest with help intent they restart a heart
// or bring back the freshly dead; with the safety off, disarm intent stuns and harm intent stops a living heart
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item, SuicideDamage } from "../../engine/item";
import { Intent, Stat, type Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { TwoHanded, Offhand } from "../items/gear";
import { Living } from "../mobs/living";
import { Carbon, Human, SLOT_FLAG } from "../mobs/human";
import { Cyborg } from "../mobs/silicon";
import { ghostOf, grabGhost } from "../mobs/observer";
import { Cell } from "../power/cell";
import { getOrgan } from "./organs";
import { canHeartattack, setHeartattack, undergoingCardiacArrest } from "./internal_organs/heart";
import { log, LogCategory } from "../../log";

const HEALTH_THRESHOLD_CRIT = 0;
const HEALTH_THRESHOLD_DEAD = -100;
/** Revived halfway between critical and dead */
const HALFWAYCRITDEATH = (HEALTH_THRESHOLD_CRIT + HEALTH_THRESHOLD_DEAD) * 0.5;
const MAX_REVIVE_BRUTE_DAMAGE = 180;
const MAX_REVIVE_FIRE_DAMAGE = 180;
/** DEFIB_TIME_LIMIT, in seconds */
export const DEFIB_TIME_LIMIT = 900;
const ITEM_SLOT_BACK = SLOT_FLAG.back!;
const ITEM_SLOT_BELT = SLOT_FLAG.belt!;

/** Whether a soul is claimed by a devil's contract (antag/devil.ts answers) */
function isHellbound(M: Mob) {
  const out = { hellbound: false };
  world.events.emit("hellboundCheck", M, out);
  return out.hellbound;
}

/** notify_ghost_cloning(): tell the body's ghost to come back */
function notifyGhostCloning(M: Mob, message: string, source: Atom | null = null) {
  ghostOf(M)?.notifyCloning(message, "sound/effects/genetics.ogg", source);
}

/** /obj/item/defibrillator */
export class Defibrillator extends Item {
  override type = "/obj/item/defibrillator";
  /** The paddles are out of the unit */
  on = false;
  /** With it off, the paddles can stun and stop hearts */
  safety = true;
  /** A cell with enough for a revive */
  powered = false;
  paddles: Paddles | null = null;
  cell: Cell | null = null;
  /** Revives through space suits */
  combat = false;
  /** Pulls the ghost back into the body */
  grabGhost = false;

  override initialize() {
    super.initialize();
    this.paddles = this.makePaddles();
    const loaded = this.isType("/obj/item/defibrillator/loaded") || this.isType("/obj/item/defibrillator/compact/loaded");
    if (loaded) this.cell = world.spawn<Cell>(this.isType("/obj/item/defibrillator/compact/combat/loaded") ? "/obj/item/stock_parts/cell/infinite" : "/obj/item/stock_parts/cell/high", this);
    this.updateIcon();
  }

  getCell() {
    return this.cell;
  }

  override fireAct(temp: number, volume: number) {
    super.fireAct(temp, volume);
    if (this.paddles?.loc === this) this.paddles.fireAct(temp, volume);
  }

  override updateIconState() {
    this.updatePower();
  }

  /** update_power() */
  private updatePower() {
    if (this.cell && !this.cell.destroyed) this.powered = !(!this.paddles || this.paddles.destroyed || this.cell.charge < this.paddles.revivecost);
    else this.powered = false;
  }

  /** update_overlays() and update_charge() */
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    const base = String(initial(this.type, "iconState"));
    const add = (state: string) => o.push({ icon: this.icon, state: `${base}-${state}` });
    if (!this.on) add("paddles");
    if (this.powered) add("powered");
    if (!this.cell) add("nocell");
    if (!this.safety) add("emagged");
    if (this.powered && this.cell && !this.cell.destroyed) add(`charge${Math.ceil((this.cell.charge / this.cell.maxcharge) * 4) * 25}`);
    return o;
  }

  /** The toggle button, while it's worn where it belongs */
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    user.removeAction(`toggle_paddles_${this.id}`);
    if (this.itemActionSlotCheck(slot)) user.addAction({ id: `toggle_paddles_${this.id}`, name: "Toggle Paddles", icon: this.icon, state: this.iconState, use: (m) => this.togglePaddles(m) });
    if ((this.slotFlags === ITEM_SLOT_BACK && slot !== "back") || (this.slotFlags === ITEM_SLOT_BELT && slot !== "belt")) {
      this.removePaddles();
      this.updateIcon();
    }
  }

  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`toggle_paddles_${this.id}`);
  }

  /** item_action_slot_check(): on the back (on the belt for the compact ones) */
  private itemActionSlotCheck(slot: string) {
    return slot === (this.isType("/obj/item/defibrillator/compact") ? "belt" : "back");
  }

  /** Worn, a hand on it takes the paddles; on a mount, the mount decides */
  override attackHand(user: Mob) {
    if (this.loc === user) {
      const worn = (slot: string) => (user as Mob & { getSlot?(s: string): Item | null }).getSlot?.(slot) === this;
      if (this.slotFlags === ITEM_SLOT_BACK) {
        if (worn("back")) this.togglePaddles(user);
        else user.toChat("<span class='warning'>Put the defibrillator on your back first!</span>");
      } else if (this.slotFlags === ITEM_SLOT_BELT) {
        if (worn("belt")) this.togglePaddles(user);
        else user.toChat("<span class='warning'>Strap the defibrillator's belt on first!</span>");
      }
      return true;
    }
    if (this.loc?.isType("/obj/machinery/defibrillator_mount")) this.togglePaddles(user);
    return super.attackHand(user);
  }

  override attackBy(W: Item, user: Mob) {
    if (W === this.paddles) {
      this.paddles.unwield(user);
      this.togglePaddles(user);
      return true;
    }
    if (W instanceof Cell) {
      if (this.cell) user.toChat(`<span class='notice'>${e(this.name)} already has a cell.</span>`);
      else {
        if (this.paddles && W.maxcharge < this.paddles.revivecost) {
          user.toChat(`<span class='notice'>${e(this.name)} requires a higher capacity cell.</span>`);
          return true;
        }
        if (!user.transferItemTo(W, this)) return true;
        this.cell = W;
        user.toChat(`<span class='notice'>You install a cell in ${e(this.name)}.</span>`);
        this.updateIcon();
      }
      return true;
    }
    if (W.isTool("screwdriver")) {
      if (this.cell) {
        this.cell.updateIcon();
        this.cell.forceMove(this.getTurf());
        this.cell = null;
        user.toChat(`<span class='notice'>You remove the cell from ${e(this.name)}.</span>`);
        this.updateIcon();
      }
      return true;
    }
    return super.attackBy(W, user);
  }

  /** The emag flips the safety either way, silently */
  override emagAct(user: Mob | null) {
    this.safety = !this.safety;
    user?.toChat(this.safety ? `<span class='notice'>You silently enable ${e(this.name)}'s safety protocols with the cryptographic sequencer.</span>` : `<span class='warning'>You silently disable ${e(this.name)}'s safety protocols with the cryptographic sequencer.</span>`);
    return true;
  }

  /** An EMP drains the cell and flips the safety, out loud */
  override empAct(severity: number) {
    super.empAct(severity);
    if (this.cell) this.deductCharge(1000 / severity);
    this.safety = !this.safety;
    this.visibleMessage(`<span class='notice'>${e(this.name)} beeps: Safety protocols ${this.safety ? "enabled" : "disabled"}!</span>`);
    this.playSound(this.safety ? "sound/machines/defib_saftyOn.ogg" : "sound/machines/defib_saftyOff.ogg", 50, false);
    this.updateIcon();
  }

  /** toggle_paddles(): out into the hands, or back onto the unit */
  togglePaddles(user: Mob) {
    if (!this.paddles) return;
    this.on = !this.on;
    if (this.on) {
      if (!user.putInHands(this.paddles)) {
        this.on = false;
        user.toChat("<span class='warning'>You need a free hand to hold the paddles!</span>");
        this.updateIcon();
        return;
      }
    } else {
      this.paddles.unwield(user);
      this.removePaddles();
    }
    this.updateIcon();
  }

  makePaddles() {
    return world.spawn<Paddles>("/obj/item/twohanded/shockpaddles", this);
  }

  /** remove_paddles(): whoever's got them lets go, and they snap back */
  removePaddles() {
    const M = this.paddles?.holder;
    if (M && this.paddles) M.dropItem(this.paddles);
  }

  override destroy() {
    if (this.on) this.removePaddles();
    this.paddles?.qdel();
    this.paddles = null;
    super.destroy();
  }

  /** deductcharge(): powered no more if it leaves less than a revive */
  deductCharge(amount: number) {
    if (!this.cell || !this.paddles) return false;
    if (this.cell.charge < this.paddles.revivecost + amount) {
      this.powered = false;
      this.updateIcon();
    }
    const used = this.cell.use(amount);
    this.updateIcon();
    return used;
  }

  /** cooldowncheck(): five seconds to recharge */
  cooldownCheck() {
    this.addTimer(() => this.finishCharging(), 50);
  }

  /** finish_charging() */
  finishCharging() {
    if (this.cell && this.paddles) {
      if (this.cell.charge >= this.paddles.revivecost) {
        this.visibleMessage(`<span class='notice'>${e(this.name)} beeps: Unit ready.</span>`);
        this.playSound("sound/machines/defib_ready.ogg", 50, false);
      } else {
        this.visibleMessage(`<span class='notice'>${e(this.name)} beeps: Charge depleted.</span>`);
        this.playSound("sound/machines/defib_failed.ogg", 50, false);
      }
    }
    if (this.paddles) {
      this.paddles.cooldown = false;
      this.paddles.updateIcon();
    }
    this.updateIcon();
  }
}

/** The combat defibrillator: its paddles go back on the unit and nothing else happens */
export class CombatDefibrillator extends Defibrillator {
  override type = "/obj/item/defibrillator/compact/combat/loaded";

  override attackBy(W: Item, user: Mob) {
    if (W === this.paddles) {
      this.paddles.unwield(user);
      this.togglePaddles(user);
      this.updateIcon();
    }
    return true;
  }
}

/** /obj/item/twohanded/shockpaddles */
export class Paddles extends TwoHanded {
  override type = "/obj/item/twohanded/shockpaddles";
  revivecost = 1000;
  cooldown = false;
  busy = false;
  defib: Defibrillator | null = null;
  /** Needs a unit: the cyborg's and syndicate's don't */
  reqDefib = true;
  /** Works through suits and with no safety */
  combat = false;
  grabGhost = false;
  /** How long dead is too long, in deciseconds */
  tlimit = DEFIB_TIME_LIMIT * 10;

  override initialize() {
    super.initialize();
    if (!this.reqDefib) return;
    // Without a unit to belong to (an admin spawn), they don't exist
    if (!(this.loc instanceof Defibrillator)) {
      this.qdel();
      return;
    }
    this.defib = this.loc;
    this.busy = false;
    this.updateIcon();
  }

  /** Moved(): the paddles' cord only reaches so far */
  override onLocChanged(old: Atom | null) {
    super.onLocChanged(old);
    this.checkRange();
  }

  override fireAct(temp: number, volume: number) {
    super.fireAct(temp, volume);
    if (this.reqDefib && this.defib && this.loc !== this.defib) this.defib.fireAct(temp, volume);
  }

  /** check_range(): too far from the unit, out of the hands, or back into it */
  checkRange() {
    if (!this.reqDefib || !this.defib || this.loc === this.defib) return;
    const T = this.getTurf(), D = this.defib.getTurf();
    if (T && D && T.z === D.z && Math.max(Math.abs(T.x - D.x), Math.abs(T.y - D.y)) <= 1) return;
    const L = this.loc;
    if (L instanceof Living) {
      L.toChat(`<span class='warning'>${e(this.defib.name)}'s paddles overextend and come out of your hands!</span>`);
      L.unequip(this);
    } else {
      this.visibleMessage(`<span class='notice'>${e(this.name)} snap back into ${e(this.defib.name)}.</span>`);
      this.snapBack();
    }
  }

  /** recharge(): the unitless paddles' own cooldown */
  recharge(time: number) {
    if (this.reqDefib || !time) return;
    this.cooldown = true;
    this.updateIcon();
    this.addTimer(() => {
      this.getTurf()?.audibleMessage(`<span class='notice'>${e(this.name)} beeps: Unit is recharged.</span>`);
      this.playSound("sound/machines/defib_ready.ogg", 50, false);
      this.cooldown = false;
      this.updateIcon();
    }, time);
  }

  override updateIconState() {
    const w = this.wielded ? 1 : 0;
    this.iconState = this.cooldown ? `defibpaddles${w}_cooldown` : `defibpaddles${w}`;
    this.itemState = `defibpaddles${w}`;
    if (this.loc instanceof Carbon) this.loc.updateInhands();
  }

  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='danger'>${e(user.name)} is putting the live paddles on their chest! It looks like they're trying to commit suicide!</span>`);
    if (this.reqDefib) this.defib?.deductCharge(this.revivecost);
    this.playSound("sound/machines/defib_zap.ogg", 50, true, -1);
    return SuicideDamage.Oxy;
  }

  /** Let go of, they snap back into the unit */
  override dropped(user: Mob) {
    if (!this.reqDefib) {
      super.dropped(user);
      return;
    }
    const O = user.getInactiveHeld();
    if (O instanceof Offhand) O.unwield();
    user.toChat("<span class='notice'>The paddles snap back into the main unit.</span>");
    this.snapBack();
    this.unwield(user);
  }

  /** snap_back() */
  snapBack() {
    if (!this.defib) return;
    this.defib.on = false;
    this.forceMove(this.defib);
    this.defib.updateIcon();
  }

  /** What the buzzes and pings come from */
  private get speaker() {
    return this.reqDefib && this.defib ? this.defib.name : this.name;
  }

  override async attack(M: Mob, user: Mob) {
    if (this.busy) return true;
    if (this.reqDefib && !this.defib?.powered) {
      user.visibleMessage(`<span class='notice'>${e(this.defib?.name ?? this.name)} beeps: Unit is unpowered.</span>`);
      this.playSound("sound/machines/defib_failed.ogg", 50, false);
      return true;
    }
    if (!this.wielded) {
      user.toChat(user instanceof Cyborg ? "<span class='warning'>You must activate the paddles in your active module before you can use them on someone!</span>" : "<span class='warning'>You need to wield the paddles in both hands before you can use them on someone!</span>");
      return true;
    }
    if (this.cooldown) {
      user.toChat(this.reqDefib ? `<span class='warning'>${e(this.speaker)} is recharging!</span>` : `<span class='warning'>${e(this.name)} are recharging!</span>`);
      return true;
    }
    if (user.intent === Intent.Disarm) {
      this.doDisarm(M, user);
      return true;
    }
    if (!(M instanceof Carbon)) {
      user.toChat(this.reqDefib ? `<span class='warning'>The instructions on ${e(this.speaker)} don't mention how to revive that...</span>` : "<span class='warning'>You aren't sure how to revive that...</span>");
      return true;
    }
    const H = M;
    if (user.zoneSelected !== "chest") {
      user.toChat(`<span class='warning'>You need to target your patient's chest with ${e(this.name)}!</span>`);
      return true;
    }
    if (user.intent === Intent.Harm) {
      await this.doHarm(H, user);
      return true;
    }
    if ((!this.reqDefib && this.grabGhost) || (this.reqDefib && this.defib?.grabGhost)) {
      notifyGhostCloning(H, "Your heart is being defibrillated!");
      grabGhost(H);
    } else if (this.canDefib(H)) notifyGhostCloning(H, "Your heart is being defibrillated. Re-enter your corpse if you want to be revived!", this);
    await this.doHelp(H, user);
    return true;
  }

  /** can_defib(): whether a revive could work, to tell the ghost */
  canDefib(H: Carbon) {
    const heart = getOrgan(H, "heart");
    if (H.suiciding || isHellbound(H) || (H instanceof Human && H.husked)) return false;
    if (this.deadFor(H) > this.tlimit) return false;
    if (H.getBruteLoss() >= MAX_REVIVE_BRUTE_DAMAGE || H.getFireLoss() >= MAX_REVIVE_FIRE_DAMAGE) return false;
    if (!heart || heart.failing) return false;
    const BR = getOrgan(H, "brain") as (ReturnType<typeof getOrgan> & { brainDeath?: boolean; suicided?: boolean }) | null;
    if (!BR || BR.destroyed || BR.brainDeath || BR.failing || BR.suicided) return false;
    return true;
  }

  /** How long they've been dead, in deciseconds */
  private deadFor(H: Living) {
    return (Date.now() - H.timeOfDeath) / 100;
  }

  /** shock_touching(): whoever's pulling them gets it too */
  private shockTouching(H: Mob) {
    const M = H.pulledBy;
    if (!(M instanceof Living)) return;
    if (M.electrocuteAct(30, H)) {
      M.visibleMessage(`<span class='danger'>${e(M.name)} is electrocuted by their contact with ${e(H.name)}!</span>`);
      M.emote("scream");
    }
  }

  /** do_disarm(): a stunning touch, with the safety off */
  doDisarm(M: Mob, user: Mob) {
    if (this.reqDefib && this.defib?.safety) return;
    if (!this.reqDefib && !this.combat) return;
    if (!(M instanceof Living)) return;
    this.busy = true;
    M.visibleMessage(`<span class='danger'>${e(user.name)} has touched ${e(M.name)} with ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} has touched ${e(M.name)} with ${e(this.name)}!</span>`);
    M.adjustStaminaLoss(50);
    M.paralyze(100);
    M.updateHealth();
    this.playSound("sound/machines/defib_zap.ogg", 50, true, -1);
    M.emote("gasp");
    log(LogCategory.Attack, `${user.ckey ?? user.name} stunned ${M.ckey ?? M.name} with ${this.name}`);
    if (this.reqDefib) {
      this.defib?.deductCharge(this.revivecost);
      this.cooldown = true;
    }
    this.busy = false;
    this.updateIcon();
    if (this.reqDefib) this.defib?.cooldownCheck();
    else this.recharge(60);
  }

  /** do_harm(): overcharged into a heart attack, with the safety off */
  async doHarm(H: Carbon, user: Mob) {
    if (this.reqDefib && this.defib?.safety) return;
    if (!this.reqDefib && !this.combat) return;
    user.visibleMessage(`<span class='warning'>${e(user.name)} begins to place ${e(this.name)} on ${e(H.name)}'s chest.</span>`, `<span class='warning'>You overcharge the paddles and begin to place them onto ${e(H.name)}'s chest...</span>`);
    this.busy = true;
    this.updateIcon();
    if (await user.doAfter(30, H)) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} places ${e(this.name)} on ${e(H.name)}'s chest.</span>`, `<span class='warning'>You place ${e(this.name)} on ${e(H.name)}'s chest and begin to charge them.</span>`);
      this.playSound("sound/machines/defib_charge.ogg", 50, false);
      if (this.reqDefib) this.defib?.getTurf()?.audibleMessage(`<span class='warning'>The ${e(this.speaker)} lets out an urgent beep and lets out a steadily rising hum...</span>`);
      else user.audibleMessage(`<span class='warning'>${e(this.name)} let out an urgent beep.</span>`);
      // Takes longer due to overcharging
      if (await user.doAfter(30, H)) {
        if (H.stat === Stat.Dead) {
          user.toChat(`<span class='warning'>${e(H.name)} is dead.</span>`);
          this.playSound("sound/machines/defib_failed.ogg", 50, false);
          this.busy = false;
          this.updateIcon();
          return;
        }
        user.visibleMessage(`<span class='boldannounce'><i>${e(user.name)} shocks ${e(H.name)} with the ${e(this.name)}!</span>`, `<span class='warning'>You shock ${e(H.name)} with the ${e(this.name)}!</span>`);
        this.playSound("sound/machines/defib_zap.ogg", 100, true, -1);
        this.playSound("sound/weapons/egloves.ogg", 100, true, -1);
        H.emote("scream");
        this.shockTouching(H);
        if (canHeartattack(H) && !undergoingCardiacArrest(H)) {
          if (!H.stat) H.visibleMessage(`<span class='warning'>${e(H.name)} thrashes wildly, clutching at their chest!</span>`, "<span class='userdanger'>You feel a horrible agony in your chest!</span>");
          setHeartattack(H, true);
        }
        H.applyDamage(50, "burn", "chest");
        log(LogCategory.Attack, `${user.ckey ?? user.name} overloaded the heart of ${H.ckey ?? H.name} with ${this.speaker}`);
        H.paralyze(100);
        H.jitter(100);
        if (this.reqDefib) {
          this.defib?.deductCharge(this.revivecost);
          this.cooldown = true;
        }
        this.busy = false;
        this.updateIcon();
        if (!this.reqDefib) this.recharge(60);
        if (this.reqDefib) this.defib?.cooldownCheck();
      }
    }
    this.busy = false;
    this.updateIcon();
  }

  /** do_help(): onto the chest, a moment, and the shock: a revive, a restarted heart, or a buzz saying why not */
  async doHelp(H: Carbon, user: Mob) {
    user.visibleMessage(`<span class='warning'>${e(user.name)} begins to place ${e(this.name)} on ${e(H.name)}'s chest.</span>`, `<span class='warning'>You begin to place ${e(this.name)} on ${e(H.name)}'s chest...</span>`);
    this.busy = true;
    this.updateIcon();
    // Time for people to step away before it goes off
    if (await user.doAfter(30, H)) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} places ${e(this.name)} on ${e(H.name)}'s chest.</span>`, `<span class='warning'>You place ${e(this.name)} on ${e(H.name)}'s chest.</span>`);
      this.playSound("sound/machines/defib_charge.ogg", 75, false);
      const tplus = this.deadFor(H);
      const heart = getOrgan(H, "heart");
      // A short delay to shock for dramatic effect; five seconds in all
      if (await user.doAfter(20, H)) {
        const buzz = (text: string) => `<span class='warning'>${e(this.speaker)} buzzes: ${text}</span>`;
        for (const carried of H.contents) {
          if (!carried.isType("/obj/item/clothing/suit/space")) continue;
          if ((!this.combat && !this.reqDefib) || (this.reqDefib && !this.defib?.combat)) {
            user.audibleMessage(buzz("Patient's chest is obscured. Operation aborted."));
            this.playSound("sound/machines/defib_failed.ogg", 50, false);
            this.busy = false;
            this.updateIcon();
            return;
          }
        }
        if (H.stat === Stat.Dead) {
          H.visibleMessage(`<span class='warning'>${e(H.name)}'s body convulses a bit.</span>`);
          this.playSound("bodyfall", 50, true);
          this.playSound("sound/machines/defib_zap.ogg", 75, true, -1);
          const totalBrute = H.getBruteLoss();
          const totalBurn = H.getFireLoss();
          this.shockTouching(H);
          let failed: string | null = null;
          if (H.suiciding) failed = buzz("Resuscitation failed - Recovery of patient impossible. Further attempts futile.");
          else if (isHellbound(H)) failed = buzz("Resuscitation failed - Patient's soul appears to be on another plane of existence.  Further attempts futile.");
          else if (tplus > this.tlimit) failed = buzz("Resuscitation failed - Body has decayed for too long. Further attempts futile.");
          else if (!heart) failed = buzz("Resuscitation failed - Patient's heart is missing.");
          else if (heart.failing) failed = buzz("Resuscitation failed - Patient's heart too damaged.");
          else if (totalBurn >= MAX_REVIVE_FIRE_DAMAGE || totalBrute >= MAX_REVIVE_BRUTE_DAMAGE || (H instanceof Human && H.husked)) failed = buzz("Resuscitation failed - Severe tissue damage makes recovery of patient impossible via defibrillator. Further attempts futile.");
          else if (ghostOf(H)) failed = buzz("Resuscitation failed - No activity in patient's brain. Further attempts may be successful.");
          else {
            const BR = getOrgan(H, "brain") as (ReturnType<typeof getOrgan> & { brainDeath?: boolean; suicided?: boolean; brainmob?: { suiciding?: boolean } | null }) | null;
            if (BR) {
              if (BR.failing) failed = buzz("Resuscitation failed - Patient's brain tissue is damaged making recovery of patient impossible via defibrillator. Further attempts futile.");
              if (BR.brainDeath) failed = buzz("Resuscitation failed - Patient's brain damaged beyond point of no return. Further attempts futile.");
              if (BR.suicided || BR.brainmob?.suiciding) failed = buzz("Resuscitation failed - No intelligence pattern can be detected in patient's brain. Further attempts futile.");
            } else failed = buzz("Resuscitation failed - Patient's brain is missing. Further attempts futile.");
          }
          if (failed) {
            user.visibleMessage(failed);
            this.playSound("sound/machines/defib_failed.ogg", 50, false);
          } else {
            // Fixed up enough not to be in crit, they get oxygen damage to put them back there; otherwise each kind of
            // damage takes its share of the way back to halfway between crit and dead
            if (H.health > HALFWAYCRITDEATH) H.adjustOxyLoss(H.health - HALFWAYCRITDEATH, false);
            else {
              const overallDamage = totalBrute + totalBurn + H.getToxLoss() + H.getOxyLoss();
              const mobhealth = H.health;
              H.adjustOxyLoss((mobhealth - HALFWAYCRITDEATH) * (H.getOxyLoss() / overallDamage), false);
              H.adjustToxLoss((mobhealth - HALFWAYCRITDEATH) * (H.getToxLoss() / overallDamage), false);
              H.adjustFireLoss((mobhealth - HALFWAYCRITDEATH) * (totalBurn / overallDamage), false);
              H.adjustBruteLoss((mobhealth - HALFWAYCRITDEATH) * (totalBrute / overallDamage), false);
            }
            H.updateHealth();
            user.visibleMessage(`<span class='notice'>${e(this.speaker)} pings: Resuscitation successful.</span>`);
            this.playSound("sound/machines/defib_success.ogg", 50, false);
            setHeartattack(H, false);
            H.revive();
            H.emote("gasp");
            H.jitter(100);
            world.events.emit("minorShock", H);
            log(LogCategory.Attack, `${user.ckey ?? user.name} revived ${H.ckey ?? H.name} with ${this.speaker}`);
          }
          if (this.reqDefib) {
            this.defib?.deductCharge(this.revivecost);
            this.cooldown = true;
          }
          this.updateIcon();
          if (this.reqDefib) this.defib?.cooldownCheck();
          else this.recharge(60);
        } else if (!getOrgan(H, "heart")) {
          user.visibleMessage(buzz("Patient's heart is missing. Operation aborted."));
          this.playSound("sound/machines/defib_failed.ogg", 50, false);
        } else if (undergoingCardiacArrest(H)) {
          this.playSound("sound/machines/defib_zap.ogg", 50, true, -1);
          if (!heart?.failing) {
            setHeartattack(H, false);
            user.visibleMessage(`<span class='notice'>${e(this.speaker)} pings: Patient's heart is now beating again.</span>`);
          } else user.visibleMessage(buzz("Resuscitation failed, heart damage detected."));
        } else {
          user.visibleMessage(buzz("Patient is not in a valid state. Operation aborted."));
          this.playSound("sound/machines/defib_failed.ogg", 50, false);
        }
      }
    }
    this.busy = false;
    this.updateIcon();
  }
}

/** The cyborg's: combat only when the cyborg's emagged */
export class CyborgPaddles extends Paddles {
  override type = "/obj/item/twohanded/shockpaddles/cyborg";

  override attack(M: Mob, user: Mob) {
    this.combat = user instanceof Cyborg && !!user.emagged;
    return super.attack(M, user);
  }
}

// Whoever holds the paddles walking off with them (the COMSIG_MOVABLE_MOVED they register on being equipped)
world.events.on("mobMoved", (M: Mob) => {
  for (const I of M.held) if (I instanceof Paddles) I.checkRange();
});

registerType("/obj/item/defibrillator", Defibrillator);
registerType("/obj/item/defibrillator/compact/combat/loaded", CombatDefibrillator);
registerType("/obj/item/twohanded/shockpaddles", Paddles);
registerType("/obj/item/twohanded/shockpaddles/cyborg", CyborgPaddles);
