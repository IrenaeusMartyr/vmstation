// The cult's gear. Ported from modules/antagonists/cult/cult_items.dm (plus the enchanted rifles from
// rifle.dm, the dash action from dash_weapon.dm, illusions from illusion.dm and whetstones from sharpener.dm).
// Most of it punishes anyone outside the cult who tries to use it.
import { ArcaneBarrageBolt } from "../combat/magic";
import { dirOffset } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Mob, NODROP, Stat } from "../../engine/mob";
import { Item, type AttackType } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import type { Movable, ThrownThing } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Carbon, Human, BLOOD_VOLUME_NORMAL } from "../mobs/human";
import { Living } from "../mobs/living";
import { HostileAnimal } from "../mobs/simple";
import { Flashlight } from "../items/items";
import { TwoHanded } from "../items/gear";
import { HoodedSuit } from "../items/clothing_toggles";
import { BallisticGun, Bola, REFLECT_NORMAL, type Projectile } from "../combat/weapons";
import { beam } from "../effects/beam";
import { ReagentMethod, registerReagent } from "../reagents/reagent";
import type { Reagents } from "../reagents/holder";
import { FuelReagent } from "../reagents/other_reagents";
import { SSshuttle, ShuttleMode } from "../shuttle/emergency";
import { security, priorityAnnounce } from "../announce";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { doTeleport, TELEPORT_CHANNEL_CULT } from "../effects/teleport";
import { pick, prob, rand } from "../util";
import { isCultist } from "./cult";
import { CultAction } from "./cult_action";
import { antiMagicCheck } from "../combat/anti_magic";
import { applyStatus, defineStatus } from "../status_effects";
import { Shield } from "../combat/shields";
import { isServant } from "./clockcult";
import { Soulstone, ConstructShell, Construct, Shade } from "./constructs";

const e = escapeHtml;
const RICOCHETS = ["sound/weapons/effects/ric1.ogg", "sound/weapons/effects/ric2.ogg", "sound/weapons/effects/ric3.ogg", "sound/weapons/effects/ric4.ogg", "sound/weapons/effects/ric5.ogg"];
const arm = () => pick(["l_arm", "r_arm"]) as "l_arm" | "r_arm";

/** Shoved away from cult gear: drop it and fall down */
function rejectItem(user: Mob, item: Item, paralyze = 100) {
  if (user.isHolding(item) || item.loc === user) user.unequip(item);
  if (item.loc === user) item.forceMove(user.getTurf());
  if (user instanceof Living && paralyze) user.paralyze(paralyze);
}

// ---- blades ----
export class CultBlade extends Item {
  override type = "/obj/item/melee/cultblade";
  override attack(target: Mob, user: Mob) {
    if (!isCultist(user)) {
      user.visibleMessage(`<span class='warning'>A powerful force shoves ${e(user.name)} away from ${e(target.name)}!</span>`, "<span class='cultlarge'>\"You shouldn't play with sharp things. You'll poke someone's eye out.\"</span>");
      rejectItem(user, this);
      if (user instanceof Living) user.applyDamage(rand(this.force / 2, this.force), "brute", arm());
      return;
    }
    super.attack(target, user);
  }
  override pickup(user: Mob) {
    super.pickup(user);
    if (!isCultist(user)) user.toChat("<span class='cultlarge'>\"I wouldn't advise that.\"</span>");
  }
}
/** The blade summoned with a Spirit Realm ghost: bound to their hand */
export class GhostBlade extends CultBlade {
  override type = "/obj/item/melee/cultblade/ghost";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (!this.destroyed) this.qdel();
  }
}

/** The dash action (dash_weapon.dm): teleport to a spot you can see, then wait for the charge */
export class Dash {
  charges = 1;
  maxCharges = 1;
  chargeRate = 250;
  name = "Rend the Veil";
  dashSound = "sound/magic/enter_blood.ogg";
  rechargeSound: string | null = "sound/magic/exit_blood.ogg";
  beamState = "sendbeam";
  phaseIn = "/obj/effect/temp_visual/dir_setting/cult/phase";
  phaseOut = "/obj/effect/temp_visual/dir_setting/cult/phase/out";
  constructor(readonly item: Item, opts: Partial<Pick<Dash, "charges" | "maxCharges" | "chargeRate" | "name" | "dashSound" | "rechargeSound" | "beamState" | "phaseIn" | "phaseOut">> = {}) {
    Object.assign(this, opts);
  }
  teleport(user: Living, target: Atom) {
    // IsAvailable(): a charge left. Anything in view will do, a wall included
    if (this.charges <= 0) return false;
    const t = target.getTurf();
    const from = user.getTurf();
    if (!t || !from || !world.inView(user, target, 7)) return false;
    const out = world.spawn(this.phaseOut, from, { dir: user.dir });
    user.forceMove(t);
    t.playSound(this.dashSound, 25, true);
    const inn = world.spawn(this.phaseIn, t, { dir: user.dir });
    beam(out, inn, this.beamState, "icons/effects/beam.dmi", 20);
    this.charges--;
    this.item.addTimer(() => {
      this.charges = Math.min(this.maxCharges, this.charges + 1);
      if (this.rechargeSound) this.item.playSound(this.rechargeSound, 50, true);
      const holder = this.item.loc;
      if (holder instanceof Mob) holder.toChat(`<span class='notice'>${escapeHtml(this.name)} now has ${this.charges}/${this.maxCharges} charges.</span>`);
    }, this.chargeRate);
    return true;
  }
}

export class CultBastard extends Item {
  override type = "/obj/item/twohanded/required/cult_bastard";
  spinning = false;
  spinCooldown = 250;
  nextSpin = 0;
  dashToggled = true;
  dash = new Dash(this);
  /** can_be_pulled(): never */
  override canBePulled(_user: Atom, _grabState: number, _force: number): boolean {
    return false;
  }
  override initialize() {
    super.initialize();
    this.lightRange = 4;
    this.lightColor = "#ff0000";
  }
  souls() {
    return this.contents.filter((c): c is Soulstone => c instanceof Soulstone);
  }
  override examine(user: Mob) {
    const n = this.souls().length;
    return [...super.examine(user), n ? `<b>There are ${n} souls trapped within the sword's core.</b>` : "The sword appears to be quite lifeless."];
  }
  override attackSelf(user: Mob) {
    this.dashToggled = !this.dashToggled;
    user.toChat(this.dashToggled ? `<span class='notice'>You raise ${e(this.name)} and prepare to jaunt with it.</span>` : `<span class='notice'>You lower ${e(this.name)} and prepare to swing it normally.</span>`);
  }
  override pickup(user: Mob) {
    super.pickup(user);
    if (!isCultist(user)) {
      user.toChat("<span class='cultlarge'>\"I wouldn't advise that.\"</span>");
      this.force = 5;
      return;
    }
    this.force = 35;
    user.addAction({ id: `bastard_dash_${this.id}`, name: "Rend the Veil", icon: "icons/mob/actions/actions_cult", state: "phaseshift", use: () => this.attackSelf(user) });
    user.addAction({ id: `bastard_spin_${this.id}`, name: "Geometer's Fury", icon: "icons/mob/actions/actions_cult", state: "sintouch", bg: "bg_demon", theme: "cult", use: () => this.spin(user) });
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`bastard_dash_${this.id}`);
    user.removeAction(`bastard_spin_${this.id}`);
  }
  /** spin2win Activate(): the cooldown, the sword_spin status effect, and five seconds of turning every blow */
  spin(user: Mob) {
    if (!(user instanceof Living) || !isCultist(user) || Date.now() < this.nextSpin) return;
    this.nextSpin = Date.now() + this.spinCooldown * 100;
    user.changeNextMove(50);
    applyStatus(user, SWORD_SPIN);
    this.spinning = true;
    this.blockChance = 100;
    this.slowdown += 1.5;
    this.addTimer(() => {
      this.spinning = false;
      this.blockChance = 50;
      this.slowdown -= 1.5;
    }, 50);
  }
  /** hit_reaction(): bullets deflected with a ricochet, blows parried */
  override hitReaction(owner: Mob, _hitby: Atom, attackText: string, finalBlockChance: number, _damage: number, attackType: AttackType): boolean {
    if (!prob(finalBlockChance)) return false;
    if (attackType === "projectile") {
      owner.visibleMessage(`<span class='danger'>${e(owner.name)} deflects ${attackText} with ${e(this.name)}!</span>`);
      this.playSound(pick(RICOCHETS), 100, true);
    } else {
      this.playSound("sound/weapons/parry.ogg", 75, true);
      owner.visibleMessage(`<span class='danger'>${e(owner.name)} parries ${attackText} with ${e(this.name)}!</span>`);
    }
    return true;
  }
  /** IsReflect(): spinning, energy bolts ricochet off it */
  override isReflect(): boolean {
    if (!this.spinning) return false;
    this.playSound(pick(RICOCHETS), 100, true);
    return true;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!(user instanceof Living)) return;
    if (this.dashToggled && !proximity) {
      if (isCultist(user)) this.dash.teleport(user, target);
      return;
    }
    if (!proximity) return;
    if (target instanceof Human && target.stat !== Stat.Conscious) {
      const ss = world.spawn<Soulstone>("/obj/item/soulstone", this);
      void ss.captureVictim(target, user).then((ok) => {
        if (!ok && !ss.destroyed) ss.qdel();
      });
    }
    if (target instanceof ConstructShell) {
      const ss = this.souls().find((s) => s.shade());
      if (ss) target.attackBy(ss, user);
    }
  }
}

// ---- restraints ----
export class CultBola extends Bola {
  override type = "/obj/item/restraints/legcuffs/bola/cult";
  override breakouttime = 60;
  override knockdown = 20;
  override pickup(user: Mob) {
    super.pickup(user);
    if (!isCultist(user) && user instanceof Human) {
      user.toChat("<span class='warning'>The bola seems to take on a life of its own!</span>");
      this.ensnare(user);
    }
  }
  /** throw_impact(): it passes cultists by */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    if (hit instanceof Mob && isCultist(hit)) return false;
    return super.throwImpact(hit, TT);
  }
}

// ---- clothing ----
/** equipped() on the empowered armour, flagellant robes and zealot's blindfold */
function punishWearer(user: Mob, item: Item, blind = false) {
  if (isCultist(user) || !(user instanceof Living)) return false;
  user.toChat(blind ? "<span class='cultlarge'>\"You want to be blind, do you?\"</span>" : "<span class='cultlarge'>\"I wouldn't advise that.\"</span>");
  if (!blind) user.toChat("<span class='warning'>An overwhelming sense of nausea overpowers you!</span>");
  // Let the equip finish before throwing it off
  item.addTimer(() => {
    if (user.destroyed) return;
    rejectItem(user, item);
    user.dizziness += 30;
    if (blind) user.blindEyes(30);
  }, 0);
  return true;
}
export class CultShieldArmor extends HoodedSuit {
  override type = "/obj/item/clothing/suit/hooded/cultrobes/cult_shield";
  currentCharges = 3;
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "wear_suit") punishWearer(user, this);
  }
  /** hit_reaction(): each charge turns one attack aside */
  override hitReaction(owner: Mob, _hitby: Atom, attackText: string): boolean {
    if (!this.currentCharges) return false;
    owner.visibleMessage(`<span class='danger'>${attackText[0].toUpperCase()}${attackText.slice(1)} is deflected in a burst of blood-red sparks!</span>`);
    this.currentCharges--;
    world.spawn("/obj/effect/temp_visual/cult/sparks", owner.getTurf()!);
    if (!this.currentCharges) {
      owner.visibleMessage(`<span class='danger'>The runed shield around ${e(owner.name)} suddenly disappears!</span>`);
      owner.updateIcon();
    }
    return true;
  }
  override wornOverlays(): Overlay[] {
    return this.currentCharges ? [{ icon: "icons/effects/cult_effects.dmi", state: "shield-cult", layer: 4.01 }] : [];
  }
}
export class BerserkerRobes extends HoodedSuit {
  override type = "/obj/item/clothing/suit/hooded/cultrobes/berserker";
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "wear_suit") punishWearer(user, this);
  }
}
export class CultBlindfold extends Item {
  override type = "/obj/item/clothing/glasses/hud/health/night/cultblind";
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "glasses") punishWearer(user, this, true);
  }
}

// ---- unholy water: mends the faithful, burns everyone else ----
/** /datum/reagent/fuel/unholywater */
class UnholywaterReagent extends FuelReagent {
  override type = "/datum/reagent/fuel/unholywater";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    // Splashed or sprayed, a quarter of it soaks in
    if (method === ReagentMethod.Touch || method === ReagentMethod.Vapor) {
      (M as Living & { reagents?: Reagents }).reagents?.add(this.type, reacVolume / 4);
      return true;
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override onMobLife(M: Carbon): void {
    if (isCultist(M)) {
      M.drowsyness = Math.max(M.drowsyness - 5, 0);
      M.adjustAllImmobility(-40);
      M.adjustStaminaLoss(-10, false);
      M.adjustToxLoss(-2, false);
      M.adjustOxyLoss(-2, false);
      M.adjustBruteLoss(-2, false);
      M.adjustFireLoss(-2, false);
      if (M instanceof Human && M.bloodVolume < BLOOD_VOLUME_NORMAL) {
        M.bloodVolume += 3;
      }
    } else { // Will deal about 90 damage when 50 units are thrown
      M.adjustOrganLoss("brain", 3, 150);
      M.adjustToxLoss(2, false);
      M.adjustFireLoss(2, false);
      M.adjustOxyLoss(2, false);
      M.adjustBruteLoss(2, false);
    }
    M.updateHealth();
    this.holder?.remove(this.type, 1);
  }
}
registerReagent(UnholywaterReagent);

// ---- the cursed orb: delays the escape shuttle ----
let curseLimit = 0;
const CURSES = [
  "A fuel technician just slit his own throat and begged for death.",
  "The shuttle's navigation programming was replaced by a file containing just two words: IT COMES.",
  "The shuttle's custodian was found washing the windows with their own blood.",
  "A shuttle engineer began screaming 'DEATH IS NOT THE END' and ripped out wires until an arc flash seared off her flesh.",
  "A shuttle inspector started laughing madly over the radio and then threw herself into an engine turbine.",
  "The shuttle dispatcher was found dead with bloody symbols carved into their flesh.",
  "The shuttle's transponder is emitting the encoded message 'FEAR THE OLD BLOOD' in lieu of its assigned identification signal.",
];
export function resetShuttleCurses() {
  curseLimit = 0;
}
export class ShuttleCurse extends Item {
  override type = "/obj/item/shuttle_curse";
  override attackSelf(user: Mob) {
    if (!isCultist(user)) {
      rejectItem(user, this);
      return user.toChat(`<span class='warning'>A powerful force shoves you away from ${e(this.name)}!</span>`);
    }
    if (curseLimit > 1) return user.toChat("<span class='notice'>We have exhausted our ability to curse the shuttle.</span>");
    if ([...world.atoms.values()].some((a) => a.isType("/obj/singularity/narsie") && !a.destroyed)) return user.toChat("<span class='warning'>Nar'Sie is already on this plane, there is no delaying the end of all things.</span>");
    if (SSshuttle.mode !== ShuttleMode.Call) return;
    const curseTime = 1800;
    const timer = SSshuttle.timeLeft(1) + curseTime;
    const coefficient = security.level === "green" ? 2 : security.level === "blue" ? 1 : 0.5;
    const surplus = timer - SSshuttle.emergencyCallTime * coefficient;
    SSshuttle.setTimer(timer);
    if (surplus > 0) SSshuttle.blockRecall(surplus);
    user.toChat("<span class='danger'>You shatter the orb! A dark essence spirals into the air, then disappears.</span>");
    user.playSound("sound/effects/glassbr1.ogg", 50, true);
    log(LogCategory.Game, `${user.ckey} cursed the emergency shuttle`);
    curseLimit++;
    this.qdel();
    setTimeout(() => {
      const left = CURSES.filter((c) => !usedCurses.has(c));
      const msg = pick(left.length ? left : CURSES);
      usedCurses.add(msg);
      priorityAnnounce(`${msg} The shuttle will be delayed by three minutes.`, "System Failure", "sound/misc/notice1.ogg");
    }, 2000);
  }
}
const usedCurses = new Set<string>();

// ---- veil shifter: a short hop forward, taking whatever you're pulling along ----
export class VeilShifter extends Item {
  override type = "/obj/item/cult_shift";
  uses = 4;
  override examine(user: Mob) {
    return [...super.examine(user), this.uses ? `<span class='cult'>It has ${this.uses} use${this.uses === 1 ? "" : "s"} remaining.</span>` : "<span class='cult'>It seems drained.</span>"];
  }
  /** get_teleport_loc(): nine tiles ahead, give or take */
  destination(user: Living): Turf | null {
    const from = user.getTurf();
    if (!from) return null;
    const [dx, dy] = dirOffset(user.dir || 2);
    const options: Turf[] = [];
    for (let along = 9; along <= 10; along++) {
      for (let side = -1; side <= 1; side++) {
        const x = from.x + dx * along + (dx ? 0 : side);
        const y = from.y + dy * along + (dy ? 0 : side);
        const t = world.turfAt(x, y, from.z);
        if (t && !t.density && !t.contents.some((c) => c.density && (c as Movable).anchored)) options.push(t);
      }
    }
    return options.length ? pick(options) : null;
  }
  override attackSelf(user: Mob) {
    if (!this.uses || !(user instanceof Human)) return user.toChat(`<span class='warning'>${e(this.name)} is dull and unmoving in your hands.</span>`);
    if (!isCultist(user)) {
      rejectItem(user, this, 0);
      return user.toChat(`<span class='warning'>${e(this.name)} flickers out of your hands, your connection to this dimension is too strong!</span>`);
    }
    const from = user.getTurf()!;
    const dest = this.destination(user);
    if (!dest) return user.toChat("<span class='warning'>The veil cannot be torn here!</span>");
    this.uses--;
    if (this.uses <= 0) this.iconState = "shifter_drained";
    from.playSound("sparks", 50, true);
    world.spawn("/obj/effect/temp_visual/dir_setting/cult/phase/out", from, { dir: user.dir });
    const pulled = user.pulling;
    if (pulled) doTeleport(pulled, dest, { channel: TELEPORT_CHANNEL_CULT });
    if (doTeleport(user, dest, { channel: TELEPORT_CHANNEL_CULT })) {
      if (pulled && !pulled.destroyed) user.startPulling(pulled, true); // forcemove resets pulls, so we need to re-pull
      world.spawn("/obj/effect/temp_visual/dir_setting/cult/phase", dest, { dir: user.dir });
      dest.playSound("sound/effects/phasein.ogg", 25, true);
      dest.playSound("sparks", 50, true);
    }
  }
}

// ---- void torch: send an item straight into a fellow cultist's hands ----
export class VoidTorch extends Flashlight {
  override type = "/obj/item/flashlight/flare/culttorch";
  charges = 5;
  override initialize() {
    super.initialize();
    this.on = true;
    this.lightRange = 1;
    this.lightColor = "#ff0000";
  }
  override attackSelf() {}
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (!isCultist(user)) return user.toChat("That doesn't seem to do anything useful.");
    if (!(target instanceof Item)) return user.toChat(`<span class='warning'>${e(this.name)} can only transport items!</span>`);
    const cultists = [...world.players].map((p) => p.mob).filter((m): m is Living => m instanceof Living && m !== user && isCultist(m) && m.stat !== Stat.Dead);
    user.client?.openWindow({ id: "picker:culttorch", kind: "picker", title: `Who do you wish to call to ${this.name}?`, width: 280, height: 320, data: { ui: "cultitems", action: "torch", arg: "target", extra: { torch: this.id, item: target.id }, options: cultists.map((c) => ({ id: String(c.id), name: c.name })) } });
  }
  send(user: Mob, item: Item, to: Mob | null) {
    if (this.destroyed || !user.adjacent(this) || (user instanceof Living && user.incapacitated())) return;
    if (!(to instanceof Living)) return user.toChat("<span class='cult italic'>You require a destination!</span>");
    if (to.stat === Stat.Dead) return user.toChat(`<span class='cult italic'>${e(to.name)} has died!</span>`);
    if (!isCultist(to)) return user.toChat(`<span class='cult italic'>${e(to.name)} is not a follower of the Geometer!</span>`);
    if (user.holds(item)) return user.toChat(`<span class='cult italic'>${e(item.name)} must be on a surface in order to teleport it!</span>`);
    if (!item.loc?.isTurf() || !user.adjacent(item)) return;
    user.toChat(`<span class='cult italic'>You ignite ${e(item.name)} with ${e(this.name)}, turning it to ash, but through the torch's flames you see that ${e(item.name)} has reached ${e(to.name)}!</span>`);
    if (!to.putInHands(item, false)) item.forceMove(to.getTurf());
    this.charges--;
    user.toChat(`${e(this.name)} now has ${this.charges} charge${this.charges === 1 ? "" : "s"}.`);
    if (this.charges <= 0) this.qdel();
  }
}

// ---- the blood halberd (a greater blood rite) ----
export class CultSpear extends TwoHanded {
  override type = "/obj/item/twohanded/cult_spear";
  override forceUnwielded = 17;
  override forceWielded = 24;
  spearAct: SpearAction | null = null;
  override destroy() {
    this.spearAct?.destroy();
    this.spearAct = null;
    super.destroy();
  }
  override updateIconState() {
    this.iconState = `bloodspear${this.wielded ? 1 : 0}`;
  }
  /** hit_reaction(): twice the chance wielded; bullets deflected with a ricochet, blows parried */
  override hitReaction(owner: Mob, _hitby: Atom, attackText: string, finalBlockChance: number, _damage: number, attackType: AttackType): boolean {
    if (this.wielded) finalBlockChance *= 2;
    if (!prob(finalBlockChance)) return false;
    if (attackType === "projectile") {
      owner.visibleMessage(`<span class='danger'>${e(owner.name)} deflects ${attackText} with ${e(this.name)}!</span>`);
      this.playSound(pick(RICOCHETS), 100, true);
    } else {
      this.playSound("sound/weapons/parry.ogg", 100, true);
      owner.visibleMessage(`<span class='danger'>${e(owner.name)} parries ${attackText} with ${e(this.name)}!</span>`);
    }
    return true;
  }
  /** throw_impact(): cultists catch it; an unbeliever who doesn't is knocked down, and it breaks */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    const t = hit.getTurf();
    if (!(hit instanceof Living)) return super.throwImpact(hit, TT);
    if (isCultist(hit)) {
      this.playSound("sound/weapons/throwtap.ogg", 50);
      if (hit.putInActiveHand(this)) hit.visibleMessage(`<span class='warning'>${e(hit.name)} catches ${e(this.name)} out of the air!</span>`);
      else hit.visibleMessage(`<span class='warning'>${e(this.name)} bounces off of ${e(hit.name)}, as if repelled by an unseen force!</span>`);
    } else if (!super.throwImpact(hit, TT)) {
      if (!antiMagicCheck(hit)) hit.paralyze(isServant(hit) ? 100 : 50);
      this.breakSpear(t);
    }
    return false;
  }
  breakSpear(t: Turf | null) {
    t ??= this.getTurf();
    if (t) {
      t.visibleMessage(`<span class='warning'>${e(this.name)} shatters and melts back into blood!</span>`);
      world.spawn("/obj/effect/temp_visual/cult/sparks", t);
      world.spawn("/obj/effect/decal/cleanable/blood/splatter", t);
      t.playSound("sound/effects/glassbr3.ogg", 100);
    }
    this.qdel();
  }
}

/** /datum/action/innate/cult/spear: Bloody Bond, calling the blood spear back to hand */
export class SpearAction extends CultAction {
  override name = "Bloody Bond";
  override desc = "Call the blood spear back to your hand!";
  override backgroundIconState = "bg_demon";
  override buttonIconState = "bloodspear";
  spear: CultSpear | null = null;
  cooldown = 0;

  grantSpear(user: Mob, bloodSpear: CultSpear): void {
    this.grant(user);
    this.spear = bloodSpear;
  }

  override activate(): void {
    const owner = this.owner;
    const spear = this.spear;
    if (!owner || !spear || owner === spear.loc || this.cooldown > world.time) return;
    const ST = spear.getTurf();
    const OT = owner.getTurf();
    if (!ST || !OT || ST.z !== OT.z || Math.max(Math.abs(ST.x - OT.x), Math.abs(ST.y - OT.y)) > 10) {
      owner.toChat("<span class='cult'>The spear is too far away!</span>");
      return;
    }
    this.cooldown = world.time + 20;
    const L = spear.loc;
    if (L instanceof Living) {
      L.unequip(spear, true);
      spear.forceMove(L.getTurf());
      L.visibleMessage(`<span class='warning'>An unseen force pulls the blood spear from ${e(L.name)}'s hands!</span>`);
    }
    spear.throwAt(owner.getTurf()!, 10, 2, owner);
  }
}
// The Blood Spear rite: the bond comes with it
world.events.on("cultSpearBound", (spear: Item, user: Living) => {
  if (!(spear instanceof CultSpear)) return;
  const S = new SpearAction();
  S.grantSpear(user, spear);
  spear.spearAct = S;
});

// ---- enchanted rifles: fire once, then a fresh one takes its place ----
export class EnchantedRifle extends BallisticGun {
  override type = "/obj/item/gun/ballistic/rifle/boltaction/enchanted";
  gunsLeft = 30;
  private firedThisClick = false;
  override attackSelf() {}
  override afterShot() {
    super.afterShot();
    this.firedThisClick = true;
  }
  override shoot(target: Atom, user: Mob) {
    this.firedThisClick = false;
    super.shoot(target, user);
    if (!this.firedThisClick || this.destroyed) return;
    if (this.gunsLeft > 0) {
      const next = world.spawn<EnchantedRifle>(this.type, user.getTurf()!);
      next.gunsLeft = this.gunsLeft - 1;
      this.discard(user);
      user.swapHand?.();
      if (!user.putInHands(next, false)) next.qdel();
    } else {
      rejectItem(user, this, 0);
    }
  }
  /** The plain rifle gets thrown aside; magic ones just vanish */
  discard(user: Mob) {
    user.unequip(this, true);
    const from = user.getTurf();
    if (!from) return this.qdel();
    this.forceMove(from);
    const t = pick([...world.turfsInRange(from, 7)].filter((x) => x !== from));
    if (t) this.throwAt(t, 7, 1, user);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.gunsLeft = 0;
  }
}
export class ArcaneBarrage extends EnchantedRifle {
  override type = "/obj/item/gun/ballistic/rifle/boltaction/enchanted/arcane_barrage";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
  override discard(user: Mob) {
    user.unequip(this, true);
    this.qdel();
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (!this.destroyed) this.qdel();
  }
}
/** /obj/item/projectile/magic/arcane_barrage/blood: blood bolts pass harmlessly into cultists, mending them instead */
export class BloodBolt extends ArcaneBarrageBolt {
  override type = "/obj/item/projectile/magic/arcane_barrage/blood";
  override bump(target: Atom): boolean {
    const T = target.getTurf();
    T?.playSound("sound/effects/splat.ogg", 50, true);
    if (target instanceof Mob && isCultist(target)) {
      if (target instanceof Human && target.stat !== Stat.Dead) target.reagents?.add("/datum/reagent/fuel/unholywater", 4);
      if ((target instanceof Shade || target instanceof Construct) && target.health + 5 < target.maxHealth) target.adjustHealth(-5);
      world.spawn("/obj/effect/temp_visual/cult/sparks", T);
      this.qdel();
      return true;
    }
    return super.bump(target);
  }
}
registerType("/obj/item/projectile/magic/arcane_barrage/blood", BloodBolt);

// ---- the blood beam (the greatest blood rite) ----
export class BloodBeam extends Item {
  override type = "/obj/item/blood_beam";
  charging = false;
  firing = false;
  angle = 0;
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (!this.destroyed) this.qdel();
  }
  override async afterAttack(target: Atom, user: Mob) {
    if (this.firing || this.charging) return;
    if (!(user instanceof Human)) return this.qdel();
    this.angle = (Math.atan2(target.x - user.x, target.y - user.y) * 180) / Math.PI;
    this.charging = true;
    this.charge(user);
    if (await user.doAfter(90, user)) {
      this.firing = true;
      void this.pewpew(user);
      const shield = world.spawn("/obj/structure/emergency_shield/invoker", user.getTurf()!);
      if (await user.doAfter(90, user)) {
        user.paralyze(40);
        user.toChat("<span class='cult italic'>You have exhausted the power of this spell!</span>");
      }
      this.firing = false;
      if (!shield.destroyed) shield.qdel();
      if (!this.destroyed) {
        user.unequip(this, true);
        this.qdel();
      }
    }
    this.charging = false;
  }
  charge(user: Living) {
    this.playSound("sound/magic/lightning_chargeup.ogg", 100, true);
    for (let i = 1; i <= 12; i++) {
      this.addTimer(() => {
        if (!this.charging || this.destroyed) return;
        const t = user.getTurf();
        if (!t) return;
        if (i < 4) world.spawn("/obj/effect/temp_visual/cult/rune_spawn/rune1/inner", t, { color: "#ff0000" });
        else {
          world.spawn("/obj/effect/temp_visual/cult/rune_spawn/rune5", t, { color: "#ff0000" });
          world.spawn("/obj/effect/temp_visual/dir_setting/cult/phase/out", t, { dir: user.dir });
        }
      }, (i - 1) * 15);
    }
  }
  async pewpew(user: Living) {
    const from = this.getTurf();
    if (!from) return;
    let spread = 40;
    let second = false;
    for (let i = 1; i <= 12; i++) {
      let setAngle: number;
      if (second) {
        setAngle = this.angle - spread;
        spread -= 8;
      } else {
        await new Promise((r) => setTimeout(r, 1500));
        setAngle = this.angle + spread;
      }
      second = !second; // The beams fire in pairs
      if (!this.firing) break;
      this.playSound("sound/magic/exit_blood.ogg", 75, true);
      const here = user.getTurf();
      if (here) world.spawn("/obj/effect/temp_visual/dir_setting/cult/phase", here, { dir: user.dir });
      const rad = (setAngle * Math.PI) / 180;
      let end: Turf = from;
      for (let step = 1; step <= 40; step++) {
        const t = world.turfAt(Math.round(from.x + Math.sin(rad) * step), Math.round(from.y + Math.cos(rad) * step), from.z);
        if (!t) break;
        end = t;
        if (t.contents.some((c) => c.isType("/obj/effect/blessing"))) {
          t.playSound("sound/machines/clockcult/ark_damage.ogg", 50, true);
          break;
        }
        world.events.emit("narsieAct", t, true, true);
        for (const m of [...t.contents]) {
          if (!(m instanceof Living)) continue;
          if (isCultist(m)) {
            world.spawn("/obj/effect/temp_visual/cult/sparks", t);
            if (m instanceof Human && m.stat !== Stat.Dead) m.reagents?.add("/datum/reagent/fuel/unholywater", 7);
            if (m instanceof Shade || m instanceof Construct) m.adjustBruteLoss(-Math.min(15, m.maxHealth - m.health));
          } else if (m.density) {
            m.paralyze(20);
            m.adjustBruteLoss(45);
            m.playSound("sound/hallucinations/wail.ogg", 50, true);
            m.emote?.("scream");
          }
        }
      }
      beam(user, end, "blood_beam", "icons/effects/beam.dmi", 7, 50, "/obj/effect/ebeam/blood");
    }
  }
}

// ---- the mirror shield ----
export class MirrorShield extends Shield {
  override type = "/obj/item/shield/mirror";
  illusions = 2;
  /** hit_reaction(): a heavy bullet shatters it, energy bolts are left to its reflection, and each block sends out an
   *  illusion of its cultist; in an unbeliever's hands it betrays them */
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    if (!(owner instanceof Living)) return false;
    if (isCultist(owner)) {
      if (hitby.isType("/obj/item/projectile")) {
        const P = hitby as Projectile;
        if ((P.damageType === "brute" || P.damageType === "fire") && P.damage >= 30) {
          const T = owner.getTurf()!;
          T.visibleMessage(`<span class='warning'>The sheer force from ${e(P.name)} shatters the mirror shield!</span>`);
          world.spawn("/obj/effect/temp_visual/cult/sparks", T);
          T.playSound("sound/effects/glassbr3.ogg", 100);
          owner.paralyze(25);
          this.qdel();
          return false;
        }
        // To avoid reflection chance double-dipping with block chance
        if (P.reflectable & REFLECT_NORMAL) return false;
      }
      if (!super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType)) return false;
      this.playSound("sound/weapons/parry.ogg", 100, true);
      if (this.illusions > 0) {
        this.illusions--;
        this.addTimer(() => this.readd(), 450);
        if (prob(60)) {
          const M = world.spawn<Illusion>("/mob/living/simple_animal/hostile/illusion", owner.loc);
          M.faction = ["cult"];
          M.copyParent(owner, 70, 10, 5);
          M.moveToDelay = owner.movementDelay();
        } else {
          const E = world.spawn<Illusion>("/mob/living/simple_animal/hostile/illusion/escape", owner.loc);
          E.copyParent(owner, 70, 10);
          E.giveTarget(owner);
          E.goto(owner, owner.movementDelay(), E.minimumDistance);
        }
      }
      return true;
    }
    if (prob(50)) {
      const H = world.spawn<Illusion>("/mob/living/simple_animal/hostile/illusion", owner.loc);
      H.copyParent(owner, 100, 20, 5);
      H.faction = ["cult"];
      H.giveTarget(owner);
      H.moveToDelay = owner.movementDelay();
      owner.toChat(`<span class='danger'><b>${e(this.name)} betrays you!</b></span>`);
    }
    return false;
  }
  /** IsReflect(): its block chance to turn an energy bolt back */
  override isReflect(): boolean {
    return prob(this.blockChance);
  }
  readd() {
    this.illusions++;
    if (this.illusions === 2 && this.loc instanceof Living) this.loc.toChat("<span class='cult italic'>The shield's illusions are back at full strength!</span>");
  }
  /** throw_impact(): cultists catch it; an unbeliever who doesn't is knocked down, and it flies on to the next one in reach or back to its thrower */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    const t = hit.getTurf();
    if (!(hit instanceof Living)) return super.throwImpact(hit, TT);
    if (isCultist(hit)) {
      this.playSound("sound/weapons/throwtap.ogg", 50);
      if (hit.putInActiveHand(this)) hit.visibleMessage(`<span class='warning'>${e(hit.name)} catches ${e(this.name)} out of the air!</span>`);
      else hit.visibleMessage(`<span class='warning'>${e(this.name)} bounces off of ${e(hit.name)}, as if repelled by an unseen force!</span>`);
    } else if (!super.throwImpact(hit, TT) && !antiMagicCheck(hit)) {
      hit.paralyze(isServant(hit) ? 60 : 30);
      const thrower = TT?.thrower;
      if (thrower && t) {
        for (const n of world.turfsInRange(t, 2)) {
          for (const next of n.contents) {
            if (!(next instanceof Living) || !next.density || isCultist(next)) continue;
            this.throwAt(next, 3, 1, thrower);
            return false;
          }
        }
        this.throwAt(thrower, 7, 1, null);
      }
    }
    return false;
  }
}

/** Illusions (illusion.dm): copies of someone that fight, or run, then vanish */
export class Illusion extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/illusion";
  lifeEnd = Infinity;
  parentMob: Living | null = null;
  multiplyChance = 0;
  private copied: Overlay[] = [];
  override faction = ["illusion"];
  copyParent(original: Living, life = 50, hp = 100, damage = 0, replicate = 0) {
    this.parentMob = original;
    this.name = original.name;
    this.icon = original.icon;
    this.iconState = original.iconState;
    this.copied = original.buildOverlays();
    this.dir = original.dir;
    this.lifeEnd = Date.now() + life * 100;
    this.maxHealth = this.health = hp;
    this.meleeDamageLower = this.meleeDamageUpper = damage;
    this.multiplyChance = replicate;
    this.faction = this.faction.filter((f) => f !== "neutral");
    this.updateIcon();
    this.addTimer(() => this.destroyed || this.death(), life);
  }
  override buildOverlays() {
    return this.copied.length ? this.copied : super.buildOverlays();
  }
  override examine(user: Mob) {
    return this.parentMob && !this.parentMob.destroyed ? this.parentMob.examine(user) : super.examine(user);
  }
  /** AttackingTarget(): a landed hit on the living may split off a weaker copy, going for the same target */
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (!r || !(t instanceof Living) || !prob(this.multiplyChance) || t.stat === Stat.Dead || !this.parentMob) return r;
    const m = world.spawn<Illusion>("/mob/living/simple_animal/hostile/illusion", this.loc);
    m.faction = [...this.faction];
    m.copyParent(this.parentMob, 80, this.health / 2, this.meleeDamageUpper, this.multiplyChance / 2);
    m.giveTarget(t);
    return r;
  }
}
export class EscapeIllusion extends Illusion {
  override type = "/mob/living/simple_animal/hostile/illusion/escape";
  override retreatDistance = 10;
  override minimumDistance = 10;
  override attackTarget(): boolean {
    return false;
  }
}
// ---- whetstones (sharpener.dm) ----
export class Sharpener extends Item {
  override type = "/obj/item/sharpener";
  used = 0;
  increment = 4;
  max = 30;
  prefix = "sharpened";
  requiresSharpness = 1;
  override attackBy(item: Item, user: Mob) {
    if (this.used) return user.toChat("<span class='warning'>The sharpening block is too worn to use again!</span>"), true;
    if (item.force >= this.max || item.throwforce >= this.max) return user.toChat(`<span class='warning'>${e(item.name)} is much too powerful to sharpen further!</span>`), true;
    if (this.requiresSharpness && !item.sharpness) return user.toChat("<span class='warning'>You can only sharpen items that are already sharp, such as knives!</span>"), true;
    if (item.isType("/obj/item/melee/transforming/energy")) return user.toChat(`<span class='warning'>You don't think ${e(item.name)} will be the thing getting modified if you use it on ${e(this.name)}!</span>`), true;
    const refined = sharpened.has(item);
    if (item instanceof TwoHanded && item.forceWielded) {
      if (item.forceWielded >= this.max) return user.toChat(`<span class='warning'>${e(item.name)} is much too powerful to sharpen further!</span>`), true;
      if (item.wielded) return user.toChat(`<span class='warning'>${e(item.name)} must be unwielded before it can be sharpened!</span>`), true;
      if (refined) return user.toChat(`<span class='warning'>${e(item.name)} has already been refined before. It cannot be sharpened further!</span>`), true;
      item.forceWielded = Math.min(this.max, item.forceWielded + this.increment);
    }
    if (refined) return user.toChat(`<span class='warning'>${e(item.name)} has already been refined before. It cannot be sharpened further!</span>`), true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} sharpens ${e(item.name)} with ${e(this.name)}!</span>`, `<span class='notice'>You sharpen ${e(item.name)}, making it much more deadly than before.</span>`);
    this.playSound("sound/items/unsheath.ogg", 25, true);
    sharpened.add(item);
    item.sharpness = 2; // IS_SHARP_ACCURATE
    item.force = Math.min(this.max, item.force + this.increment);
    item.throwforce = Math.min(this.max, item.throwforce + this.increment);
    if (item instanceof TwoHanded && !item.wielded) item.forceUnwielded = item.force;
    item.name = `${this.prefix} ${item.name}`;
    this.name = `worn out ${this.name}`;
    this.desc = `${this.desc} At least, it used to.`;
    this.used = 1;
    this.updateIcon();
    return true;
  }
}
const sharpened = new WeakSet<Item>();
export class CultSharpener extends Sharpener {
  override type = "/obj/item/sharpener/cult";
  override increment = 5;
  override max = 40;
  override prefix = "darkened";
  override updateIconState() {
    this.iconState = `cult_sharpener${this.used ? "_used" : ""}`;
  }
}

registerUI("cultitems", (p, action, params) => {
  const u = p.mob;
  if (!u || !isCultist(u)) return;
  if (action === "torch") {
    const torch = world.get(Number(params.torch));
    const item = world.get(Number(params.item));
    const to = world.get(Number(params.target));
    if (torch instanceof VoidTorch && item instanceof Item) torch.send(u, item, to instanceof Mob ? to : null);
  }
});

registerType("/obj/item/melee/cultblade", CultBlade);
registerType("/obj/item/melee/cultblade/ghost", GhostBlade);
registerType("/obj/item/twohanded/required/cult_bastard", CultBastard);

/** /datum/status_effect/sword_spin: spinning red and stun-proof, striking everyone about with whatever is in hand */
const SWORD_SPIN = "Bastard Sword Spin";
defineStatus({
  id: SWORD_SPIN,
  duration: 50,
  tickInterval: 8,
  apply(s) {
    const owner = s.owner;
    owner.visibleMessage(`<span class='danger'>${e(owner.name)} begins swinging the sword with inhuman strength!</span>`);
    owner.color = "#ff0000";
    owner.addStunAbsorption("bloody bastard sword", 50, 2, "doesn't even flinch as the sword's power courses through them!", "You shrug off the stun!", " glowing with a blazing red aura!");
    owner.spin(50, 1);
    // animate(color = oldcolor) eases it back over the spin; update_atom_colour() settles it at the end
    owner.addTimer(() => owner.updateAtomColour(), 50);
    owner.playSound("sound/weapons/fwoosh.ogg", 75, false);
  },
  tick(s) {
    const owner = s.owner;
    owner.playSound("sound/weapons/fwoosh.ogg", 75, false);
    const slashy = owner.getActiveHeld();
    if (!slashy) return;
    for (const t of world.turfsInRange(owner, 1)) for (const M of [...t.contents]) if (M instanceof Living && M !== owner) slashy.attack(M, owner);
  },
  remove(s) {
    s.owner.visibleMessage(`<span class='warning'>${e(s.owner.name)}'s inhuman strength dissipates and the sword's runes grow cold!</span>`);
  },
});
registerType("/obj/item/restraints/legcuffs/bola/cult", CultBola);
registerType("/obj/item/clothing/suit/hooded/cultrobes/cult_shield", CultShieldArmor);
registerType("/obj/item/clothing/suit/hooded/cultrobes/berserker", BerserkerRobes);
registerType("/obj/item/clothing/glasses/hud/health/night/cultblind", CultBlindfold);
registerType("/obj/item/shuttle_curse", ShuttleCurse);
registerType("/obj/item/cult_shift", VeilShifter);
registerType("/obj/item/flashlight/flare/culttorch", VoidTorch);
registerType("/obj/item/twohanded/cult_spear", CultSpear);
registerType("/obj/item/gun/ballistic/rifle/boltaction/enchanted", EnchantedRifle);
registerType("/obj/item/gun/ballistic/rifle/boltaction/enchanted/arcane_barrage", ArcaneBarrage);
registerType("/obj/item/blood_beam", BloodBeam);
registerType("/obj/item/shield/mirror", MirrorShield);
registerType("/mob/living/simple_animal/hostile/illusion", Illusion);
registerType("/mob/living/simple_animal/hostile/illusion/escape", EscapeIllusion);
registerType("/obj/item/sharpener", Sharpener);
registerType("/obj/item/sharpener/cult", CultSharpener);
