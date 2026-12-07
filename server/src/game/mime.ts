// Mimes. Ported from modules/spells/spell_types/mime.dm, the mime's outfit and the Guide to Dank Mimery in
// jobs/job_types/mime.dm, the mime forcefields (objects/effects/forcefields.dm), the invisible chair
// (beds_chairs/chair.dm) and the invisible box (storage/boxes.dm).
//
// A mime starts under a vow of silence, with the Speech spell to make or break it. The Guide to Dank Mimery teaches
// one routine (an invisible wall, chair or box), and the Guide for Advanced Mimery books sold to mime traitors teach
// the Invisible Blockade and Finger Guns. Every routine needs the vow.
import { registerJobOutfit } from "./jobs";
import { escapeHtml as e, type Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Item } from "../engine/item";
import { Obj } from "../engine/obj";
import type { Movable } from "../engine/movable";
import { registerType } from "../engine/registry";
import { Human, Carbon } from "./mobs/human";
import { Living } from "./mobs/living";
import { Chair } from "./objects/structures";
import { Box } from "./items/fancy";
import { addMoodEvent, clearMoodEvent } from "./mood";
import { openUI } from "./ui";
import { type Spell, TargetedSpell, registerSpell, createSpell, mindAddSpell, spellsOf } from "./spells/spell";
import { ConjureSpell, Forcewall, AimedSpell } from "./spells/wizard_spells";
import { SpellGranter } from "./spells/granters";

const SPELL = "/obj/effect/proc_holder/spell";
const SPEAK = `${SPELL}/targeted/mime/speak`;

/** p_them() and p_their() */
const pThem = (m: Mob) => ((m as Mob & { gender?: string }).gender === "male" ? "him" : (m as Mob & { gender?: string }).gender === "female" ? "her" : "them");
const pTheir = (m: Mob) => ((m as Mob & { gender?: string }).gender === "male" ? "his" : (m as Mob & { gender?: string }).gender === "female" ? "her" : "their");

/** mind.miming: kept on the human in the port */
const miming = (m: Mob) => m instanceof Human && m.miming;

/**
 * The routines' Click(): without the vow there's no performing; with it, the gesture is the invocation. A caster
 * without a mind does it silently
 */
function mimeClick(S: Spell, user: Mob, invocation: (m: Mob) => string): boolean {
  // mind.miming lives on the human in the port
  if (user instanceof Human) {
    if (!miming(user)) {
      user.toChat("<span class='warning'>You must dedicate yourself to silence first!</span>");
      return false;
    }
    S.invocation = invocation(user);
  } else S.invocationType = "none";
  return true;
}

/** Invisible Wall: a wall on the mime's own tile */
export class MimeWallSpell extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/mime_wall`;
  override name = "Invisible Wall";
  override desc = "The mime's performance transmutates a wall into physical reality.";
  override school = "mime";
  override panel = "Mime";
  override summonType = ["/obj/effect/forcefield/mime"];
  override invocationType: Spell["invocationType"] = "emote";
  override invocationEmoteSelf = "<span class='notice'>You form a wall in front of yourself.</span>";
  override summonLifespan = 300;
  override chargeMax = 300;
  override clothesReq = false;
  override antimagicAllowed = true;
  override range = 0;
  override castSound = null as unknown as string;
  override humanReq = true;
  override actionIconState = "mime";
  override actionBackgroundIconState = "bg_mime";
  override click(user: Mob) {
    if (mimeClick(this, user, (m) => `<B>${e(m.realName ?? m.name)}</B> looks as if a wall is in front of ${pThem(m)}.`)) super.click(user);
  }
}

/** Invisible Chair: conjured, faced and sat in */
export class MimeChairSpell extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/mime_chair`;
  override name = "Invisible Chair";
  override desc = "The mime's performance transmutates a chair into physical reality.";
  override school = "mime";
  override panel = "Mime";
  override summonType = ["/obj/structure/chair/mime"];
  override invocationType: Spell["invocationType"] = "emote";
  override invocationEmoteSelf = "<span class='notice'>You conjure an invisible chair and sit down.</span>";
  override summonLifespan = 250;
  override chargeMax = 300;
  override clothesReq = false;
  override antimagicAllowed = true;
  override range = 0;
  override castSound = null as unknown as string;
  override humanReq = true;
  override actionIconState = "mime";
  override actionBackgroundIconState = "bg_mime";
  override click(user: Mob) {
    if (mimeClick(this, user, (m) => `<B>${e(m.realName ?? m.name)}</B> pulls out an invisible chair and sits down.`)) super.click(user);
  }
  override cast(targets: Atom[], user: Mob | null) {
    super.cast(targets, user);
    const T = user?.loc;
    if (!user || !T?.isTurf()) return;
    for (const A of T.contents) {
      if (!(A instanceof MimeChair)) continue;
      A.dir = user.dir;
      if (user instanceof Living) void A.buckleMob(user, user);
    }
  }
}

/** Invisible Box: conjured into the hand, emptied as it fades */
export class MimeBoxSpell extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/mime_box`;
  override name = "Invisible Box";
  override desc = "The mime's performance transmutates a box into physical reality.";
  override school = "mime";
  override panel = "Mime";
  override summonType = ["/obj/item/storage/box/mime"];
  override invocationType: Spell["invocationType"] = "emote";
  override invocationEmoteSelf = "<span class='notice'>You conjure up an invisible box, large enough to store a few things.</span>";
  override summonLifespan = 250;
  override chargeMax = 300;
  override clothesReq = false;
  override antimagicAllowed = true;
  override range = 0;
  override castSound = null as unknown as string;
  override humanReq = true;
  override actionIconState = "mime";
  override actionBackgroundIconState = "bg_mime";
  override cast(targets: Atom[], user: Mob | null) {
    super.cast(targets, user);
    const T = user?.loc;
    if (!user || !T?.isTurf()) return;
    for (const B of [...T.contents]) {
      if (!(B instanceof MimeBox)) continue;
      user.putInHands(B);
      B.alpha = 255;
      B.addTimer(() => B.emptyStorage(), this.summonLifespan - 1);
    }
  }
  override click(user: Mob) {
    if (mimeClick(this, user, (m) => `<B>${e(m.realName ?? m.name)}</B> moves ${pTheir(m)} hands in the shape of a cube, pressing a box out of the air.`)) super.click(user);
  }
}

/** Speech: make or break a vow of silence */
export class MimeSpeakSpell extends TargetedSpell {
  override type = SPEAK;
  override name = "Speech";
  override desc = "Make or break a vow of silence.";
  override school = "mime";
  override panel = "Mime";
  override clothesReq = false;
  override humanReq = true;
  override antimagicAllowed = true;
  override chargeMax = 3000;
  override range = -1;
  override includeUser = true;
  override actionIconState = "mime";
  override actionBackgroundIconState = "bg_mime";
  override click(user: Mob) {
    if (!(user instanceof Human)) return;
    this.stillRechargingMsg = user.miming ? "<span class='warning'>You can't break your vow of silence that fast!</span>" : "<span class='warning'>You'll have to wait before you can give your vow of silence again!</span>";
    super.click(user);
  }
  override cast(targets: Atom[], _user: Mob | null) {
    for (const H of targets) {
      if (!(H instanceof Human)) continue;
      H.miming = !H.miming;
      if (H.miming) {
        H.toChat("<span class='notice'>You make a vow of silence.</span>");
        clearMoodEvent(H, "vow");
      } else {
        addMoodEvent(H, "vow", "/datum/mood_event/broken_vow");
        H.toChat("<span class='notice'>You break your vow of silence.</span>");
      }
    }
  }
}

// ---- only from the Guide for Advanced Mimery series, for mime traitors ----

/** Invisible Blockade: three tiles of wall */
export class MimeForcewallSpell extends Forcewall {
  override type = `${SPELL}/targeted/forcewall/mime`;
  override name = "Invisible Blockade";
  override desc = "Form an invisible three tile wide blockade.";
  override school = "mime";
  override panel = "Mime";
  override wallType = "/obj/effect/forcefield/mime/advanced";
  override invocationType: Spell["invocationType"] = "emote";
  override invocationEmoteSelf = "<span class='notice'>You form a blockade in front of yourself.</span>";
  override chargeMax = 600;
  override sound = null;
  override clothesReq = false;
  override antimagicAllowed = true;
  override range = -1;
  override includeUser = true;
  override actionIconState = "mime";
  override actionBackgroundIconState = "bg_mime";
  override click(user: Mob) {
    if (mimeClick(this, user, (m) => `<B>${e(m.realName ?? m.name)}</B> looks as if a blockade is in front of ${pThem(m)}.`)) super.click(user);
  }
}

/** Finger Guns: three mimed bullets */
export class FingerGunsSpell extends AimedSpell {
  override type = `${SPELL}/aimed/finger_guns`;
  override name = "Finger Guns";
  override desc = "Shoot a mimed bullet from your fingers that stuns and does some damage.";
  override school = "mime";
  override panel = "Mime";
  override chargeMax = 300;
  override clothesReq = false;
  override antimagicAllowed = true;
  override invocationType: Spell["invocationType"] = "emote";
  override invocationEmoteSelf = "<span class='dangers'>You fire your finger gun!</span>";
  override range = 20;
  override projectileType = "/obj/item/projectile/bullet/mime";
  override projectileAmount = 3;
  override sound = null;
  override activeMsg = "You draw your fingers!";
  override deactiveMsg = "You put your fingers at ease. Another time.";
  override actionIconState = "mime";
  override actionBackgroundIconState = "bg_mime";
  override baseIconState = "mime";
  override click(user: Mob) {
    if (user.incapacitated()) return void user.toChat("<span class='warning'>You can't properly point your fingers while incapacitated.</span>");
    if (mimeClick(this, user, (m) => `<B>${e(m.realName ?? m.name)}</B> fires ${pTheir(m)} finger gun!`)) super.click(user);
  }
}

for (const C of [MimeWallSpell, MimeChairSpell, MimeBoxSpell, MimeSpeakSpell, MimeForcewallSpell, FingerGunsSpell]) registerSpell(new C().type, C as unknown as new () => Spell);

/** Learning an advanced mimery spell also teaches Speech, if it isn't known */
function addSpeak(user: Mob) {
  if (!spellsOf(user).mind.some((S) => S.type === SPEAK)) mindAddSpell(user, createSpell(SPEAK));
}

export class MimeryBlockadeBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/mimery_blockade";
  override spell = `${SPELL}/targeted/forcewall/mime`;
  override spellname = "Invisible Blockade";
  override remarks = ["..."];
  override initialize() {
    super.initialize();
    this.name = "Guide to Advanced Mimery Vol 1";
    this.desc = "The pages don't make any sound when turned.";
    this.iconState = "bookmime";
  }
  override async attackSelf(user: Mob) {
    if (!(await super.attackSelf(user))) return false;
    addSpeak(user);
    return true;
  }
}

export class MimeryGunsBook extends SpellGranter {
  override type = "/obj/item/book/granter/spell/mimery_guns";
  override spell = `${SPELL}/aimed/finger_guns`;
  override spellname = "Finger Guns";
  override remarks = ["..."];
  override initialize() {
    super.initialize();
    this.name = "Guide to Advanced Mimery Vol 2";
    this.desc = "There aren't any words written...";
    this.iconState = "bookmime";
  }
  override async attackSelf(user: Mob) {
    if (!(await super.attackSelf(user))) return false;
    addSpeak(user);
    return true;
  }
}

// ---- jobs/job_types/mime.dm ----

/** /datum/outfit/job/mime/post_equip(): the vow, and the Speech spell */
registerJobOutfit("/datum/outfit/job/mime", {
  post: (H, _v, visualsOnly) => {
    if (visualsOnly || !H.mind) return;
    mindAddSpell(H, createSpell(SPEAK));
    H.miming = true;
  },
});

/** Guide to Dank Mimery: teaches one routine, then vanishes */
export class MimeryBook extends Item {
  override type = "/obj/item/book/mimery";
  uiKind = "browse";
  uiSize: [number, number] = [380, 260];
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  uiTitle() {
    return "Guide to Dank Mimery";
  }
  uiData() {
    const link = (label: string, r: string) => `<a href='#' data-act='learn' data-p='${JSON.stringify({ r })}'>${label}</a>`;
    return {
      html: "<B>Guide to Dank Mimery</B><BR>Teaches one of three classic pantomime routines, allowing a practiced mime to conjure invisible objects into corporeal existence.<BR>Once you have mastered your routine, this book will have no more to say to you.<BR><HR>"
        + `${link("Invisible Wall", "invisible_wall")}<BR>${link("Invisible Chair", "invisible_chair")}<BR>${link("Invisible Box", "invisible_box")}<BR>`,
    };
  }
  uiCanUse(user: Mob) {
    return user.holds(this);
  }
  /** Topic(): any link, from the holder, teaches its routine and the book is gone */
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "learn") return false;
    if (user.stat || user.restrained() || this.loc !== user) return false;
    if (!(user instanceof Human)) return false;
    if (user.holds(this)) {
      const r = String(params.r);
      if (r === "invisible_wall") mindAddSpell(user, createSpell(`${SPELL}/aoe_turf/conjure/mime_wall`));
      if (r === "invisible_chair") mindAddSpell(user, createSpell(`${SPELL}/aoe_turf/conjure/mime_chair`));
      if (r === "invisible_box") mindAddSpell(user, createSpell(`${SPELL}/aoe_turf/conjure/mime_box`));
    }
    user.toChat("<span class='notice'>The book disappears into thin air.</span>");
    this.qdel();
    return true;
  }
}

// ---- forcefields.dm: the mime walls ----

/** /obj/effect/forcefield/mime: an invisible wall that blocks everyone, for thirty seconds */
export class MimeForcefield extends Obj {
  override type = "/obj/effect/forcefield/mime";
  override anchored = true;
  override density = true;
  /** timeleft: zero for permanent */
  timeleft = 300;
  override initialize() {
    super.initialize();
    this.name = "invisible wall";
    this.desc = "You have a bad feeling about this.";
    this.iconState = "nothing";
    if (this.timeleft) this.addTimer(() => this.destroyed || this.qdel(), this.timeleft);
  }
  override canPass(_mover: Movable) {
    return false;
  }
}

/** /obj/effect/forcefield/mime/advanced: the blockade, for a minute */
export class AdvancedMimeForcefield extends MimeForcefield {
  override type = "/obj/effect/forcefield/mime/advanced";
  override timeleft = 600;
  override initialize() {
    super.initialize();
    this.name = "invisible blockade";
    this.desc = "You're gonna be here awhile.";
  }
}

// ---- chair.dm: the invisible chair ----

export class MimeChair extends Chair {
  override type = "/obj/structure/chair/mime";
  override anchored = false;
  override initialize() {
    super.initialize();
    this.name = "invisible chair";
    this.desc = "The mime needs to sit down and shut up.";
    this.iconState = "";
  }
  override async buckleMob(m: Living, user: Mob) {
    const r = await super.buckleMob(m, user);
    // post_buckle_mob()
    if (r) m.pixelY += 5;
    return r;
  }
  override unbuckle(m: Living) {
    super.unbuckle(m);
    // post_unbuckle_mob()
    m.pixelY -= 5;
  }
  /** NODECONSTRUCT_1: nothing to take apart */
  override deconstruct() {
    this.qdel();
  }
}

// ---- boxes.dm: the invisible box ----

export class MimeBox extends Box {
  override type = "/obj/item/storage/box/mime";
  override initialize() {
    super.initialize();
    this.name = "invisible box";
    this.desc = "Unfortunately not large enough to trap the mime.";
    this.iconState = "box";
    this.alpha = 0;
  }
  /** Only a mime can see it */
  override attackHand(user: Mob) {
    const r = super.attackHand(user);
    if (miming(user)) this.alpha = 255;
    return r;
  }
  /** Moved(): invisible again once it leaves someone's hands */
  override onLocChanged(old: Atom | null) {
    if (old instanceof Carbon) this.alpha = 0;
    super.onLocChanged(old);
  }
  /** emptyStorage(): its contents tip out as it fades */
  emptyStorage() {
    const T = this.getTurf();
    for (const c of [...this.contents]) (c as Movable).forceMove(T);
  }
}

registerType("/obj/item/book/mimery", MimeryBook);
registerType("/obj/item/book/granter/spell/mimery_blockade", MimeryBlockadeBook);
registerType("/obj/item/book/granter/spell/mimery_guns", MimeryGunsBook);
registerType("/obj/effect/forcefield/mime", MimeForcefield);
registerType("/obj/effect/forcefield/mime/advanced", AdvancedMimeForcefield);
registerType("/obj/structure/chair/mime", MimeChair);
registerType("/obj/item/storage/box/mime", MimeBox);
