// mob/transform_procs.dm and mob/mob_transformation_simple.dm: humans made monkeys and monkeys humans, a human made an
// alien, a slime, a corgi, a simple animal or a blob overmind, and change_mob_type()'s plain swap into any mob type.
import { createHash } from "node:crypto";
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Intent, type Mob } from "../../engine/mob";
import { subtypesOf, isSubtype, typeExists } from "../../engine/typetree";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { prompts } from "../input";
import { setUserkey } from "../mind";
import { pick, pickWeight } from "../util";
import { organs } from "../medical/organs";
import { lingOf } from "../antag/changeling";
import { getInitializedMutation, RACEMUT } from "../genetics/mutation";
import { BODY_ZONE_CHEST, checkZone, type ChestPart, getBodypart, getMissingLimbs } from "./bodyparts";
import type { Monkey } from "./monkey";
import { randomUniqueName } from "./names";
import { setSuicide } from "./suicide";
import { becomeOvermind as overmindFor } from "../antag/blob";
import { domutcheck, getDNA, hasDNA, updateappearance } from "../genetics/dna";
import { copyPrefsTo } from "../preferences";
import { Carbon, Human } from "./human";
import { Living } from "./living";
import { Observer } from "./observer";
import type { Slime } from "./slime";
import { createAI, type AI } from "./silicon";
import { applyPrefName, CustomNameId } from "./naming";
import { stopTitleMusic } from "../ambience";
import { messageAdminsHtml } from "../announce";
import type { Player } from "../../net/player";
import { StartLandmark } from "../effects/effects";

/** The hidden body before it's deleted: items dropped, the icon gone, the bodyparts deleted */
function shedBody(H: Human) {
  for (const W of [...H.allItems()]) H.dropItemToGround(W);
  H.updateIcon();
  H.icon = "";
  H.invisibility = 101;
  for (const t of [...H.bodyparts]) t.qdel();
}

/** What monkeyize() and humanize() carry over to the new body */
export const TR_KEEPITEMS = 1 << 0;
export const TR_KEEPVIRUS = 1 << 1;
export const TR_KEEPDAMAGE = 1 << 2;
/** Hash the mob's name, for admin buttons */
export const TR_HASHNAME = 1 << 3;
export const TR_KEEPIMPLANTS = 1 << 4;
/** The structural enzymes too, with the race gene set to match */
export const TR_KEEPSE = 1 << 5;
export const TR_DEFAULTMSG = 1 << 6;
export const TR_KEEPORGANS = 1 << 8;
export const TR_KEEPSTUNS = 1 << 9;
export const TR_KEEPREAGENTS = 1 << 10;
/** The same person in another shape */
export const TR_KEEP_ALL = TR_KEEPITEMS | TR_KEEPIMPLANTS | TR_KEEPORGANS | TR_KEEPDAMAGE | TR_KEEPVIRUS | TR_KEEPSTUNS | TR_KEEPREAGENTS | TR_KEEPSE;
const TR_DEFAULT = TR_KEEPITEMS | TR_KEEPVIRUS | TR_KEEPSTUNS | TR_KEEPREAGENTS | TR_DEFAULTMSG;
/** How long the animation of the change takes */
const TRANSFORMATION_TIME = 2200;

const chestOf = (C: Carbon) => getBodypart(C, BODY_ZONE_CHEST) as ChestPart | null;

/** What is taken from the old body before it disappears */
function unload(C: Carbon, flags: number, force: boolean) {
  const implants = flags & TR_KEEPIMPLANTS ? [...C.implants] : [];
  for (const I of implants) I.removed(C, true, 1);
  const missingLimbs = getMissingLimbs(C);
  const chest = chestOf(C);
  const cavityItem = chest?.cavityItem ?? null;
  if (chest) chest.cavityItem = null;
  if (flags & TR_KEEPITEMS) {
    for (const W of C.allItems()) {
      if (C.dropItemToGround(W) || !force) continue;
      C.unequip(W, true);
      W.forceMove(C.dropLocation());
    }
  }
  return { implants, missingLimbs, cavityItem };
}

/** The old body disappears behind the animation. Returns whether it's still there when that's over */
async function hideForTransformation(C: Carbon, animation: string): Promise<boolean> {
  C.notransform = true;
  C.paralyze(TRANSFORMATION_TIME, true);
  C.invisibility = 101;
  world.spawn(animation, C.loc);
  await new Promise<void>((resolve) => C.addTimer(resolve, TRANSFORMATION_TIME));
  return !C.destroyed && !!C.loc;
}

/** The person moves into the new body. A changeling's Human Form comes and goes with the monkey (changeling_powers.ts) */
function carryMind(from: Carbon, to: Carbon, event: "monkeyized" | "humanized") {
  if (from.mind) {
    from.mind.transferTo(to);
    world.events.emit(event, from, to);
  } else if (from.userkey) setUserkey(to, from.userkey);
}

/** Everything of the old body that the new one keeps, and the end of the old body */
function carryOver(from: Carbon, to: Carbon, flags: number, event: "monkeyized" | "humanized", { implants, missingLimbs, cavityItem }: ReturnType<typeof unload>) {
  if (from.suiciding) setSuicide(to, true);
  if (flags & TR_KEEPVIRUS) world.events.emit("transferDiseases", from, to);
  if (flags & TR_KEEPDAMAGE) {
    to.setToxLoss(from.getToxLoss(), false);
    to.adjustBruteLoss(from.getBruteLoss(), false);
    to.setOxyLoss(from.getOxyLoss(), false);
    to.setCloneLoss(from.getCloneLoss(), false);
    to.adjustFireLoss(from.getFireLoss(), false);
    to.setOrganLoss("brain", from.getOrganLoss("brain"));
    to.updateHealth();
    to.radiation = from.radiation;
  }
  for (const I of implants) I.implant(to, null, true);

  const wasChangeling = !!lingOf(from);
  if (flags & TR_KEEPORGANS) {
    for (const O of organs(to)) {
      O.remove(to, true);
      O.qdel();
    }
    // In this order the mind never goes into a brain
    carryMind(from, to, event);
    const kept = organs(from);
    for (const O of kept) O.remove(from, true);
    for (const O of kept) O.insert(to, true);
  }
  const torso = chestOf(to);
  if (cavityItem && torso) {
    torso.cavityItem = cavityItem;
    cavityItem.forceMove(to);
  }
  for (const zone of missingLimbs) {
    const limb = getBodypart(to, zone);
    if (!limb) continue;
    limb.dropLimb(true);
    // The organs in the missing limbs are gone, but a headless changeling keeps its brain
    if (!(flags & TR_KEEPORGANS)) for (const O of organs(to)) if (checkZone(O.zone) === zone && !(wasChangeling && O.slot === "brain")) O.qdel();
    limb.qdel();
  }

  if (flags & TR_KEEPSTUNS) {
    const left = (until: number) => Math.max(0, Math.ceil((until - world.time)));
    to.stun(left(from.stunnedUntil), true);
    to.knockdown(left(from.knockdownUntil), true);
    to.immobilize(left(from.immobilizedUntil), true);
    to.paralyze(left(from.paralyzedUntil), true);
    to.unconscious(left(from.unconsciousUntil), true);
    to.sleeping(left(from.sleepingUntil), true);
  }
  if (flags & TR_KEEPREAGENTS) from.reagents.transferTo(to.reagents, from.reagents.total);
  carryMind(from, to, event);

  // Whatever they were inside of, a scanner or a sleeper, now holds the new body
  const place = from.loc as unknown as Record<string, unknown>;
  for (const key of Object.keys(place)) if (place[key] === from) place[key] = to;
  // transfer_observers_to()
  for (const G of world.mobs) if (G instanceof Observer && G.orbiting === from) G.orbit(to);
  from.qdel();
}

/** monkeyize(): the body is replaced by a monkey's after a moment. Null if it was already changing, or didn't survive it */
export async function monkeyize(C: Carbon, flags = TR_DEFAULT): Promise<Monkey | null> {
  if (C.notransform) return null;
  const baggage = unload(C, flags, false);
  if (!(await hideForTransformation(C, "/obj/effect/temp_visual/monkeyify"))) return null;
  const O = world.spawn<Monkey>("/mob/living/carbon/monkey", C.loc);
  if (flags & TR_HASHNAME) O.name = O.realName = `monkey (${createHash("md5").update(C.realName).digest("hex").slice(1, 5)})`;

  const dna = getDNA(C);
  dna.transferIdentity(O);
  updateappearance(O, false);
  if (flags & TR_KEEPSE) {
    const D = getDNA(O);
    D.mutationIndex = new Map(dna.mutationIndex);
    D.setSe(true, getInitializedMutation(RACEMUT));
  }
  O.intent = Intent.Harm;
  carryOver(C, O, flags, "monkeyized", baggage);
  if (flags & TR_DEFAULTMSG) O.toChat("<B>You are now a monkey.</B>");
  return O;
}

/** humanize(): and a human's in place of the monkey's, dressed in what lies there */
export async function humanize(C: Carbon, flags = TR_DEFAULT): Promise<Human | null> {
  if (C.notransform) return null;
  const baggage = unload(C, flags, true);
  if (!(await hideForTransformation(C, "/obj/effect/temp_visual/monkeyify/humanify"))) return null;
  const O = world.spawn<Human>("/mob/living/carbon/human", C.loc);
  for (const I of [...C.loc!.contents]) if (I instanceof Item) O.equipToAppropriateSlot(I);

  const dna = getDNA(C);
  dna.transferIdentity(O);
  updateappearance(O, true, true);
  const D = getDNA(O);
  if (D.realName.toLowerCase().startsWith("monkey")) {
    O.realName = randomUniqueName(O.gender);
    D.uniqueEnzymes = D.generateUniqueEnzymes();
  }
  O.name = O.realName;
  if (flags & TR_KEEPSE) {
    D.mutationIndex = new Map(dna.mutationIndex);
    D.setSe(false, getInitializedMutation(RACEMUT));
    domutcheck(O);
  }
  carryOver(C, O, flags, "humanized", baggage);
  O.intent = Intent.Help;
  if (flags & TR_DEFAULTMSG) O.toChat("<B>You are now a human.</B>");
  return O;
}

/**
 * AIize(): an AI on an unoccupied AI start (the primary one if free), on top of someone if none are free, or here
 * if the map has none. A carbon drops everything and hides first.
 */
export function aiize(M: Mob, transferAfter = true, preferenceSource: Player | null = null): AI | null {
  if (M instanceof Carbon) {
    if (M.notransform) return null;
    M.notransform = true;
    M.paralyze(100, true);
    for (const W of M.contents.filter((c): c is Item => c instanceof Item)) M.dropItemToGround(W);
    M.updateIcon();
    M.icon = "";
    M.invisibility = 101;
  }
  const starts = [...world.atoms.values()].filter((a): a is StartLandmark => a instanceof StartLandmark && a.isType("/obj/effect/landmark/start/ai") && !a.destroyed);
  let landmarkLoc: Turf[] = [];
  for (const sloc of starts) {
    const T = sloc.getTurf();
    if (!T || T.contents.some((c) => c.isType("/mob/living/silicon/ai"))) continue;
    if (sloc.primaryAi) {
      landmarkLoc = [T];
      break;
    }
    landmarkLoc.push(T);
  }
  if (!landmarkLoc.length) {
    M.toChat("Oh god sorry we can't find an unoccupied AI spawn location, so we're spawning you on top of someone.");
    for (const sloc of starts) {
      const T = sloc.getTurf();
      if (T) landmarkLoc.push(T);
    }
  }
  if (!landmarkLoc.length) {
    messageAdminsHtml(`Could not find ai landmark for ${e(M.name)}. Yell at a mapper! We are spawning them at their current location.`);
    const T = M.getTurf();
    if (T) landmarkLoc.push(T);
  }
  if (M.client) stopTitleMusic(M.client);
  if (!transferAfter && M.mind) M.mind.active = false;
  const A = createAI(pick(landmarkLoc), null, M);
  if (A && preferenceSource) applyPrefName(A, CustomNameId.AI, preferenceSource);
  M.qdel();
  return A;
}

/** corgize(): human -> corgi */
export function corgize(H: Human): Mob | null {
  if (H.notransform) return null;
  H.notransform = true;
  H.paralyze(100, true);
  shedBody(H);
  const newCorgi = world.spawn<Mob>("/mob/living/simple_animal/pet/dog/corgi", H.loc);
  newCorgi.intent = Intent.Harm;
  setUserkey(newCorgi, H.userkey);
  newCorgi.toChat("<B>You are now a Corgi. Yap Yap!</B>");
  H.qdel();
  return newCorgi;
}

/** Alienize(): human -> a random adult alien */
export function alienize(H: Human): Living | null {
  if (H.notransform) return null;
  // mobility_flags = NONE: notransform already keeps it from moving or acting
  H.notransform = true;
  shedBody(H);
  const alienCaste = pick(["Hunter", "Sentinel", "Drone"]);
  const path = alienCaste === "Hunter" ? "/mob/living/carbon/alien/humanoid/hunter" : alienCaste === "Sentinel" ? "/mob/living/carbon/alien/humanoid/sentinel" : "/mob/living/carbon/alien/humanoid/drone";
  const newXeno = world.spawn<Living>(path, H.loc);
  newXeno.intent = Intent.Harm;
  setUserkey(newXeno, H.userkey);
  newXeno.toChat("<B>You are now an alien.</B>");
  H.qdel();
  return newXeno;
}

/** slimeize(): human -> a slime, or two to four of them sharing the nutrition with one getting the player */
export function slimeize(H: Human, reproduce = false): Living | null {
  if (H.notransform) return null;
  // mobility_flags = NONE: notransform already keeps it from moving or acting
  H.notransform = true;
  shedBody(H);
  let newSlime: Slime;
  if (reproduce) {
    // a small chance of producing 3 or 4 offspring
    const number = Number(pickWeight({ "2": 14, "3": 1, "4": 1 }));
    const babies: Slime[] = [];
    for (let i = 1; i <= number; i++) {
      const M = world.spawn<Slime>("/mob/living/simple_animal/slime", H.loc);
      M.nutrition = Math.floor(H.nutrition / number);
      M.stepAway(H);
      babies.push(M);
    }
    newSlime = pick(babies);
  } else newSlime = world.spawn<Slime>("/mob/living/simple_animal/slime", H.loc);
  newSlime.intent = Intent.Harm;
  setUserkey(newSlime, H.userkey);
  newSlime.toChat("<B>You are now a slime. Skreee!</B>");
  H.qdel();
  return newSlime;
}

/** become_overmind(): the blob's camera, keyed to whoever played this */
export function becomeOvermind(M: Mob, startingPoints = 60): Mob | null {
  const T = M.getTurf();
  if (!T) return null;
  if (M.client) return overmindFor(M.client, T, startingPoints);
  const B = world.spawn<Mob>("/mob/camera/blob", T, { startingPoints });
  M.qdel();
  return B;
}

/** safe_animal(): the mob types tested as player controlled. Not in here? Must be untested! */
export function safeAnimal(MP: string | null): boolean {
  if (!MP) return false;
  // Verbs do not appear for players
  if (isSubtype(MP, "/mob/living/simple_animal/hostile/construct")) return false;
  const good = [
    "/mob/living/simple_animal/pet/cat",
    "/mob/living/simple_animal/pet/dog/corgi",
    "/mob/living/simple_animal/crab",
    "/mob/living/simple_animal/hostile/carp",
    "/mob/living/simple_animal/hostile/mushroom",
    "/mob/living/simple_animal/shade",
    "/mob/living/simple_animal/hostile/killertomato",
    "/mob/living/simple_animal/mouse",
    "/mob/living/simple_animal/hostile/bear",
    "/mob/living/simple_animal/parrot",
  ];
  return good.some((p) => isSubtype(MP, p));
}

/** Animalize(): anything into a chosen simple animal; a human sheds its body first */
export async function animalize(M: Mob, usr: Mob): Promise<Mob | null> {
  const mobtypes = ["/mob/living/simple_animal", ...subtypesOf("/mob/living/simple_animal")];
  const mobpath = await prompts.choose(usr, `Which type of mob should ${M.name} turn into?`, mobtypes);
  if (!safeAnimal(mobpath)) {
    usr.toChat("<span class='danger'>Sorry but this mob type is currently unavailable.</span>");
    return null;
  }
  if (M instanceof Human) {
    if (M.notransform) return null;
    M.notransform = true;
    M.paralyze(100, true);
    shedBody(M);
  }
  const newMob = world.spawn<Mob>(mobpath!, M.loc);
  setUserkey(newMob, M.userkey);
  newMob.intent = Intent.Harm;
  newMob.toChat(M instanceof Human ? "You suddenly feel more... animalistic." : "You feel more... animalistic");
  M.qdel();
  return newMob;
}

/** change_mob_type(): a new mob on the same tile with this one's name, identity and player. Does NOT do MMI stuff */
export async function changeMobType(M: Mob, usr: Mob | null, newType: string | null = null, location: Turf | null = null, newName: string | null = null, deleteOldMob = false): Promise<Mob | null> {
  if (M.isType("/mob/dead/new_player")) {
    usr?.toChat("<span class='danger'>Cannot convert players who have not entered yet.</span>");
    return null;
  }
  if (!newType && usr) newType = await prompts.text(usr, "Mob type", "Mob type path:", 1024);
  if (!newType || !typeExists(newType)) {
    usr?.toChat(`Invalid type path (new_type = ${e(String(newType))}) in change_mob_type(). Contact a coder.`);
    return null;
  }
  if (isSubtype(newType, "/mob/dead/new_player")) {
    usr?.toChat("<span class='danger'>Cannot convert into a new_player mob type.</span>");
    return null;
  }
  if (!isSubtype(newType, "/mob")) {
    usr?.toChat(`Type path is not a mob (new_type = ${e(newType)}) in change_mob_type(). Contact a coder.`);
    return null;
  }
  const N = world.spawn<Mob>(newType, location ?? M.loc);
  if (newName !== null) N.name = N.realName = newName;
  else {
    N.name = M.name;
    N.realName = M.realName;
  }
  if (M instanceof Carbon && N instanceof Carbon && hasDNA(M) && hasDNA(N)) {
    getDNA(M).transferIdentity(N);
    updateappearance(N, true, true, true);
  } else if (N instanceof Human && M.client?.prefs) {
    copyPrefsTo(N, M.client.prefs);
    getDNA(N).updateDnaIdentity();
  }
  if (M.mind && N instanceof Living) M.mind.transferTo(N, true);
  else setUserkey(N, M.userkey);
  if (deleteOldMob) M.addTimer(() => M.qdel(), 100);
  return N;
}

/** Ghosts dressed by an admin become humans first */
export function isObserverMob(M: Mob): M is Observer {
  return M instanceof Observer;
}
