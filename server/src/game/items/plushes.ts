// Plushies (game/objects/items/plushes.dm): they squeak, you can pet them, rip the stuffing out and hide a grenade
// inside (petting it then primes the grenade), and bash two together to make them kiss, then marry, then have a little
// plush Jr. Love isn't always returned, and a jilted plushie remembers. A Ratvar and a Nar'Sie plushie brought next
// to each other fight it out. The dehydrated carp (dehy_carp.dm) is a carp plushie that grows into a carp when wet.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Item, SuicideDamage } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Living, MessageType } from "../mobs/living";
import { Grenade } from "../combat/weapons";
import { addSqueak } from "../components/squeak";
import { addFingerprint } from "../forensics";
import { areaCoord, keyName } from "../investigate";
import { sendSpeech } from "../speech";
import { explosion } from "../explosion";
import { log, LogCategory } from "../../log";
import { pick, prob, pTheyre } from "../util";

type PlushGender = "male" | "female" | "neuter";

/** squeak_override: the plushes with their own squeak, and their subtypes */
const SQUEAK_OVERRIDES: [string, Record<string, number>][] = [
  ["/obj/item/toy/plush/carpplushie", { "sound/weapons/bite.ogg": 1 }],
  ["/obj/item/toy/plush/bubbleplush", { "sound/magic/demon_attack1.ogg": 1 }],
  ["/obj/item/toy/plush/lizardplushie", { "sound/weapons/slash.ogg": 1 }],
  ["/obj/item/toy/plush/snakeplushie", { "sound/weapons/bite.ogg": 1 }],
  ["/obj/item/toy/plush/nukeplushie", { "sound/effects/hit_punch.ogg": 1 }],
  ["/obj/item/toy/plush/slimeplushie", { "sound/effects/blobattack.ogg": 1 }],
  ["/obj/item/toy/plush/beeplushie", { "sound/voice/moth/scream_moth.ogg": 1 }],
];

/** The plushes that aren't NEUTER, so don't get a gender at random */
const GENDERS: [string, PlushGender][] = [
  ["/obj/item/toy/plush/plushvar", "male"],
  ["/obj/item/toy/plush/narplush", "female"],
  ["/obj/item/toy/plush/slimeplushie", "female"],
  ["/obj/item/toy/plush/beeplushie", "female"],
];

/** breeding_blacklist: you cannot have sexual relations with this plush */
const BREEDING_BLACKLIST = ["/obj/item/toy/plush/carpplushie/dehy_carp"];

/** SpinAnimation(5, 0): one turn in half a second */
function spinOnce(A: Atom) {
  world.fx({ kind: "animate", id: A.id, offsets: Array.from({ length: 3 }, (_, i) => ({ px: 0, py: 0, turn: 120 * (i + 1), ms: 167 })) }, A);
}

const sleep = (A: Atom, ds: number) => new Promise<void>((r) => A.addTimer(r, ds));

/** /obj/item/toy/plush */
export class Plush extends Item {
  override type = "/obj/item/toy/plush";
  /** If the plushie has stuffing in it */
  stuffed = true;
  /** You can remove the stuffing from a plushie and add a grenade to it for *nefarious uses* */
  grenade: Grenade | null = null;
  gender: PlushGender = "neuter";
  lover: Plush | null = null;
  partner: Plush | null = null;
  plushChild: Plush | null = null;
  /** who initiated creation */
  paternalParent: Plush | null = null;
  /** who owns, see love() */
  maternalParent: Plush | null = null;
  /** who the plush hates */
  scorned: Plush[] = [];
  /** who hates the plush, to remove external references on Destroy() */
  scornedBy: Plush[] = [];
  heartbroken = false;
  vowbroken = false;
  young = false;
  moodMessage: string | null = null;
  loveMessage: string[] = [];
  partnerMessage: string[] = [];
  heartbrokenMessage: string[] = [];
  vowbrokenMessage: string[] = [];
  parentMessage: string[] = [];
  normalDesc = "";

  override initialize() {
    super.initialize();
    addSqueak(this, SQUEAK_OVERRIDES.find(([p]) => this.isType(p))?.[1] ?? null);
    this.gender = GENDERS.find(([p]) => this.isType(p))?.[1] ?? "neuter";
    // have we decided if Pinocchio goes in the blue or pink aisle yet?
    if (this.gender === "neuter") this.gender = prob(50) ? "female" : "male";
    const he = this.gender === "male" ? "he" : "she";
    const his = this.gender === "male" ? "his" : "her";
    this.loveMessage = [`\n${this.name} is so happy, ${he} could rip a seam!`];
    this.partnerMessage = [`\n${this.name} has a ring on ${his} finger! It says bound to my dear ${this.partner?.name ?? ""}.`];
    this.heartbrokenMessage = [`\n${this.name} looks so sad.`];
    this.vowbrokenMessage = [`\n${this.name} lost ${his} ring...`];
    this.parentMessage = [`\n${this.name} can't remember what sleep is.`];
    this.normalDesc = this.desc ?? "";
  }

  override destroy() {
    this.grenade?.qdel();
    this.grenade = null;
    // inform next of kin and... acquaintances
    if (this.partner) {
      this.partner.badNews(this);
      this.partner = null;
      this.lover = null;
    } else if (this.lover) {
      this.lover.badNews(this);
      this.lover = null;
    }
    if (this.paternalParent) {
      this.paternalParent.badNews(this);
      this.paternalParent = null;
    }
    if (this.maternalParent) {
      this.maternalParent.badNews(this);
      this.maternalParent = null;
    }
    if (this.plushChild) {
      this.plushChild.badNews(this);
      this.plushChild = null;
    }
    // Indexed loops over lists that bad_news() shrinks as it goes, so every other one is skipped
    for (let i = 0; i < this.scorned.length; i++) this.scorned[i].badNews(this);
    this.scorned = [];
    for (let i = 0; i < this.scornedBy.length; i++) this.scornedBy[i].badNews(this);
    this.scornedBy = [];
    super.destroy();
  }

  override handleAtomDel(A: Atom) {
    if (A === this.grenade) this.grenade = null;
    super.handleAtomDel(A);
  }

  override attackSelf(user: Mob) {
    super.attackSelf(user);
    if (this.stuffed || this.grenade) {
      user.toChat(`<span class='notice'>You pet ${e(this.name)}. D'awww.</span>`);
      if (this.grenade && !this.grenade.active) {
        log(LogCategory.Game, `${keyName(user)} activated a hidden grenade in ${this.name}.`);
        this.grenade.preprime(user, null, false, 10);
      }
    } else user.toChat(`<span class='notice'>You try to pet ${e(this.name)}, but it has no stuffing. Aww...</span>`);
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, string>) {
    if (I.sharpness) {
      if (!this.grenade) {
        if (!this.stuffed) {
          user.toChat("<span class='warning'>You already murdered it!</span>");
          return true;
        }
        user.visibleMessage(`<span class='notice'>${e(user.name)} tears out the stuffing from ${e(this.name)}!</span>`, `<span class='notice'>You rip a bunch of the stuffing from ${e(this.name)}. Murderer.</span>`);
        I.playToolSound(this);
        this.stuffed = false;
      } else {
        user.toChat(`<span class='notice'>You remove the grenade from ${e(this.name)}.</span>`);
        user.putInHands(this.grenade);
        this.grenade = null;
      }
      return true;
    }
    if (I instanceof Grenade) {
      if (this.stuffed) {
        user.toChat("<span class='warning'>You need to remove some stuffing first!</span>");
        return true;
      }
      if (this.grenade) {
        user.toChat(`<span class='warning'>${e(this.name)} already has a grenade!</span>`);
        return true;
      }
      if (!user.transferItemTo(I, this)) return true;
      // [grenade] is still null here, so the onlookers see nothing slid in
      user.visibleMessage(`<span class='warning'>${e(user.name)} slides  into ${e(this.name)}.</span>`, `<span class='danger'>You slide ${e(I.name)} into ${e(this.name)}.</span>`);
      this.grenade = I;
      log(LogCategory.Game, `${keyName(user)} added a grenade (${I.name}) to ${this.name} at ${areaCoord(this.getTurf())}.`);
      return true;
    }
    if (I instanceof Plush) {
      if (user instanceof Living) this.love(I, user);
      return true;
    }
    return super.attackBy(I, user, params);
  }

  /** love(): ~<3 */
  love(Kisser: Plush, user: Living) {
    // to steal a kiss, surely there's a 100% chance no-one would reject a plush such as I?
    let chance = 100;
    // perhaps something might cloud true love with doubt
    const concern = 20;
    // why should another get between us?
    const loyalty = 30;
    // conquering another's is what I live for
    const duty = 50;

    // we are not catholic
    if (this.young || Kisser.young) {
      user.showMessage(`<span class='notice'>${e(this.name)} plays tag with ${e(Kisser.name)}.</span>`, MessageType.Visual, "<span class='notice'>They're happy.</span>", 0);
      Kisser.cheerUp();
      this.cheerUp();
    } else if (this.scorned.includes(Kisser)) {
      // never again
      user.showMessage(`<span class='notice'>${e(this.name)} rejects the advances of ${e(Kisser.name)}!</span>`, MessageType.Visual, "<span class='notice'>That didn't feel like it worked.</span>", 0);
    } else if (Kisser.scorned.includes(this)) {
      user.showMessage(`<span class='notice'>${e(Kisser.name)} realises who ${e(this.name)} is and turns away.</span>`, MessageType.Visual, "<span class='notice'>That didn't feel like it worked.</span>", 0);
    } else if (Kisser.lover !== this && Kisser.partner !== this) {
      // first comes love
      if (Kisser.lover) {
        // the old lover can get over the kiss-and-run whilst the kisser has some fun
        Kisser.lover.heartbreak(Kisser);
        chance -= concern;
      }
      if (this.lover) chance -= loyalty;
      if (this.partner) chance -= duty;
      if (prob(chance)) {
        user.visibleMessage(`<span class='notice'>${e(user.name)} makes ${e(Kisser.name)} kiss ${e(this.name)}!</span>`, `<span class='notice'>You make ${e(Kisser.name)} kiss ${e(this.name)}!</span>`);
        // who cares for the past, we live in the present
        if (this.lover) this.lover.heartbreak(this);
        this.newLover(Kisser);
        Kisser.newLover(this);
      } else {
        user.showMessage(`<span class='notice'>${e(this.name)} rejects the advances of ${e(Kisser.name)}, maybe next time?</span>`, MessageType.Visual, "<span class='notice'>That didn't feel like it worked, this time.</span>", 0);
      }
    } else if (Kisser.lover === this && Kisser.partner !== this) {
      // then comes marriage
      user.visibleMessage(`<span class='notice'>${e(user.name)} pronounces ${e(Kisser.name)} and ${e(this.name)} married! D'aw.</span>`, `<span class='notice'>You pronounce ${e(Kisser.name)} and ${e(this.name)} married!</span>`);
      this.newPartner(Kisser);
      Kisser.newPartner(this);
    } else if (Kisser.partner === this && !this.plushChild) {
      // then comes a baby in a baby's carriage, or an adoption in an adoption's orphanage
      user.visibleMessage(`<span class='notice'>${e(user.name)} is going to break ${e(Kisser.name)} and ${e(this.name)} by bashing them like that.</span>`, `<span class='notice'>${e(Kisser.name)} passionately embraces ${e(this.name)} in your hands. Look away you perv!</span>`);
      if (this.plop(Kisser)) user.visibleMessage(`<span class='notice'>Something drops at the feet of ${e(user.name)}.</span>`, `<span class='notice'>The miracle of oh god did that just come out of ${e(this.name)}?!</span>`);
    } else if (Kisser.partner === this && this.plushChild) {
      // then comes protection, or abstinence if we are catholic
      user.visibleMessage(`<span class='notice'>${e(user.name)} makes ${e(Kisser.name)} nuzzle ${e(this.name)}!</span>`, `<span class='notice'>You make ${e(Kisser.name)} nuzzle ${e(this.name)}!</span>`);
    } else {
      // then oh fuck something unexpected happened
      user.showMessage(`<span class='warning'>${e(Kisser.name)} and ${e(this.name)} don't know what to do with one another.</span>`, 0);
    }
  }

  heartbreak(Brutus: Plush) {
    if (this.lover !== Brutus) {
      world.broadcast("lover != Brutus");
      // why are we considering someone we don't love?
      return;
    }
    this.scorned.push(Brutus);
    Brutus.scornedByPlush(this);
    this.lover = null;
    // feeling's mutual
    Brutus.lover = null;
    this.heartbroken = true;
    this.moodMessage = pick(this.heartbrokenMessage);
    // oh dear...
    if (this.partner === Brutus) {
      this.partner = null;
      // it'd be weird otherwise
      Brutus.partner = null;
      this.vowbroken = true;
      this.moodMessage = pick(this.vowbrokenMessage);
    }
    this.updateDesc();
  }

  /** scorned_by() */
  scornedByPlush(Outmoded: Plush) {
    this.scornedBy.push(Outmoded);
  }

  newLover(Juliet: Plush) {
    // nice try
    if (this.lover === Juliet) return;
    this.lover = Juliet;
    this.cheerUp();
    this.lover.cheerUp();
    this.moodMessage = pick(this.loveMessage);
    this.updateDesc();
    // who? more like who cares
    if (this.partner) this.partner = null;
  }

  newPartner(AppleOfMyEye: Plush) {
    // double marriage is just insecurity
    if (this.partner === AppleOfMyEye) return;
    // union not born out of love will falter
    if (this.lover !== AppleOfMyEye) return;
    this.partner = AppleOfMyEye;
    this.healMemories();
    this.partner.healMemories();
    this.moodMessage = pick(this.partnerMessage);
    this.updateDesc();
  }

  plop(Daddy: Plush): boolean {
    // we do not have bastards in our toyshop
    if (this.partner !== Daddy) return false;
    // some love is forbidden
    if (BREEDING_BLACKLIST.some((p) => Daddy.isType(p))) return false;
    // it has my eyes, or it has your eyes
    this.plushChild = world.spawn<Plush>(prob(50) ? this.type : Daddy.type, this.loc?.getTurf() ?? null);
    this.plushChild.makeYoung(this, Daddy);
    // make_young()'s return value: nothing, so nothing drops at anyone's feet
    return false;
  }

  makeYoung(Mama: Plush, Dada: Plush) {
    // cloning is reserved for plants and spacemen
    if (Mama === Dada) return;
    this.maternalParent = Mama;
    this.paternalParent = Dada;
    this.young = true;
    // Icelandic naming convention pending
    this.name = `${Mama.name} Jr`;
    // original desc won't be used so the child can have moods
    this.normalDesc = `${this.name} is a little baby of ${this.maternalParent.name} and ${this.paternalParent.name}!`;
    this.updateDesc();
    Mama.moodMessage = pick(Mama.parentMessage);
    Mama.updateDesc();
    Dada.moodMessage = pick(Dada.parentMessage);
    Dada.updateDesc();
  }

  /** bad_news(): cotton to cotton, sawdust to sawdust */
  badNews(Deceased: Plush) {
    let isThatLetterForMe = false;
    if (this.partner === Deceased) {
      // covers marriage
      isThatLetterForMe = true;
      this.partner = null;
      this.lover = null;
    } else if (this.lover === Deceased) {
      // covers lovers
      isThatLetterForMe = true;
      this.lover = null;
    }
    // covers children
    if (this.maternalParent === Deceased) {
      isThatLetterForMe = true;
      this.maternalParent = null;
    }
    if (this.paternalParent === Deceased) {
      isThatLetterForMe = true;
      this.paternalParent = null;
    }
    // covers parents
    if (this.plushChild === Deceased) {
      isThatLetterForMe = true;
      this.plushChild = null;
    }
    // covers bad memories
    if (this.scorned.includes(Deceased)) {
      this.scorned.splice(this.scorned.indexOf(Deceased), 1);
      // what cold button eyes you have
      this.cheerUp();
    }
    if (this.scornedBy.includes(Deceased)) this.scornedBy.splice(this.scornedBy.indexOf(Deceased), 1);
    if (isThatLetterForMe) {
      this.heartbroken = true;
      this.moodMessage = pick(this.heartbrokenMessage);
      this.updateDesc();
    }
  }

  /** cheer_up(): it'll be all right */
  cheerUp() {
    // you cannot make smile what is already
    if (!this.heartbroken) return;
    // it's a pretty big deal
    if (this.vowbroken) return;
    this.heartbroken = !this.heartbroken;
    if (this.moodMessage && this.heartbrokenMessage.includes(this.moodMessage)) this.moodMessage = null;
    this.updateDesc();
  }

  /** heal_memories(): time fixes all wounds. Only a vow never broken gets broken here */
  healMemories() {
    if (!this.vowbroken) {
      this.vowbroken = !this.vowbroken;
      if (this.moodMessage && this.vowbrokenMessage.includes(this.moodMessage)) this.moodMessage = null;
    }
    this.cheerUp();
  }

  updateDesc() {
    this.desc = this.normalDesc;
    if (this.moodMessage) this.desc += this.moodMessage;
  }
}

/** /obj/item/toy/plush/plushvar: Ratvar, who fights any Nar'Sie plushie that comes near */
export class PlushVar extends Plush {
  override type = "/obj/item/toy/plush/plushvar";
  clashTarget: NarPlush | null = null;

  /** Moved() */
  onMoved() {
    if (this.clashTarget) return;
    const P = [...world.inRange(this, 1)].find((A): A is NarPlush => A instanceof NarPlush);
    if (P && P.loc?.isType("/turf/open") && !P.clashing) void this.clashOfThePlushies(P);
  }

  async clashOfThePlushies(P: NarPlush) {
    this.clashTarget = P;
    P.clashing = true;
    this.say("YOU.");
    P.say("Ratvar?!");
    let aWinnarIs: Plush | null = null;
    let victoryChance = 10;
    // Did either of them go away during the last pause? Returns true if the fight's over
    const gone = () => {
      if (this.destroyed) {
        P.clashing = false;
        return true;
      }
      if (P.destroyed) {
        this.clashTarget = null;
        return true;
      }
      return false;
    };
    // We only fight ten times max
    for (let i = 1; i <= 10; i++) {
      if (gone()) return;
      if (!this.adjacent(P)) {
        this.visibleMessage("<span class='warning'>The two plushies angrily flail at each other before giving up.</span>");
        this.clashTarget = null;
        P.clashing = false;
        return;
      }
      this.playSound("sound/magic/clockwork/ratvar_attack.ogg", 50, true);
      await sleep(this, 2.4);
      if (gone()) return;
      if (prob(victoryChance)) {
        aWinnarIs = this;
        break;
      }
      spinOnce(P);
      await sleep(this, 5);
      if (gone()) return;
      P.playSound("sound/magic/clockwork/narsie_attack.ogg", 50, true);
      await sleep(this, 3.3);
      if (gone()) return;
      if (prob(victoryChance)) {
        aWinnarIs = P;
        break;
      }
      spinOnce(this);
      victoryChance += 10;
      await sleep(this, 5);
    }
    if (!aWinnarIs) aWinnarIs = pick<Plush>([this, P]);
    if (aWinnarIs === this) {
      this.say(pick(["DIE.", "ROT."]));
      P.say(pick(["Nooooo...", "Not die. To y-", "Die. Ratv-", "Sas tyen re-"]));
      this.playSound("sound/magic/clockwork/anima_fragment_attack.ogg", 50, true);
      P.playSound("sound/magic/demon_dies.ogg", 50, true);
      explosion(P, 0, 0, 1);
      P.qdel();
      this.clashTarget = null;
    } else {
      this.say("NO! I will not be banished again...");
      P.say(pick(["Ha.", "Ra'sha fonn dest.", "You fool. To come here."]));
      this.playSound("sound/magic/clockwork/anima_fragment_death.ogg", 62, true);
      P.playSound("sound/magic/demon_attack1.ogg", 50, true);
      explosion(this, 0, 0, 1);
      this.qdel();
      P.clashing = false;
    }
  }

  override say(message: string) {
    sendSpeech(this, message, 7, [], this.defaultLanguage(), null);
  }
}

/** /obj/item/toy/plush/narplush: Nar'Sie, who picks a fight with any Ratvar plushie she's moved next to */
export class NarPlush extends Plush {
  override type = "/obj/item/toy/plush/narplush";
  clashing = false;

  /** Moved() */
  onMoved() {
    const P = [...world.inRange(this, 1)].find((A): A is PlushVar => A instanceof PlushVar);
    if (P && P.loc?.isType("/turf/open") && !P.clashTarget && !this.clashing) void P.clashOfThePlushies(this);
  }

  override say(message: string) {
    sendSpeech(this, message, 7, [], this.defaultLanguage(), null);
  }
}

// /obj/item/toy/plush/awakenedplushie's edit_complainer waits on COMSIG_GLOB_VAR_EDIT, which nothing ever sends

world.events.on("movableMoved", (AM: Movable) => {
  if (AM instanceof PlushVar || AM instanceof NarPlush) AM.onMoved();
});

/**
 * /obj/item/toy/plush/carpplushie/dehy_carp (dehy_carp.dm): a plush that grows into a space carp when it gets wet.
 * Whoever pets it first owns it
 */
export class DehydratedCarp extends Plush {
  override type = "/obj/item/toy/plush/carpplushie/dehy_carp";
  /** Carp doesn't attack owner, set when using in hand */
  owner: Mob | null = null;
  owned = false;
  /** So admins can change what mob spawns via var fuckery */
  mobtype = "/mob/living/simple_animal/hostile/carp";

  override attackSelf(user: Mob) {
    // Anyone can add their fingerprints to it with this
    addFingerprint(this, user);
    if (!this.owned) {
      user.toChat(`<span class='notice'>You pet ${e(this.name)}. You swear it looks up at you.</span>`);
      this.owner = user;
      this.owned = true;
    } else super.attackSelf(user);
  }

  override plop(_Daddy: Plush) {
    return false;
  }

  /** Swell() */
  async swell() {
    this.desc = "It's growing!";
    this.visibleMessage(`<span class='notice'>${e(this.name)} swells up!</span>`);
    // Animation
    this.icon = "icons/mob/carp.dmi";
    this.flick("carp_swell");
    // Wait for animation to end
    await sleep(this, 6);
    // we got toasted while animating
    if (this.destroyed) return;
    // Make space carp
    const M = world.spawn<Mob>(this.mobtype, this.getTurf());
    // Make carp non-hostile to user, and their allies
    if (this.owner) M.faction = this.owner.faction.filter((F) => F !== "neutral");
    // owner.faction != M.faction compares two lists, which are never the same list: always the bad feeling
    this.visibleMessage("<span class='warning'>You have a bad feeling about this.</span>");
    this.qdel();
  }

  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} starts eating ${e(this.name)}. It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    this.playSound("sound/items/eatfood.ogg", 50, true);
    if (user instanceof Human) {
      const H = user;
      H.paralyze(30);
      // we move it AWAAAYY
      this.forceMove(H);
      await sleep(this, 20);
      if (this.destroyed) return SuicideDamage.Shame;
      if (!H.destroyed) {
        H.spawnGibs();
        H.applyDamage(200, "brute", "chest");
        // we move it back
        this.forceMove(H.getTurf());
      }
      this.icon = "icons/mob/carp.dmi";
      this.flick("carp_swell");
      // let the animation play out
      await sleep(this, 6);
      if (!this.destroyed) {
        const M = world.spawn<Mob>(this.mobtype, this.getTurf());
        M.faction = ["neutral"];
        this.qdel();
      }
    }
    return SuicideDamage.Brute;
  }
}

registerType("/obj/item/toy/plush", Plush);
registerType("/obj/item/toy/plush/plushvar", PlushVar);
registerType("/obj/item/toy/plush/narplush", NarPlush);
registerType("/obj/item/toy/plush/carpplushie/dehy_carp", DehydratedCarp);
