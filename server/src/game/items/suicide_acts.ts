// The suicide_act()s of the items whose act is mostly a message: each one names the damage its holder dies of, some
// play a sound, check a state or take off a limb on the way. Items with more to do keep theirs on their own class.
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { type Item, SuicideDamage, registerSuicideAct } from "../../engine/item";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { getBodypart } from "../mobs/bodyparts";
import { getOrgan } from "../medical/organs";
import { LightBulb } from "./light_bulbs";
import { LIGHT_BROKEN } from "../machinery/lights";
import { Kudzu } from "../events/spacevines";
import { Gun } from "../combat/weapons";
import { Glowstick } from "./flashlights";
import { Extinguisher, TwoHanded } from "./gear";
import type { Lighter } from "./smoking";
import type { CleavingSaw, TransformingWeapon } from "./transforming";
import { AirlockPainter } from "./engineering_tools";
import { Seed } from "../botany/seeds";
import { Spray } from "../reagents/containers";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { ORGAN_VITAL } from "../medical/organs";
import { addFingerprint } from "../forensics";
import { Trait } from "../../engine/traits";
import { NODROP } from "../../engine/mob";
import { ALL_DIRS } from "@vmstation/shared";
import { pick, prob, rand, pAre, pDo, pHave, pThem, pTheir, pThey, pTheyre, pWere, theName } from "../util";

const { Brute, Fire, Tox, Oxy, Shame, Manual } = SuicideDamage;

/** The usual "It looks like they're trying to commit suicide!" */
const trying = (user: Mob) => `It looks like ${pTheyre(user)} trying to commit suicide!`;
/** user.visible_message("<span class='suicide'>...</span>") */
const suicideMessage = (user: Mob, msg: string, selfMsg?: string) => user.visibleMessage(`<span class='suicide'>${msg}</span>`, selfMsg === undefined ? undefined : `<span class='suicide'>${selfMsg}</span>`);
/** The three desecration sounds, the first twice as likely */
const desecration = () => pick(["sound/misc/desceration-01.ogg", "sound/misc/desceration-02.ogg", "sound/misc/desceration-01.ogg"]);

/** sleep() inside a suicide_act */
const wait = (user: Mob, ds: number) => new Promise<void>((r) => user.addTimer(r, ds));

/** A message and a damage type, nothing more */
function simple(path: string, damage: SuicideDamage, message: (user: Mob, I: Item) => string, sound?: string | ((I: Item) => string | null)) {
  registerSuicideAct(path, (I, user) => {
    suicideMessage(user, message(user, I));
    if (sound) I.playSound(typeof sound === "string" ? sound : sound(I), 50, true, -1);
    return damage;
  });
}

/** Cutting the head clean off, as the scythe, paper cutter and jaws of life do */
function behead(user: Mob, I: Item) {
  if (!(user instanceof Carbon)) return;
  const BP = getBodypart(user, "head");
  if (!BP) return;
  BP.dropLimb();
  I.playSound(desecration(), 50, true, -1);
}

/** A noose on a stool, or plain strangling */
function noose(path: string) {
  registerSuicideAct(path, (I, user) => {
    if (user.getTurf()?.contents.some((A) => A.isType("/obj/structure/chair/stool"))) suicideMessage(user, `${e(user.name)} is making a noose with ${e(I.name)}! ${trying(user)}`);
    else suicideMessage(user, `${e(user.name)} is strangling ${pThem(user)}self with ${e(I.name)}! ${trying(user)}`);
    return Oxy;
  });
}

// ---- tools ----
simple("/obj/item/screwdriver", Brute, (u, I) => `${e(u.name)} is stabbing ${e(I.name)} into ${pTheir(u)} ${pick(["temple", "heart"])}! ${trying(u)}`);
simple("/obj/item/screwdriver/power", Brute, (u, I) => `${e(u.name)} is putting ${e(I.name)} to ${pTheir(u)} temple. ${trying(u)}`);
simple("/obj/item/wrench", Brute, (u, I) => `${e(u.name)} is beating ${pThem(u)}self to death with ${e(I.name)}! ${trying(u)}`, "sound/weapons/genhit.ogg");
simple("/obj/item/wrench/power", Brute, (u, I) => `${e(u.name)} is pressing ${e(I.name)} against ${pTheir(u)} head! ${trying(u)}`);
simple("/obj/item/crowbar", Brute, (u, I) => `${e(u.name)} is beating ${pThem(u)}self to death with ${e(I.name)}! ${trying(u)}`, "sound/weapons/genhit.ogg");
simple("/obj/item/crowbar/power", Brute, (u, I) => `${e(u.name)} is putting ${pTheir(u)} head in ${e(I.name)}, it looks like ${pTheyre(u)} trying to commit suicide!`, "sound/items/jaws_pry.ogg");
simple("/obj/item/wirecutters", Brute, (u, I) => `${e(u.name)} is cutting at ${pTheir(u)} arteries with ${e(I.name)}! ${trying(u)}`, (I) => (Array.isArray(I.usesound) ? pick(I.usesound as string[]) : I.usesound));
registerSuicideAct("/obj/item/wirecutters/power", (I, user) => {
  suicideMessage(user, `${e(user.name)} is wrapping ${theName(e(I.name))} around ${pTheir(user)} neck. It looks like ${pTheyre(user)} trying to rip ${pTheir(user)} head off!`);
  I.playSound("sound/items/jaws_cut.ogg", 50, true, -1);
  behead(user, I);
  return Brute;
});
simple("/obj/item/weldingtool", Fire, (u) => `${e(u.name)} welds ${pTheir(u)} every orifice closed! ${trying(u)}`);
simple("/obj/item/multitool", Oxy, (u, I) => `${e(u.name)} puts the ${e(I.name)} to ${pTheir(u)} chest. It looks like ${pTheyre(u)} trying to pulse ${pTheir(u)} heart off!`);
simple("/obj/item/construction/rcd", Brute, (u) => `${e(u.name)} sets the RCD to 'Wall' and points it down ${pTheir(u)} throat! It looks like ${pTheyre(u)} trying to commit suicide..`);
registerSuicideAct("/obj/item/pipe_dispenser", (_I, user) => {
  suicideMessage(user, `${e(user.name)} points the end of the RPD down ${pTheir(user)} throat and presses a button! It looks like ${pTheyre(user)} trying to commit suicide...`);
  const T = user.getTurf();
  T?.playSound("sound/machines/click.ogg", 50, true);
  T?.playSound("sound/items/deconstruct.ogg", 50, true);
  return Brute;
});
simple("/obj/item/t_scanner", Tox, (u, I) => `${e(u.name)} begins to emit terahertz-rays into ${pTheir(u)} brain with ${e(I.name)}! ${trying(u)}`);
simple("/obj/item/healthanalyzer", Brute, (u, I) => `${e(u.name)} begins to analyze ${pThem(u)}self with ${e(I.name)}! The display shows that ${pTheyre(u)} dead!`);
simple("/obj/item/analyzer", Brute, (u, I) => `${e(u.name)} begins to analyze ${pThem(u)}self with ${e(I.name)}! The display shows that ${pTheyre(u)} dead!`);
simple("/obj/item/stock_parts/cell", Fire, (u, I) => `${e(u.name)} is licking the electrodes of ${e(I.name)}! ${trying(u)}`);
noose("/obj/item/stack/cable_coil");
noose("/obj/item/stack/pipe_cleaner_coil");
registerSuicideAct("/obj/item/destTagger", (I, user) => {
  suicideMessage(user, `${e(user.name)} begins tagging ${pTheir(user)} final destination!  ${trying(user)}`);
  // Lizards go the other way
  if (user instanceof Human && user.speciesId === "lizard") user.toChat("<span class='notice'>*HELL*</span>");
  else user.toChat("<span class='notice'>*HEAVEN*</span>");
  I.playSound("sound/machines/twobeep_high.ogg", 100, true);
  return Brute;
});

// ---- weapons ----
simple("/obj/item/banhammer", Brute | Fire | Tox | Oxy, (u, I) => `${e(u.name)} is hitting ${pThem(u)}self with ${e(I.name)}! It looks like ${pTheyre(u)} trying to ban ${pThem(u)}self from life.`);
registerSuicideAct("/obj/item/sord", (I, user) => {
  suicideMessage(user, `${e(user.name)} is trying to impale ${pThem(user)}self with ${e(I.name)}! It might be a suicide attempt if it weren't so shitty.`, `You try to impale yourself with ${e(I.name)}, but it's USELESS...`);
  return Shame;
});
simple("/obj/item/claymore", Brute, (u, I) => `${e(u.name)} is falling on ${e(I.name)}! ${trying(u)}`);
simple("/obj/item/katana", Brute, (u, I) => `${e(u.name)} is slitting ${pTheir(u)} stomach open with ${e(I.name)}! It looks like ${pTheyre(u)} trying to commit seppuku!`);
simple("/obj/item/switchblade", Brute, (u, I) => `${e(u.name)} is slitting ${pTheir(u)} own throat with ${e(I.name)}! ${trying(u)}`);
registerSuicideAct("/obj/item/phone", (I, user) => {
  if (user.loc?.contents.some((A) => A.isType("/obj/structure/chair/stool"))) suicideMessage(user, `${e(user.name)} begins to tie a noose with ${e(I.name)}'s cord! ${trying(user)}`);
  else suicideMessage(user, `${e(user.name)} is strangling ${pThem(user)}self with ${e(I.name)}'s cord! ${trying(user)}`);
  return Oxy;
});
simple("/obj/item/ectoplasm", Oxy, (u, I) => `${e(u.name)} is inhaling ${e(I.name)}! It looks like ${pTheyre(u)} trying to visit the astral plane!`);
simple("/obj/item/twohanded/fireaxe", Brute, (u) => `${e(u.name)} axes ${pThem(u)}self from head to toe! ${trying(u)}`);
simple("/obj/item/twohanded/spear", Brute, (u, I) => `${e(u.name)} begins to sword-swallow ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/twohanded/pitchfork", Brute, (u, I) => `${e(u.name)} impales ${pThem(u)}self in ${pTheir(u)} abdomen with ${e(I.name)}! ${trying(u)}`);
simple("/obj/item/melee/chainofcommand", Oxy, (u, I) => `${e(u.name)} is strangling ${pThem(u)}self with ${e(I.name)}! ${trying(u)}`);
registerSuicideAct("/obj/item/melee/beesword", (I, user) => {
  suicideMessage(user, `${e(user.name)} is stabbing ${pThem(user)}self in the throat with ${e(I.name)}! ${trying(user)}`);
  I.getTurf()?.playSound(I.hitsound, 75, true, -1);
  return Tox;
});
simple("/obj/item/melee/transforming/energy/axe", Brute | Fire, (u, I) => `${e(u.name)} swings ${e(I.name)} towards ${pTheir(u)} head! ${trying(u)}`);
simple("/obj/item/gavelhammer", Brute, (u, I) => `${e(u.name)} has sentenced ${pThem(u)}self to death with ${e(I.name)}! ${trying(u)}`, "sound/items/gavel.ogg");
registerSuicideAct("/obj/item/zombie_hand", (_I, user) => {
  suicideMessage(user, `${e(user.name)} is ripping ${pTheir(user)} brains out! ${trying(user)}`);
  if (user instanceof Carbon) getBodypart(user, "head")?.dismember();
  return Brute;
});
registerSuicideAct("/obj/item/gun/magic", (I, user) => {
  suicideMessage(user, `${e(user.name)} is twisting ${e(I.name)} above ${pTheir(user)} head, releasing a magical blast! ${trying(user)}`);
  I.loc?.playSound((I as Gun).fireSound, 50, true, -1);
  return Fire;
});
simple("/obj/item/gun/magic/tentacle", Oxy, (u, I) => `${e(u.name)} coils ${e(I.name)} tightly around ${pTheir(u)} neck! ${trying(u)}`);
registerSuicideAct("/obj/item/chair", (I, user) => {
  suicideMessage(user, `${e(user.name)} begins hitting ${pThem(user)}self with ${theName(e(I.name))}! ${trying(user)}`);
  I.playSound(I.hitsound, 50, true);
  return Brute;
});

// ---- hydroponics ----
simple("/obj/item/reagent_containers/spray/weedspray", Tox, (u, I) => `${e(u.name)} is huffing ${e(I.name)}! ${trying(u)}`);
simple("/obj/item/reagent_containers/spray/pestspray", Tox, (u, I) => `${e(u.name)} is huffing ${e(I.name)}! ${trying(u)}`);
simple("/obj/item/cultivator", Brute, (u, I) => `${e(u.name)} is scratching ${pTheir(u)} back as hard as ${pThey(u)} can with ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/hatchet", Brute, (u, I) => `${e(u.name)} is chopping at ${pThem(u)}self with ${e(I.name)}! ${trying(u)}`, "sound/weapons/bladeslice.ogg");
registerSuicideAct("/obj/item/scythe", (I, user) => {
  suicideMessage(user, `${e(user.name)} is beheading ${pThem(user)}self with ${e(I.name)}! ${trying(user)}`);
  behead(user, I);
  return Brute;
});
registerSuicideAct("/obj/item/seeds/kudzu", (I, user) => {
  suicideMessage(user, `${e(user.name)} swallows the pack of kudzu seeds! ${trying(user)}`);
  (I as Kudzu).plant(user);
  return Brute;
});
simple("/obj/item/reagent_containers/food/snacks/grown/nettle", Brute | Tox, (u, I) => `${e(u.name)} is eating some of ${e(I.name)}! ${trying(u)}`);
registerSuicideAct("/obj/item/grown/bananapeel", (I, user) => {
  suicideMessage(user, `${e(user.name)} is deliberately slipping on ${e(I.name)}! ${trying(user)}`);
  I.loc?.playSound("sound/misc/slip.ogg", 50, true, -1);
  return Brute;
});

// ---- medical ----
simple("/obj/item/reagent_containers/hypospray/medipen", Oxy, (u, I) => `${e(u.name)} begins to choke on ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/scalpel", Brute, (u, I) => `${e(u.name)} is slitting ${pTheir(u)} ${pick(["wrists", "throat", "stomach"])} with ${e(I.name)}! ${trying(u)}`);
simple("/obj/item/stack/medical/bruise_pack", Brute, (u, I) => `${e(u.name)} is bludgeoning ${pThem(u)}self with ${e(I.name)}! ${trying(u)}`);
simple("/obj/item/stack/medical/gauze", Oxy, (u, I) => `${e(u.name)} begins tightening ${theName(e(I.name))} around ${pTheir(u)} neck! It looks like ${pThey(u)} forgot how to use medical supplies!`);
simple("/obj/item/stack/medical/ointment", Tox, (u, I) => `${e(u.name)} is squeezing ${theName(e(I.name))} into ${pTheir(u)} mouth! ${pDo(u, true)}n't ${pThey(u)} know that stuff is toxic?`);
simple("/obj/item/storage/firstaid/regular", Brute, (u, I) => `${e(u.name)} begins giving ${pThem(u)}self aids with ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/storage/firstaid/fire", Fire, (u, I) => `${e(u.name)} begins rubbing ${theName(e(I.name))} against ${pThem(u)}self! It looks like ${pTheyre(u)} trying to start a fire!`);
simple("/obj/item/storage/firstaid/toxin", Tox, (u, I) => `${e(u.name)} begins licking the lead paint off ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/storage/firstaid/o2", Oxy, (u, I) => `${e(u.name)} begins hitting ${pTheir(u)} neck with ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/storage/firstaid/brute", Brute, (u, I) => `${e(u.name)} begins beating ${pThem(u)}self over the head with ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/storage/pill_bottle", Tox, (u, I) => `${e(u.name)} is trying to get the cap off ${e(I.name)}! ${trying(u)}`);
simple("/obj/item/clothing/neck/stethoscope", Oxy, (u, I) => `${e(u.name)} puts ${theName(e(I.name))} to ${pTheir(u)} chest! It looks like ${pThey(u)} wont hear much!`);

// ---- clothing ----
simple("/obj/item/clothing/gloves", Oxy, (u, I) => `${theName(e(I.name))} are forcing ${e(u.name)}'s hands around ${pTheir(u)} neck! It looks like the gloves are possessed!`);
simple("/obj/item/clothing/neck/cloak", Oxy, (u, I) => `${e(u.name)} is strangling ${pThem(u)}self with ${e(I.name)}! ${trying(u)}`);
simple("/obj/item/clothing/glasses", Brute, (u, I) => `${e(u.name)} is stabbing ${theName(e(I.name))} into ${pTheir(u)} eyes! ${trying(u)}`);
simple("/obj/item/clothing/glasses/meson", Brute, (u, I) => `${e(u.name)} is putting ${theName(e(I.name))} to ${pTheir(u)} eyes and overloading the brightness! ${trying(u)}`);
simple("/obj/item/clothing/glasses/science", Oxy, (u, I) => `${e(u.name)} is tightening ${theName(e(I.name))}'s straps around ${pTheir(u)} neck! ${trying(u)}`);
simple("/obj/item/clothing/mask/breath", Oxy, (u, I) => `${e(u.name)} is wrapping ${theName(e(I.name))}'s tube around ${pTheir(u)} neck! ${trying(u)}`);
simple("/obj/item/clothing/mask/cigarette", Tox | Oxy, (u, I) => `${e(u.name)} is huffing ${e(I.name)} as quickly as ${pThey(u)} can! It looks like ${pTheyre(u)} trying to give ${pThem(u)}self cancer.`);
simple("/obj/item/clothing/mask/vape", Tox | Oxy, (u) => `${e(u.name)} is puffin hard on dat vape, ${pThey(u)} trying to join the vape life on a whole notha plane!`);
simple("/obj/item/storage/belt", Brute, (u, I) => `${e(u.name)} begins belting ${pThem(u)}self with ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/restraints", Oxy, (u, I) => `${e(u.name)} is strangling ${pThem(u)}self with ${e(I.name)}! ${trying(u)}`);
simple("/obj/item/restraints/legcuffs/beartrap", Brute, (u, I) => `${e(u.name)} is sticking ${pTheir(u)} head in the ${e(I.name)}! ${trying(u)}`, "sound/weapons/bladeslice.ogg");
simple("/obj/item/radio/headset", Tox, (u, I) => `${e(u.name)} begins putting ${theName(e(I.name))}'s antenna up ${pTheir(u)} nose! It looks like ${pTheyre(u)} trying to give ${pThem(u)}self cancer!`);

// ---- paperwork and office ----
simple("/obj/item/folder", Oxy, (u) => `${e(u.name)} begins filing an imaginary death warrant! ${trying(u)}`);
simple("/obj/item/clipboard", Brute, (u, I) => `${e(u.name)} begins putting ${pTheir(u)} head into the clip of ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/stamp", Oxy, (u) => `${e(u.name)} stamps 'VOID' on ${pTheir(u)} forehead, then promptly falls over, dead.`);
simple("/obj/item/pen", Brute, (u, I) => `${e(u.name)} is scribbling numbers all over ${pThem(u)}self with ${e(I.name)}! It looks like ${pTheyre(u)} trying to commit sudoku...`);
simple("/obj/item/paper", Brute, (u) => `${e(u.name)} scratches a grid on ${pTheir(u)} wrist with the paper! It looks like ${pTheyre(u)} trying to commit sudoku...`);
simple("/obj/item/card", Brute, (u, I) => `${e(u.name)} begins to swipe ${pTheir(u)} neck with ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/book/manual/wiki/security_space_law", Oxy, (u, I) => `${e(u.name)} pretends to read ${theName(e(I.name))} intently... then promptly dies of laughter!`);
simple("/obj/item/aicard", Brute, (u, I) => `${e(u.name)} is trying to upload ${pThem(u)}self into ${e(I.name)}! That's not going to work out well!`);
simple("/obj/item/radio", Brute, (u, I) => `${e(u.name)} starts bouncing ${e(I.name)} off ${pTheir(u)} head! ${trying(u)}`);
simple("/obj/item/electropack", Fire, (u) => `${e(u.name)} hooks ${pThem(u)}self to the electropack and spams the trigger! ${trying(u)}`);
registerSuicideAct("/obj/item/megaphone", (I, user) => {
  suicideMessage(user, `${e(user.name)} is uttering ${pTheir(user)} last words into ${theName(e(I.name))}! ${trying(user)}`);
  user.say("AAAAAAAAAAAARGHHHHH");
  return Oxy;
});

// ---- toys, games and gifts ----
simple("/obj/item/toy/crayon", Brute | Oxy, (u, I) => `${e(u.name)} is jamming ${e(I.name)} up ${pTheir(u)} nose and into ${pTheir(u)} brain. ${trying(u)}`);
simple("/obj/item/storage/pill_bottle/dice", Oxy, (u) => `${e(u.name)} is gambling with death! ${trying(u)}`);
simple("/obj/item/dice", Oxy, (u) => `${e(u.name)} is gambling with death! ${trying(u)}`);
registerSuicideAct("/obj/item/toy/cards", (I, user) => {
  suicideMessage(user, `${e(user.name)} is slitting ${pTheir(user)} wrists with ${theName(e(I.name))}! It looks like ${pThey(user)} ${pHave(user)} a crummy hand!`);
  I.playSound("sound/items/cardshuffle.ogg", 50, true);
  return Brute;
});
simple("/obj/item/a_gift", Brute, (u, I) => `${e(u.name)} peeks inside ${e(I.name)} and cries ${pThem(u)}self to death! It looks like ${pThey(u)} ${pWere(u)} on the naughty list...`);
simple("/obj/item/storage/backpack/santabag", Oxy, (u, I) => `${e(u.name)} places ${e(I.name)} over ${pTheir(u)} head and pulls it tight! It looks like ${pThey(u)} ${pAre(u)}n't in the Christmas spirit...`);
simple("/obj/item/storage/box/hug", Brute, (u) => `${e(u.name)} clamps the box of hugs on ${pTheir(u)} jugular! Guess it wasn't such a hugbox after all..`);
simple("/obj/item/instrument", Brute, (u) => `${e(u.name)} begins to play 'Gloomy Sunday'! ${trying(u)}`);
registerSuicideAct("/obj/item/bikehorn", (I, user) => {
  suicideMessage(user, `${e(user.name)} solemnly points ${e(I.name)} at ${pTheir(user)} temple! ${trying(user)}`);
  I.playSound("sound/items/bikehorn.ogg", 50, true);
  return Brute;
});
registerSuicideAct("/obj/item/voodoo", (_I, user) => {
  suicideMessage(user, `${e(user.name)} links the voodoo doll to ${pThem(user)}self and sits on it, infinitely crushing ${pThem(user)}self! ${trying(user)}`);
  if (user instanceof Living) user.gib();
  return Brute;
});
registerSuicideAct("/obj/item/skub", (I, user) => {
  suicideMessage(user, `${e(user.name)} has declared themself as anti-skub! The skub tears them apart!`);
  if (user instanceof Living) user.gib();
  I.playSound("sound/items/eatfood.ogg", 50, true, -1);
  return Manual;
});

// ---- kitchen and food ----
registerSuicideAct("/obj/item/kitchen/fork", (I, user) => {
  suicideMessage(user, `${e(user.name)} stabs ${theName(e(I.name))} into ${pTheir(user)} chest! It looks like ${pTheyre(user)} trying to take a bite out of ${pThem(user)}self!`);
  I.playSound("sound/items/eatfood.ogg", 50, true);
  return Brute;
});
registerSuicideAct("/obj/item/kitchen/knife", (I, user) => {
  const n = e(user.name), k = e(I.name);
  user.visibleMessage(pick([`<span class='suicide'>${n} is slitting ${pTheir(user)} wrists with the ${k}! It looks like ${pTheyre(user)} trying to commit suicide.</span>`, `<span class='suicide'>${n} is slitting ${pTheir(user)} throat with the ${k}! It looks like ${pTheyre(user)} trying to commit suicide.</span>`, `<span class='suicide'>${n} is slitting ${pTheir(user)} stomach open with the ${k}! It looks like ${pTheyre(user)} trying to commit seppuku.</span>`]));
  return Brute;
});
simple("/obj/item/kitchen/knife/carrotshiv", Brute, (u, I) => `${e(u.name)} forcefully drives ${theName(e(I.name))} into ${pTheir(u)} eye! ${trying(u)}`);
simple("/obj/item/kitchen/rollingpin", Brute, (u, I) => `${e(u.name)} begins flattening ${pTheir(u)} head with ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/reagent_containers/food/condiment", Oxy, (u, I) => `${e(u.name)} is trying to eat the entire ${e(I.name)}! It looks like ${pThey(u)} forgot how food works!`);
registerSuicideAct("/obj/item/reagent_containers/food/condiment/saltshaker", (I, user) => {
  suicideMessage(user, `${e(user.name)} begins to swap forms with the salt shaker! ${trying(user)}`);
  const newname = I.name;
  I.name = user.name;
  user.name = newname;
  user.realName = newname;
  I.desc = "Salt. From dead crew, presumably.";
  return Tox;
});
registerSuicideAct("/obj/item/storage/bag/trash", (I, user) => {
  suicideMessage(user, `${e(user.name)} puts ${e(I.name)} over ${pTheir(user)} head and starts chomping at the insides! Disgusting!`);
  I.loc?.playSound("sound/items/eatfood.ogg", 50, true, -1);
  return Tox;
});

// ---- stacks and boxes ----
simple("/obj/item/stack/sheet/glass", Brute, (u, I) => `${e(u.name)} begins to slice ${pTheir(u)} neck with ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/shard", Brute, (u) => `${e(u.name)} is slitting ${pTheir(u)} ${pick(["wrists", "throat"])} with the shard of glass! It looks like ${pTheyre(u)} trying to commit suicide.`);
simple("/obj/item/stack/sheet/metal", Brute, (u, I) => `${e(u.name)} begins whacking ${pThem(u)}self over the head with ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/stack/sheet/mineral/plasma", Tox, (u, I) => `${e(u.name)} begins licking ${theName(e(I.name))}! ${trying(u)}`);
simple("/obj/item/stack/rods", Brute, (u, I) => `${e(u.name)} begins to stuff ${theName(e(I.name))} down ${pTheir(u)} throat! ${trying(u)}`);
simple("/obj/item/storage/toolbox", Brute, (u, I) => `${e(u.name)} robusts ${pThem(u)}self with ${e(I.name)}! ${trying(u)}`);
registerSuicideAct("/obj/item/storage/box", (I, user) => {
  const myhead = user instanceof Carbon ? getBodypart(user, "head") : null;
  if (myhead) {
    suicideMessage(user, `${e(user.name)} puts ${pTheir(user)} head into ${theName(e(I.name))}, and begins closing it! ${trying(user)}`);
    myhead.dismember();
    // Force your enemies to kill themselves with your head collection box
    myhead.forceMove(I);
    user.playSound(desecration(), 50, true, -1);
    return Brute;
  }
  suicideMessage(user, `${e(user.name)} beating ${pThem(user)}self with ${theName(e(I.name))}! ${trying(user)}`);
  return Brute;
});

// ---- other things with a state ----
registerSuicideAct("/obj/item/light", (I, user) => {
  const L = I as LightBulb;
  if (L.status === LIGHT_BROKEN) {
    suicideMessage(user, `${e(user.name)} begins to stab ${pThem(user)}self with ${theName(e(I.name))}! ${trying(user)}`);
    return Brute;
  }
  suicideMessage(user, `${e(user.name)} begins to eat ${theName(e(I.name))}! It looks like ${pTheyre(user)} not very bright!`);
  L.shatter();
  return Brute;
});
registerSuicideAct("/obj/item/lighter", (I, user) => {
  if ((I as Lighter).lit) {
    suicideMessage(user, `${e(user.name)} begins holding ${theName(e(I.name))}'s flame up to ${pTheir(user)} face! ${trying(user)}`);
    I.playSound("sound/items/welder.ogg", 50, true);
    return Fire;
  }
  suicideMessage(user, `${e(user.name)} begins whacking ${pThem(user)}self with ${theName(e(I.name))}! ${trying(user)}`);
  return Brute;
});
registerSuicideAct("/obj/item/flashlight", (I, user) => {
  if (user instanceof Living && user.eyeBlind) {
    suicideMessage(user, `${e(user.name)} is putting ${e(I.name)} close to ${pTheir(user)} eyes and turning it on... but ${pTheyre(user)} blind!`);
    return Shame;
  }
  suicideMessage(user, `${e(user.name)} is putting ${e(I.name)} close to ${pTheir(user)} eyes and turning it on! ${trying(user)}`);
  return Fire;
});
registerSuicideAct("/obj/item/flashlight/glowstick", (I, user) => {
  const G = I as Glowstick;
  if (!G.fuel) {
    suicideMessage(user, `${e(user.name)} is trying to squirt ${e(I.name)}'s fluids into ${pTheir(user)} eyes... but it's empty!`);
    return Shame;
  }
  if (!(user instanceof Carbon) || !getOrgan(user, "eye_sight")) {
    suicideMessage(user, `${e(user.name)} is trying to squirt ${e(I.name)}'s fluids into ${pTheir(user)} eyes... but ${pThey(user)} don't have any!`);
    return Shame;
  }
  suicideMessage(user, `${e(user.name)} is squirting ${e(I.name)}'s fluids into ${pTheir(user)} eyes! ${trying(user)}`);
  G.fuel = 0;
  return Fire;
});
registerSuicideAct("/obj/item/extinguisher", (I, user) => {
  const X = I as Extinguisher;
  if (!X.safety && X.reagents.total >= 1) {
    suicideMessage(user, `${e(user.name)} puts the nozzle to ${pTheir(user)} mouth. It looks like ${pTheyre(user)} trying to extinguish the spark of life!`);
    X.afterAttack(user, user, true);
    return Oxy;
  }
  if (X.safety && X.reagents.total >= 1) user.visibleMessage(`<span class='warning'>${e(user.name)} puts the nozzle to ${pTheir(user)} mouth... The safety's still on!</span>`);
  else user.visibleMessage(`<span class='warning'>${e(user.name)} puts the nozzle to ${pTheir(user)} mouth... ${e(I.name)} is empty!</span>`);
  return Shame;
});
registerSuicideAct("/obj/item/assembly/igniter", (I, user) => {
  suicideMessage(user, `${e(user.name)} is trying to ignite ${pThem(user)}self with ${theName(e(I.name))}! ${trying(user)}`);
  if (user instanceof Living) user.igniteMob();
  return Fire;
});
registerSuicideAct("/obj/item/soap", (I, user) => {
  user.say(";FFFFFFFFFFFFFFFFUUUUUUUDGE!!");
  suicideMessage(user, `${e(user.name)} lifts ${e(I.name)} to ${pTheir(user)} mouth and gnaws on it furiously, producing a thick froth! ${pThey(user, true)}'ll never get that BB gun now!`);
  world.spawn("/obj/effect/particle_effect/foam", I.loc);
  return Tox;
});

// ---- blades that light or open first ----
registerSuicideAct("/obj/item/melee/transforming/energy", (I, user) => {
  const W = I as TransformingWeapon;
  if (!W.active) W.transformWeapon(user, true);
  suicideMessage(user, `${e(user.name)} is ${pick([`slitting ${pTheir(user)} stomach open with`, "falling on"])} ${e(I.name)}! It looks like ${pTheyre(user)} trying to commit seppuku!`);
  return Brute | Fire;
});
registerSuicideAct("/obj/item/melee/transforming/cleaving_saw", (I, user) => {
  const W = I as CleavingSaw;
  suicideMessage(user, `${e(user.name)} is ${W.active ? `closing ${e(I.name)} on ${pTheir(user)} neck` : `opening ${e(I.name)} into ${pTheir(user)} chest`}! ${trying(user)}`);
  W.transformCooldown = 0;
  W.transformWeapon(user, true);
  return Brute;
});
registerSuicideAct("/obj/item/twohanded/dualsaber", async (I, user) => {
  if ((I as TwoHanded).wielded && user instanceof Carbon) {
    suicideMessage(user, `${e(user.name)} begins spinning way too fast! ${trying(user)}`);
    const myhead = getBodypart(user, "head");
    const B = getOrgan(user, "brain");
    // This can't possibly be a good idea
    if (B) B.organFlags &= ~ORGAN_VITAL;
    // Like a headless chicken
    for (let i = 1; i <= 24; i++) {
      if (!user.isHolding(I)) {
        suicideMessage(user, `${e(user.name)} panics and starts choking to death!`);
        return Oxy;
      }
      user.step(pick(ALL_DIRS));
      user.emote("spin");
      if (i === 3 && myhead) myhead.dropLimb();
      await wait(user, 3);
    }
  } else suicideMessage(user, `${e(user.name)} begins beating ${pThem(user)}self to death with ${theName(e(I.name))}'s handle! It probably would've been cooler if ${pThey(user)} turned it on first!`);
  return Brute;
});
registerSuicideAct("/obj/item/melee/sabre", (I, user) => {
  suicideMessage(user, `${e(user.name)} is trying to cut off all ${pTheir(user)} limbs with ${e(I.name)}! it looks like ${pTheyre(user)} trying to commit suicide!`);
  let i = 0;
  const hadNodrop = !!(I.itemFlags & NODROP);
  I.itemFlags |= NODROP;
  if (user instanceof Carbon) {
    const handIndex = user.held.indexOf(I);
    const holdingBodypart = handIndex < 0 ? null : getBodypart(user, handIndex % 2 ? "r_arm" : "l_arm");
    const arms = user.bodyparts.filter((BP) => BP !== holdingBodypart && (BP.bodyZone === "l_arm" || BP.bodyZone === "r_arm"));
    const legs = user.bodyparts.filter((BP) => BP !== holdingBodypart && (BP.bodyZone === "l_leg" || BP.bodyZone === "r_leg"));
    const limbsToDismember = [...arms, ...legs];
    if (holdingBodypart) limbsToDismember.push(holdingBodypart);
    const speedbase = Math.abs(40 / limbsToDismember.length);
    for (const bodypart of limbsToDismember) {
      i++;
      // suicide_dismember()
      I.addTimer(() => {
        if (bodypart.destroyed || !bodypart.dismemberable || bodypart.owner !== user || user.destroyed) return;
        user.playSound(I.hitsound, 25, true);
        bodypart.dismember("brute");
        user.adjustBruteLoss(20);
      }, speedbase * i);
    }
  }
  // manual_suicide()
  I.addTimer(() => {
    if (!user.destroyed && user instanceof Living) {
      user.adjustBruteLoss(200);
      user.death(false);
    }
    if (!hadNodrop) I.itemFlags &= ~NODROP;
  }, 50 * i);
  return Manual;
});
registerSuicideAct("/obj/item/hierophant_club", (I, user) => {
  I.say("Xverwpsgexmrk...");
  suicideMessage(user, `${e(user.name)} holds ${e(I.name)} into the air! ${trying(user)}`);
  const T = user.getTurf();
  world.spawn("/obj/effect/temp_visual/hierophant/telegraph", T);
  user.playSound("sound/machines/airlockopen.ogg", 75, true);
  user.visibleMessage(`<span class='hierophant_warning'>${e(user.name)} fades out, leaving ${pTheir(user)} belongings behind!</span>`);
  for (const W of [...user.contents]) if (W !== I && W.isType("/obj/item") && !W.isType("/obj/item/organ") && !W.isType("/obj/item/bodypart")) user.dropItem(W as Item);
  // Harmless blasts all around
  if (T) for (const B of world.turfsInRange(T, 1)) world.spawn("/obj/effect/temp_visual/hierophant/blast", B, { caster: user, friendlyFireCheck: true, damage: 0 });
  // Dropped last, so it lands on top of their stuff
  user.dropItem(I);
  user.qdel();
  return SuicideDamage.None;
});

// ---- tools that take some doing ----
for (const [path, verb] of [["/obj/item/pickaxe", `begins digging into %their chest`], ["/obj/item/shovel", "begins digging their own grave"]] as const) {
  registerSuicideAct(path, async (I, user) => {
    suicideMessage(user, `${e(user.name)} ${verb.replace("%their", pTheir(user))}!  ${trying(user)}`);
    if (await I.useTool(user, user, 30, 50)) return Brute;
    suicideMessage(user, `${e(user.name)} couldn't do it!`);
    return Shame;
  });
}
registerSuicideAct("/obj/item/reagent_containers/spray/cleaner", async (I, user) => {
  const S = I as Spray;
  suicideMessage(user, `${e(user.name)} is putting the nozzle of ${theName(e(I.name))} in ${pTheir(user)} mouth.  ${trying(user)}`);
  if (await user.doAfter(30, user)) {
    // Not empty
    if (S.reagents.total >= S.amountPerTransferFromThis) {
      suicideMessage(user, `${e(user.name)} pulls the trigger!`);
      S.afterAttack(user, user, true);
      return Brute;
    }
    suicideMessage(user, `${e(user.name)} pulls the trigger...but ${theName(e(I.name))} is empty!`);
    return Shame;
  }
  suicideMessage(user, `${e(user.name)} decided life was worth living.`);
  return SuicideDamage.None;
});
simple("/obj/item/reagent_containers/spray/pepper", Oxy, (u, I) => `${e(u.name)} begins huffing ${theName(e(I.name))}! It looks like ${pTheyre(u)} getting a dirty high!`);
registerSuicideAct("/obj/item/airlock_painter", (I, user) => {
  const P = I as AirlockPainter;
  const L = user instanceof Carbon ? getOrgan(user, "lungs") : null;
  if (P.canUse(user) && L && user instanceof Carbon) {
    suicideMessage(user, `${e(user.name)} is inhaling toner from ${e(I.name)}! ${trying(user)}`);
    P.usePaint(user);
    // Once you've inhaled the toner, you throw up your lungs and then die: in front of you if it's open, else where you stand
    const here = I.getTurf();
    let T = here?.getStep(user.dir) ?? null;
    if (!T?.isType("/turf/open")) T = here;
    L.remove(user);
    // Some colourful reagent, applied to the lungs
    const colour = new Reagents(10, L);
    colour.add("/datum/reagent/colorful_reagent", 10);
    colour.reaction(L, ReagentMethod.Touch, 1);
    suicideMessage(user, `${e(user.name)} vomits out ${pTheir(user)} ${e(L.name)}!`);
    user.loc?.playSound("sound/effects/splat.ogg", 50, true);
    L.forceMove(T);
    return Tox | Oxy;
  }
  if (P.canUse(user) && !L) {
    suicideMessage(user, `${e(user.name)} is spraying toner on ${pThem(user)}self from ${e(I.name)}! It looks like ${pTheyre(user)} trying to commit suicide.`);
    if (user instanceof Carbon) {
      user.reagents.add("/datum/reagent/colorful_reagent", 1);
      user.reagents.reaction(user, ReagentMethod.Touch, 1);
    }
    return Tox;
  }
  suicideMessage(user, `${e(user.name)} is trying to inhale toner from ${e(I.name)}! It might be a suicide attempt if ${e(I.name)} had any toner.`);
  return Shame;
});
registerSuicideAct("/obj/item/wrench/medical", async (I, user) => {
  suicideMessage(user, `${e(user.name)} is praying to the medical wrench to take ${pTheir(user)} soul. ${trying(user)}`);
  // The stun stops them wandering off
  if (user instanceof Living) user.stun(100, true);
  I.loc?.playSound("sound/effects/pray.ogg", 50, true, -1);
  // Let the sound finish playing
  await wait(user, 20);
  if (user.destroyed) return SuicideDamage.None;
  for (const W of [...user.contents]) if (W.isType("/obj/item") && !W.isType("/obj/item/organ") && !W.isType("/obj/item/bodypart")) user.dropItem(W as Item);
  const W = world.spawn<Item>("/obj/item/wrench/medical", I.loc);
  addFingerprint(W, user);
  W.desc += ` For some reason, it reminds you of ${e(user.name)}.`;
  if (user instanceof Living) user.dust();
  return Oxy;
});
registerSuicideAct("/obj/item/pipe/directional", async (I, user) => {
  suicideMessage(user, `${e(user.name)} shoves ${e(I.name)} in ${pTheir(user)} mouth and turns it on! ${trying(user)}`);
  if (user instanceof Carbon) {
    for (let i = 1; i <= 20; i++) {
      user.vomit(0, true, false, 4, false);
      if (prob(20)) user.spewOrgan();
      await wait(user, 5);
    }
    user.bloodVolume = 0;
  }
  return Oxy | Brute;
});
registerSuicideAct("/obj/item/stack/packageWrap", (I, user) => {
  suicideMessage(user, `${e(user.name)} begins wrapping ${pThem(user)}self in ${theName(e(I.name))}! ${trying(user)}`);
  if ((I as Item & { use(n: number): boolean }).use(3)) {
    const P = world.spawn<Item>("/obj/structure/bigDelivery", user.loc?.getTurf() ?? null);
    P.iconState = "deliverypackage5";
    user.forceMove(P);
    addFingerprint(P, user);
    return Oxy;
  }
  user.toChat("<span class='warning'>You need more paper!</span>");
  return Shame;
});
registerSuicideAct("/obj/item/storage/backpack/holding", async (I, user) => {
  suicideMessage(user, `${e(user.name)} is jumping into ${e(I.name)}! It looks like ${pTheyre(user)} trying to commit suicide.`);
  user.dropItem(I);
  if (user instanceof Living) user.stun(100, true);
  await wait(user, 20);
  I.playSound("rustle", 50, true, -5);
  user.qdel();
  return SuicideDamage.None;
});

// ---- clothing with a scene ----
registerSuicideAct("/obj/item/clothing/head/fedora", async (I, user) => {
  if (user instanceof Human && user.gender === "female") return SuicideDamage.None;
  suicideMessage(user, `${e(user.name)} is donning ${e(I.name)}! It looks like ${pTheyre(user)} trying to be nice to girls.`);
  user.say("M'lady.");
  await wait(user, 10);
  if (user instanceof Human) user.facialHairStyle = "Neckbeard";
  return Brute;
});
registerSuicideAct("/obj/item/clothing/head/chefhat", async (I, user) => {
  suicideMessage(user, `${e(user.name)} is donning ${e(I.name)}! It looks like ${pTheyre(user)} trying to become a chef.`);
  user.say("Bork Bork Bork!");
  await wait(user, 20);
  suicideMessage(user, `${e(user.name)} climbs into an imaginary oven!`);
  user.say("BOOORK!");
  user.playSound("sound/machines/ding.ogg", 50, true);
  return Fire;
});
registerSuicideAct("/obj/item/clothing/shoes", async (I, user) => {
  if (rand(0, 2) > 1) {
    suicideMessage(user, `${e(user.name)} begins tying ${theName(e(I.name))} up waaay too tightly! ${trying(user)}`);
    if (user instanceof Carbon) {
      for (const zone of ["l_leg", "r_leg"]) {
        const leg = getBodypart(user, zone);
        if (!leg) continue;
        leg.dismember();
        user.playSound(desecration(), 50, true, -1);
      }
    }
    return Brute;
  }
  // The miscellaneous kick in the head, kept as the other half
  suicideMessage(user, `${e(user.name)} is bashing ${pTheir(user)} own head in with ${e(I.name)}! Ain't that a kick in the head?`);
  for (let i = 0; i < 3; i++) {
    await wait(user, 3);
    user.playSound("sound/weapons/genhit2.ogg", 50, true);
  }
  return Brute;
});

// ---- the rest ----
registerSuicideAct("/obj/item/seeds/watermelon", (I, user) => {
  suicideMessage(user, `${e(user.name)} is swallowing ${e(I.name)}! ${trying(user)}`);
  if (user instanceof Living) user.gib();
  const product = (I as Seed).product;
  if (product) world.spawn(product, I.getTurf());
  I.qdel();
  return Manual;
});
registerSuicideAct("/obj/item/reagent_containers/food/snacks/grown/banana", async (I, user) => {
  suicideMessage(user, `${e(user.name)} is aiming ${e(I.name)} at ${pThem(user)}self! ${trying(user)}`);
  I.loc?.playSound("sound/items/bikehorn.ogg", 50, true, -1);
  await wait(user, 25);
  if (user.destroyed) return Oxy;
  user.say("BANG!");
  await wait(user, 25);
  if (user.destroyed) return Oxy;
  user.visibleMessage(`<B>${e(user.name)}</B> laughs so hard they begin to suffocate!`);
  return Oxy;
});
registerSuicideAct("/obj/item/paperplane", async (I, user) => {
  const eyes = user instanceof Carbon ? getOrgan(user, "eye_sight") : null;
  if (user instanceof Living) user.stun(200);
  suicideMessage(user, `${e(user.name)} jams ${e(I.name)} in ${pTheir(user)} nose. ${trying(user)}`);
  if (user instanceof Living) user.adjustBlurriness(6);
  eyes?.applyDamage(rand(6, 8));
  await wait(user, 10);
  return Brute;
});
registerSuicideAct("/obj/item/book/manual/wiki/toxins", async (I, user) => {
  suicideMessage(user, `${e(user.name)} starts dancing to the Rhumba Beat! ${trying(user)}`);
  I.loc?.playSound("sound/effects/spray.ogg", 10, true, -3);
  if (!user.destroyed && user instanceof Human) {
    const H = user;
    H.emote("spin");
    await wait(H, 20);
    const T = H.getTurf();
    for (const W of [...H.contents]) {
      if (!W.isType("/obj/item") || W.isType("/obj/item/organ") || W.isType("/obj/item/bodypart")) continue;
      H.unequip(W as Item);
      W.forceMove(T);
      if (prob(50)) (W as Item).step(pick(ALL_DIRS));
    }
    H.traits.add(Trait.Disfigured, "generic");
    H.bleedRate = 5;
    H.gibAnimation();
    await wait(H, 3);
    // To make the body super-bloody
    H.adjustBruteLoss(1000);
    H.spawnGibs();
    H.spillOrgans();
    H.spreadBodyparts();
  }
  return Brute;
});
