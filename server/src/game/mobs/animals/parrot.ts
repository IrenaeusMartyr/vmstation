// Parrots (simple_animal/parrot.dm): they pick up phrases they hear and repeat them (over their headset's channels
// when they have one), perch on consoles and machines, swoop down to steal small things from the floor and from
// hands, peck whoever hits them (or flee once hurt), and love crackers. Player parrots steal, drop, perch and ride
// shoulders by verb. Poly remembers what it learned and how many shifts it survived, and its ghost possesses people
import { twitterize } from "../../twitterize";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { world } from "../../../engine/world";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import { Intent, Stat, type Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import type { Movable } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { initial } from "../../../engine/typetree";
import { SimpleAnimal } from "../simple";
import { Living } from "../living";
import { Carbon, Human } from "../human";
import { Cyborg } from "../silicon";
import { Radio, EncryptionKey, broadcast, FREQS } from "../../radio";
import { RADIO_KEYS } from "../../speech";
import { DATA } from "../../../config";
import { readJson } from "../../../util/json";
import { CARDINALS, dirTo } from "@vmstation/shared";
import { pick, prob, rand } from "../../util";
import { openUI } from "../../ui";
import { addVerb } from "../../verbs";
import { perchOnShoulder, unbuckleRider } from "../carrying";
import { SSticker } from "../../ticker";

const WEIGHT_CLASS_SMALL = 2;
const SAVES = process.env.VMSTATION_ENV === "testing" ? path.join(os.tmpdir(), `vmstation-npc-saves-${process.pid}`) : path.join(DATA, "runtime/npc_saves");
/** A world tick, in deciseconds: walk_to()'s lag is counted in them */
const TICK_LAG = 0.5;

/** One action and at most one intent at a time */
export enum ParrotState {
  /** Sitting or sleeping, not moving */
  Perch = 1 << 0,
  /** Moving towards or away from a target */
  Swoop = 1 << 1,
  /** Moving without a target in mind */
  Wander = 1 << 2,
  /** Flying to steal it, or from it */
  Steal = 1 << 3,
  /** Flying to attack it */
  Attack = 1 << 4,
  /** Flying back to the perch */
  Return = 1 << 5,
  /** Flying away from an attacker */
  Flee = 1 << 6,
}

/** department_radio_prefixes */
const RADIO_PREFIXES = [":", "."];
const DESIRED_PERCHES = ["/obj/structure/frame/computer", "/obj/structure/displaycase", "/obj/structure/filingcabinet", "/obj/machinery/teleport", "/obj/machinery/computer", "/obj/machinery/clonepod", "/obj/machinery/dna_scannernew", "/obj/machinery/telecomms", "/obj/machinery/nuclearbomb", "/obj/machinery/particle_accelerator", "/obj/machinery/recharge_station", "/obj/machinery/smartfridge", "/obj/machinery/suit_storage_unit"];
const HEADSETS = ["/obj/item/radio/headset/headset_sec", "/obj/item/radio/headset/headset_eng", "/obj/item/radio/headset/headset_med", "/obj/item/radio/headset/headset_sci", "/obj/item/radio/headset/headset_cargo"];
/** A headset's channels to the tokens a parrot says them with */
const CHANNEL_TOKENS: Record<string, string> = { Engineering: ":e", Command: ":c", Security: ":s", Science: ":n", Medical: ":m", Supply: ":u", Service: ":v" };

/** A phrase starting with a radio key (":e Check the crystal") */
const hasChannelPrefix = (phrase: string) => RADIO_PREFIXES.includes(phrase.charAt(0)) && phrase.charAt(1).toLowerCase() in RADIO_KEYS;

export class Parrot extends SimpleAnimal {
  override type = "/mob/living/simple_animal/parrot";
  iconSit = "parrot_sit";
  parrotDamageUpper = 10;
  parrotState: number = ParrotState.Wander;
  /** How long it sits perched before looking around */
  parrotSleepMax = 25;
  parrotSleepDur = 25;
  /** Lag between steps, in world ticks */
  parrotSpeed = 5;
  parrotLastmove: Atom | null = null;
  parrotStuck = 0;
  parrotStuckThreshold = 10;
  speechBuffer: string[] = [];
  speechShuffleRate = 20;
  availableChannels: string[] = [];
  ears: Radio | null = null;
  /** What it's after: an item, someone to steal from, someone to attack, or someone who attacked it */
  parrotInterest: Movable | null = null;
  parrotPerch: Atom | null = null;
  heldItem: Item | null = null;
  private walkToken = 0;
  uiKind = "browse";
  uiSize: [number, number] = [325, 500];

  override initialize() {
    super.initialize();
    if (!this.ears) this.ears = world.spawn<Radio>(pick(HEADSETS), this);
    // In case the max was changed without the duration
    this.parrotSleepDur = this.parrotSleepMax;
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.stat) out.push(pick(["This parrot is no more.", "This is a late parrot.", "This is an ex-parrot."]));
    return out;
  }

  override death(gibbed = false) {
    if (this.heldItem) {
      this.heldItem.forceMove(this.getTurf());
      this.heldItem = null;
    }
    this.walk(null);
    this.leaveShoulder();
    this.resetPixels();
    super.death(gibbed);
  }

  private resetPixels() {
    this.pixelX = Number(initial(this.type, "pixelX") ?? 0);
    this.pixelY = Number(initial(this.type, "pixelY") ?? 0);
  }

  private leaveShoulder() {
    const B = this.buckledTo;
    if (B instanceof Living) unbuckleRider(B, this);
    this.buckledTo = null;
  }

  /** Hear(): half of what others say goes in the buffer; only a tenth of what comes over the radio */
  heardSpeech(speaker: Atom, text: string) {
    this.learnPhrase(speaker, text, false);
  }
  heardRadio(speaker: Atom, text: string) {
    this.learnPhrase(speaker, text, true);
  }
  private learnPhrase(speaker: Atom, rawMessage: string, radio: boolean) {
    if (speaker === this || !prob(50)) return;
    if (radio && !prob(10)) return;
    if (this.speechBuffer.length >= 500) this.speechBuffer.splice(this.speechBuffer.indexOf(pick(this.speechBuffer)), 1);
    if (!this.speechBuffer.includes(rawMessage)) this.speechBuffer.push(rawMessage);
  }

  /** radio(): a channel key goes out on the headset, the rest said under its breath */
  override say(message: string) {
    const m = /^[:.](\w)\s*(.*)$/.exec(message);
    if (m && this.ears) {
      const channel = RADIO_KEYS[m[1].toLowerCase()];
      const freq = channel ? FREQS[channel] : undefined;
      if (freq) {
        super.say(m[2]);
        broadcast(this.ears, this, m[2], "galactic_common", freq);
        return;
      }
    }
    super.say(m ? m[2] : message);
  }

  // ---- the inventory window (show_inv) ----
  /** Drag the parrot onto yourself to see its headset */
  mouseDragTo(to: Atom, user: Mob) {
    if (to !== user || !this.uiCanUse(user)) return false;
    user.setMachine(this);
    openUI(user, this);
    return true;
  }
  uiTitle() {
    return this.name;
  }
  uiCanUse(user: Mob) {
    return (user instanceof Carbon || user instanceof Cyborg) && user.adjacent(this) && !user.incapacitated();
  }
  uiData() {
    const ears = this.ears ? `<a href='#' data-act='remove_inv' data-p='{}'>${e(this.ears.name)}</a>` : "<a href='#' data-act='add_inv' data-p='{}'>Nothing</a>";
    return { html: `<div align='center'><b>Inventory of ${e(this.name)}</b></div><p><br><B>Headset:</B> ${ears}` };
  }
  uiAct(user: Mob, action: string) {
    if (action === "remove_inv") {
      if (!this.ears) {
        user.toChat("<span class='warning'>There is nothing to remove from its ears!</span>");
        return false;
      }
      if (!this.stat) this.say(`${this.availableChannels.length ? `${pick(this.availableChannels)} ` : ""}BAWWWWWK LEAVE THE HEADSET BAWKKKKK!`);
      this.ears.forceMove(this.getTurf());
      this.ears = null;
      // The original meant to strip its phrases of their channel keys here, but only changed its loop variable; they
      // keep them, and so do its channels
      return true;
    }
    if (action === "add_inv") {
      const item = user.getActiveHeld();
      if (!item) {
        user.toChat("<span class='warning'>You have nothing in your hand to put on its ears!</span>");
        return false;
      }
      if (this.ears) {
        user.toChat("<span class='warning'>It's already wearing something!</span>");
        return false;
      }
      if (!(item instanceof Radio) || !item.isType("/obj/item/radio/headset")) {
        user.toChat("<span class='warning'>This object won't fit!</span>");
        return false;
      }
      if (!user.transferItemTo(item, this)) return false;
      this.ears = item;
      user.toChat(`<span class='notice'>You fit the headset onto ${e(this.name)}.</span>`);
      this.availableChannels = Object.keys(item.channels).map((ch) => CHANNEL_TOKENS[ch]).filter((t): t is string => !!t);
      if ([item.keyslot, item.keyslot2].some((k) => k instanceof EncryptionKey && k.translateBinary)) this.availableChannels.push(":b");
      return true;
    }
    return false;
  }

  // ---- attack responses ----
  /** Hit it, and it comes for you (or flees, hurt); help it, and it says something */
  override attackHand(user: Mob) {
    const r = super.attackHand(user);
    if (this.client) return r;
    if (!this.stat && user.intent === Intent.Harm) {
      // It's going to be flying, whether it flees or attacks
      this.iconState = this.iconLiving;
      if (this.parrotState === ParrotState.Perch) this.parrotSleepDur = this.parrotSleepMax;
      this.parrotInterest = user;
      this.parrotState = ParrotState.Swoop;
      if (this.health > 30) this.parrotState |= ParrotState.Attack;
      else {
        this.parrotState |= ParrotState.Flee;
        this.dropHeldItem(false);
      }
    }
    if (this.stat !== Stat.Dead && user.intent === Intent.Help) this.handleAutomatedSpeech(true);
    return r;
  }

  /** Another animal that bites gets bitten back */
  override attackAnimal(M: SimpleAnimal) {
    const r = super.attackAnimal(M);
    if (this.client) return r;
    if (this.parrotState === ParrotState.Perch) this.parrotSleepDur = this.parrotSleepMax;
    if (M.meleeDamageUpper > 0 && !this.stat) {
      this.parrotInterest = M;
      this.parrotState = ParrotState.Swoop | ParrotState.Attack;
      this.iconState = this.iconLiving;
    }
    return r;
  }

  override attackBy(O: Item, user: Mob) {
    const cracker = O.isType("/obj/item/reagent_containers/food/snacks/cracker");
    if (!this.stat && !this.client && !O.isType("/obj/item/stack/medical") && !cracker) {
      if (O.force) {
        if (this.parrotState === ParrotState.Perch) this.parrotSleepDur = this.parrotSleepMax;
        this.parrotInterest = user;
        this.parrotState = ParrotState.Swoop | (this.health > 30 ? ParrotState.Attack : ParrotState.Flee);
        this.iconState = this.iconLiving;
        this.dropHeldItem(false);
      }
    } else if (cracker) {
      // Poly wants a cracker: twenty of them take it from 1% chatter to all the time
      O.qdel();
      if (this.health < this.maxHealth) this.adjustBruteLoss(-10);
      this.speakChance *= 1.27;
      this.speechShuffleRate += 10;
      user.toChat(`<span class='notice'>${e(this.name)} eagerly devours the cracker.</span>`);
      return true;
    }
    return super.attackBy(O, user);
  }

  /** Shot and survived: run like hell (a state that isn't one, so it resets) */
  override bulletAct(P: Movable) {
    const r = super.bulletAct(P);
    if (!this.stat && !this.client) {
      if (this.parrotState === ParrotState.Perch) this.parrotSleepDur = this.parrotSleepMax;
      this.parrotInterest = null;
      this.parrotState = ParrotState.Wander | ParrotState.Flee;
      this.iconState = this.iconLiving;
      this.dropHeldItem(false);
    }
    return r;
  }

  // ---- the AI ----
  override life(seconds: number) {
    super.life(seconds);
    // Pulled along, it's flying
    if (this.pulledBy && !this.stat && this.parrotState !== ParrotState.Wander) {
      this.leaveShoulder();
      this.iconState = this.iconLiving;
      this.parrotState = ParrotState.Wander;
      this.resetPixels();
    }
  }

  /** SSnpcpool: movement then speech, for parrots nobody's playing */
  override aiTick() {
    if (this.ckey || this.stat === Stat.Dead) return;
    this.handleAutomatedMovement();
    if ((this.stat as Stat) !== Stat.Dead) this.handleAutomatedSpeech();
  }

  /** handle_automated_speech(): a phrase or an emote, then a heard phrase may replace one it knew */
  handleAutomatedSpeech(override = false) {
    if (this.speakChance && (prob(this.speakChance) || override)) {
      const hear = this.emoteHear, see = this.emoteSee;
      if (this.speak.length) {
        if (hear.length || see.length) {
          let randomValue = rand(1, this.speak.length + hear.length + see.length);
          if (randomValue <= this.speak.length) this.say(pick(this.speak));
          else {
            randomValue -= this.speak.length;
            if (see.length && randomValue <= see.length) this.emoteMe(pick(see));
            else this.emoteMe(pick(hear), true);
          }
        } else this.say(pick(this.speak));
      } else {
        if (!hear.length && see.length) this.emoteMe(pick(see));
        if (hear.length && !see.length) this.emoteMe(pick(hear), true);
        if (hear.length && see.length) {
          if (rand(1, hear.length + see.length) <= see.length) this.emoteMe(pick(see));
          else this.emoteMe(pick(hear), true);
        }
      }
    }
    if (this.speechBuffer.length && prob(this.speechShuffleRate)) {
      if (this.speak.length) this.speak.splice(this.speak.indexOf(pick(this.speak)), 1);
      this.speak.push(pick(this.speechBuffer));
    }
  }

  /** emote("me"): visible, or audible */
  emoteMe(text: string, audible = false) {
    const msg = `<span class='emote'><b>${e(this.name)}</b> ${e(text)}</span>`;
    if (audible) this.audibleMessage(msg);
    else this.visibleMessage(msg);
  }

  private inView(A: Atom | null) {
    return !!A && !A.destroyed && world.inView(this, A, 7);
  }

  /** view(src): everything it can see, nearest first */
  private visibleMovables(range = 7): Movable[] {
    const out: Movable[] = [];
    for (const A of world.inRange(this, range)) if (A !== this && !A.isTurf() && world.inView(this, A, range)) out.push(A as Movable);
    return out;
  }

  handleAutomatedMovement() {
    // If it can't move, it doesn't
    if (!this.loc?.isTurf() || this.incapacitated() || this.buckledTo) return;
    const state = this.parrotState;

    // Sleeping
    if (state === ParrotState.Perch) {
      // Somebody moved the perch
      if (this.parrotPerch && this.parrotPerch.loc !== this.loc) {
        this.parrotState = this.inView(this.parrotPerch) ? ParrotState.Swoop | ParrotState.Return : ParrotState.Wander;
        this.iconState = this.iconLiving;
        return;
      }
      if (--this.parrotSleepDur) return;
      // This only runs once every sleep_max ticks
      this.parrotSleepDur = this.parrotSleepMax;
      // Cycle the phrases through the headset's channels
      if (this.speak.length) {
        const radio = !!(this.availableChannels.length && this.ears);
        this.speak = this.speak.map((phrase) => {
          const bare = hasChannelPrefix(phrase) ? phrase.slice(2) : phrase;
          if (!radio) return bare;
          // Half the time, no radio at all
          return `${prob(50) ? pick(this.availableChannels) : ""}${bare}`;
        });
      }
      this.parrotInterest = this.searchForItem();
      if (this.parrotInterest) {
        this.emoteMe(`looks in ${this.parrotInterest.name}'s direction and takes flight.`);
        this.parrotState = ParrotState.Swoop | ParrotState.Steal;
        this.iconState = this.iconLiving;
      }
      return;
    }

    // Wandering: not knowing what to do yet
    if (state === ParrotState.Wander) {
      this.walk(null);
      this.parrotInterest = null;
      if (prob(90)) {
        this.step(pick(CARDINALS));
        return;
      }
      if (!this.heldItem && !this.parrotPerch) {
        const AM = this.searchForPerchAndItem();
        if (!AM) return;
        if (AM instanceof Item || AM instanceof Living) {
          this.parrotInterest = AM;
          this.emoteMe(`turns and flies towards ${AM.name}.`);
          this.parrotState = ParrotState.Swoop | ParrotState.Steal;
        } else {
          this.parrotPerch = AM;
          this.parrotState = ParrotState.Swoop | ParrotState.Return;
        }
        return;
      }
      if (this.parrotInterest && this.inView(this.parrotInterest)) {
        this.parrotState = ParrotState.Swoop | ParrotState.Steal;
        return;
      }
      if (this.parrotPerch && this.inView(this.parrotPerch)) {
        this.parrotState = ParrotState.Swoop | ParrotState.Return;
        return;
      }
      // An item but no perch: find one
      this.parrotPerch = this.searchForPerch();
      if (this.parrotPerch) this.parrotState = ParrotState.Swoop | ParrotState.Return;
      return;
    }

    // Stealing
    if (state === (ParrotState.Swoop | ParrotState.Steal)) {
      this.walk(null);
      const I = this.parrotInterest;
      if (!I || this.heldItem || !this.inView(I)) {
        this.parrotState = ParrotState.Swoop | ParrotState.Return;
        return;
      }
      if (this.adjacent(I)) {
        if (I instanceof Living) this.stealFromMob();
        // Only what it wants, and not what's already collected on its perch
        else if (I instanceof Item && (!this.parrotPerch || I.loc !== this.parrotPerch.loc)) {
          this.heldItem = I;
          I.forceMove(this);
          this.visibleMessage(`${e(this.name)} grabs ${e(I.name)}!`, `<span class='notice'>You grab ${e(I.name)}!</span>`, "<span class='italics'>You hear the sounds of wings flapping furiously.</span>");
        }
        this.parrotInterest = null;
        this.parrotState = ParrotState.Swoop | ParrotState.Return;
        return;
      }
      this.walk(I, false, 1);
      this.isStuck();
      return;
    }

    // Returning to the perch
    if (state === (ParrotState.Swoop | ParrotState.Return)) {
      this.walk(null);
      const P = this.parrotPerch;
      if (!P || P.destroyed || !P.loc?.isTurf()) {
        this.parrotPerch = null;
        this.parrotState = ParrotState.Wander;
        return;
      }
      if (this.adjacent(P)) {
        this.forceMove(P.loc);
        this.dropHeldItem();
        this.parrotState = ParrotState.Perch;
        this.iconState = this.iconSit;
        return;
      }
      this.walk(P, false, 1);
      this.isStuck();
      return;
    }

    // Fleeing (walk_away() only to a tile's distance)
    if (state === (ParrotState.Swoop | ParrotState.Flee)) {
      this.walk(null);
      if (!(this.parrotInterest instanceof Living)) this.parrotState = ParrotState.Wander;
      this.walk(this.parrotInterest, true, 1);
      this.isStuck();
      return;
    }

    // Attacking
    if (state === (ParrotState.Swoop | ParrotState.Attack)) {
      const L = this.parrotInterest;
      if (!(L instanceof Living)) {
        this.parrotInterest = null;
        this.parrotState = ParrotState.Wander;
        return;
      }
      if (this.meleeDamageUpper === 0) {
        this.meleeDamageUpper = this.parrotDamageUpper;
        this.intent = Intent.Harm;
      }
      if (this.adjacent(L)) {
        // Down: look for loot
        if (L.stat) {
          this.parrotInterest = null;
          if (!this.heldItem) {
            this.heldItem = this.stealFromGround() || null;
            if (!this.heldItem) this.heldItem = this.stealFromMob() || null;
          }
          this.parrotState = this.parrotPerch && this.inView(this.parrotPerch) ? ParrotState.Swoop | ParrotState.Return : ParrotState.Wander;
          return;
        }
        this.attacktext = pick(["claws at", "chomps"]);
        L.attackAnimal(this);
      } else {
        this.walk(L, false, 1);
        this.isStuck();
      }
      return;
    }

    // A state mishap: reset everything
    this.walk(null);
    this.parrotInterest = null;
    this.parrotPerch = null;
    this.dropHeldItem();
    this.parrotState = ParrotState.Wander;
  }

  /**
   * walk_to(src, target, 1, parrot_speed) or walk_away(src, target, 1, parrot_speed): a step every few ticks until a
   * tile from it (or a tile away); walk(src, 0) is walk(null)
   */
  private walk(target: Atom | null, away = false, dist = 1) {
    const token = ++this.walkToken;
    if (!target) return;
    const tick = () => {
      if (token !== this.walkToken || this.destroyed || target.destroyed || this.stat || !this.loc?.isTurf()) return;
      if (target.z !== this.z) return;
      const d = Math.max(Math.abs(this.x - target.x), Math.abs(this.y - target.y));
      if (away ? d >= dist : d <= dist) return;
      const dir = away ? dirTo(target.x, target.y, this.x, this.y) : dirTo(this.x, this.y, target.x, target.y);
      if (dir) this.step(dir);
      this.addTimer(tick, this.parrotSpeed * TICK_LAG);
    };
    tick();
  }

  /** isStuck(): stuck behind a window or door for a while, it goes back to wandering */
  isStuck() {
    if (this.parrotLastmove) {
      if (this.parrotLastmove === this.loc) {
        if (this.parrotStuckThreshold >= ++this.parrotStuck) {
          this.parrotState = ParrotState.Wander;
          this.parrotStuck = 0;
          this.parrotLastmove = null;
          return true;
        }
      } else this.parrotLastmove = null;
    } else this.parrotLastmove = this.loc;
    return false;
  }

  /** Not what it already stole or is wearing, and not what's on its own perch */
  private skipForSearch(AM: Movable) {
    return (this.parrotPerch && AM.loc === this.parrotPerch.loc) || AM.loc === this;
  }

  /** search_for_item(): the last tiny thing it sees, or the last small thing in a hand, that it can reach */
  searchForItem(): Item | null {
    for (const AM of this.visibleMovables()) {
      if (this.skipForSearch(AM)) continue;
      let item: Item | null = null;
      if (AM instanceof Item) {
        if (AM.wClass < WEIGHT_CLASS_SMALL) item = AM;
      } else if (AM instanceof Carbon) item = AM.held.find((I): I is Item => !!I && I.wClass <= WEIGHT_CLASS_SMALL) ?? null;
      if (item) return item;
    }
    return null;
  }

  searchForPerch() {
    return this.visibleMovables().find((O) => O.isType("/obj") && DESIRED_PERCHES.some((p) => O.isType(p))) ?? null;
  }

  /** search_for_perch_and_item(): both in one look */
  searchForPerchAndItem(): Movable | null {
    for (const AM of this.visibleMovables()) {
      if (DESIRED_PERCHES.some((p) => AM.isType(p))) return AM;
      if (this.skipForSearch(AM)) continue;
      if (AM instanceof Item && AM.wClass <= WEIGHT_CLASS_SMALL) return AM;
      if (AM instanceof Carbon && AM.held.some((I) => I && I.wClass <= WEIGHT_CLASS_SMALL)) return AM;
    }
    return null;
  }

  // ---- the verbs ----
  /** Steal from ground: a small thing within a step */
  stealFromGround(): Item | null {
    if (this.stat) return null;
    if (this.heldItem) {
      this.toChat(`<span class='warning'>You are already holding ${e(this.heldItem.name)}!</span>`);
      return null;
    }
    for (const I of this.visibleMovables(1)) {
      if (!(I instanceof Item) || I.loc === this || I.wClass > WEIGHT_CLASS_SMALL) continue;
      // Not off its own perch
      if (!this.client && this.parrotPerch && I.loc === this.parrotPerch.loc) continue;
      this.heldItem = I;
      I.forceMove(this);
      this.visibleMessage(`${e(this.name)} grabs ${e(I.name)}!`, `<span class='notice'>You grab ${e(I.name)}!</span>`, "<span class='italics'>You hear the sounds of wings flapping furiously.</span>");
      return I;
    }
    this.toChat("<span class='warning'>There is nothing of interest to take!</span>");
    return null;
  }

  /** Steal from mob: a small thing right out of someone's hand */
  stealFromMob(): Item | null {
    if (this.stat) return null;
    if (this.heldItem) {
      this.toChat(`<span class='warning'>You are already holding ${e(this.heldItem.name)}!</span>`);
      return null;
    }
    for (const C of this.visibleMovables(1)) {
      if (!(C instanceof Carbon)) continue;
      const stolen = C.held.find((I): I is Item => !!I && I.wClass <= WEIGHT_CLASS_SMALL);
      if (!stolen) continue;
      C.unequip(stolen, true);
      stolen.forceMove(this);
      this.heldItem = stolen;
      this.visibleMessage(`${e(this.name)} grabs ${e(stolen.name)} out of ${e(C.name)}'s hand!`, `<span class='notice'>You snag ${e(stolen.name)} out of ${e(C.name)}'s hand!</span>`, "<span class='italics'>You hear the sounds of wings flapping furiously.</span>");
      return stolen;
    }
    this.toChat("<span class='warning'>There is nothing of interest to take!</span>");
    return null;
  }

  /** drop_held_item(): gently, a cracker gets eaten; roughly, a grenade goes off */
  dropHeldItem(dropGently = true, byPlayer = false) {
    if (this.stat) return;
    const I = this.heldItem;
    if (!I) {
      if (byPlayer) this.toChat("<span class='warning'>You have nothing to drop!</span>");
      return;
    }
    if (I.isType("/obj/item/reagent_containers/food/snacks/cracker") && dropGently) {
      I.qdel();
      this.heldItem = null;
      if (this.health < this.maxHealth) this.adjustBruteLoss(-10);
      this.emoteMe(`${this.name} eagerly downs the cracker.`);
      return;
    }
    if (!dropGently && I.isType("/obj/item/grenade")) {
      I.forceMove(this.getTurf());
      (I as Item & { prime?(): void }).prime?.();
      this.toChat(`<span class='danger'>You let go of ${e(I.name)}!</span>`);
      this.heldItem = null;
      return;
    }
    this.toChat(`<span class='notice'>You drop ${e(I.name)}.</span>`);
    I.forceMove(this.getTurf());
    this.heldItem = null;
  }

  /** Sit: on a perch within a step */
  perchPlayer() {
    if (this.stat || !this.client) return;
    if (this.iconState === this.iconLiving) {
      for (const AM of this.visibleMovables(1)) {
        if (!DESIRED_PERCHES.some((p) => AM.isType(p))) continue;
        this.forceMove(AM.loc);
        this.iconState = this.iconSit;
        this.parrotState = ParrotState.Perch;
        return;
      }
    }
    this.toChat("<span class='warning'>There is no perch nearby to sit on!</span>");
  }

  /** Moved(): a player parrot that moves gets off its perch */
  override onLocChanged(old: Atom | null) {
    super.onLocChanged(old);
    if (!this.stat && this.client && this.parrotState === ParrotState.Perch && old !== this.loc) {
      this.parrotState = ParrotState.Wander;
      this.iconState = this.iconLiving;
      this.resetPixels();
    }
  }

  /** Sit on Human's Shoulder, or get off it */
  perchMobPlayer() {
    if (this.stat || !this.client) return;
    if (!this.buckledTo) {
      for (const H of this.visibleMovables(1)) {
        if (!(H instanceof Human)) continue;
        // Already has a parrot, or a slime
        if (H.buckledMobs.length >= 1) continue;
        this.perchOnHuman(H);
        return;
      }
      this.toChat("<span class='warning'>There is nobody nearby that you can sit on!</span>");
      return;
    }
    this.iconState = this.iconLiving;
    this.parrotState = ParrotState.Wander;
    const B = this.buckledTo;
    this.toChat(`<span class='notice'>You are no longer sitting on ${e(B.name)}'s shoulder.</span>`);
    this.leaveShoulder();
    this.resetPixels();
  }

  perchOnHuman(H: Human) {
    this.forceMove(H.getTurf());
    if (!perchOnShoulder(H, this)) return;
    this.pixelY = 9;
    this.pixelX = pick([-8, 8]);
    this.iconState = this.iconSit;
    this.parrotState = ParrotState.Perch;
    this.toChat(`<span class='notice'>You sit on ${e(H.name)}'s shoulder.</span>`);
  }

  /** Toggle mode: bite, or don't */
  toggleMode() {
    if (this.stat || !this.client) return;
    if (this.intent !== Intent.Help) {
      this.meleeDamageUpper = 0;
      this.intent = Intent.Help;
    } else {
      this.meleeDamageUpper = this.parrotDamageUpper;
      this.intent = Intent.Harm;
    }
    this.toChat(`You will now ${this.intent} others.`);
  }
}

const parrotVerb = (name: string, label: string, run: (P: Parrot) => void) =>
  addVerb({ name, label, category: "Parrot", available: (p) => p.mob instanceof Parrot, run: (p) => run(p.mob as Parrot) });
parrotVerb("parrot_steal_from_ground", "Steal from ground", (P) => P.stealFromGround());
parrotVerb("parrot_steal_from_mob", "Steal from mob", (P) => P.stealFromMob());
parrotVerb("parrot_drop_held_item", "Drop held item", (P) => P.dropHeldItem(true, true));
parrotVerb("parrot_perch", "Sit", (P) => P.perchPlayer());
parrotVerb("parrot_perch_mob", "Sit on Human's Shoulder", (P) => P.perchMobPlayer());
parrotVerb("parrot_toggle_mode", "Toggle mode", (P) => P.toggleMode());

/** SSpersistence.LoadPoly(): the first living Poly's phrases go to polytalk.json */
export function loadPoly(): void {
  for (const P of world.mobs) {
    if (!(P instanceof Poly) || P.stat === Stat.Dead) continue;
    twitterize(P.speechBuffer, SAVES, "polytalk");
    // Who's been duping the bird?!
    break;
  }
}

/** Poly: the engineers' parrot, with a memory that outlives the shift */
export class Poly extends Parrot {
  override type = "/mob/living/simple_animal/parrot/Poly";
  memorySaved = false;
  roundsSurvived = 0;
  longestSurvival = 0;
  longestDeathstreak = 0;

  override initialize() {
    this.ears = world.spawn<Radio>("/obj/item/radio/headset/headset_eng", null);
    this.availableChannels = [":e"];
    this.readMemory();
    // With no memory at all, it's as old as its record: naught
    if (this.roundsSurvived === this.longestSurvival) {
      this.speak.push(pick([`...${this.longestSurvival}.`, "The things I've seen!", "I have lived many lives!", "What are you before me?"]));
      this.desc += ` Old as sin, and just as loud. Claimed to be ${this.roundsSurvived}.`;
      // Its hubris makes it more annoying, and easier to justify killing
      this.speakChance = 20;
      this.color = "#EEEE22";
    } else if (this.roundsSurvived === this.longestDeathstreak) {
      this.speak.push(pick(["What are you waiting for!", "Violence breeds violence!", "Blood! Blood!", "Strike me down if you dare!"]));
      this.desc += ` The squawks of ${-this.roundsSurvived} dead parrots ring out in your ears...`;
      this.color = "#BB7777";
    } else if (this.roundsSurvived > 0) {
      this.speak.push(pick(["...again?", "No, It was over!", "Let me out!", "It never ends!"]));
      this.desc += ` Over ${this.roundsSurvived} shifts without a "terrible" "accident"!`;
    } else this.speak.push(pick(["...alive?", "This isn't parrot heaven!", "I live, I die, I live again!", "The void fades!"]));
    super.initialize();
    this.ears.forceMove(this);
  }

  /** At the round's end, alive, it remembers surviving */
  override life(seconds: number) {
    if (!this.stat && SSticker.phase === "ending" && !this.memorySaved) {
      this.writeMemory(false);
      this.memorySaved = true;
    }
    super.life(seconds);
  }

  readMemory() {
    let json: Record<string, unknown> | null = null;
    try {
      json = readJson(path.join(SAVES, "Poly.json")) as Record<string, unknown>;
    } catch {
      return;
    }
    this.speechBuffer = Array.isArray(json?.phrases) ? (json.phrases as string[]) : [];
    this.roundsSurvived = Number(json?.roundssurvived) || 0;
    this.longestSurvival = Number(json?.longestsurvival) || 0;
    this.longestDeathstreak = Number(json?.longestdeathstreak) || 0;
  }

  writeMemory(dead: boolean) {
    const data: Record<string, unknown> = { phrases: this.speechBuffer };
    if (dead) {
      data.roundssurvived = Math.min(this.roundsSurvived - 1, 0);
      data.longestsurvival = this.longestSurvival;
      data.longestdeathstreak = this.roundsSurvived - 1 < this.longestDeathstreak ? this.roundsSurvived - 1 : this.longestDeathstreak;
    } else {
      data.roundssurvived = this.roundsSurvived + 1;
      data.longestsurvival = this.roundsSurvived + 1 > this.longestSurvival ? this.roundsSurvived + 1 : this.longestSurvival;
      data.longestdeathstreak = this.longestDeathstreak;
    }
    try {
      fs.mkdirSync(SAVES, { recursive: true });
      fs.writeFileSync(path.join(SAVES, "Poly.json"), JSON.stringify(data));
    } catch {
      // The data folder isn't writable; Poly forgets
    }
  }

  /** A record holder, or one time in 150, comes back as a ghost */
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    if (!this.memorySaved) this.writeMemory(true);
    if (this.roundsSurvived === this.longestSurvival || this.roundsSurvived === this.longestDeathstreak || prob(0.666)) {
      const G = world.spawn<Mob>("/mob/living/simple_animal/parrot/Poly/ghost", this.loc);
      const player = [...world.players].find((p) => p.mob === (this as unknown as Mob));
      player?.setMob(G);
    }
    super.death(gibbed);
  }

  /** ratvar_act(): a clock hawk now */
  ratvarAct() {
    this.playSound("sound/magic/clockwork/fellowship_armory.ogg", 75, true);
    const H = world.spawn<Mob>("/mob/living/simple_animal/parrot/clock_hawk", this.loc);
    H.dir = this.dir;
    this.qdel();
  }
}

/** The Ghost of Poly: godmode, through walls, and into people's chests */
export class PolyGhost extends Poly {
  override type = "/mob/living/simple_animal/parrot/Poly/ghost";

  override initialize() {
    // Nothing more is saved from here
    this.memorySaved = true;
    super.initialize();
  }

  override handleAutomatedSpeech(override = false) {
    if (this.loc?.isType("/mob")) return;
    super.handleAutomatedSpeech(override);
  }

  /** Only humans are worth it: next to one while attacking, it dives in */
  override handleAutomatedMovement() {
    const I = this.parrotInterest;
    if (I instanceof Living) {
      if (!(I instanceof Human)) this.parrotInterest = null;
      else if (this.parrotState === (ParrotState.Swoop | ParrotState.Attack) && this.adjacent(I)) this.possess(I);
    }
    super.handleAutomatedMovement();
  }

  possess(H: Human) {
    this.forceMove(H);
    world.events.emit("parrotPossess", H, this);
    this.parrotInterest = null;
    H.visibleMessage(`<span class='danger'>${e(this.name)} dive bombs into ${e(H.name)}'s chest and vanishes!</span>`, `<span class='userdanger'>${e(this.name)} dive bombs into your chest, vanishing! This can't be good!</span>`);
  }
}

/** The clock hawk: Ratvar's parrot, and Ratvar does nothing more to it */
export class ClockHawk extends Parrot {
  override type = "/mob/living/simple_animal/parrot/clock_hawk";
  override iconSit = "clock_hawk_sit";

  ratvarAct() {}
}

registerType("/mob/living/simple_animal/parrot", Parrot);
registerType("/mob/living/simple_animal/parrot/Poly", Poly);
registerType("/mob/living/simple_animal/parrot/Poly/ghost", PolyGhost);
registerType("/mob/living/simple_animal/parrot/clock_hawk", ClockHawk);
