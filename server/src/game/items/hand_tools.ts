// The hand tools' own behaviour (tools/screwdriver.dm, tools/wirecutters.dm) and the eye stab they share with the
// kitchen fork and knife (items.dm eyestab(), kitchen.dm): screwdrivers and wirecutters come in one of seven random
// handle colours with an uncoloured head; a screwdriver, fork or knife aimed at the eyes stabs them instead of
// hitting; wirecutters snip cable restraints
import type { Overlay } from "@vmstation/shared";
import { ColourPriority, escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { addMoodEvent } from "../mood";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { takeBodypartDamage } from "../mobs/bodyparts";
import { getOrgan } from "../medical/organs";
import { EYE_DAMAGE } from "../medical/internal_organs/eyes";
import { Snack } from "../reagents/containers";
import { pick, pTheir, pThem, prob, rand } from "../util";

const BODY_ZONE_HEAD = "head";
const BODY_ZONE_PRECISE_EYES = "eyes";

/** eyestab(): seven brute to the head, eye damage and blurring; badly hurt eyes bleed, go nearsighted, may make the
 *  victim drop everything and collapse, and may go blind */
export function eyestab(I: Item, M: Living, user: Mob): void {
  let isHumanVictim = false;
  const affecting = M instanceof Carbon ? M.getBodypart(BODY_ZONE_HEAD) : null;
  if (M instanceof Human) {
    // no head!
    if (!affecting) return;
    isHumanVictim = true;
  }
  if (M instanceof Carbon && M.isEyesCovered()) {
    // you can't stab someone in the eyes wearing a mask!
    user.toChat(`<span class='warning'>You're going to need to remove ${pTheir(M)} eye protection first!</span>`);
    return;
  }
  // Aliens don't have eyes, and slimes don't either
  if (M.isType("/mob/living/carbon/alien")) {
    user.toChat("<span class='warning'>You cannot locate any eyes on this creature!</span>");
    return;
  }
  if (M.isType("/mob/living/brain")) {
    user.toChat("<span class='warning'>You cannot locate any organic eyes on this brain!</span>");
    return;
  }
  world.events.emit("touched", I, user, null);
  const T = I.getTurf();
  if (T && I.hitsound) world.playSound(T, I.hitsound, 30, true, -1);
  user.doAttackAnimation(M);
  if (M !== user) {
    M.visibleMessage(
      `<span class='danger'>${e(user.name)} has stabbed ${e(M.name)} in the eye with ${e(I.name)}!</span>`,
      `<span class='userdanger'>${e(user.name)} stabs you in the eye with ${e(I.name)}!</span>`,
    );
  } else {
    user.visibleMessage(
      `<span class='danger'>${e(user.name)} has stabbed ${pThem(user)}self in the eyes with ${e(I.name)}!</span>`,
      `<span class='userdanger'>You stab yourself in the eyes with ${e(I.name)}!</span>`,
    );
  }
  if (isHumanVictim) M.applyDamage(7, "brute", BODY_ZONE_HEAD);
  else if (M instanceof Carbon) takeBodypartDamage(M, 7);
  else M.adjustBruteLoss(7);
  addMoodEvent(M, "eye_stab", "eye_stab");
  log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} attacked ${M.ckey ?? "npc"}/${M.name} with ${I.name} (INTENT: ${String(user.intent).toUpperCase()})`);

  const eyes = M instanceof Carbon ? getOrgan(M, "eye_sight") : null;
  if (!eyes) return;
  M.adjustBlurriness(3);
  eyes.applyDamage(rand(2, 4));
  if (eyes.damage < 10) return;
  M.adjustBlurriness(15);
  if (M.stat !== Stat.Dead) M.toChat("<span class='danger'>Your eyes start to bleed profusely!</span>");
  const blind = M.blindSources.size > 0 || M.hasTrait(Trait.Blind);
  if (!(blind || M.nearsightSources.size > 0)) M.toChat("<span class='danger'>You become nearsighted!</span>");
  M.becomeNearsighted(EYE_DAMAGE);
  if (prob(50)) {
    if (M.stat !== Stat.Dead) {
      const holding = M.held.some((h) => h);
      M.dropAllHeld();
      if (holding) M.toChat("<span class='danger'>You drop what you're holding and clutch at your eyes!</span>");
    }
    M.adjustBlurriness(10);
    M.unconscious(20);
    M.paralyze(40);
  }
  if (prob(eyes.damage - 10 + 1)) {
    M.becomeBlind(EYE_DAMAGE);
    M.toChat("<span class='danger'>You go blind!</span>");
  }
}

/** screwdriver/attack(): aimed at the head or eyes of a carbon, it goes for the eyes (half the time the clumsy's own) */
export function screwdriverAttack(I: Item, M: Mob, user: Mob): boolean {
  if (!(M instanceof Carbon)) return false;
  if (user.zoneSelected !== BODY_ZONE_PRECISE_EYES && user.zoneSelected !== BODY_ZONE_HEAD) return false;
  if (user instanceof Living && user.hasTrait(Trait.Pacifism)) {
    user.toChat(`<span class='warning'>You don't want to harm ${e(M.name)}!</span>`);
    return true;
  }
  eyestab(I, user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50) ? user : M, user);
  return true;
}

const SCREWDRIVER_COLORS: Record<string, string> = {
  blue: "#1861d5",
  red: "#ff0000",
  pink: "#d5188d",
  brown: "#a05212",
  green: "#0e7f1b",
  cyan: "#18a2d5",
  yellow: "#ffa500",
};
const WIRECUTTER_COLORS: Record<string, string> = {
  blue: "#1861d5",
  red: "#951710",
  pink: "#d5188d",
  brown: "#a05212",
  green: "#0e7f1b",
  cyan: "#18a2d5",
  yellow: "#d58c18",
};

/** /obj/item/screwdriver */
export class Screwdriver extends Item {
  override type = "/obj/item/screwdriver";
  /** if the screwdriver uses random colouring */
  randomColor = true;

  override initialize() {
    super.initialize();
    if (this.randomColor) {
      this.iconState = "screwdriver";
      this.addAtomColour(SCREWDRIVER_COLORS[pick(Object.keys(SCREWDRIVER_COLORS))], ColourPriority.Fixed);
      this.updateIcon();
    }
    if (prob(75)) this.pixelY = rand(0, 16);
  }

  /** the metal bits drawn over the coloured handle, uncoloured */
  override buildOverlays(): Overlay[] {
    return this.randomColor ? [{ icon: this.icon, state: "screwdriver_screwybits" }] : [];
  }

  /** worn_overlays(): the head drawn uncoloured over the coloured handle in hand */
  override inhandOverlays(hand: "l" | "r"): Overlay[] {
    const o = super.inhandOverlays(hand);
    if (this.randomColor && o.length) o.push({ icon: o[0].icon, state: "screwdriver_head", layer: o[0].layer });
    return o;
  }

  /** get_belt_overlay(): the coloured body over the head */
  override getBeltOverlay(): Overlay[] {
    if (!this.randomColor) return super.getBeltOverlay();
    const icon = "icons/obj/clothing/belt_overlays";
    return [
      { icon, state: "screwdriver_head" },
      { icon, state: "screwdriver", color: this.color ?? undefined },
    ];
  }

  override attack(M: Mob, user: Mob) {
    if (screwdriverAttack(this, M, user)) return;
    return super.attack(M, user);
  }
}

/** /obj/item/screwdriver/abductor */
export class AbductorScrewdriver extends Screwdriver {
  override type = "/obj/item/screwdriver/abductor";
  override getBeltOverlay(): Overlay[] {
    return [{ icon: "icons/obj/clothing/belt_overlays", state: "screwdriver_nuke" }];
  }
}

/** /obj/item/wirecutters */
export class Wirecutters extends Item {
  override type = "/obj/item/wirecutters";
  randomColor = true;

  override initialize() {
    super.initialize();
    if (this.randomColor) {
      this.iconState = "cutters";
      this.addAtomColour(WIRECUTTER_COLORS[pick(Object.keys(WIRECUTTER_COLORS))], ColourPriority.Fixed);
      this.updateIcon();
    }
  }

  override buildOverlays(): Overlay[] {
    return this.randomColor ? [{ icon: this.icon, state: "cutters_cutty_thingy" }] : [];
  }

  /** cable restraints are snipped off rather than the wearer hit */
  override attack(C: Mob, user: Mob) {
    const cuffs = C instanceof Human ? C.slots.handcuffed : null;
    if (C instanceof Human && cuffs?.isType("/obj/item/restraints/handcuffs/cable")) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} cuts ${e(C.name)}'s restraints with ${e(this.name)}!</span>`);
      C.unequip(cuffs, true);
      cuffs.qdel();
      return;
    }
    if (C instanceof Carbon && Human.cutStrand?.(C, user)) return;
    return super.attack(C, user);
  }
}

/** /obj/item/kitchen/fork: a forkful of omelette fed to whoever it's used on, or else the eyes */
export class Fork extends Item {
  override type = "/obj/item/kitchen/fork";
  /** used to eat omelette */
  forkload: string | null = null;

  override attack(M: Mob, user: Mob) {
    if (!(M instanceof Carbon)) return super.attack(M, user);
    if (this.forkload) {
      if (M === user) M.visibleMessage(`<span class='notice'>${e(user.name)} eats a delicious forkful of omelette!</span>`);
      else M.visibleMessage(`<span class='notice'>${e(user.name)} feeds ${e(M.name)} a delicious forkful of omelette!</span>`);
      M.reagents?.add(this.forkload, 1);
      this.iconState = "fork";
      this.forkload = null;
      this.updateIcon();
      return;
    }
    if (user.zoneSelected === BODY_ZONE_PRECISE_EYES) {
      eyestab(this, user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50) ? user : M, user);
      return;
    }
    return super.attack(M, user);
  }
}

/** /obj/item/kitchen/knife: aimed at the eyes, it stabs them */
export class KitchenKnife extends Item {
  override type = "/obj/item/kitchen/knife";

  override attack(M: Mob, user: Mob) {
    if (user.zoneSelected === BODY_ZONE_PRECISE_EYES && M instanceof Living) {
      eyestab(this, user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50) ? user : M, user);
      return;
    }
    return super.attack(M, user);
  }
}

/** /obj/item/reagent_containers/food/snacks/omelette: a fork takes a unit of it at a time */
export class Omelette extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/omelette";

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (!(W instanceof Fork)) return super.attackBy(W, user, params);
    if (W.forkload) {
      user.toChat("<span class='warning'>You already have omelette on your fork!</span>");
      return true;
    }
    W.iconState = "forkloaded";
    W.updateIcon();
    user.visibleMessage(`${e(user.name)} takes a piece of omelette with ${pTheir(user)} fork!`, "<span class='notice'>You take a piece of omelette with your fork.</span>");
    const R = pick(this.reagents!.list);
    this.reagents!.remove(R.type, 1);
    W.forkload = R.type;
    if (this.reagents!.total <= 0) this.qdel();
    return true;
  }
}

registerType("/obj/item/screwdriver", Screwdriver);
registerType("/obj/item/screwdriver/abductor", AbductorScrewdriver);
registerType("/obj/item/wirecutters", Wirecutters);
registerType("/obj/item/kitchen/fork", Fork);
registerType("/obj/item/kitchen/knife", KitchenKnife);
registerType("/obj/item/reagent_containers/food/snacks/omelette", Omelette);
