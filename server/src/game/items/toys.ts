// Toys (game/objects/items/toys.dm): water balloons and balloons, the cap gun, toy swords, the windup toolbox, snap
// pops, the mech prizes, the talking toys, cards, the toy nuke, the mini-meteor, the big red button, snowballs, the
// beach ball, the steampunk watch, the toy xeno, action figures, the ventriloquist dummy and seashells. The plushes
// are plushes.ts and the magic eightball eightball.ts.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { NODROP, type Mob } from "../../engine/mob";
import type { Movable, ThrownThing } from "../../engine/movable";
import { Item, NOPASS, SuicideDamage, WEIGHT_CLASS_BULKY, WEIGHT_CLASS_SMALL } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Reagents } from "../reagents/holder";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { addFingerprint } from "../forensics";
import { Cleanable, doSparks } from "../effects/effects";
import { generateIonLaw } from "../events/ion_storm";
import { fakeDevil, devilLore } from "../antag/devil";
import { chatter } from "../medical/internal_organs/tongue";
import { sendSpeech } from "../speech";
import { stringsFile } from "../strings";
import { prompts } from "../input";
import { openUI, closeUIFor, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, pickWeight, rand, shuffle, pTheir, pThey, pHave, shakeCamera, stationTimeTimestamp, strippedInput } from "../util";
import type { HolodeckComputer } from "../machinery/holodeck";

/** MAX_NAME_LEN */
const MAX_NAME_LEN = 42;

/** A wait in milliseconds, on the atom's timers */
const sleep = (A: Atom, ms: number) => new Promise<void>((r) => A.addTimer(r, ms));

/** The mobs on the turfs within range of an atom, as for(var/mob/M in urange(range, src)) */
function mobsInURange(A: Atom, range: number): Mob[] {
  const T = A.getTurf();
  if (!T) return [];
  const out: Mob[] = [];
  for (const M of world.mobs) {
    const MT = M.loc;
    if (!MT?.isTurf() || MT.z !== T.z) continue;
    if (Math.max(Math.abs(MT.x - T.x), Math.abs(MT.y - T.y)) <= range) out.push(M);
  }
  return out;
}

// ---- balloons ----

/** /obj/item/toy/waterballoon: filled from a beaker or a tank, it bursts over whatever it hits */
export class WaterBalloon extends Item {
  override type = "/obj/item/toy/waterballoon";
  reagents = new Reagents(10, this);

  /** attack(): a balloon doesn't hit anyone */
  override attack(_target: Mob, _user: Mob) {
    return;
  }

  override afterAttack(A: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(A, user, proximity);
    if (!proximity) return;
    if (!A.isType("/obj/structure/reagent_dispensers")) return;
    const RD = A as Atom & { reagents: Reagents };
    if (RD.reagents.total <= 0) user.toChat(`<span class='warning'>${e(RD.name)} is empty.</span>`);
    else if (this.reagents.total >= 10) user.toChat(`<span class='warning'>${e(this.name)} is full.</span>`);
    else {
      RD.reagents.transferTo(this.reagents, 10);
      user.toChat(`<span class='notice'>You fill the balloon with the contents of ${e(A.name)}.</span>`);
      this.desc = "A translucent balloon with some form of liquid sloshing around in it.";
      this.updateIcon();
    }
  }

  override attackBy(I: Item, user: Mob) {
    if (I.isType("/obj/item/reagent_containers/glass")) {
      const R = (I as Item & { reagents?: Reagents | null }).reagents;
      if (R) {
        if (R.total <= 0) user.toChat(`<span class='warning'>${e(I.name)} is empty.</span>`);
        else if (this.reagents.total >= 10) user.toChat(`<span class='warning'>${e(this.name)} is full.</span>`);
        else {
          this.desc = "A translucent balloon with some form of liquid sloshing around in it.";
          user.toChat(`<span class='notice'>You fill the balloon with the contents of ${e(I.name)}.</span>`);
          R.transferTo(this.reagents, 10);
          this.updateIcon();
        }
      }
      return true;
    }
    if (I.sharpness) {
      this.balloonBurst();
      return true;
    }
    return super.attackBy(I, user);
  }

  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    // Was it caught by a mob?
    const caught = super.throwImpact(hitAtom, TT);
    if (!caught) this.balloonBurst(hitAtom);
    return caught;
  }

  /** balloon_burst(): splashes everything on the turf; an empty one doesn't burst at all */
  balloonBurst(AT: Atom | null = null) {
    if (this.reagents.total < 1) return;
    const T = AT ? AT.getTurf() : this.getTurf();
    if (!T) return;
    T.visibleMessage(`<span class='danger'>${e(this.name)} bursts!</span>`, undefined, "<span class='italics'>You hear a pop and a splash.</span>");
    this.reagents.reaction(T);
    for (const A of [...T.contents]) this.reagents.reaction(A);
    this.iconState = "burst";
    this.qdel();
  }

  override updateIconState() {
    if (this.reagents.total >= 1) {
      this.iconState = "waterballoon";
      this.itemState = "balloon";
    } else {
      this.iconState = "waterballoon-e";
      this.itemState = "balloon-empty";
    }
  }
}

/** BALLOON_COLORS */
const BALLOON_COLORS = ["red", "blue", "green", "yellow"];

/** /obj/item/toy/balloon: a random colour, unless it's one of the special ones */
export class Balloon extends Item {
  override type = "/obj/item/toy/balloon";
  randomColor = true;
  override initialize() {
    super.initialize();
    if (this.randomColor) {
      const chosen = pick(BALLOON_COLORS);
      this.name = `${chosen} ${this.name}`;
      this.iconState = `${this.iconState}_${chosen}`;
      this.itemState = this.iconState;
    }
  }
}

/** /obj/item/toy/balloon/syndicate: an antagonist holding it feels like a badass */
export class SyndicateBalloon extends Balloon {
  override type = "/obj/item/toy/balloon/syndicate";
  override randomColor = false;
  override pickup(user: Mob) {
    super.pickup(user);
    if (user?.mind?.antagDatums.length) world.events.emit("moodEvent", user, "badass_antag", "badass_antag");
  }
  override dropped(user: Mob) {
    if (user) world.events.emit("clearMoodEvent", user, "badass_antag");
    super.dropped(user);
  }
  override destroy() {
    if (this.loc?.isType("/mob")) world.events.emit("clearMoodEvent", this.loc, "badass_antag");
    super.destroy();
  }
}

// ---- the cap gun ----

/** /obj/item/toy/gun: seven caps, reloaded from a box of capgun ammo */
export class CapGun extends Item {
  override type = "/obj/item/toy/gun";
  bullets = 7;

  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`There ${this.bullets === 1 ? "is" : "are"} ${this.bullets} cap${this.bullets === 1 ? "" : "s"} left.`);
    return out;
  }

  override attackBy(A: Item, user: Mob) {
    if (!(A instanceof CapGunAmmo)) return super.attackBy(A, user);
    if (this.bullets >= 7) {
      user.toChat("<span class='warning'>It's already fully loaded!</span>");
      return true;
    }
    if (A.amountLeft <= 0) {
      user.toChat("<span class='warning'>There are no more caps!</span>");
      return true;
    }
    if (A.amountLeft < 7 - this.bullets) {
      this.bullets += A.amountLeft;
      user.toChat(`<span class='notice'>You reload ${A.amountLeft} cap${A.amountLeft === 1 ? "" : "s"}.</span>`);
      A.amountLeft = 0;
    } else {
      const n = 7 - this.bullets;
      user.toChat(`<span class='notice'>You reload ${n} cap${n === 1 ? "" : "s"}.</span>`);
      A.amountLeft -= n;
      this.bullets = 7;
    }
    A.updateIcon();
    return true;
  }

  override afterAttack(target: Atom, user: Mob, flag: boolean) {
    super.afterAttack(target, user, flag);
    if (flag) return;
    if (!user.isAdvancedToolUser()) {
      user.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
      return;
    }
    addFingerprint(this, user);
    if (this.bullets < 1) {
      if (user instanceof Living) user.showMessage("<span class='warning'>*click*</span>", 2);
      this.playSound("sound/weapons/gun_dry_fire.ogg", 30, true);
      return;
    }
    user.playSound("sound/weapons/gunshot.ogg", 100, true);
    this.bullets--;
    user.visibleMessage(`<span class='danger'>${e(user.name)} fires ${e(this.name)} at ${e(target.name)}!</span>`, `<span class='danger'>You fire ${e(this.name)} at ${e(target.name)}!</span>`, "<span class='italics'>You hear a gunshot!</span>");
  }
}

/** /obj/item/toy/ammo/gun: a box of seven caps */
export class CapGunAmmo extends Item {
  override type = "/obj/item/toy/ammo/gun";
  amountLeft = 7;
  override updateIconState() {
    this.iconState = `357OLD-${this.amountLeft}`;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`There ${this.amountLeft === 1 ? "is" : "are"} ${this.amountLeft} cap${this.amountLeft === 1 ? "" : "s"} left.`);
    return out;
  }
}

// ---- toy swords ----

/** /obj/item/toy/sword: a plastic energy sword; two make a double-bladed one, and a multitool makes it rainbow */
export class ToySword extends Item {
  override type = "/obj/item/toy/sword";
  active = false;
  hacked = false;
  itemColor: string | null = null;

  override attackSelf(user: Mob) {
    this.active = !this.active;
    if (this.active) {
      user.toChat("<span class='notice'>You extend the plastic blade with a quick flick of your wrist.</span>");
      user.playSound("sound/weapons/saberon.ogg", 20, true);
      this.iconState = this.itemState = this.hacked ? "swordrainbow" : "swordblue";
      this.wClass = WEIGHT_CLASS_BULKY;
    } else {
      user.toChat("<span class='notice'>You push the plastic blade back down into the handle.</span>");
      user.playSound("sound/weapons/saberoff.ogg", 20, true);
      this.iconState = this.itemState = "sword0";
      this.wClass = WEIGHT_CLASS_SMALL;
    }
    this.updateIcon();
    addFingerprint(this, user);
  }

  override attackBy(W: Item, user: Mob) {
    if (W instanceof ToySword) {
      if (W.itemFlags & NODROP || this.itemFlags & NODROP) {
        const stuck = this.itemFlags & NODROP;
        user.toChat(`<span class='warning'>${e((stuck ? this : W).name)} is stuck to your hand, you can't attach it to ${e((stuck ? W : this).name)}!</span>`);
        return true;
      }
      user.toChat("<span class='notice'>You attach the ends of the two plastic swords, making a single double-bladed toy! You're fake-cool.</span>");
      const newSaber = world.spawn<Item & { hacked: boolean; itemColor: string | null }>("/obj/item/twohanded/dualsaber/toy", user.loc);
      // That's right, we'll only check the "original" "sword"
      if (this.hacked) {
        newSaber.hacked = true;
        newSaber.itemColor = "rainbow";
      }
      W.qdel();
      this.qdel();
      return true;
    }
    if (W.isTool("multitool")) {
      if (!this.hacked) {
        this.hacked = true;
        this.itemColor = "rainbow";
        user.toChat("<span class='warning'>RNBW_ENGAGE</span>");
        if (this.active) {
          this.iconState = "swordrainbow";
          this.updateIcon();
          user.updateInhands();
        }
      } else user.toChat("<span class='warning'>It's already fabulous!</span>");
      return true;
    }
    return super.attackBy(W, user);
  }
}

/** /obj/item/toy/windupToolbox: wind it up and it rumbles for a minute */
export class WindupToolbox extends Item {
  override type = "/obj/item/toy/windupToolbox";
  active = false;
  override attackSelf(user: Mob) {
    if (this.active) {
      user.toChat(`${e(this.name)} is already active.`);
      return;
    }
    this.iconState = "his_grace_awakened";
    this.updateIcon();
    user.toChat(`<span class='warning'>You wind up ${e(this.name)}, it begins to rumble.</span>`);
    this.active = true;
    this.addTimer(() => this.stopRumble(), 60000);
  }
  /** stopRumble() */
  stopRumble() {
    this.iconState = String(initial(this.type, "iconState") ?? "his_grace");
    this.updateIcon();
    this.active = false;
  }
}

// ---- snap pops ----

/** /obj/item/toy/snappop: pops with sparks and ash when thrown, burnt or run over */
export class SnapPop extends Item {
  override type = "/obj/item/toy/snappop";
  ashType = "/obj/effect/decal/cleanable/ash";

  /** pop_burst() */
  popBurst(n = 3, _cardinalOnly = 1) {
    if (this.destroyed) return;
    const T = this.getTurf();
    if (T) doSparks(n, true, T);
    world.spawn(this.ashType, this.loc);
    this.visibleMessage(`<span class='warning'>${e(this.name)} explodes!</span>`, undefined, "<span class='italics'>You hear a snap!</span>");
    this.playSound("sound/effects/snap.ogg", 50, true);
    this.qdel();
  }

  override fireAct(_temp: number, _volume: number) {
    this.popBurst();
  }

  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    const caught = super.throwImpact(hitAtom, TT);
    if (!caught) this.popBurst();
    return caught;
  }

  /** Crossed(): humans running over it, or any silicon; carp and the like don't set it off */
  override crossed(H: Movable, oldLoc: Atom | null) {
    super.crossed(H, oldLoc);
    if (!(H instanceof Human) && !H.isType("/mob/living/silicon")) return;
    const M = H as Mob;
    if (M.isType("/mob/living/silicon") || M.moveIntent === "run") {
      M.toChat("<span class='danger'>You step on the snap pop!</span>");
      this.popBurst(2, 0);
    }
  }
}

/** /obj/item/toy/snappop/phoenix: its ash becomes another */
export class PhoenixSnapPop extends SnapPop {
  override type = "/obj/item/toy/snappop/phoenix";
  override ashType = "/obj/effect/decal/cleanable/ash/snappop_phoenix";
}

/** /obj/effect/decal/cleanable/ash/snappop_phoenix: thirty seconds later, a new phoenix snap pop */
export class PhoenixAsh extends Cleanable {
  override type = "/obj/effect/decal/cleanable/ash/snappop_phoenix";
  respawnTime = 30000;
  override initialize() {
    super.initialize();
    this.addTimer(() => this.respawn(), this.respawnTime);
  }
  /** respawn() */
  respawn() {
    if (this.destroyed) return;
    world.spawn("/obj/item/toy/snappop/phoenix", this.getTurf());
    this.qdel();
  }
}

// ---- mech prizes ----

/** /obj/item/toy/prize: play with it every three seconds (all credit to skasi for toy mech fun ideas) */
export class MechPrize extends Item {
  override type = "/obj/item/toy/prize";
  timer = 0;
  cooldown = 3000;
  quiet = false;
  override attackSelf(user: Mob) {
    if (this.timer < world.time) {
      user.toChat(`<span class='notice'>You play with ${e(this.name)}.</span>`);
      this.timer = world.time + this.cooldown;
      if (!this.quiet) user.playSound("sound/mecha/mechstep.ogg", 20, true);
    } else super.attackSelf(user);
  }
  /** attack_hand(): picking it up plays with it too */
  override attackHand(user: Mob): boolean {
    super.attackHand(user);
    if (this.loc === user) this.attackSelf(user);
    return true;
  }
}

// ---- talking toys ----

/** /obj/item/toy/talking: pull the string and it says something; language universal, so anyone can use it */
export class TalkingToy extends Item {
  override type = "/obj/item/toy/talking";
  cooldown = false;
  messages: string[] = ["I'm super generic!", "Mathematics class is of variable difficulty!"];
  span = "danger";
  rechargeTime = 3000;
  chattering = false;
  phomeme: string | null = null;

  override attackAlien(user: Mob) {
    this.attackHand(user);
  }

  override attackSelf(user: Mob) {
    if (!this.cooldown) {
      this.activationMessage(user);
      this.playSound("sound/machines/click.ogg", 20, true);
      void this.doToyTalk(user);
      this.cooldown = true;
      this.addTimer(() => (this.cooldown = false), this.rechargeTime);
      return;
    }
    super.attackSelf(user);
  }

  /** activation_message() */
  activationMessage(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)} pulls the string on ${e(this.name)}.</span>`, `<span class='notice'>You pull the string on ${e(this.name)}.</span>`, "<span class='notice'>You hear a string being pulled.</span>");
  }

  /** generate_messages() */
  generateMessages(): string[] {
    return [pick(this.messages)];
  }

  /** do_toy_talk(): each line a second apart */
  async doToyTalk(user: Mob) {
    for (const message of this.generateMessages()) {
      this.toyTalk(user, message);
      await sleep(this, 1000);
    }
  }

  /** toy_talk() */
  toyTalk(user: Mob, message: string) {
    user.loc?.visibleMessage(`<span class='${this.span}'>${e(message)}</span>`);
    if (this.chattering && this.phomeme) void chatter(message, this.phomeme, user);
  }
}

/** /obj/item/toy/talking/AI: announces a law, the ion storm kind */
export class ToyAI extends TalkingToy {
  override type = "/obj/item/toy/talking/AI";
  override generateMessages() {
    return [generateIonLaw()];
  }
}

/** /obj/item/toy/talking/codex_gigas: the lore of a devil it makes up on the spot */
export class ToyCodexGigas extends TalkingToy {
  override type = "/obj/item/toy/talking/codex_gigas";
  override rechargeTime = 6000;
  override activationMessage(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)} presses the button on ${e(this.name)}.</span>`, `<span class='notice'>You press the button on ${e(this.name)}.</span>`, "<span class='notice'>You hear a soft click.</span>");
  }
  override generateMessages() {
    const devil = fakeDevil();
    return [`Some fun facts about: ${devil.truename}`, devilLore(devil.bane), devilLore(devil.obligation), devilLore(devil.ban), devilLore(devil.banish)];
  }
}

// ---- cards ----

/** /obj/item/toy/cards: decks, hands and single cards, which carry their deck's style and its sharpness */
export class Cards extends Item {
  override type = "/obj/item/toy/cards";
  parentdeck: Cards | null = null;
  deckstyle = "nanotrasen";
  cardHitsound: string | null = null;
  cardForce = 0;
  cardThrowforce = 0;
  cardThrowSpeed = 3;
  cardThrowRange = 7;
  cardAttackVerb: string[] = ["attacked"];

  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is slitting ${pTheir(user)} wrists with ${e(this.name)}! It looks like ${pThey(user)} ${pHave(user)} a crummy hand!</span>`);
    this.playSound("sound/items/cardshuffle.ogg", 50, true);
    return SuicideDamage.Brute;
  }

  /** apply_card_vars(): supporting multiple types of card deck */
  applyCardVars(_newobj: Cards, sourceobj: Cards | null): boolean {
    return sourceobj instanceof Cards;
  }
}

/** /obj/item/toy/cards/deck: fifty-two cards, drawn from the top and added to the bottom */
export class CardDeck extends Cards {
  override type = "/obj/item/toy/cards/deck";
  cooldown = 0;
  /** Holodeck cards should not be infinite */
  holo: HolodeckComputer | null = null;
  cards: string[] = [];

  override initialize() {
    super.initialize();
    this.populateDeck();
  }

  /** populate_deck() */
  populateDeck() {
    this.iconState = `deck_${this.deckstyle}_full`;
    for (let i = 2; i <= 10; i++) for (const suit of ["Hearts", "Spades", "Clubs", "Diamonds"]) this.cards.push(`${i} of ${suit}`);
    for (const rank of ["King", "Queen", "Jack", "Ace"]) for (const suit of ["Hearts", "Spades", "Clubs", "Diamonds"]) this.cards.push(`${rank} of ${suit}`);
  }

  /** attack_hand(): always a draw, never picking the deck up */
  override attackHand(user: Mob): boolean {
    this.drawCard(user);
    return true;
  }

  /** draw_card() */
  drawCard(user: Mob) {
    if (user instanceof Living && !user.mobilityItem) return;
    if (!this.cards.length) {
      user.toChat("<span class='warning'>There are no more cards to draw!</span>");
      return;
    }
    const H = world.spawn<SingleCard>("/obj/item/toy/cards/singlecard", user.loc);
    // Track them leaving the holodeck
    this.holo?.spawned.push(H);
    const choice = this.cards[0];
    H.cardname = choice;
    H.parentdeck = this;
    H.applyCardVars(H, this);
    this.cards.splice(this.cards.indexOf(choice), 1);
    H.pickup(user);
    user.putInHands(H);
    user.visibleMessage(`${e(user.name)} draws a card from the deck.`, "<span class='notice'>You draw a card from the deck.</span>");
    this.updateIcon();
  }

  override updateIconState() {
    const n = this.cards.length;
    if (n > 26) this.iconState = `deck_${this.deckstyle}_full`;
    else if (n > 10) this.iconState = `deck_${this.deckstyle}_half`;
    else if (n > 0) this.iconState = `deck_${this.deckstyle}_low`;
    else this.iconState = `deck_${this.deckstyle}_empty`;
  }

  shuffleCards() {
    shuffle(this.cards);
  }

  /** attack_self(): a shuffle, once every five seconds */
  override attackSelf(user: Mob) {
    if (this.cooldown < world.time - 5000) {
      this.shuffleCards();
      this.playSound("sound/items/cardshuffle.ogg", 50, true);
      user.visibleMessage(`${e(user.name)} shuffles the deck.`, "<span class='notice'>You shuffle the deck.</span>");
      this.cooldown = world.time;
    }
  }

  override attackBy(I: Item, user: Mob) {
    if (I instanceof SingleCard) {
      if (I.parentdeck === this) {
        if (!user.unequip(I)) {
          user.toChat("<span class='warning'>The card is stuck to your hand, you can't add it to the deck!</span>");
          return true;
        }
        this.cards.push(I.cardname ?? "");
        user.visibleMessage(`${e(user.name)} adds a card to the bottom of the deck.`, "<span class='notice'>You add the card to the bottom of the deck.</span>");
        I.qdel();
      } else user.toChat("<span class='warning'>You can't mix cards from other decks!</span>");
      this.updateIcon();
      return true;
    }
    if (I instanceof CardHand) {
      if (I.parentdeck === this) {
        if (!user.unequip(I)) {
          user.toChat("<span class='warning'>The hand of cards is stuck to your hand, you can't add it to the deck!</span>");
          return true;
        }
        this.cards.push(...I.currenthand);
        user.visibleMessage(`${e(user.name)} puts ${pTheir(user)} hand of cards in the deck.`, "<span class='notice'>You put the hand of cards in the deck.</span>");
        I.qdel();
      } else user.toChat("<span class='warning'>You can't mix cards from other decks!</span>");
      this.updateIcon();
      return true;
    }
    return super.attackBy(I, user);
  }

  /** MouseDrop(): dragged onto yourself, the deck is picked up */
  mouseDragTo(over: Atom, M: Mob): boolean {
    if (!(M instanceof Living) || !M.mobilityItem) return false;
    if (!M.adjacent(this)) {
      M.toChat("<span class='warning'>You can't reach it from here!</span>");
      return true;
    }
    if (over === M && this.loc !== M) {
      M.putInHands(this);
      M.toChat("<span class='notice'>You pick up the deck.</span>");
      return true;
    }
    return false;
  }
}

/** /obj/item/toy/cards/cardhand: cards held fanned out, taken out one at a time */
export class CardHand extends Cards implements UIHost {
  override type = "/obj/item/toy/cards/cardhand";
  currenthand: string[] = [];
  uiKind = "browse";
  uiSize: [number, number] = [400, 240];

  override attackSelf(user: Mob) {
    openUI(user, this);
  }

  uiTitle() {
    return "Hand of Cards";
  }
  uiData(_user: Mob) {
    const link = (t: string) => `<a href='#' data-act='topic' data-p='${JSON.stringify({ pick: t }).replace(/'/g, "&#39;")}'>A ${e(t)}.</a>`;
    return { html: `You have:<BR>${this.currenthand.map((t) => `${link(t)}<BR>`).join("")}Which card will you remove next?` };
  }
  uiAutoUpdate() {
    return false;
  }
  uiCanUse(user: Mob) {
    return user.isHolding(this) || user.adjacent(this);
  }

  /** Topic(): take a card out; the last one left goes into the other hand */
  uiAct(cardUser: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (cardUser.stat || !(cardUser instanceof Human) || !cardUser.mobilityItem) return false;
    if (typeof params.pick !== "string" || !cardUser.isHolding(this)) return false;
    const choice = params.pick;
    const C = world.spawn<SingleCard>("/obj/item/toy/cards/singlecard", cardUser.loc);
    const i = this.currenthand.indexOf(choice);
    if (i >= 0) this.currenthand.splice(i, 1);
    C.parentdeck = this.parentdeck;
    C.cardname = choice;
    C.applyCardVars(C, this);
    C.pickup(cardUser);
    cardUser.putInHands(C);
    cardUser.visibleMessage(`<span class='notice'>${e(cardUser.name)} draws a card from ${pTheir(cardUser)} hand.</span>`, `<span class='notice'>You take the ${e(C.cardname)} from your hand.</span>`);
    openUI(cardUser, this);
    if (this.currenthand.length < 3) this.iconState = `${this.deckstyle}_hand2`;
    else if (this.currenthand.length < 4) this.iconState = `${this.deckstyle}_hand3`;
    else if (this.currenthand.length < 5) this.iconState = `${this.deckstyle}_hand4`;
    this.updateIcon();
    if (this.currenthand.length === 1) {
      const N = world.spawn<SingleCard>("/obj/item/toy/cards/singlecard", this.loc);
      N.parentdeck = this.parentdeck;
      N.cardname = this.currenthand[0];
      N.applyCardVars(N, this);
      closeUIFor(cardUser, this);
      this.qdel();
      N.pickup(cardUser);
      cardUser.putInHands(N);
      cardUser.toChat(`<span class='notice'>You also take ${e(this.currenthand[0])} and hold it.</span>`);
    }
    return true;
  }

  override attackBy(C: Item, user: Mob) {
    if (!(C instanceof SingleCard)) return super.attackBy(C, user);
    if (C.parentdeck === this.parentdeck) {
      this.currenthand.push(C.cardname ?? "");
      user.visibleMessage(`${e(user.name)} adds a card to ${pTheir(user)} hand.`, `<span class='notice'>You add the ${e(C.cardname ?? "")} to your hand.</span>`);
      C.qdel();
      openUI(user, this);
      if (this.currenthand.length > 4) this.iconState = `${this.deckstyle}_hand5`;
      else if (this.currenthand.length > 3) this.iconState = `${this.deckstyle}_hand4`;
      else if (this.currenthand.length > 2) this.iconState = `${this.deckstyle}_hand3`;
      this.updateIcon();
    } else user.toChat("<span class='warning'>You can't mix cards from other decks!</span>");
    return true;
  }

  override applyCardVars(newobj: Cards, sourceobj: Cards) {
    super.applyCardVars(newobj, sourceobj);
    newobj.deckstyle = sourceobj.deckstyle;
    // Another dumb hack, without this the hand is invisible (or has the default deckstyle) until another card is added
    newobj.iconState = `${this.deckstyle}_hand2`;
    newobj.cardHitsound = sourceobj.cardHitsound;
    newobj.cardForce = sourceobj.cardForce;
    newobj.cardThrowforce = sourceobj.cardThrowforce;
    newobj.cardThrowSpeed = sourceobj.cardThrowSpeed;
    newobj.cardThrowRange = sourceobj.cardThrowRange;
    newobj.cardAttackVerb = sourceobj.cardAttackVerb;
    newobj.resistanceFlags = sourceobj.resistanceFlags;
    newobj.updateIcon();
    return true;
  }
}

/** /obj/item/toy/cards/singlecard: face down until flipped; only its holder can read it */
export class SingleCard extends Cards {
  override type = "/obj/item/toy/cards/singlecard";
  cardname: string | null = null;
  flipped = false;

  override examine(user: Mob) {
    const out = super.examine(user);
    if (user instanceof Human) {
      if (user.isHolding(this)) user.visibleMessage(`${e(user.name)} checks ${pTheir(user)} card.`, `<span class='notice'>The card reads: ${e(this.cardname ?? "")}.</span>`);
      else out.push("<span class='warning'>You need to have the card in your hand to check it!</span>");
    }
    return out;
  }

  contextVerbs(user: Mob) {
    return user.adjacent(this) || user.isHolding(this) ? [{ name: "flip", label: "Flip Card" }] : [];
  }
  runContextVerb(user: Mob, name: string) {
    if (name === "flip" && (user.adjacent(this) || user.isHolding(this))) this.flip(user);
  }

  /** Flip(): face up shows the card (or the Ace of Spades with no name), face down hides it */
  flip(usr: Mob) {
    if (!(usr instanceof Human) || !usr.canUseTopic(this, true)) return;
    if (!this.flipped) {
      this.flipped = true;
      if (this.cardname) {
        this.iconState = `sc_${this.cardname}_${this.deckstyle}`;
        this.name = this.cardname;
      } else {
        this.iconState = `sc_Ace of Spades_${this.deckstyle}`;
        this.name = "What Card";
      }
      this.pixelX = 5;
    } else {
      this.flipped = false;
      this.iconState = `singlecard_down_${this.deckstyle}`;
      this.name = "card";
      this.pixelX = -5;
    }
    this.updateIcon();
  }

  override attackBy(I: Item, user: Mob) {
    if (I instanceof SingleCard) {
      if (I.parentdeck === this.parentdeck) {
        const H = world.spawn<CardHand>("/obj/item/toy/cards/cardhand", user.loc);
        H.currenthand.push(I.cardname ?? "", this.cardname ?? "");
        H.parentdeck = I.parentdeck;
        H.applyCardVars(H, I);
        user.toChat(`<span class='notice'>You combine the ${e(I.cardname ?? "")} and the ${e(this.cardname ?? "")} into a hand.</span>`);
        I.qdel();
        this.qdel();
        H.pickup(user);
        user.putInActiveHand(H);
      } else user.toChat("<span class='warning'>You can't mix cards from other decks!</span>");
    }
    // A second check, so a card on a card goes on to the parent's attackby too
    if (I instanceof CardHand) {
      const H = I;
      if (H.parentdeck === this.parentdeck) {
        H.currenthand.push(this.cardname ?? "");
        user.visibleMessage(`${e(user.name)} adds a card to ${pTheir(user)} hand.`, `<span class='notice'>You add the ${e(this.cardname ?? "")} to your hand.</span>`);
        this.qdel();
        openUI(user, H);
        if (H.currenthand.length > 4) H.iconState = `${this.deckstyle}_hand5`;
        else if (H.currenthand.length > 3) H.iconState = `${this.deckstyle}_hand4`;
        else if (H.currenthand.length > 2) H.iconState = `${this.deckstyle}_hand3`;
        H.updateIcon();
      } else user.toChat("<span class='warning'>You can't mix cards from other decks!</span>");
      return true;
    }
    return super.attackBy(I, user);
  }

  override attackSelf(user: Mob) {
    if (!(user instanceof Human) || !user.mobilityItem) return;
    this.flip(user);
  }

  override applyCardVars(newobj: Cards, sourceobj: Cards) {
    super.applyCardVars(newobj, sourceobj);
    newobj.deckstyle = sourceobj.deckstyle;
    // Without this the card is invisible until flipped. It's an ugly hack, but it works
    newobj.iconState = `singlecard_down_${this.deckstyle}`;
    newobj.cardHitsound = sourceobj.cardHitsound;
    newobj.hitsound = newobj.cardHitsound;
    newobj.cardForce = sourceobj.cardForce;
    newobj.force = newobj.cardForce;
    newobj.cardThrowforce = sourceobj.cardThrowforce;
    newobj.throwforce = newobj.cardThrowforce;
    newobj.cardThrowSpeed = sourceobj.cardThrowSpeed;
    newobj.throwSpeed = newobj.cardThrowSpeed;
    newobj.cardThrowRange = sourceobj.cardThrowRange;
    newobj.throwRange = newobj.cardThrowRange;
    newobj.cardAttackVerb = sourceobj.cardAttackVerb;
    newobj.attackVerb = newobj.cardAttackVerb;
    newobj.updateIcon();
    return true;
  }
}

// ---- Cards Against Spess (modules/games/cas.dm) ----

interface CasPlayingCard {
  name: string;
  face: string;
}
const BLANK_CARD = "Blank Card";

/** /obj/item/toy/cards/deck/cas: a random selection of the white or the black cards, the white ones with blanks to
 * write on. Any card of the game goes back into either deck */
export class CasDeck extends CardDeck {
  override type = "/obj/item/toy/cards/deck/cas";
  cardFace = "cas_white";
  blanks = 25;
  decksize = 150;
  casCards: CasPlayingCard[] = [];

  override populateDeck() {
    const possible = [...stringsFile(`${this.cardFace}.txt`)];
    if (possible.length < this.decksize) this.decksize = possible.length - 1;
    for (let i = 0; i < this.decksize; i++) this.casCards.push({ name: possible.splice(rand(0, possible.length - 1), 1)[0], face: this.cardFace });
    if (!this.blanks) return;
    for (let i = 0; i < this.blanks; i++) this.casCards.push({ name: BLANK_CARD, face: "cas_white" });
    // distribute blank cards throughout deck
    this.shuffleCards();
  }

  override shuffleCards() {
    shuffle(this.casCards);
  }

  override drawCard(user: Mob) {
    if (user instanceof Living && !user.mobilityItem) return;
    const choice = this.casCards.shift();
    if (!choice) {
      user.toChat("<span class='warning'>There are no more cards to draw!</span>");
      return;
    }
    const H = world.spawn<CasCard>("/obj/item/toy/cards/singlecard/cas", user.loc);
    H.blank = choice.name === BLANK_CARD;
    H.name = H.buffertext = choice.name;
    H.iconState = H.cardFace = choice.face;
    H.parentdeck = this;
    H.updateIcon();
    H.pickup(user);
    user.putInHands(H);
    user.visibleMessage(`${e(user.name)} draws a card from the deck.`, "<span class='notice'>You draw a card from the deck.</span>");
    this.updateIcon();
  }

  override attackBy(I: Item, user: Mob) {
    if (I instanceof CasCard) {
      if (!user.unequip(I)) {
        user.toChat("<span class='warning'>The card is stuck to your hand, you can't add it to the deck!</span>");
        return true;
      }
      this.casCards.push({ name: I.name, face: I.cardFace });
      user.visibleMessage(`${e(user.name)} adds a card to the bottom of the deck.`, "<span class='notice'>You add the card to the bottom of the deck.</span>");
      I.qdel();
    }
    this.updateIcon();
    return true;
  }

  override updateIconState() {
    if (this.casCards.length < 26) this.iconState = `deck_${this.deckstyle}_low`;
  }
}

/** /obj/item/toy/cards/singlecard/cas: anyone can read one that's face up */
export class CasCard extends SingleCard {
  override type = "/obj/item/toy/cards/singlecard/cas";
  cardFace = "cas_white";
  blank = false;
  buffertext = "A funny bit of text.";

  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.flipped) out.push("<span class='notice'>The card is face down.</span>");
    else if (this.blank) out.push("<span class='notice'>The card is blank. Write on it with a pen.</span>");
    else out.push(`<span class='notice'>The card reads: ${e(this.name)}</span>`);
    out.push("<span class='notice'>Alt-click to flip it.</span>");
    return out;
  }

  override flip(usr: Mob) {
    if (!(usr instanceof Human) || !usr.canUseTopic(this, true)) return;
    this.name = this.flipped ? this.buffertext : "CAS card";
    this.flipped = !this.flipped;
    this.updateIcon();
  }

  override altClick(user: Mob) {
    this.flip(user);
    return true;
  }

  override updateIconState() {
    this.iconState = this.flipped ? `${this.cardFace}_flipped` : this.cardFace;
  }

  override attackBy(I: Item, user: Mob) {
    if (I.isType("/obj/item/pen")) void this.writeOn(user);
    return false;
  }

  private async writeOn(user: Mob) {
    if (!user.isLiterate()) return user.toChat(`<span class='notice'>You scribble illegibly on ${e(this.name)}!</span>`);
    if (!this.blank) return user.toChat("<span class='warning'>You cannot write on that card!</span>");
    const cardtext = (await prompts.text(user, "Card Writing", "What do you wish to write on the card?", 50))?.replace(/[<>]/g, "").trim();
    if (!cardtext || !(user instanceof Living) || !user.canUseTopic(this, true)) return;
    this.name = this.buffertext = cardtext;
    this.blank = false;
  }
}

// ---- the toy nuke, the mini-meteor and the big red button ----

/** /obj/item/toy/nuke: an alarm and a countdown display, once every three minutes */
export class ToyNuke extends Item {
  override type = "/obj/item/toy/nuke";
  cooldown = 0;
  override async attackSelf(user: Mob) {
    if (this.cooldown < world.time) {
      // 3 minutes
      this.cooldown = world.time + 180000;
      user.visibleMessage(`<span class='warning'>${e(user.name)} presses a button on ${e(this.name)}.</span>`, `<span class='notice'>You activate ${e(this.name)}, it plays a loud noise!</span>`, "<span class='italics'>You hear the click of a button.</span>");
      await sleep(this, 500);
      this.iconState = "nuketoy";
      this.updateIcon();
      this.playSound("sound/machines/alarm.ogg", 100, false);
      await sleep(this, 13500);
      this.iconState = "nuketoycool";
      this.updateIcon();
      await sleep(this, this.cooldown - world.time);
      this.iconState = "nuketoyidle";
      this.updateIcon();
    } else {
      const timeleft = this.cooldown - world.time;
      user.toChat(`<span class='alert'>Nothing happens, and '</span>${Math.floor(timeleft / 1000)}<span class='alert'>' appears on a small display.</span>`);
    }
  }
}

/** /obj/item/toy/minimeteor: thrown, it lands with a bang that shakes everyone nearby */
export class MiniMeteor extends Item {
  override type = "/obj/item/toy/minimeteor";
  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    const caught = super.throwImpact(hitAtom, TT);
    if (!caught) {
      this.playSound("sound/effects/meteorimpact.ogg", 40, true);
      for (const M of mobsInURange(this, 10)) if (!M.stat && !M.isType("/mob/living/silicon/ai")) shakeCamera(M, 300, 1);
      this.qdel();
    }
    return caught;
  }
}

/** /obj/item/toy/redbutton: a far-off explosion, felt by everyone nearby one after the other */
export class RedButton extends Item {
  override type = "/obj/item/toy/redbutton";
  cooldown = 0;
  override async attackSelf(user: Mob) {
    if (this.cooldown < world.time) {
      // Sets cooldown at 30 seconds
      this.cooldown = world.time + 30000;
      user.visibleMessage(`<span class='warning'>${e(user.name)} presses the big red button.</span>`, "<span class='notice'>You press the button, it plays a loud noise!</span>", "<span class='italics'>The button clicks loudly.</span>");
      this.playSound("sound/effects/explosionfar.ogg", 50, false);
      for (const M of mobsInURange(this, 10)) {
        // Whoever's getting shaken is alive and not the AI
        if (!M.stat && !M.isType("/mob/living/silicon/ai")) {
          // Short delay to match up with the explosion sound
          await sleep(this, 800);
          shakeCamera(M, 200, 1);
        }
      }
    } else user.toChat("<span class='alert'>Nothing happens.</span>");
  }
}

// ---- snowballs and the beach ball ----

/** /obj/item/toy/snowball: clicking anything throws it; it pops when it lands */
export class Snowball extends Item {
  override type = "/obj/item/toy/snowball";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (user.dropItem(this)) this.throwAt(target, this.throwRange, this.throwSpeed);
  }
  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    const caught = super.throwImpact(hitAtom, TT);
    if (!caught) {
      this.playSound("sound/effects/pop.ogg", 20, true);
      this.qdel();
    }
    return caught;
  }
}

/** /obj/item/toy/beach_ball: clicking anything throws it */
export class BeachBall extends Item {
  override type = "/obj/item/toy/beach_ball";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (user.dropItem(this)) this.throwAt(target, this.throwRange, this.throwSpeed);
  }
}

// ---- the steampunk watch and the toy xeno ----

/** /obj/item/toy/clockwork_watch: the Ark's sound every three minutes, and the station time */
export class ClockworkWatch extends Item {
  override type = "/obj/item/toy/clockwork_watch";
  cooldown = 0;
  override attackSelf(user: Mob) {
    if (this.cooldown < world.time) {
      // 3 minutes
      this.cooldown = world.time + 180000;
      user.visibleMessage(`<span class='warning'>${e(user.name)} rotates a cogwheel on ${e(this.name)}.</span>`, `<span class='notice'>You rotate a cogwheel on ${e(this.name)}, it plays a loud noise!</span>`, "<span class='italics'>You hear cogwheels turning.</span>");
      this.playSound("sound/magic/clockwork/ark_activation.ogg", 50, false);
    } else user.toChat("<span class='alert'>The cogwheels are already turning!</span>");
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='info'>Station Time: ${stationTimeTimestamp(world.time)}</span>`);
    return out;
  }
}

/** /obj/item/toy/toy_xeno: pull back the string and it hisses */
export class ToyXeno extends Item {
  override type = "/obj/item/toy/toy_xeno";
  cooldown = 0;
  override async attackSelf(user: Mob) {
    if (this.cooldown > world.time) {
      user.toChat(`<span class='warning'>The string on ${e(this.name)} hasn't rewound all the way!</span>`);
      return;
    }
    // 5 second cooldown
    this.cooldown = world.time + 5000;
    user.visibleMessage(`<span class='notice'>${e(user.name)} pulls back the string on ${e(this.name)}.</span>`);
    const base = String(initial(this.type, "iconState") ?? "toy_xeno");
    this.iconState = `${base}_used`;
    this.updateIcon();
    await sleep(this, 500);
    this.audibleMessage("<span class='danger'>Hiss!</span>");
    this.getTurf()?.playSound(pick(["sound/voice/hiss1.ogg", "sound/voice/hiss2.ogg", "sound/voice/hiss3.ogg", "sound/voice/hiss4.ogg"]), 50, true);
    this.addTimer(() => {
      this.iconState = base;
      this.updateIcon();
    }, 4500);
  }
}

// ---- action figures ----

/** /obj/item/toy/figure: a "Space Life" brand figure with a catchphrase */
export class ActionFigure extends Item {
  override type = "/obj/item/toy/figure";
  cooldown = 0;
  toysay = "What the fuck did you do?";
  toysound: string | null = "sound/machines/click.ogg";
  override initialize() {
    super.initialize();
    this.desc = `A "Space Life" brand ${this.name}.`;
  }
  override attackSelf(user: Mob) {
    if (this.cooldown <= world.time) {
      this.cooldown = world.time + 5000;
      user.toChat(`<span class='notice'>${e(this.name)} says "${e(this.toysay)}"</span>`);
      if (this.toysound) user.playSound(this.toysound, 20, true);
    }
  }
}

/** /obj/item/toy/dummy: a ventriloquist's dummy that says what's spoken into it, in its own name */
export class VentriloquistDummy extends Item {
  override type = "/obj/item/toy/dummy";
  dollName = "Dummy";
  override async attackSelf(user: Mob) {
    const newName = strippedInput(await prompts.text(user, "Input a name", "What would you like to name the dummy?", MAX_NAME_LEN, this.dollName), MAX_NAME_LEN);
    if (!newName) return;
    this.dollName = newName;
    user.toChat(`You name the dummy as "${this.dollName}"`);
    this.name = `${String(initial(this.type, "name") ?? "ventriloquist dummy")} - ${this.dollName}`;
  }
  override talkInto(A: Atom, message: string, _channel: string | number | null = null, _spans: string[] | null = null, language: string | null = null): number {
    if (A.isType("/mob")) log(LogCategory.Say, `${(A as Mob).userkey ?? "?"}/${A.name} (dummy toy): ${message}`);
    sendSpeech(this, message, 7, [], language ?? this.defaultLanguage(), null);
    return NOPASS;
  }
  override getVoice() {
    return this.dollName;
  }
}

/** COLOR_PURPLE_GRAY, COLOR_OLIVE, COLOR_PALE_BLUE_GRAY, COLOR_RED_GRAY */
const SEASHELL_COLORS: Record<string, number> = { "": 2, "#A2819E": 1, "#808000": 1, "#68A2B7": 1, "#AA5F61": 1 };

/** /obj/item/toy/seashell: one of three shells, scattered, tinted and turned at random */
export class Seashell extends Item {
  override type = "/obj/item/toy/seashell";
  override initialize() {
    super.initialize();
    this.pixelX = rand(-5, 5);
    this.pixelY = rand(-5, 5);
    this.iconState = `shell${rand(1, 3)}`;
    this.color = pickWeight(SEASHELL_COLORS, true) || null;
    this.dir = pick([1, 2, 4, 8]);
  }
}

registerType("/obj/item/toy/waterballoon", WaterBalloon);
registerType("/obj/item/toy/balloon", Balloon);
registerType("/obj/item/toy/balloon/syndicate", SyndicateBalloon);
registerType("/obj/item/toy/gun", CapGun);
registerType("/obj/item/toy/ammo/gun", CapGunAmmo);
registerType("/obj/item/toy/sword", ToySword);
registerType("/obj/item/toy/windupToolbox", WindupToolbox);
registerType("/obj/item/toy/snappop", SnapPop);
registerType("/obj/item/toy/snappop/phoenix", PhoenixSnapPop);
registerType("/obj/effect/decal/cleanable/ash/snappop_phoenix", PhoenixAsh);
registerType("/obj/item/toy/prize", MechPrize);
registerType("/obj/item/toy/talking", TalkingToy);
registerType("/obj/item/toy/talking/AI", ToyAI);
registerType("/obj/item/toy/talking/codex_gigas", ToyCodexGigas);
registerType("/obj/item/toy/cards", Cards);
registerType("/obj/item/toy/cards/deck", CardDeck);
registerType("/obj/item/toy/cards/cardhand", CardHand);
registerType("/obj/item/toy/cards/singlecard", SingleCard);
registerType("/obj/item/toy/cards/deck/cas", CasDeck);
registerType("/obj/item/toy/cards/singlecard/cas", CasCard);
registerType("/obj/item/toy/nuke", ToyNuke);
registerType("/obj/item/toy/minimeteor", MiniMeteor);
registerType("/obj/item/toy/redbutton", RedButton);
registerType("/obj/item/toy/snowball", Snowball);
registerType("/obj/item/toy/beach_ball", BeachBall);
registerType("/obj/item/toy/clockwork_watch", ClockworkWatch);
registerType("/obj/item/toy/toy_xeno", ToyXeno);
registerType("/obj/item/toy/figure", ActionFigure);
registerType("/obj/item/toy/dummy", VentriloquistDummy);
registerType("/obj/item/toy/seashell", Seashell);
