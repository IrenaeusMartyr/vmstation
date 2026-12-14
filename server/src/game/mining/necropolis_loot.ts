// The necropolis chests' loot (modules/mining/lavaland/necropolis_chests.dm): the Rod of Asclepius and its oath
// (datums/status_effects/buffs.dm), the memento mori, the wisp lantern, the warp cubes, the paradox bags, the Book of
// Babel, the potion of flight, Jacob's ladder, the staff of lava and mayhem in a bottle. The H.E.C.K. suit and helmet
// from Bubblegum's chest (equipment/explorer_gear.dm) are here too.
import { escapeHtml, type Atom } from "../../engine/atom";
import { DROPDEL, Item, WEIGHT_CLASS_NORMAL } from "../../engine/item";
import { NODROP, Stat, SEE_MOBS, type Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { log, LogCategory } from "../../log";
import { ItemAction } from "../action";
import { adminLookupFlw, adminVerboseJmp } from "../admin_links";
import { messageAdmins, messageAdminsHtml } from "../announce";
import { SSblackbox, FeedbackType } from "../blackbox";
import { SpraycanPaintable } from "../components/spraycan_paintable";
import { Effect, TempVisual } from "../effects/effects";
import { hallucinate } from "../hallucination";
import { HudType, addDataHudTo, removeDataHudFrom } from "../huds";
import { areaCoord, keyName } from "../investigate";
import { Clothing } from "../items/items";
import { Helmet } from "../items/uniforms";
import { Storage } from "../items/storage";
import { isAwayLevel, isCentcomLevel, isReservedLevel } from "../levels";
import { isReebe } from "../antag/clockcult";
import { Bloodbath } from "../objects/mines";
import { Ladder } from "../objects/ladders";
import { hasHandForHeldIndex, newBodyPart } from "../mobs/bodyparts";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Silicon } from "../mobs/silicon";
import { SimpleAnimal } from "../mobs/simple";
import { HumanSpecies } from "../mobs/species";
import { Reagent, ReagentMethod, registerReagent, type ReagentMob } from "../reagents/reagent";
import { ReagentContainer } from "../reagents/reagent_containers/reagent_container";
import { Bottle } from "../reagents/reagent_containers/bottle";
import { canRead } from "../spells/granters";
import { applyStatus, defineStatus, hasStatus, type StatusEffect } from "../status_effects";
import { pick, prob } from "../util";
import type { Overlay } from "@vmstation/shared";

const e = escapeHtml;

/** STATUS_EFFECT_HIPPOCRATIC_OATH */
const HIPPOCRATIC_OATH = "Hippocratic Oath";
/** LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE */
const LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE = 192;
const BODY_ZONE_L_ARM = "l_arm";
const BODY_ZONE_R_ARM = "r_arm";

/** world.time based sleep() */
function sleep(A: Atom, ds: number): Promise<void> {
  return new Promise((resolve) => A.addTimer(resolve, ds));
}

/** get_held_index_of_item(): the hand holding it, counted from one (odd hands are left) */
function heldIndexOf(M: Mob, I: Item): number {
  const i = M.held.indexOf(I);
  return i < 0 ? 0 : i + 1;
}

/** put_in_hand(forced = TRUE): whatever is in that hand is dropped to make room */
function forcePutInHand(M: Mob, I: Item, hand: number) {
  const old = M.held[hand - 1];
  if (old) M.dropItemToGround(old);
  M.putInHand(I, hand - 1);
}

// ---- the Rod of Asclepius ----

/** /obj/item/rod_of_asclepius: swear the oath and it binds to your arm, healing everyone around you */
export class RodOfAsclepius extends Item {
  override type = "/obj/item/rod_of_asclepius";
  activated = false;
  usedHand = 0;

  override attackSelf(user: Mob) {
    void this.swear(user);
  }

  private async swear(user: Mob) {
    if (this.activated) return;
    if (!(user instanceof Carbon)) {
      user.toChat("<span class='warning'>The snake carving seems to come alive, if only for a moment, before returning to its dormant state, almost as if it finds you incapable of holding its oath.</span>");
      return;
    }
    const itemUser = user;
    this.usedHand = heldIndexOf(itemUser, this);
    if (hasStatus(itemUser, HIPPOCRATIC_OATH)) {
      user.toChat("<span class='warning'>You can't possibly handle the responsibility of more than one rod!</span>");
      return;
    }
    const failText = "<span class='warning'>The snake seems unsatisfied with your incomplete oath and returns to its previous place on the rod, returning to its dormant, wooden state. You must stand still while completing your oath!</span>";
    itemUser.toChat("<span class='notice'>The wooden snake that was carved into the rod seems to suddenly come alive and begins to slither down your arm! The compulsion to help others grows abnormally strong...</span>");
    const oath: [number, string][] = [
      [40, "I swear to fulfill, to the best of my ability and judgment, this covenant:"],
      [20, "I will apply, for the benefit of the sick, all measures that are required, avoiding those twin traps of overtreatment and therapeutic nihilism."],
      [30, "I will remember that I remain a member of society, with special obligations to all my fellow human beings, those sound of mind and body as well as the infirm."],
      [30, "If I do not violate this oath, may I enjoy life and art, respected while I live and remembered with affection thereafter. May I always act so as to preserve the finest traditions of my calling and may I long experience the joy of healing those who seek my help."],
    ];
    for (const [delay, line] of oath) {
      if (!(await itemUser.doAfter(delay, itemUser))) return void itemUser.toChat(failText);
      // forced = "hippocratic oath"
      itemUser.say(line);
    }
    itemUser.toChat("<span class='notice'>The snake, satisfied with your oath, attaches itself and the rod to your forearm with an inseparable grip. Your thoughts seem to only revolve around the core idea of helping others, and harm is nothing more than a distant, wicked memory...</span>");
    const effect = applyStatus(itemUser, HIPPOCRATIC_OATH);
    if (effect) effect.data.hand = this.usedHand;
    this.activate();
  }

  /** activated() */
  activate() {
    this.itemFlags |= DROPDEL;
    // ADD_TRAIT(src, TRAIT_NODROP, CURSED_ITEM_TRAIT)
    this.itemFlags |= NODROP;
    this.desc = "A short wooden rod with a mystical snake inseparably gripping itself and the rod to your forearm. It flows with a healing energy that disperses amongst yourself and those around you. ";
    this.iconState = "asclepius_active";
    this.activated = true;
    this.updateIcon();
  }
}

/** The oath's healing on everyone in view */
function healAround(owner: Living) {
  for (const L of world.view(owner, 7)) {
    if (!(L instanceof Living)) continue;
    if (L.health < L.maxHealth) world.spawn("/obj/effect/temp_visual/heal", L.getTurf(), { color: "#375637" });
    if (L instanceof Carbon) {
      L.adjustBruteLoss(-3.5);
      L.adjustFireLoss(-3.5);
      L.adjustToxLoss(-3.5, true, true); // Because Slime People are people too
      L.adjustOxyLoss(-3.5);
      L.adjustStaminaLoss(-3.5);
      L.adjustOrganLoss("brain", -3.5);
      L.adjustCloneLoss(-1); // Becasue apparently clone damage is the bastion of all health
    } else if (L instanceof Silicon) {
      L.adjustBruteLoss(-3.5);
      L.adjustFireLoss(-3.5);
    } else if (L instanceof SimpleAnimal) L.adjustHealth(-3.5, true, true);
  }
}

/** /datum/status_effect/hippocraticOath: a pacifist with the medical HUD, healing all around; the rod grows back */
defineStatus({
  id: HIPPOCRATIC_OATH,
  duration: -1,
  tickInterval: 25,
  statusType: "unique",
  examineText: "<span class='notice'>They seem to have an aura of healing and helpfulness about them.</span>",
  apply: (s) => {
    // Makes the user passive, it's in their oath not to harm!
    s.owner.traits.add(Trait.Pacifism, "hippocraticOath");
    addDataHudTo(s.owner, HudType.Medical);
    s.data.hand ??= 0;
    s.data.deathTick = 0;
  },
  remove: (s) => {
    s.owner.traits.delete(Trait.Pacifism, "hippocraticOath");
    removeDataHudFrom(s.owner, HudType.Medical);
  },
  tick: (s) => oathTick(s),
});

function oathTick(s: StatusEffect) {
  const owner = s.owner;
  if (owner.stat === Stat.Dead) {
    const deathTick = Number(s.data.deathTick);
    if (deathTick < 4) s.data.deathTick = deathTick + 1;
    else {
      owner.visibleMessage(`${e(owner.name)}'s soul is absorbed into the rod, relieving the previous snake of its duty.`);
      const healSnake = world.spawn<Living & { poisonType: string; realName: string }>("/mob/living/simple_animal/hostile/retaliate/poison/snake", owner.loc);
      const chems = ["/datum/reagent/medicine/bicaridine", "/datum/reagent/medicine/perfluorodecalin", "/datum/reagent/medicine/kelotane", "/datum/reagent/medicine/antitoxin"];
      healSnake.poisonType = pick(chems);
      healSnake.name = "Asclepius's Snake";
      healSnake.realName = "Asclepius's Snake";
      healSnake.desc = "A mystical snake previously trapped upon the Rod of Asclepius, now freed of its burden. Unlike the average snake, its bites contain chemicals with minor healing properties.";
      world.spawn("/obj/effect/decal/cleanable/ash", owner.loc);
      world.spawn("/obj/item/rod_of_asclepius", owner.loc);
      owner.qdel();
    }
    return;
  }
  if (owner instanceof Carbon) {
    const itemUser = owner;
    const hand = Number(s.data.hand);
    const heldItem = itemUser.held[hand - 1] ?? null;
    // Checks to make sure the rod is still in their hand
    if (heldItem === null || heldItem.type !== "/obj/item/rod_of_asclepius") {
      const newRod = world.spawn<RodOfAsclepius>("/obj/item/rod_of_asclepius", itemUser.loc);
      newRod.activate();
      if (!hasHandForHeldIndex(itemUser, hand)) {
        // If user does not have the corresponding hand anymore, give them one and return the rod to their hand
        const L = newBodyPart(itemUser, hand % 2 === 0 ? BODY_ZONE_R_ARM : BODY_ZONE_L_ARM, false, false);
        L?.attachLimb(itemUser);
        forcePutInHand(itemUser, newRod, hand);
        itemUser.toChat("<span class='notice'>Your arm suddenly grows back with the Rod of Asclepius still attached!</span>");
      } else {
        // Otherwise get rid of whatever else is in their hand and return the rod to said hand
        forcePutInHand(itemUser, newRod, hand);
        itemUser.toChat("<span class='notice'>The Rod of Asclepius suddenly grows back out of your arm!</span>");
      }
    }
    // Because a servant of medicines stops at nothing to help others, lets keep them on their toes and give them an additional boost.
    if (itemUser.health < itemUser.maxHealth) world.spawn("/obj/effect/temp_visual/heal", itemUser.getTurf(), { color: "#375637" });
    itemUser.adjustBruteLoss(-1.5);
    itemUser.adjustFireLoss(-1.5);
    itemUser.adjustToxLoss(-1.5, true, true); // Because Slime People are people too
    itemUser.adjustOxyLoss(-1.5);
    itemUser.adjustStaminaLoss(-1.5);
    itemUser.adjustOrganLoss("brain", -1.5);
    itemUser.adjustCloneLoss(-0.5); // Becasue apparently clone damage is the bastion of all health
  }
  // Heal all those around you, unbiased
  healAround(owner);
}

// ---- the memento mori ----

/** /obj/item/clothing/neck/necklace/memento_mori: bound to it, you won't die until it comes off, and then you do */
export class MementoMori extends Clothing {
  override type = "/obj/item/clothing/neck/necklace/memento_mori";
  activeOwner: Human | null = null;
  private action: ItemAction | null = null;

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (!this.itemActionSlotCheck(slot)) return;
    if (!this.action) {
      // /datum/action/item_action/hands_free/memento_mori: check_flags = NONE
      this.action = new ItemAction(this);
      this.action.name = "Memento Mori";
      this.action.desc = "Bind your life to the pendant.";
      this.action.checkFlags = 0;
    }
    this.action.grant(user);
  }

  /** item_action_slot_check() */
  private itemActionSlotCheck(slot: string) {
    return slot === "neck";
  }

  override dropped(user: Mob) {
    super.dropped(user);
    this.action?.remove(user);
    if (this.activeOwner) this.mori();
  }

  // Just in case
  override destroy() {
    if (this.activeOwner) this.mori();
    this.action?.qdel();
    this.action = null;
    super.destroy();
  }

  /** The action's Trigger() */
  uiActionClick(owner: Mob) {
    void this.trigger(owner);
  }

  private async trigger(owner: Mob) {
    if (!this.activeOwner) {
      if (owner instanceof Human) await this.memento(owner);
    } else {
      owner.toChat("<span class='warning'>You try to free your lifeforce from the pendant...</span>");
      if (await owner.doAfter(40, owner)) this.mori();
    }
  }

  /** memento() */
  async memento(user: Human) {
    user.toChat("<span class='warning'>You feel your life being drained by the pendant...</span>");
    if (await user.doAfter(40, user)) {
      user.toChat("<span class='notice'>Your lifeforce is now linked to the pendant! You feel like removing it would kill you, and yet you instinctively know that until then, you won't die.</span>");
      user.traits.add(Trait.NoDeath, "memento_mori");
      user.traits.add(Trait.NoHardCrit, "memento_mori");
      user.traits.add(Trait.NoCritDamage, "memento_mori");
      this.iconState = "memento_mori_active";
      this.updateIcon();
      this.activeOwner = user;
    }
  }

  /** mori() */
  mori() {
    this.iconState = "memento_mori";
    this.updateIcon();
    if (!this.activeOwner) return;
    // to avoid infinite looping when dust unequips the pendant
    const H = this.activeOwner;
    this.activeOwner = null;
    H.toChat("<span class='userdanger'>You feel your life rapidly slipping away from you!</span>");
    H.dust(true, true);
  }
}

// ---- the wisp lantern ----

/** /obj/item/wisp_lantern: home to a friendly wisp, let out to light your way */
export class WispLantern extends Item {
  override type = "/obj/item/wisp_lantern";
  wisp: Wisp | null = null;

  override initialize() {
    super.initialize();
    this.wisp = world.spawn<Wisp>("/obj/effect/wisp", this);
  }

  override attackSelf(user: Mob) {
    if (!this.wisp || this.wisp.destroyed) {
      user.toChat("<span class='warning'>The wisp has gone missing!</span>");
      this.iconState = "lantern";
      this.updateIcon();
      return;
    }
    if (this.wisp.loc === this) {
      user.toChat("<span class='notice'>You release the wisp. It begins to bob around your head.</span>");
      this.iconState = "lantern";
      this.wisp.orbit(user);
      SSblackbox.recordFeedback(FeedbackType.Tally, "wisp_lantern", 1, "Freed");
    } else {
      user.toChat("<span class='notice'>You return the wisp to the lantern.</span>");
      this.iconState = "lantern-blue";
      this.wisp.forceMove(this);
      SSblackbox.recordFeedback(FeedbackType.Tally, "wisp_lantern", 1, "Returned");
    }
    this.updateIcon();
  }

  override destroy() {
    if (this.wisp && !this.wisp.destroyed) {
      if (this.wisp.loc === this) this.wisp.qdel();
      else this.wisp.visibleMessage(`<span class='notice'>${e(this.wisp.name)} has a sad feeling for a moment, then it passes.</span>`);
    }
    super.destroy();
  }
}

/** /obj/effect/wisp: orbiting a mob, it lets them see living things through walls */
export class Wisp extends Effect {
  override type = "/obj/effect/wisp";
  sightFlags = SEE_MOBS;
  lightingAlpha: number | null = LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE;
  orbiting: Atom | null = null;

  /** orbit(): following the thing round; a mob's sight is improved while it does */
  orbit(thing: Atom) {
    if (this.orbiting) this.stopOrbit();
    this.orbiting = thing;
    const T = thing.getTurf();
    if (T) this.forceMove(T);
    SSobj.processing.add(this);
    world.fx({ kind: "animate", id: this.id, loop: true, offsets: [{ px: 20, py: 0, ms: 0 }, { px: 0, py: 20, ms: 500 }, { px: -20, py: 0, ms: 500 }, { px: 0, py: -20, ms: 500 }, { px: 20, py: 0, ms: 500 }] }, this);
    if (thing instanceof Living) {
      thing.updateSight();
      thing.toChat("<span class='notice'>The wisp enhances your vision.</span>");
    }
  }

  /** stop_orbit() */
  stopOrbit() {
    const parent = this.orbiting;
    this.orbiting = null;
    SSobj.processing.delete(this);
    if (parent instanceof Living) {
      // UnregisterSignal(COMSIG_MOB_UPDATE_SIGHT)
      parent.toChat("<span class='notice'>Your vision returns to normal.</span>");
      parent.updateSight();
    }
  }

  /** The orbit component: stays with the orbited thing, and ends when moved off it */
  process() {
    const o = this.orbiting;
    if (!o) return;
    if (o.destroyed) return this.stopOrbit();
    const T = o.getTurf();
    if (T && T !== this.loc) this.setLoc(T, true);
  }

  override forceMove(dest: Atom | null): boolean {
    const r = super.forceMove(dest);
    if (this.orbiting && dest !== this.orbiting.getTurf()) this.stopOrbit();
    return r;
  }

  /** update_user_sight() */
  updateUserSight(user: Mob) {
    user.sight |= this.sightFlags;
    if (this.lightingAlpha !== null) user.lightingAlpha = Math.min(user.lightingAlpha, this.lightingAlpha);
  }

  override destroy() {
    if (this.orbiting) this.stopOrbit();
    super.destroy();
  }
}

world.events.on("mobUpdateSight", (M: Mob) => {
  for (const W of SSobj.processing) if (W instanceof Wisp && W.orbiting === M) W.updateUserSight(M);
});

// ---- the warp cubes ----

/** /obj/item/warp_cube: use it to go to wherever its twin is */
export class WarpCube extends Item {
  override type = "/obj/item/warp_cube";
  teleportColor = "#3FBAFD";
  linked: WarpCube | null = null;
  teleporting = false;

  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/warp_cube/red") && !this.linked) {
      const blue = world.spawn<WarpCube>("/obj/item/warp_cube", this.loc);
      this.linked = blue;
      blue.linked = this;
    }
  }

  override attackSelf(user: Mob) {
    void this.warp(user);
  }

  private async warp(user: Mob) {
    const linked = this.linked;
    if (!linked) return void user.toChat(`${e(this.name)} fizzles uselessly.`);
    if (this.teleporting) return;
    this.teleporting = true;
    linked.teleporting = true;
    const T = this.getTurf();
    world.spawn<WarpCubeVisual>("/obj/effect/temp_visual/warp_cube", T).mimicWarp(user, this.teleportColor, true);
    SSblackbox.recordFeedback(FeedbackType.Tally, "warp_cube", 1, this.type);
    world.spawn<WarpCubeVisual>("/obj/effect/temp_visual/warp_cube", linked.getTurf()).mimicWarp(user, linked.teleportColor, false);
    const linkHolder = world.spawn<Movable>("/obj/effect/warp_cube", T);
    user.forceMove(linkHolder); // mess around with loc so the user can't wander around
    await sleep(this, 2.5);
    if (user.destroyed) return void linkHolder.qdel();
    if (linked.destroyed) {
      user.forceMove(linkHolder.getTurf());
      linkHolder.qdel();
      return;
    }
    linkHolder.forceMove(linked.getTurf());
    await sleep(this, 2.5);
    if (user.destroyed) return void linkHolder.qdel();
    this.teleporting = false;
    if (!linked.destroyed) linked.teleporting = false;
    user.forceMove(linkHolder.getTurf());
    linkHolder.qdel();
  }
}

/** /obj/effect/warp_cube: the user's hiding place between cubes */
export class WarpCubeHolder extends Effect {
  override type = "/obj/effect/warp_cube";
  override exAct() {}
}

/** /obj/effect/temp_visual/warp_cube: the user's likeness, tinted the cube's colour, fading out or in */
export class WarpCubeVisual extends TempVisual {
  override type = "/obj/effect/temp_visual/warp_cube";
  override duration = 5;
  outgoing = true;
  private mimicOverlays: Overlay[] = [];

  override initialize() {
    super.initialize();
    // Initialize() with no teleporting atom: INITIALIZE_HINT_QDEL, unless mimicWarp() comes straight after
    this.addTimer(() => {
      if (!this.mimicOverlays.length && !this.iconState) this.qdel();
    }, 0);
  }

  mimicWarp(A: Atom, warpColor: string | null, newOutgoing: boolean) {
    this.outgoing = newOutgoing;
    this.name = A.name;
    this.icon = A.icon;
    this.iconState = A.iconState;
    this.mimicOverlays = [...A.overlays];
    this.dir = A.dir;
    if (warpColor) {
      this.color = warpColor;
      this.lightRange = 1.4;
      this.lightPower = 1;
      this.lightColor = warpColor;
    }
    this.mouseOpacity = 0;
    this.updateIcon();
    // The skewed, doubled transform can't be drawn; the turn and the fade are
    if (!this.outgoing) {
      this.alpha = 0;
      world.fx({ kind: "animate", id: this.id, offsets: [{ px: 0, py: 0, alpha: A.alpha, turn: 0, ms: this.duration * 100 }] }, this);
    } else world.fx({ kind: "animate", id: this.id, offsets: [{ px: 0, py: 0, alpha: 0, turn: 180, ms: this.duration * 100 }] }, this);
  }

  override buildOverlays(): Overlay[] {
    return this.mimicOverlays;
  }
}

// ---- the paradox bags ----

/** Paradox bags hand the blue bag its master as it's made */
let pendingMaster: Storage | null = null;

/** /obj/item/shared_storage: somehow, it's in two places at once */
export class SharedStorage extends Storage {
  override type = "/obj/item/shared_storage";

  override initialize() {
    super.initialize();
    this.maxWClass = WEIGHT_CLASS_NORMAL;
    this.maxCombinedWClass = 60;
    this.storageSlots = 21;
    if (this.isType("/obj/item/shared_storage/red")) {
      pendingMaster = this;
      try {
        world.spawn("/obj/item/shared_storage/blue", this.dropLocation());
      } finally {
        pendingMaster = null;
      }
    } else if (this.isType("/obj/item/shared_storage/blue")) {
      const master = pendingMaster;
      if (!master) return void this.qdel(); // INITIALIZE_HINT_QDEL
      this.storageMaster = master;
      master.storageSlaves.add(this);
    }
  }

  override destroy() {
    if (this.storageMaster) this.storageMaster.storageSlaves.delete(this);
    // change_master(null) on every slave: they no longer reach anything
    for (const S of this.storageSlaves) S.storageMaster = null;
    this.storageSlaves.clear();
    super.destroy();
  }
}

// ---- the Book of Babel ----

/** /obj/item/book_of_babel: every language there is, and the book crumbles to dust */
export class BookOfBabel extends Item {
  override type = "/obj/item/book_of_babel";
  override attackSelf(user: Mob) {
    if (!canRead(user, this)) return;
    user.toChat("You flip through the pages of the book, quickly and conveniently learning every language in existence. Somewhat less conveniently, the aging book crumbles to dust in the process. Whoops.");
    user.grantAllLanguages(true);
    world.spawn("/obj/effect/decal/cleanable/ash", user.getTurf());
    this.qdel();
  }
}

// ---- the potion of flight ----

/** /obj/item/reagent_containers/glass/bottle/potion: the flask, full or empty, without the bottle's fill levels */
export class Potion extends Bottle {
  override type = "/obj/item/reagent_containers/glass/bottle/potion";
  override updateIcon() {
    this.iconState = this.reagents?.total ? "potionflask" : "potionflask_empty";
    super.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return ReagentContainer.prototype.buildOverlays.call(this);
  }
}

/** /datum/reagent/flightpotion: a full five units turn a plain human into an angel */
class FlightPotionReagent extends Reagent {
  override type = "/datum/reagent/flightpotion";
  override reactionMob(M: ReagentMob, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (M instanceof Carbon && M.stat !== Stat.Dead) {
      // implying xenohumans are holy
      if (!(M instanceof Human && M.species instanceof HumanSpecies) || reacVolume < 5) {
        if (method === ReagentMethod.Ingest && showMessage) M.toChat("<span class='notice'><i>You feel nothing but a terrible aftertaste.</i></span>");
        return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
      }
      M.toChat("<span class='userdanger'>A terrible pain travels down your back as wings burst out!</span>");
      M.setSpecies("/datum/species/angel");
      M.loc?.playSound("sound/items/poster_ripped.ogg", 50, true, -1);
      M.adjustBruteLoss(20);
      M.emote("scream");
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }
}
registerReagent(FlightPotionReagent);

// ---- Jacob's ladder ----

/** /obj/item/jacobs_ladder: unfolded, a ladder on every level there is, here */
export class JacobsLadder extends Item {
  override type = "/obj/item/jacobs_ladder";
  override attackSelf(user: Mob) {
    const T = this.getTurf();
    if (!T) return;
    const ladderX = T.x;
    const ladderY = T.y;
    user.toChat("<span class='notice'>You unfold the ladder. It extends much farther than you were expecting.</span>");
    let lastLadder: Ladder | null = null;
    for (let i = 1; i <= world.levels.length; i++) {
      if (isCentcomLevel(i) || isReservedLevel(i) || isReebe(i) || isAwayLevel(i)) continue;
      const T2 = world.turfAt(ladderX, ladderY, i);
      // Initialize(mapload, up = null, down = last_ladder)
      const L: Ladder = world.spawn<Ladder>("/obj/structure/ladder/unbreakable/jacob", T2);
      if (lastLadder) {
        L.down = lastLadder;
        lastLadder.up = L;
        lastLadder.updateIcon();
      }
      L.updateIcon();
      lastLadder = L;
    }
    this.qdel();
  }
}

// ---- the staff of lava ----

/** /obj/item/lava_staff: turns the floor to lava, and lava back to basalt */
export class LavaStaff extends Item {
  override type = "/obj/item/lava_staff";
  turfType = "/turf/open/lava/smooth";
  transformString = "lava";
  resetTurfType = "/turf/open/floor/plating/asteroid/basalt";
  resetString = "basalt";
  createCooldown = 100;
  createDelay = 30;
  resetCooldown = 50;
  timer = 0;
  private static readonly bannedTurfs = ["/turf/open/space/transit", "/turf/closed"];

  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (this.timer > world.time) return;
    if (LavaStaff.bannedTurfs.some((t) => target.isType(t))) return;
    if (!user.client) return;
    if (!world.inView(user, target, user.client.viewRange)) return;
    const T = target.getTurf();
    if (!T || !T.isType("/turf/open")) return;
    void this.transform(T, user);
  }

  private async transform(T: Turf, user: Mob) {
    if (!T.isType(this.turfType)) {
      const L = world.spawn<TempVisual>("/obj/effect/temp_visual/lavastaff", T);
      L.alpha = 0;
      world.fx({ kind: "animate", id: L.id, offsets: [{ px: 0, py: 0, alpha: 255, ms: this.createDelay * 100 }] }, L);
      user.visibleMessage(`<span class='danger'>${e(user.name)} points ${e(this.name)} at ${e(T.name)}!</span>`);
      this.timer = world.time + this.createDelay + 1;
      if (await user.doAfter(this.createDelay, T)) {
        const oldName = T.name;
        if (T.terraformTurf(this.turfType)) {
          user.visibleMessage(`<span class='danger'>${e(user.name)} turns ${e(theName(oldName))} into ${this.transformString}!</span>`);
          messageAdminsHtml(`${adminLookupFlw(user)} fired the lava staff at ${adminVerboseJmp(T)}`);
          log(LogCategory.Game, `${keyName(user)} fired the lava staff at ${areaCoord(T)}.`);
          this.timer = world.time + this.createCooldown;
          T.playSound("sound/magic/fireball.ogg", 200, true);
        }
      } else this.timer = world.time;
      L.qdel();
    } else {
      const oldName = T.name;
      if (T.terraformTurf(this.resetTurfType)) {
        user.visibleMessage(`<span class='danger'>${e(user.name)} turns ${e(theName(oldName))} into ${this.resetString}!</span>`);
        this.timer = world.time + this.resetCooldown;
        T.playSound("sound/magic/fireball.ogg", 200, true);
      }
    }
  }
}

/** \the [old_name]: a name that isn't proper takes "the" */
function theName(name: string): string {
  return /^[A-Z]/.test(name) ? name : `the ${name}`;
}

// ---- mayhem in a bottle ----

/** /obj/item/mayhem: everyone near falls into a blood frenzy */
export class Mayhem extends Item {
  override type = "/obj/item/mayhem";
  override attackSelf(user: Mob) {
    for (const H of world.inRange(user, 7)) {
      if (!(H instanceof Human)) continue;
      const B = world.spawn<Bloodbath>("/obj/effect/mine/pickup/bloodbath", H);
      void B.mineEffect(H);
    }
    user.toChat("<span class='notice'>You shatter the bottle!</span>");
    user.loc?.playSound("sound/effects/glassbr1.ogg", 100, true);
    messageAdminsHtml(`${adminLookupFlw(user)} has activated a bottle of mayhem!`);
    log(LogCategory.Attack, `${keyName(user)} activated a bottle of mayhem (${this.name})`);
    this.qdel();
  }
}

// ---- the H.E.C.K. suit (equipment/explorer_gear.dm) ----

/** /obj/item/clothing/suit/space/hostile_environment: cursed by Bubblegum, it whispers to its wearer */
export class HostileEnvironmentSuit extends Clothing {
  override type = "/obj/item/clothing/suit/space/hostile_environment";
  private paintable: SpraycanPaintable | null = null;

  override initialize() {
    super.initialize();
    this.paintable = new SpraycanPaintable(this);
    SSobj.processing.add(this);
  }

  override destroy() {
    SSobj.processing.delete(this);
    this.paintable?.destroy();
    super.destroy();
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (this.paintable?.repaint(I, user)) return true;
    return super.attackBy(I, user, params);
  }

  process() {
    const C = this.loc;
    // cursed by bubblegum
    if (C instanceof Carbon && prob(2)) {
      if (prob(15)) {
        hallucinate(C, "oh_yeah");
        C.toChat(`<span class='colossus'><b>${pick(["I AM IMMORTAL.", "I SHALL TAKE BACK WHAT'S MINE.", "I SEE YOU.", "YOU CANNOT ESCAPE ME FOREVER.", "DEATH CANNOT HOLD ME."])}</b></span>`);
      } else C.toChat(`<span class='warning'>${pick(["You hear faint whispers.", "You smell ash.", "You feel hot.", "You hear a roar in the distance."])}</span>`);
    }
  }
}

/** /obj/item/clothing/head/helmet/space/hostile_environment: with its glass, which keeps its colour */
export class HostileEnvironmentHelmet extends Helmet {
  override type = "/obj/item/clothing/head/helmet/space/hostile_environment";
  private paintable: SpraycanPaintable | null = null;

  override initialize() {
    super.initialize();
    this.paintable = new SpraycanPaintable(this);
    this.updateIcon();
  }

  override destroy() {
    this.paintable?.destroy();
    super.destroy();
  }

  override attackBy(I: Item, user: Mob) {
    if (this.paintable?.repaint(I, user)) return true;
    return super.attackBy(I, user);
  }

  override buildOverlays(): Overlay[] {
    // glass_overlay.appearance_flags = RESET_COLOR: the overlay carries no colour of its own
    return [...super.buildOverlays(), { icon: this.icon, state: "hostile_env_glass" }];
  }
}

registerType("/obj/item/rod_of_asclepius", RodOfAsclepius);
registerType("/obj/item/clothing/neck/necklace/memento_mori", MementoMori);
registerType("/obj/item/wisp_lantern", WispLantern);
registerType("/obj/effect/wisp", Wisp);
registerType("/obj/item/warp_cube", WarpCube);
registerType("/obj/effect/warp_cube", WarpCubeHolder);
registerType("/obj/effect/temp_visual/warp_cube", WarpCubeVisual);
registerType("/obj/item/shared_storage", SharedStorage);
registerType("/obj/item/book_of_babel", BookOfBabel);
registerType("/obj/item/reagent_containers/glass/bottle/potion", Potion);
registerType("/obj/item/jacobs_ladder", JacobsLadder);
registerType("/obj/item/lava_staff", LavaStaff);
registerType("/obj/item/mayhem", Mayhem);
registerType("/obj/item/clothing/suit/space/hostile_environment", HostileEnvironmentSuit);
registerType("/obj/item/clothing/head/helmet/space/hostile_environment", HostileEnvironmentHelmet);
