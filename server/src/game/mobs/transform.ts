// The admin transformations from mob/transform_procs.dm and mob/mob_transformation_simple.dm: a human made an alien,
// a slime, a simple animal or a blob overmind, and change_mob_type()'s plain swap into any mob type.
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Intent, type Mob } from "../../engine/mob";
import { subtypesOf, isSubtype, typeExists } from "../../engine/typetree";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { prompts } from "../input";
import { setUserkey } from "../mind";
import { pick, pickWeight } from "../util";
import { becomeOvermind as overmindFor } from "../antag/blob";
import { getDNA, hasDNA, updateappearance } from "../genetics/dna";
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

/**
 * AIize(): an AI on an unoccupied AI start (the primary one if free), on top of someone if none are free, or here
 * if the map has none. A carbon drops everything and hides first.
 */
export function aiize(M: Mob, transferAfter = true, preferenceSource: Player | null = null): AI | null {
  if (M instanceof Carbon) {
    if (M.notransform) return null;
    M.notransform = true;
    M.paralyze(1, true);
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
  H.paralyze(1, true);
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
      M.nutrition = Math.round(H.nutrition / number);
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
    M.paralyze(1, true);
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
  if (deleteOldMob) M.addTimer(() => M.qdel(), 1);
  return N;
}

/** Ghosts dressed by an admin become humans first */
export function isObserverMob(M: Mob): M is Observer {
  return M instanceof Observer;
}
