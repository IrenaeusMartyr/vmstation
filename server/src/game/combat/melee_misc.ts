// Miscellaneous melee weapons (items/melee/misc.dm): the police baton, the telescopic baton (extend it in hand), and
// the syndicate contractor baton, which knock people down on a non-harm hit with a cooldown between; the officer's
// sabre (sheath sounds in its belt, no parrying bullets), the Stinger, which poisons whoever it hits, the curator's
// whip, which disarms; the supermatter sword, a crystal on a hilt that dusts whatever it touches and, once picked up,
// eats through whatever it lands on; and the advanced roasting stick, for sausages over bonfires, crystals and
// singularities
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "./weapons";
import { ColourPriority, escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Intent, Mob } from "../../engine/mob";
import { BodyCover, Item, SLOT_BELT, SuicideDamage, WEIGHT_CLASS_SMALL, type AttackType } from "../../engine/item";
import { NODROP } from "../../engine/mob";
import type { Bodypart } from "../mobs/bodyparts";
import { martialCounterHook } from "./weapons";
import { logCombat } from "../../log";
import { prob } from "../util";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { deltimer } from "../../engine/datum";
import { SSobj } from "../../controllers/subsystems";
import { immediateCalculateAdjacentTurfs } from "../atmos/air";
import { beam, type Beam } from "../effects/beam";
import type { Supermatter } from "../power/supermatter";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Trait } from "../../engine/traits";
import { pTheir, pThem, pTheyre } from "../util";
import type { Organ } from "../medical/organs";
import { addFingerprint, makeBloodProof } from "../forensics";
import { Belt } from "../items/storage";

const e = escapeHtml;

/** Messages a baton gives, keyed as the original's lists are */
type BatonDescription = { visible: string; local: string };

export class ClassicBaton extends Item {
  override type = "/obj/item/melee/classic_baton";
  /** Used internally, you don't want to modify */
  cooldownCheck = 0;
  /** Default wait time until can stun again */
  cooldown = 4000;
  /** How long we stun for - 6 seconds */
  stunTimeCarbon = 6000;
  /** Multiplier for stunning silicons; if enabled, is 60% of human stun time */
  stunTimeSilicon = 60;
  /** Does it stun silicons */
  affectSilicon = false;
  /** "On" sound, played when switching between able to stun or not */
  onSound: string | null = null;
  /** Default path to sound for when we stun */
  onStunSound = "sound/effects/woodhit.ogg";
  /** Do we animate the "hit" when stunning */
  stunAnimation = true;
  /** Are we on or off */
  on = true;
  /** What is our sprite when turned on */
  onIconState: string | null = null;
  /** What is our sprite when turned off */
  offIconState: string | null = null;
  /** What is our in-hand sprite when turned on */
  onItemState: string | null = null;
  /** Damage when on - not stunning */
  forceOn = 0;
  /** Damage when off - not stunning */
  forceOff = 0;
  /** What is the new size class when turned on */
  weightClassOn = 0;

  override initialize() {
    super.initialize();
    // Derive stun time from multiplier
    this.stunTimeSilicon = this.stunTimeCarbon * this.stunTimeSilicon;
  }

  /** get_wait_description(): for trying to stun when still on cooldown */
  getWaitDescription(): string | null {
    return null;
  }

  /** get_on_description(): for when turning the baton "on" */
  getOnDescription(): { localOn: string; localOff: string } {
    return { localOn: "<span class ='warning'>You extend the baton.</span>", localOff: "<span class ='notice'>You collapse the baton.</span>" };
  }

  /** get_stun_description(): the default message for stunning a mob */
  getStunDescription(target: Mob, user: Mob): BatonDescription {
    return {
      visible: `<span class ='danger'>${e(user.name)} knocks ${e(target.name)} down with ${e(this.name)}!</span>`,
      local: `<span class ='userdanger'>${e(user.name)} knocks you down with ${e(this.name)}!</span>`,
    };
  }

  /** get_silicon_stun_description(): the default message for stunning a silicon */
  getSiliconStunDescription(target: Mob, _user: Mob): BatonDescription {
    return {
      visible: `<span class='danger'>${e(_user.name)} pulses ${e(target.name)}'s sensors with the baton!</span>`,
      local: `<span class='danger'>You pulse ${e(target.name)}'s sensors with the baton!</span>`,
    };
  }

  /** additional_effects_carbon(): special effects when we stun a carbon */
  additionalEffectsCarbon(_target: Living, _user: Mob | null = null) {}

  /** additional_effects_silicon(): special effects when we stun a silicon */
  additionalEffectsSilicon(_target: Living, _user: Mob | null = null) {}

  override async attack(target: Mob, user: Mob) {
    if (!this.on) return super.attack(target, user);
    addFingerprint(this, user);
    if (user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.toChat("<span class ='danger'>You hit yourself over the head.</span>");
      user.paralyze(this.stunTimeCarbon * this.force);
      // user is the target here
      this.additionalEffectsCarbon(user);
      if (user instanceof Human) user.applyDamage(2 * this.force, "brute", "head");
      else user.takeBodypartDamage(2 * this.force);
      return;
    }
    if (target.isType("/mob/living/silicon/robot")) {
      // We don't stun if we're on harm
      if (user.intent !== Intent.Harm && this.affectSilicon && target instanceof Living) {
        const desc = this.getSiliconStunDescription(target, user);
        target.flashAct(1, false, true);
        target.paralyze(this.stunTimeSilicon);
        this.additionalEffectsSilicon(target, user);
        user.visibleMessage(desc.visible, desc.local);
        this.playSound(this.onStunSound, 100, true, -1);
        if (this.stunAnimation) user.doAttackAnimation(target, this);
        return;
      }
      return super.attack(target, user);
    }
    if (!(target instanceof Living)) return;
    if (user.intent === Intent.Harm) return super.attack(target, user);
    if (this.cooldownCheck <= world.time) {
      if (target instanceof Human) {
        if (target.checkShields(this, 0, `${user.name}'s ${this.name}`, "melee")) return;
        if (user instanceof Human && martialCounterHook.check?.(this, target, user)) return;
      }
      const desc = this.getStunDescription(target, user);
      if (this.stunAnimation) user.doAttackAnimation(target, this);
      this.playSound(this.onStunSound, 75, true, -1);
      target.paralyze(this.stunTimeCarbon);
      this.additionalEffectsCarbon(target, user);
      logCombat(user, target, "stunned", this);
      addFingerprint(this, user);
      target.visibleMessage(desc.visible, desc.local);
      target.lAssailant = user.isType("/mob/living/carbon") ? user : null;
      this.cooldownCheck = world.time + this.cooldown;
    } else {
      const waitDesc = this.getWaitDescription();
      if (waitDesc) user.toChat(waitDesc);
    }
  }
}

export class TelescopicBaton extends ClassicBaton {
  override type = "/obj/item/melee/classic_baton/telescopic";
  /** suicide_act(): up the nose and extended, the brain goes and gibs come out */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    const H = user;
    const B = H instanceof Human ? H.contents.find((c) => c.isType("/obj/item/organ/brain") && (c as Organ).owner === H) : undefined;
    user.visibleMessage(`<span class='suicide'>${e(user.name)} stuffs ${e(this.name)} up ${pTheir(user)} nose and presses the 'extend' button! It looks like ${pTheyre(user)} trying to clear ${pTheir(user)} mind.</span>`);
    if (!this.on) this.attackSelf(user);
    else {
      this.playSound(this.onSound, 50, true);
      addFingerprint(this, user);
    }
    await new Promise<void>((r) => this.addTimer(r, 300));
    if (H.destroyed) return SuicideDamage.None;
    if (B && !B.destroyed) B.qdel();
    world.spawn("/obj/effect/gibspawner/generic", H.getTurf(), { sourceMob: H });
    return SuicideDamage.Brute;
  }

  /** attack_self(): extend or collapse */
  override attackSelf(user: Mob) {
    this.on = !this.on;
    const desc = this.getOnDescription();
    if (this.on) {
      user.toChat(desc.localOn);
      this.iconState = this.onIconState ?? "";
      this.itemState = this.onItemState;
      this.wClass = this.weightClassOn;
      this.force = this.forceOn;
      this.attackVerb = ["smacked", "struck", "cracked", "beaten"];
    } else {
      user.toChat(desc.localOff);
      this.iconState = this.offIconState ?? "";
      // no sprite for concealment even when in hand
      this.itemState = null;
      this.slotFlags = SLOT_BELT;
      this.wClass = WEIGHT_CLASS_SMALL;
      this.force = this.forceOff;
      this.attackVerb = ["hit", "poked"];
    }
    this.playSound(this.onSound, 50, true);
    addFingerprint(this, user);
    this.changed();
    user.updateInhands();
  }
}

export class ContractorBaton extends TelescopicBaton {
  override type = "/obj/item/melee/classic_baton/telescopic/contractor_baton";
  override getWaitDescription() {
    return "<span class='danger'>The baton is still charging!</span>";
  }
  override additionalEffectsCarbon(target: Living) {
    target.jitter(20);
    target.stuttering += 20;
  }
}

/** The Stinger: every hit is a dose of toxin, and it swings fast */
export class BeeSword extends Item {
  override type = "/obj/item/melee/beesword";
  override afterAttack(target: Atom, user: Mob) {
    user.changeNextMove(200);
    if (target instanceof Carbon) (target as Carbon & { reagents?: { add(p: string, n: number): number } }).reagents?.add("/datum/reagent/toxin", 4);
  }
}

/** /obj/item/storage/belt/sabre: the sheath shows the blade in it, and alt-click draws it */
class SabreSheath extends Belt {
  override type = "/obj/item/storage/belt/sabre";

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.contents.length) l.push("<span class='notice'>Alt-click it to quickly draw the blade.</span>");
    return l;
  }
  override altClick(user: Mob) {
    if (!(user instanceof Carbon) || !user.canUseTopic(this, true, user.isType("/mob/living/carbon/monkey"))) return false;
    const I = this.contents[0];
    if (!(I instanceof Item)) return user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`), true;
    user.visibleMessage(`${e(user.name)} takes ${e(I.name)} out of ${e(this.name)}.`, `<span class='notice'>You take ${e(I.name)} out of ${e(this.name)}.</span>`);
    user.putInHands(I);
    return true;
  }
  override updateIconState() {
    this.iconState = this.itemState = this.contents.length ? "sheath-sabre" : "sheath";
    if (this.loc instanceof Mob) this.loc.updateIcon();
  }
  override entered(thing: Movable, oldLoc: Atom | null) {
    super.entered(thing, oldLoc);
    this.updateIcon();
  }
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (!this.destroyed) this.updateIcon();
  }
}

/** /obj/item/melee/sabre: don't bring a sword to a gunfight */
export class Sabre extends Item {
  override type = "/obj/item/melee/sabre";
  /** Whether something else already held it in the hand when the suicide began */
  private hadNodrop = false;
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    // Don't bring a sword to a gunfight
    if (attackType === "projectile") finalBlockChance = 0;
    return super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType);
  }

  override onExitStorage(S: Atom) {
    if (S.isType("/obj/item/storage/belt/sabre")) S.playSound("sound/items/unsheath.ogg", 25, true);
  }

  override onEnterStorage(S: Atom) {
    if (S.isType("/obj/item/storage/belt/sabre")) S.playSound("sound/items/sheath.ogg", 25, true);
  }

  /** suicide_act(): every limb taken off in turn, the holding arm last */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is trying to cut off all ${pTheir(user)} limbs with ${e(this.name)}! it looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    let i = 0;
    // ADD_TRAIT(src, TRAIT_NODROP, SABRE_SUICIDE_TRAIT)
    this.hadNodrop = !!(this.itemFlags & NODROP);
    this.itemFlags |= NODROP;
    if (user instanceof Carbon) {
      const holdingBodypart = user.getHoldingBodypartOfItem(this);
      const arms: Bodypart[] = [];
      const legs: Bodypart[] = [];
      for (const bodypart of user.bodyparts) {
        if (bodypart === holdingBodypart) continue;
        if (bodypart.bodyPart & BodyCover.Arms) arms.push(bodypart);
        else if (bodypart.bodyPart & BodyCover.Legs) legs.push(bodypart);
      }
      const limbsToDismember = [...arms, ...legs];
      if (holdingBodypart) limbsToDismember.push(holdingBodypart);
      const speedbase = Math.abs(40 / limbsToDismember.length);
      for (const bodypart of limbsToDismember) {
        i++;
        this.addTimer(() => this.suicideDismember(user, bodypart), speedbase * i);
      }
    }
    this.addTimer(() => this.manualSuicide(user), 50 * i);
    return SuicideDamage.Manual;
  }

  /** suicide_dismember() */
  suicideDismember(user: Mob, affecting: Bodypart) {
    if (!affecting.destroyed && affecting.dismemberable && affecting.owner === user && !user.destroyed) {
      user.playSound(this.hitsound, 25, true);
      affecting.dismember("brute");
      (user as Living).adjustBruteLoss(20);
    }
  }

  /** manual_suicide() */
  manualSuicide(user: Mob) {
    if (!user.destroyed && user instanceof Living) {
      user.adjustBruteLoss(200);
      user.death(false);
    }
    // REMOVE_TRAIT(src, TRAIT_NODROP, SABRE_SUICIDE_TRAIT): only the suicide's hold comes off
    if (!this.hadNodrop) this.itemFlags &= ~NODROP;
  }
}

/** /obj/item/melee/curator_whip: a lash that leaves the hands empty */
export class CuratorWhip extends Item {
  override type = "/obj/item/melee/curator_whip";
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (!(target instanceof Human) || !proximity) return;
    target.dropAllHeld();
    target.visibleMessage(`<span class='danger'>${e(user.name)} disarms ${e(target.name)}!</span>`, `<span class='userdanger'>${e(user.name)} disarmed you!</span>`);
  }
}

const ASH_HEAR = "<span class='italics'>You hear a loud crack as you are washed with a wave of heat.</span>";

/** /obj/item/melee/supermatter_sword: balanced on its hilt until someone picks it up; after that, wherever it rests
 *  it eats through */
export class SupermatterSword extends Item {
  override type = "/obj/item/melee/supermatter_sword";
  shard: Supermatter | null = null;
  balanced = true;

  override initialize() {
    super.initialize();
    this.shard = world.spawn<Supermatter>("/obj/machinery/power/supermatter_crystal", this);
    deltimer(this.shard.countdownTimer);
    this.shard.countdown?.qdel();
    this.shard.countdown = null;
    makeBloodProof(this);
    SSobj.processing.add(this);
    this.visibleMessage(`<span class='warning'>${e(this.name)} appears, balanced ever so perfectly on its hilt. This isn't ominous at all.</span>`);
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  process() {
    if (this.balanced || this.throwing || (this.loc as Mob | null)?.isMob?.() || !this.loc) return;
    if (!this.loc.isTurf()) {
      const target = this.loc;
      this.forceMove(target.loc);
      this.consumeEverything(target);
    } else {
      const T = this.loc as Turf;
      if (!T.isType("/turf/open/space")) this.consumeTurf(T);
    }
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (target === user) user.dropItem(this);
    if (proximity) this.consumeEverything(target);
  }

  override throwImpact(hitAtom: Atom, TT: Parameters<Item["throwImpact"]>[1]): boolean {
    const out = super.throwImpact(hitAtom, TT);
    if ((hitAtom as Mob).isMob?.() && this.loc === hitAtom) (hitAtom as Mob).dropItem(this);
    this.consumeEverything(hitAtom);
    return out;
  }

  override pickup(user: Mob) {
    super.pickup(user);
    this.balanced = false;
  }

  override exAct() {
    this.visibleMessage("<span class='danger'>The blast wave smacks into the sword and rapidly flashes to ash.</span>".replace("the sword", e(this.name)), undefined, ASH_HEAR);
    this.consumeEverything(null);
  }

  override acidAct(): boolean {
    this.visibleMessage(`<span class='danger'>The acid smacks into ${e(this.name)} and rapidly flashes to ash.</span>`, undefined, ASH_HEAR);
    this.consumeEverything(null);
    return false;
  }

  override bulletAct(P: Projectile): BulletAct | false {
    this.visibleMessage(`<span class='danger'>${e(P.name)} smacks into ${e(this.name)} and rapidly flashes to ash.</span>`, undefined, ASH_HEAR);
    this.consumeEverything(P);
    return BulletAct.Hit;
  }

  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} touches ${e(this.name)}'s blade. It looks like ${pTheyre(user)} tired of waiting for the radiation to kill ${pThem(user)}!</span>`);
    user.dropItem(this);
    this.shard?.bumpedBy(user);
    return SuicideDamage.None;
  }

  /** consume_everything(): nothing feeds the crystal itself, a turf is eaten through, anything else touches it */
  consumeEverything(target: Atom | null) {
    if (!this.shard) return;
    if (!target) this.shard.consume();
    else if (!target.isTurf()) this.shard.bumpedBy(target as Movable);
    else this.consumeTurf(target as Turf);
  }

  /** consume_turf(): the floor beneath is scraped away a layer at a time */
  consumeTurf(T: Turf) {
    const oldType = T.type;
    const newT = T.scrapeAway();
    if (newT.type === oldType) return;
    T.playSound("sound/effects/supermatter.ogg", 50, true);
    T.visibleMessage(`<span class='danger'>${e(T.name)} smacks into ${e(this.name)} and rapidly flashes to ash.</span>`, undefined, ASH_HEAR);
    this.shard?.consume();
    immediateCalculateAdjacentTurfs(newT);
  }
}

/** What an advanced roasting stick can roast over */
const OVENS = ["/obj/singularity", "/obj/machinery/power/supermatter_crystal", "/obj/structure/bonfire", "/obj/structure/destructible/clockwork/massive/ratvar"];
type Sausage = Item & { roasted?: boolean };

/** /obj/item/melee/roastingstick: extend it, spear a sausage, and hold it to a heat source for ten seconds */
export class RoastingStick extends Item {
  override type = "/obj/item/melee/roastingstick";
  heldSausage: Sausage | null = null;
  on = false;
  roastBeam: Beam | null = null;

  override attackSelf(user: Mob) {
    this.on = !this.on;
    if (this.on) this.extend(user);
    else {
      if (this.heldSausage) {
        user.toChat(`<span class='warning'>You can't retract ${e(this.name)} while ${e(this.heldSausage.name)} is attached!</span>`);
        return;
      }
      this.retract(user);
    }
    this.playSound("sound/weapons/batonextend.ogg", 50, true);
    addFingerprint(this, user);
  }

  override attackBy(item: Item, user: Mob) {
    super.attackBy(item, user);
    if (item.isType("/obj/item/reagent_containers/food/snacks/sausage")) {
      if (!this.on) user.toChat(`<span class='warning'>You must extend ${e(this.name)} to attach anything to it!</span>`);
      else if (this.heldSausage) user.toChat(`<span class='warning'>${e(this.heldSausage.name)} is already attached to ${e(this.name)}!</span>`);
      else if (user.transferItemTo(item, this)) this.heldSausage = item;
      else user.toChat(`<span class='warning'>${e(item.name)} doesn't seem to want to get on ${e(this.name)}!</span>`);
    }
    this.updateIcon();
    return true;
  }

  override attackHand(user: Mob) {
    const out = super.attackHand(user);
    if (this.heldSausage) {
      user.putInHands(this.heldSausage);
      this.heldSausage = null;
    }
    this.updateIcon();
    return out;
  }

  override buildOverlays() {
    const out = super.buildOverlays();
    if (this.heldSausage) out.push({ icon: this.icon, state: "roastingstick_sausage" });
    return out;
  }

  extend(user: Mob) {
    user.toChat(`<span class='warning'>You extend ${e(this.name)}.</span>`);
    this.iconState = "roastingstick_1";
    this.itemState = "nullrod";
    this.wClass = 4;
  }

  retract(user: Mob) {
    user.toChat(`<span class='notice'>You collapse ${e(this.name)}.</span>`);
    this.iconState = "roastingstick_0";
    this.itemState = null;
    this.wClass = 2;
  }

  /** handle_atom_del(): the sausage was eaten off the stick */
  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    if (A === this.heldSausage) {
      this.heldSausage = null;
      this.updateIcon();
    }
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (!this.on || !OVENS.some((t) => target.isType(t))) return;
    // The original told nobody that it's already cooked
    if (this.heldSausage?.roasted) return;
    const T = target.getTurf(), U = user.getTurf();
    const dist = T && U && T.z === U.z ? Math.max(Math.abs(T.x - U.x), Math.abs(T.y - U.y)) : Infinity;
    if (target.isType("/obj/singularity") && dist < 10) {
      user.toChat(`You send ${this.heldSausage ? e(this.heldSausage.name) : ""} towards ${e(target.name)}.`);
      this.playSound("sound/items/rped.ogg", 50, true);
      this.roastBeam = beam(user, target, "rped_upgrade", "icons/effects/beam", 10000);
    } else if (user.adjacent(target)) {
      user.toChat(`You extend ${e(this.name)} towards ${e(target.name)}.`);
      this.playSound("sound/weapons/batonextend.ogg", 50, true);
    } else return;
    void (async () => {
      if (await user.doAfter(10000, user)) this.finishRoasting(user, target);
      else {
        this.roastBeam?.qdel();
        this.roastBeam = null;
        this.playSound("sound/weapons/batonextend.ogg", 50, true);
      }
    })();
  }

  finishRoasting(user: Mob, target: Atom) {
    const S = this.heldSausage;
    user.toChat(`You finish roasting ${S ? e(S.name) : ""}`);
    this.playSound("sound/items/welder2.ogg", 50, true);
    if (S) {
      S.addAtomColour("#673f18", ColourPriority.Fixed);
      S.name = `${target.name}-roasted ${S.name}`;
      S.desc = `${S.desc} It has been cooked to perfection on ${/^[aeiou]/i.test(target.name) ? "an" : "a"} ${target.name}.`;
    }
    this.updateIcon();
  }
}

registerType("/obj/item/melee/classic_baton", ClassicBaton);
registerType("/obj/item/melee/classic_baton/telescopic", TelescopicBaton);
registerType("/obj/item/melee/classic_baton/telescopic/contractor_baton", ContractorBaton);
registerType("/obj/item/melee/beesword", BeeSword);
registerType("/obj/item/melee/sabre", Sabre);
registerType("/obj/item/storage/belt/sabre", SabreSheath);
registerType("/obj/item/melee/curator_whip", CuratorWhip);
registerType("/obj/item/melee/supermatter_sword", SupermatterSword);
registerType("/obj/item/melee/roastingstick", RoastingStick);
