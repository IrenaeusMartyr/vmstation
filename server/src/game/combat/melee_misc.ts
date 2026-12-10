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
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { Item, SuicideDamage, type AttackType } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { deltimer } from "../../engine/datum";
import { SSobj } from "../../controllers/subsystems";
import { immediateCalculateAdjacentTurfs } from "../atmos/air";
import { beam, type Beam } from "../effects/beam";
import type { Supermatter } from "../power/engine";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Trait } from "../../engine/traits";
import { log, LogCategory } from "../../log";
import { pTheir, pThem, pTheyre } from "../util";
import type { Organ } from "../medical/organs";
import { addFingerprint, makeBloodProof } from "../forensics";

const e = escapeHtml;

export class ClassicBaton extends Item {
  override type = "/obj/item/melee/classic_baton";
  cooldownCheck = 0;
  cooldown = 40;
  stunTimeCarbon = 60;
  stunTimeSilicon = 0.6;
  affectSilicon = false;
  onSound: string | null = null;
  onStunSound = "sound/effects/woodhit.ogg";
  stunAnimation = true;
  on = true;
  onIconState: string | null = null;
  offIconState: string | null = null;
  onItemState: string | null = null;
  forceOn = 0;
  forceOff = 0;
  weightClassOn = 3;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    for (const k of ["cooldown", "stunTimeCarbon", "stunTimeSilicon", "forceOn", "forceOff", "weightClassOn"] as const) if (v[k] !== undefined) this[k] = Number(v[k]);
    this.affectSilicon = !!v.affectSilicon;
    this.on = v.on !== false && v.on !== 0;
    this.onSound = (v.onSound as string | null) ?? null;
    this.onStunSound = String(v.onStunSound ?? this.onStunSound);
    this.onIconState = (v.onIconState as string | null) ?? null;
    this.offIconState = (v.offIconState as string | null) ?? null;
    this.onItemState = (v.onItemState as string | null) ?? null;
    // Derive stun time from multiplier
    this.stunTimeSilicon = this.stunTimeCarbon * this.stunTimeSilicon;
  }
  waitDescription(): string | null {
    return null;
  }
  additionalEffectsCarbon(_target: Living, _user: Mob | null) {}
  override async attack(target: Mob, user: Mob) {
    if (!this.on) return super.attack(target, user);
    if (user instanceof Living && user.hasTrait(Trait.Clumsy) && Math.random() < 0.5) {
      user.toChat("<span class ='danger'>You hit yourself over the head.</span>");
      user.paralyze(this.stunTimeCarbon * this.force);
      this.additionalEffectsCarbon(user, null);
      user.applyDamage(2 * this.force, "brute", "head");
      return;
    }
    if (target.isType("/mob/living/silicon/robot")) {
      if (user.intent !== Intent.Harm && this.affectSilicon && target instanceof Living) {
        target.paralyze(this.stunTimeSilicon);
        user.visibleMessage(`<span class='danger'>${e(user.name)} pulses ${e(target.name)}'s sensors with the baton!</span>`, `<span class='danger'>You pulse ${e(target.name)}'s sensors with the baton!</span>`);
        this.playSound(this.onStunSound, 100, true, -1);
        if (this.stunAnimation) user.doAttackAnimation(target, this);
        return;
      }
      return super.attack(target, user);
    }
    if (!(target instanceof Living)) return;
    if (user.intent === Intent.Harm) return super.attack(target, user);
    if (this.cooldownCheck > Date.now()) {
      const w = this.waitDescription();
      if (w) user.toChat(w);
      return;
    }
    if (target instanceof Human) {
      if (target.checkShields(this, 0, `${user.name}'s ${this.name}`, "melee")) return;
      if (target.checkBlock()) {
        target.visibleMessage(`<span class='danger'>${e(target.name)} blocks ${e(this.name)} and twists ${e(user.name)}'s arm behind ${pTheir(user)} back!</span>`, "<span class='userdanger'>You block the attack!</span>");
        (user as Living).stun?.(40);
        return;
      }
    }
    if (this.stunAnimation) user.doAttackAnimation(target, this);
    this.playSound(this.onStunSound, 75, true, -1);
    target.paralyze(this.stunTimeCarbon);
    this.additionalEffectsCarbon(target, user);
    log(LogCategory.Attack, `${user.ckey}/${user.name} stunned ${target.ckey ?? "npc"}/${target.name} with ${this.name}`);
    target.visibleMessage(`<span class ='danger'>${e(user.name)} knocks ${e(target.name)} down with ${e(this.name)}!</span>`, `<span class ='userdanger'>${e(user.name)} knocks you down with ${e(this.name)}!</span>`);
    target.lAssailant = user.isType("/mob/living/carbon") ? user : null;
    this.cooldownCheck = Date.now() + this.cooldown * 100;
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
    await new Promise<void>((r) => this.addTimer(r, 3));
    if (H.destroyed) return SuicideDamage.None;
    if (B && !B.destroyed) B.qdel();
    world.spawn("/obj/effect/gibspawner/generic", H.getTurf(), { sourceMob: H });
    return SuicideDamage.Brute;
  }
  /** attack_self(): extend or collapse */
  override attackSelf(user: Mob) {
    this.on = !this.on;
    if (this.on) {
      user.toChat("<span class ='warning'>You extend the baton.</span>");
      this.iconState = this.onIconState ?? this.iconState;
      this.itemState = this.onItemState;
      this.wClass = this.weightClassOn;
      this.force = this.forceOn;
    } else {
      user.toChat("<span class ='notice'>You collapse the baton.</span>");
      this.iconState = this.offIconState ?? this.iconState;
      this.itemState = null; // no sprite for concealment even when in hand
      this.wClass = 2;
      this.force = this.forceOff;
    }
    if (this.onSound) this.playSound(this.onSound, 50, true);
    this.changed();
    user.updateInhands();
  }
}

export class ContractorBaton extends TelescopicBaton {
  override type = "/obj/item/melee/classic_baton/telescopic/contractor_baton";
  override waitDescription() {
    return "<span class='danger'>The baton is still charging!</span>";
  }
  override additionalEffectsCarbon(target: Living) {
    target.jitteriness = Math.max(target.jitteriness, 20);
    target.stuttering += 20;
  }
}

/** The Stinger: every hit is a dose of toxin, and it swings fast */
export class BeeSword extends Item {
  override type = "/obj/item/melee/beesword";
  override afterAttack(target: Atom, user: Mob) {
    user.changeNextMove(2);
    if (target instanceof Carbon) (target as Carbon & { reagents?: { add(p: string, n: number): number } }).reagents?.add("/datum/reagent/toxin", 4);
  }
}

/** /obj/item/melee/sabre: don't bring a sword to a gunfight */
export class Sabre extends Item {
  override type = "/obj/item/melee/sabre";
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    if (attackType === "projectile") finalBlockChance = 0;
    return super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType);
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
      this.roastBeam = beam(user, target, "rped_upgrade", "icons/effects/beam.dmi", 100);
    } else if (user.adjacent(target)) {
      user.toChat(`You extend ${e(this.name)} towards ${e(target.name)}.`);
      this.playSound("sound/weapons/batonextend.ogg", 50, true);
    } else return;
    void (async () => {
      if (await user.doAfter(100, user)) this.finishRoasting(user, target);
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

// The officer's sabre sheathes and unsheathes with a sound
world.events.on("storageInserted", (bag: Item, item: Item) => {
  if (item.isType("/obj/item/melee/sabre") && bag.isType("/obj/item/storage/belt/sabre")) bag.playSound("sound/items/sheath.ogg", 25, true);
});
world.events.on("storageRemoved", (bag: Item, item: Item) => {
  if (item.isType("/obj/item/melee/sabre") && bag.isType("/obj/item/storage/belt/sabre")) bag.playSound("sound/items/unsheath.ogg", 25, true);
});

registerType("/obj/item/melee/classic_baton", ClassicBaton);
registerType("/obj/item/melee/classic_baton/telescopic", TelescopicBaton);
registerType("/obj/item/melee/classic_baton/telescopic/contractor_baton", ContractorBaton);
registerType("/obj/item/melee/beesword", BeeSword);
registerType("/obj/item/melee/sabre", Sabre);
registerType("/obj/item/melee/curator_whip", CuratorWhip);
registerType("/obj/item/melee/supermatter_sword", SupermatterSword);
registerType("/obj/item/melee/roastingstick", RoastingStick);
