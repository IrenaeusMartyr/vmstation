// Cybernetic implants (modules/surgery/organs/augments_*.dm) and the autosurgeon (autosurgeon.dm). Robotics prints
// them and surgery (or an autosurgeon) puts them in:
//  - HUD implants show a medical or security HUD without glasses
//  - the anti-drop implant locks your grip, the CNS rebooter shakes off stuns after four seconds
//  - the breathing tube lets you run internals without a mask
//  - nutriment pumps feed you when you're starving (or just hungry, PLUS), the reviver patches you up while you're out
//  - implantable thrusters fly you around in zero gravity on the air around you or your internals
//  - arm implants hide a toolset, surgical tools, a gun, a blade or a flash in your arm, popped out with a button
// An EMP upsets every one of them in its own way
import { IonTrail } from "../effects/trail_follow";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat, NODROP } from "../../engine/mob";
import { Item } from "../../engine/item";
import { ACID_PROOF, FIRE_PROOF, INDESTRUCTIBLE, LAVA_PROOF, UNACIDABLE } from "../../engine/obj";
import { ArmImplantFlash } from "../items/flash";
import { registerType } from "../../engine/registry";
import { initial, resolvedVars, typeExists, newlistContents } from "../../engine/typetree";
import { canHeartattack, setHeartattack } from "./internal_organs/heart";
import { Organ, insertOrgan, organs } from "./organs";
import { Human, Carbon, heldIndexName } from "../mobs/human";
import { ORGAN_TRAIT, type Trait } from "../../engine/traits";
import { JETPACK_SPEED, Living } from "../mobs/living";
import { airOf, assumeAir } from "../atmos/air";
import type { GasMixture } from "../atmos/gas";
import { adjustPlasma, getPlasma } from "../antag/xeno_organs";
import { pTheir, pick, prob } from "../util";
import { prompts } from "../input";
import { radialImageOf } from "../radial";

const e = escapeHtml;
const ORGAN_SYNTHETIC = 1 << 0;
const ORGAN_FAILING = 1 << 2;
const NUTRITION_LEVEL_STARVING = 150;
const NUTRITION_LEVEL_HUNGRY = 250;

export class CyberImp extends Organ {
  override type = "/obj/item/organ/cyberimp";
  implantColor = "#FFFFFF";
  implantOverlay: string | null = null;
  /** syndicate_implant: hidden from health analyzers and medical HUDs */
  syndicateImplant = false;
  override initialize() {
    super.initialize();
    this.organFlags |= ORGAN_SYNTHETIC;
    this.updateIcon();
  }
  override buildOverlays() {
    return this.implantOverlay ? [{ icon: this.icon, state: this.implantOverlay, color: this.implantColor }] : [];
  }
}

// ---- eyes: HUD implants ----
export class HudImplant extends CyberImp {
  override type = "/obj/item/organ/cyberimp/eyes/hud";
  /** 4 medical, 2 security (the HUD types the huds module knows) */
  implantHudType(): number {
    if (this.isType("/obj/item/organ/cyberimp/eyes/hud/medical")) return 4;
    if (this.isType("/obj/item/organ/cyberimp/eyes/hud/security")) return 2;
    return 0;
  }
  override insert(M: Carbon, special = false, dropIfReplaced = true) {
    super.insert(M, special, dropIfReplaced);
    const hudTrait = initial<Trait>(this.type, "HUDTrait");
    if (hudTrait) M.traits.add(hudTrait, ORGAN_TRAIT);
  }
  override remove(M: Carbon, special = false, noIdTransfer = false) {
    const hudTrait = initial<Trait>(this.type, "HUDTrait");
    if (hudTrait) M.traits.delete(hudTrait, ORGAN_TRAIT);
    super.remove(M, special, noIdTransfer);
  }
}

// ---- brain ----
export class BrainImp extends CyberImp {
  override type = "/obj/item/organ/cyberimp/brain";
  override empAct(severity: number) {
    if (!this.owner) return;
    this.owner.stun(200 / severity);
    this.owner.toChat("<span class='warning'>Your body seizes up!</span>");
  }
}

export class AntiDrop extends BrainImp {
  override type = "/obj/item/organ/cyberimp/brain/anti_drop";
  active = false;
  stored: Item[] = [];
  override onInsert(h: Human) {
    super.onInsert(h);
    h.addAction({ id: `antidrop${this.id}`, name: "Toggle anti-drop implant", icon: this.icon, state: this.iconState, use: () => this.toggle() });
  }
  override onRemove(h: Human) {
    if (this.active) this.toggle();
    h.removeAction(`antidrop${this.id}`);
    super.onRemove(h);
  }
  /** ui_action_click() */
  toggle() {
    const o = this.owner;
    if (!o) return;
    this.active = !this.active;
    if (this.active) {
      this.stored = o.held.filter((i): i is Item => !!i);
      if (!this.stored.length) {
        o.toChat("<span class='notice'>You are not holding any items, your hands relax...</span>");
        this.active = false;
        return;
      }
      for (const i of this.stored) {
        o.toChat(`<span class='notice'>Your ${o.held[0] === i ? "left" : "right"} hand's grip tightens.</span>`);
        i.itemFlags |= NODROP;
      }
    } else {
      this.release();
      o.toChat("<span class='notice'>Your hands relax...</span>");
    }
  }
  release() {
    for (const i of this.stored) i.itemFlags &= ~NODROP;
    this.stored = [];
  }
  override empAct(severity: number) {
    super.empAct(severity);
    const o = this.owner;
    if (!o) return;
    // A departure: release_items() empties the list that the original then goes through for things to throw, so
    // nothing is ever thrown. Here the hands spasm and throw what they gripped
    const range = severity ? 10 : 5;
    const thrown = this.active ? this.stored.filter((I) => !I.destroyed && o.held.includes(I)) : [];
    if (this.active) {
      this.release();
      this.active = false;
    }
    for (const I of thrown) {
      const hand = heldIndexName(o.held.indexOf(I) + 1);
      const targets = world.oview(o, range);
      if (!targets.length) break;
      o.unequip(I, true);
      I.forceMove(o.getTurf());
      I.throwAt(pick(targets), range, 2);
      o.toChat(`<span class='warning'>Your ${hand} spasms and throws the ${escapeHtml(I.name)}!</span>`);
    }
  }
}

export class AntiStun extends BrainImp {
  override type = "/obj/item/organ/cyberimp/brain/anti_stun";
  stunCapAmount = 40;
  private clearAt = 0;
  /** on_signal(): a stun of any kind, cleared four seconds later (the timer restarts with each new stun) */
  onStunned() {
    if (this.failing || !this.owner) return;
    const at = world.time + this.stunCapAmount;
    this.clearAt = at;
    this.addTimer(() => {
      if (this.clearAt !== at) return;
      this.clearStuns();
    }, this.stunCapAmount);
  }
  clearStuns() {
    const o = this.owner;
    if (!o) return;
    o.stunnedUntil = o.knockdownUntil = o.immobilizedUntil = o.paralyzedUntil = 0;
    o.updateMobility();
  }
  override empAct(severity: number) {
    if (this.failing) return;
    this.organFlags |= ORGAN_FAILING;
    this.addTimer(() => (this.organFlags &= ~ORGAN_FAILING), 90 / severity);
  }
}

// ---- mouth ----
export class BreathingTube extends CyberImp {
  override type = "/obj/item/organ/cyberimp/mouth/breathing_tube";
  override empAct(severity: number) {
    if (!this.owner || !prob(60 / severity)) return;
    this.owner.toChat("<span class='warning'>Your breathing tube suddenly closes!</span>");
    this.owner.losebreath += 2;
  }
}

// ---- chest ----
export class NutrimentPump extends CyberImp {
  override type = "/obj/item/organ/cyberimp/chest/nutriment";
  synthesizing = false;
  hungerThreshold = NUTRITION_LEVEL_STARVING;
  poisonAmount = 5;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/organ/cyberimp/chest/nutriment/plus")) {
      this.hungerThreshold = NUTRITION_LEVEL_HUNGRY;
      this.poisonAmount = 10;
    }
  }
  override onLife() {
    super.onLife();
    const owner = this.owner as Human | null;
    if (!owner) return;
    if (this.synthesizing || owner.nutrition > this.hungerThreshold) return;
    this.synthesizing = true;
    owner.toChat("<span class='notice'>You feel less hungry...</span>");
    owner.nutrition += 50;
    this.addTimer(() => (this.synthesizing = false), 50);
  }
  override empAct(severity: number) {
    if (!this.owner) return;
    this.owner.reagents.add("/datum/reagent/toxin/bad_food", this.poisonAmount / severity);
    this.owner.toChat("<span class='warning'>You feel like your insides are burning.</span>");
  }
}

export class Reviver extends CyberImp {
  override type = "/obj/item/organ/cyberimp/chest/reviver";
  reviveCost = 0;
  reviving = false;
  cooldown = 0;
  override onLife() {
    super.onLife();
    const owner = this.owner as Human | null;
    if (!owner) return;
    if (this.reviving) {
      if (owner.stat === Stat.Unconscious) this.addTimer(() => this.heal(), 30);
      else {
        this.cooldown = world.time + this.reviveCost;
        this.reviving = false;
        owner.toChat(`<span class='notice'>Your reviver implant shuts down and starts recharging. It will be ready again in ${Math.ceil(this.reviveCost / 10)} seconds.</span>`);
      }
      return;
    }
    if (this.cooldown > world.time || owner.stat !== Stat.Unconscious || owner.suiciding) return;
    this.reviveCost = 0;
    this.reviving = true;
    owner.toChat("<span class='notice'>You feel a faint buzzing as your reviver implant starts patching your wounds...</span>");
  }
  heal() {
    const o = this.owner;
    if (!o) return;
    if (o.oxyLoss) {
      o.adjustOxyLoss(-5);
      this.reviveCost += 5;
    }
    if (o.getBruteLoss()) {
      o.adjustBruteLoss(-2);
      this.reviveCost += 40;
    }
    if (o.getFireLoss()) {
      o.adjustFireLoss(-2);
      this.reviveCost += 40;
    }
    if (o.toxLoss) {
      o.adjustToxLoss(-1);
      this.reviveCost += 40;
    }
  }
  override empAct(severity: number) {
    const o = this.owner;
    if (!o) return;
    if (this.reviving) this.reviveCost += 200;
    else this.cooldown += 200;
    if (o.stat !== Stat.Dead && prob(50 / severity) && canHeartattack(o)) {
      setHeartattack(o, true);
      o.toChat("<span class='userdanger'>You feel a horrible agony in your chest!</span>");
      this.addTimer(() => {
        if (this.owner !== o) return;
        setHeartattack(o, false);
        if (o.stat === Stat.Conscious) o.toChat("<span class='notice'>You feel your heart beating again!</span>");
      }, 600 / severity);
    }
  }
}

export class Thrusters extends CyberImp {
  override type = "/obj/item/organ/cyberimp/chest/thrusters";
  on = false;
  ionTrail: IonTrail | null = null;
  override onInsert(h: Human) {
    super.onInsert(h);
    if (!this.ionTrail) this.ionTrail = new IonTrail();
    this.ionTrail.setUp(h);
    h.addAction({ id: `thrusters${this.id}`, name: "Toggle implantable thrusters", icon: this.icon, state: this.iconState, use: () => this.toggle() });
  }
  override onRemove(h: Human) {
    if (this.on) this.toggle(true);
    h.removeAction(`thrusters${this.id}`);
    super.onRemove(h);
  }
  toggle(silent = false) {
    const o = this.owner;
    if (!this.on) {
      if (this.failing) return silent || o?.toChat("<span class='warning'>Your thrusters set seems to be broken!</span>");
      this.on = true;
      if (this.allowThrust(0.01)) {
        this.ionTrail?.start();
        o?.addMovespeedModifier("CYBER_THRUSTER", -2, JETPACK_SPEED);
        silent || o?.toChat("<span class='notice'>You turn your thrusters set on.</span>");
      }
    } else {
      this.ionTrail?.stop();
      o?.removeMovespeedModifier("CYBER_THRUSTER");
      this.on = false;
      silent || o?.toChat("<span class='notice'>You turn your thrusters set off.</span>");
    }
    this.iconState = this.on ? "imp_jetpack-on" : "imp_jetpack";
  }
  /** allow_thrust(): the air around you first, then an alien's plasma, then your internals */
  allowThrust(num: number): boolean {
    const o = this.owner;
    if (!this.on || !o) return false;
    const t = o.getTurf();
    if (!t) return false;
    const air = airOf(t);
    if (air && air.pressure() > 30) return true;
    if (getPlasma(o) >= num * 100) {
      adjustPlasma(o, -num * 100);
      return true;
    }
    const tank = o.internal as (Item & { air?: GasMixture }) | null;
    if (tank?.air && tank.air.totalMoles() > num) {
      const removed = tank.air.remove(num);
      assumeAir(t, removed);
      if (removed.totalMoles() > 0.005) return true;
    }
    this.toggle(true);
    return false;
  }
}

// ---- arms ----
export class ArmImplant extends CyberImp {
  override type = "/obj/item/organ/cyberimp/arm";
  items: Item[] = [];
  /** The item that's out, if any (holder in the original) */
  extended: Item | null = null;
  override initialize() {
    super.initialize();
    // contents = newlist(...): the tools that live in the arm
    for (const path of newlistContents(this.type)) this.items.push(world.spawn<Item>(path, this));
    for (const I of this.items) if (I instanceof ArmImplantFlash) I.implant = this;
    this.setSlotFromZone();
  }
  protected side() {
    return this.zone === "r_arm" ? "right" : "left";
  }
  setSlotFromZone() {
    this.slot = this.zone === "l_arm" ? "l_arm_device" : "r_arm_device";
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='info'>${e(this.name)} is assembled in the ${this.zone === "r_arm" ? "right" : "left"} arm configuration. You can use a screwdriver to reassemble it.</span>`);
    return l;
  }
  override async screwdriverAct(user: Mob, tool: Item) {
    tool.playSound(tool.usesound || "sound/items/screwdriver.ogg", 50, true);
    this.zone = this.zone === "r_arm" ? "l_arm" : "r_arm";
    this.setSlotFromZone();
    user.toChat(`<span class='notice'>You modify ${e(this.name)} to be installed on the ${this.zone === "r_arm" ? "right" : "left"} arm.</span>`);
    return true;
  }
  override onInsert(h: Human) {
    super.onInsert(h);
    h.addAction({ id: `armimp${this.id}`, name: `Toggle ${this.name}`, icon: this.icon, state: this.iconState, use: () => void this.uiActionClick() });
  }
  override onRemove(h: Human) {
    this.retract();
    h.removeAction(`armimp${this.id}`);
    super.onRemove(h);
  }
  override empAct(severity: number) {
    if (prob(15 / severity) && this.owner) {
      this.owner.toChat(`<span class='warning'>${e(this.name)} is hit by EMP!</span>`);
      this.retract();
    }
  }
  retract() {
    const o = this.owner;
    const it = this.extended;
    if (!o || !it || it.loc === this) return;
    o.visibleMessage(`<span class='notice'>${e(o.name)} retracts ${e(it.name)} back into ${pTheir(o)} ${this.side()} arm.</span>`, `<span class='notice'>${e(it.name)} snaps back into your ${this.side()} arm.</span>`, "<span class='italics'>You hear a short mechanical noise.</span>");
    if (it instanceof ArmImplantFlash) it.lightRange = 0;
    it.itemFlags &= ~NODROP;
    o.unequip(it, true);
    it.forceMove(this);
    this.extended = null;
    o.playSound("sound/mecha/mechmove03.ogg", 50, true);
  }
  extend(it: Item) {
    const o = this.owner;
    if (!o || it.loc !== this) return;
    const hand = this.zone === "r_arm" ? 1 : 0;
    const there = o.held[hand];
    if (there) {
      if (!o.dropItem(there)) return o.toChat(`<span class='warning'>Your ${e(there.name)} interferes with ${e(this.name)}!</span>`);
      o.toChat(`<span class='notice'>You drop ${e(there.name)} to activate ${e(this.name)}!</span>`);
    }
    this.extended = it;
    it.itemFlags |= NODROP;
    it.resistanceFlags = INDESTRUCTIBLE | LAVA_PROOF | FIRE_PROOF | UNACIDABLE | ACID_PROOF;
    it.slotFlags = 0;
    it.materials = null;
    if (it instanceof ArmImplantFlash) it.lightRange = 7;
    if (!o.putInHand(it, hand)) {
      this.extended = null;
      it.itemFlags &= ~NODROP;
      return o.toChat(`<span class='warning'>Your ${e(this.name)} fails to activate!</span>`);
    }
    o.activeHand = hand;
    o.visibleMessage(`<span class='notice'>${e(o.name)} extends ${e(it.name)} from ${pTheir(o)} ${hand ? "right" : "left"} arm.</span>`, `<span class='notice'>You extend ${e(it.name)} from your ${hand ? "right" : "left"} arm.</span>`, "<span class='italics'>You hear a short mechanical noise.</span>");
    o.playSound("sound/mecha/mechmove03.ogg", 50, true);
    o.updateHud();
  }
  async uiActionClick() {
    const o = this.owner;
    if (!o) return;
    if (this.failing || (!this.extended && !this.items.length)) return o.toChat("<span class='warning'>The implant doesn't respond. It seems to be broken...</span>");
    if (this.extended && this.extended.loc !== this) return this.retract();
    this.extended = null;
    const inside = this.items.filter((i) => i.loc === this);
    if (inside.length === 1) return this.extend(inside[0]);
    const choiceList = this.items.map((I) => ({ key: String(I.id), image: radialImageOf(I) }));
    const pickedId = await prompts.radial(o, o, choiceList);
    const choice = pickedId === null ? null : world.get(Number(pickedId));
    // This monster sanity check is a nice example of how bad input is.
    if (this.owner === o && o.stat !== Stat.Dead && this.owner && organs(o).includes(this) && !this.extended && choice instanceof Item && choice.loc === this) this.extend(choice);
  }
  override emagAct(user: Mob | null) {
    // The toolset's hidden combat knife
    if (!this.isType("/obj/item/organ/cyberimp/arm/toolset") || this.items.some((i) => i.isType("/obj/item/kitchen/knife/combat/cyborg"))) return false;
    user?.toChat(`<span class='notice'>You unlock ${e(this.name)}'s integrated knife!</span>`);
    if (typeExists("/obj/item/kitchen/knife/combat/cyborg")) this.items.push(world.spawn<Item>("/obj/item/kitchen/knife/combat/cyborg", this));
    return true;
  }
}

/** /obj/item/organ/cyberimp/arm/gun: a strong enough EMP blows it up inside the arm */
export class ArmGunImplant extends ArmImplant {
  override type = "/obj/item/organ/cyberimp/arm/gun";
  override empAct(severity: number) {
    super.empAct(severity);
    const o = this.owner;
    if (!o || this.failing || !prob(30 / severity)) return;
    this.retract();
    o.visibleMessage(`<span class='danger'>A loud bang comes from ${e(o.name)}'s ${this.side()} arm!</span>`);
    o.playSound("sound/weapons/flashbang.ogg", 100, true);
    o.toChat(`<span class='userdanger'>You feel an explosion erupt inside your ${this.side()} arm as your implant breaks!</span>`);
    o.adjustFireStacks(20);
    o.igniteMob();
    o.adjustFireLoss(25);
    this.organFlags |= ORGAN_FAILING;
  }
}

// ---- the autosurgeon ----
export class Autosurgeon extends Item {
  /** attack_self_tk(): no telekinetic surgery */
  override attackSelfTk(_user: Mob) {}
  override type = "/obj/item/autosurgeon";
  storedorgan: Organ | null = null;
  /** -1: unlimited */
  uses = -1;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.uses = Number(v.uses ?? -1);
    const start = v.startingOrgan as { $type?: string } | string | undefined;
    const path = typeof start === "string" ? start : start?.$type;
    if (path && typeExists(path)) this.insert(world.spawn<Organ>(path, this));
  }
  insert(o: Organ) {
    this.storedorgan = o;
    o.forceMove(this);
    this.name = `${String(resolvedVars(this.type).name ?? "autosurgeon")} (${o.name})`;
  }
  override attackSelf(user: Mob) {
    if (!this.uses) return user.toChat(`<span class='warning'>${e(this.name)} has already been used. The tools are dull and won't reactivate.</span>`);
    const o = this.storedorgan;
    if (!o) return user.toChat(`<span class='notice'>${e(this.name)} currently has no implant stored.</span>`);
    if (!(user instanceof Human) || !insertOrgan(user, o, null)) return user.toChat(`<span class='warning'>${e(this.name)} buzzes: there's already something there.</span>`);
    user.visibleMessage(`<span class='notice'>${e(user.name)} presses a button on ${e(this.name)}, and you hear a short mechanical noise.</span>`, `<span class='notice'>You feel a sharp sting as ${e(this.name)} plunges into your body.</span>`);
    user.playSound("sound/weapons/circsawhit.ogg", 50, true);
    this.storedorgan = null;
    this.name = String(resolvedVars(this.type).name ?? "autosurgeon");
    if (this.uses > 0) this.uses--;
    if (!this.uses) this.desc = `${String(resolvedVars(this.type).desc ?? "")} Looks like it's been used up.`;
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Organ) {
      if (this.storedorgan) return user.toChat(`<span class='notice'>${e(this.name)} already has an implant stored.</span>`), true;
      if (!this.uses) return user.toChat(`<span class='notice'>${e(this.name)} has already been used up.</span>`), true;
      if (!user.transferItemTo(item, this)) return true;
      this.storedorgan = item;
      user.toChat(`<span class='notice'>You insert the ${e(item.name)} into ${e(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override async screwdriverAct(user: Mob, tool: Item) {
    if (!this.storedorgan) return user.toChat(`<span class='notice'>There's no implant in ${e(this.name)} for you to remove.</span>`), true;
    for (const c of [...this.contents]) c.forceMove(user.getTurf());
    user.toChat(`<span class='notice'>You remove the ${e(this.storedorgan.name)} from ${e(this.name)}.</span>`);
    tool.playSound(tool.usesound || "sound/items/screwdriver.ogg", 50, true);
    this.storedorgan = null;
    if (this.uses > 0) this.uses--;
    return true;
  }
}

// The CNS rebooter hears about every stun
world.events.on("mobStunned", (m: Living) => {
  if (!(m instanceof Human)) return;
  for (const o of organs(m)) if (o instanceof AntiStun) o.onStunned();
});

/** For the internals checks: a breathing tube counts as a mask */
export function hasBreathingTube(h: Human) {
  return organs(h).some((o) => o instanceof BreathingTube);
}
// move_react(): every step uses a little gas
world.events.on("newtonianMove", (AM: unknown) => {
  if (!(AM instanceof Carbon)) return;
  for (const o of organs(AM)) if (o instanceof Thrusters && o.on) o.allowThrust(0.01);
});

registerType("/obj/item/organ/cyberimp", CyberImp);
registerType("/obj/item/organ/cyberimp/eyes/hud", HudImplant);
registerType("/obj/item/organ/cyberimp/brain", BrainImp);
registerType("/obj/item/organ/cyberimp/brain/anti_drop", AntiDrop);
registerType("/obj/item/organ/cyberimp/brain/anti_stun", AntiStun);
registerType("/obj/item/organ/cyberimp/mouth/breathing_tube", BreathingTube);
registerType("/obj/item/organ/cyberimp/chest/nutriment", NutrimentPump);
registerType("/obj/item/organ/cyberimp/chest/reviver", Reviver);
registerType("/obj/item/organ/cyberimp/chest/thrusters", Thrusters);
registerType("/obj/item/organ/cyberimp/arm", ArmImplant);
registerType("/obj/item/organ/cyberimp/arm/gun", ArmGunImplant);
registerType("/obj/item/autosurgeon", Autosurgeon);
