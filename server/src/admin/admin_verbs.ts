// admin_verbs.dm's own verbs: hiding and showing the admin verbs, Invisimin, Stealth Mode, Drop Bomb and the DynEx
// verbs, giving and removing spells, giving diseases, OSay, Toggle Build Mode Self, Check AI Laws, Populate World and
// Toggle Admin AI Interact, with admin.dm's output_ai_laws().
import { escapeHtml as e } from "../engine/atom";
import { Mob } from "../engine/mob";
import { Obj } from "../engine/obj";
import { resolvedVars, subtypesOf } from "../engine/typetree";
import { theStationAreas } from "../engine/area";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { settings } from "../config";
import { prompts } from "../game/input";
import { addVerb, hiddenAdminVerbs } from "../game/verbs";
import { messageAdmins, messageAdminsHtml } from "../game/announce";
import { keyName, areaCoord } from "../game/investigate";
import { adminLookupFlw } from "../game/admin_links";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { pick } from "../game/util";
import { equipOutfit } from "../game/jobs";
import { DYN_EX_SCALE, dynExplosion, explosion, setDynExScale } from "../game/explosion";
import { createSpell, mindAddSpell, addSpell, spellPaths, spellsOf, mindRemoveSpell } from "../game/spells/spell";
import { forceContractDisease, makeDisease } from "../game/disease/disease";
import { Human } from "../game/mobs/human";
import { Living } from "../game/mobs/living";
import { Observer, isAdminGhost } from "../game/mobs/observer";
import { AI, Cyborg, Silicon } from "../game/mobs/silicon";
import { mobArg } from "./random_verbs";
import { R_ADMIN, R_BUILD, R_DEBUG, R_FUN, R_STEALTH } from "./rights";

const tally = (name: string) => SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, name);
const usrName = (p: Player) => (p.mob ? keyName(p.mob) : p.userkey);
const INVISIBILITY_OBSERVER = 60;
const INVISIBILITY_MAXIMUM = 100;

/** GLOB.admin_verbs_hideable, as the verbs are named here */
const ADMIN_VERBS_HIDEABLE: ReadonlySet<string> = new Set([
  "set_ooc", "reset_ooc", "deadmin", "show_traitor_panel", "toggleenter", "toggleguests", "announce", "set_admin_notice", "admin_aghost", "toggle_view_range",
  "cmd_admin_subtle_message", "cmd_admin_headset_message", "cmd_admin_check_contents", "access_news_network", "admin_call_shuttle", "admin_cancel_shuttle",
  "cmd_admin_direct_narrate", "cmd_admin_world_narrate", "cmd_admin_local_narrate", "play_local_sound", "play_sound", "set_round_end_sound", "cmd_admin_dress",
  "cmd_admin_gib_self", "drop_bomb", "drop_dynex_bomb", "get_dynex_range", "get_dynex_power", "set_dynex_scale", "cinematic", "cmd_admin_add_freeform_ai_law",
  "cmd_admin_create_centcom_report", "cmd_change_command_name", "object_say", "toggle_random_events", "startnow", "restart", "delay", "toggleaban",
  "everyone_random", "toggleAI", "restart_controller", "cmd_admin_list_open_jobs", "callproc", "callproc_datum", "Debug2", "reload_admins",
  "cmd_debug_make_powernets", "startSinglo", "cmd_debug_mob_lists", "cmd_debug_del_all", "enable_debug_verbs", "possess_obj", "release_obj", "panicbunker",
  "admin_change_sec_level", "toggle_nuke", "cmd_display_del_log", "toggle_combo_hud", "debug_huds",
]);

/** output_ai_laws(): every silicon's laws */
export function outputAiLaws(p: Player) {
  let aiNumber = 0;
  for (const S of world.mobs) {
    if (!(S instanceof Silicon)) continue;
    aiNumber++;
    if (S instanceof AI) p.toChat(`<b>AI ${e(keyName(S))}'s laws:</b>`);
    else if (S instanceof Cyborg) p.toChat(`<b>CYBORG ${e(keyName(S))} ${S.connectedAi ? `(Slaved to: ${e(keyName(S.connectedAi))})` : "(Independent)"}: laws:</b>`);
    else if (S.isType("/mob/living/silicon/pai")) p.toChat(`<b>pAI ${e(keyName(S))}'s laws:</b>`);
    else p.toChat(`<b>SOMETHING SILICON ${e(keyName(S))}'s laws:</b>`);
    if (!S.laws) p.toChat(`${e(keyName(S))}'s laws are null?? Contact a coder.`);
    else S.laws.showLaws(p);
  }
  if (!aiNumber) p.toChat("<b>No AIs located</b>");
}

/** stealth(): Stealth Mode, a fake key and a ghost no one can see */
async function stealth(p: Player) {
  if (!p.isAdmin()) return;
  const M = p.mob;
  if (p.fakekey) {
    p.fakekey = null;
    if (M instanceof Observer) {
      const v = resolvedVars(M.type);
      M.invisibility = Number(v.invisibility ?? INVISIBILITY_OBSERVER);
      M.alpha = Number(v.alpha ?? 255);
      M.name = String(v.name ?? "ghost");
      M.mouseOpacity = Number(v.mouseOpacity ?? 1);
    }
  } else {
    if (!M) return;
    // userkeyEx()
    let newKey = (await prompts.text(M, "Fake Key", "Enter your desired display name.", 64, p.key))?.replace(/[^A-Za-z0-9_@-]/g, "") ?? "";
    if (!newKey) return;
    if (newKey.length >= 26) newKey = newKey.slice(0, 25);
    p.fakekey = newKey;
    createStealthKey(p);
    if (M instanceof Observer) {
      // JUST IN CASE
      M.invisibility = INVISIBILITY_MAXIMUM;
      // JUUUUST IN CASE
      M.alpha = 0;
      M.name = " ";
      M.mouseOpacity = 0;
    }
  }
  log(LogCategory.Admin, `${usrName(p)} has turned stealth mode ${p.fakekey ? "ON" : "OFF"}`);
  messageAdmins(`${usrName(p)} has turned stealth mode ${p.fakekey ? "ON" : "OFF"}`);
  tally("Stealth Mode");
}

/** GLOB.stealthminID: each stealthed admin's "@number" */
export const stealthminID = new Map<string, string>();
/** createStealthKey() */
function createStealthKey(p: Player) {
  let num = Math.floor(Math.random() * 1001);
  const taken = new Set(stealthminID.values());
  while (taken.has(`@${num}`)) num++;
  stealthminID.set(p.userkey, `@${num}`);
}
/** findStealthKey() */
export function findStealthKey(p: Player, txt: string | null = null): string | null {
  if (txt) for (const [P, id] of stealthminID) if (id === txt) return P;
  return stealthminID.get(p.userkey) ?? null;
}

/** drop_bomb() */
async function dropBomb(p: Player) {
  const usr = p.mob;
  if (!usr) return;
  const choices = ["Small Bomb (1, 2, 3, 3)", "Medium Bomb (2, 3, 4, 4)", "Big Bomb (3, 5, 7, 5)", "Maxcap", "Custom Bomb"];
  const choice = await prompts.choose(usr, "What size explosion would you like to produce? NOTE: You can do all this rapidly and in an IC manner (using cruise missiles!) with the Config/Launch Supplypod verb. WARNING: These ignore the maxcap", choices);
  let epicenter = usr.loc;
  const cap = settings.game.bombCap;
  switch (choice) {
    case null:
      return;
    case "Small Bomb (1, 2, 3, 3)":
      explosion(epicenter, 1, 2, 3, 3, true, true);
      break;
    case "Medium Bomb (2, 3, 4, 4)":
      explosion(epicenter, 2, 3, 4, 4, true, true);
      break;
    case "Big Bomb (3, 5, 7, 5)":
      explosion(epicenter, 3, 5, 7, 5, true, true);
      break;
    case "Maxcap":
      explosion(epicenter, cap.devastation, cap.heavy, cap.light, cap.flash);
      break;
    case "Custom Bomb": {
      const devastationRange = await prompts.num(usr, "Devastation", "Devastation range (in tiles):");
      if (devastationRange === null) return;
      const heavyImpactRange = await prompts.num(usr, "Heavy", "Heavy impact range (in tiles):");
      if (heavyImpactRange === null) return;
      const lightImpactRange = await prompts.num(usr, "Light", "Light impact range (in tiles):");
      if (lightImpactRange === null) return;
      const flashRange = await prompts.num(usr, "Flash", "Flash range (in tiles):");
      if (flashRange === null) return;
      if (devastationRange > cap.devastation || heavyImpactRange > cap.heavy || lightImpactRange > cap.light || flashRange > cap.flash) {
        if ((await prompts.alert(usr, "Bomb is bigger than the maxcap. Continue?", "", ["Yes", "No"])) !== "Yes") return;
      }
      // We need to reupdate as they may have moved again
      epicenter = usr.loc;
      explosion(epicenter, devastationRange, heavyImpactRange, lightImpactRange, flashRange, true, true);
      break;
    }
  }
  const where = epicenter?.getTurf()?.area.name ?? "nullspace";
  messageAdminsHtml(`${adminLookupFlw(usr)} creating an admin explosion at ${e(where)}.`);
  log(LogCategory.Admin, `${usrName(p)} created an admin explosion at ${where}.`);
  tally("Drop Bomb");
}

/** drop_dynex_bomb() */
async function dropDynexBomb(p: Player) {
  const usr = p.mob;
  if (!usr) return;
  const exPower = await prompts.num(usr, "DynEx", "Explosive Power:");
  const epicenter = usr.loc;
  if (exPower && epicenter) {
    dynExplosion(epicenter, exPower, 0);
    const where = epicenter.getTurf()?.area.name ?? "nullspace";
    messageAdminsHtml(`${adminLookupFlw(usr)} creating an admin explosion at ${e(where)}.`);
    log(LogCategory.Admin, `${usrName(p)} created an admin explosion at ${where}.`);
    tally("Drop Dynamic Bomb");
  }
}

/** get_dynex_range() */
async function getDynexRange(p: Player) {
  if (!p.mob) return;
  const exPower = await prompts.num(p.mob, "DynEx", "Explosive Power:");
  if (exPower === null) return;
  const range = Math.floor((2 * exPower) ** DYN_EX_SCALE);
  p.toChat(`Estimated Explosive Range: (Devastation: ${Math.floor(range * 0.25)}, Heavy: ${Math.floor(range * 0.5)}, Light: ${Math.floor(range)})`);
}

/** get_dynex_power() */
async function getDynexPower(p: Player) {
  if (!p.mob) return;
  const exRange = await prompts.num(p.mob, "DynEx", "Light Explosion Range:");
  if (exRange === null) return;
  const power = (0.5 * exRange) ** (1 / DYN_EX_SCALE);
  p.toChat(`Estimated Explosive Power: ${power}`);
}

/** set_dynex_scale() */
async function setDynexScaleVerb(p: Player) {
  if (!p.mob) return;
  const exScale = await prompts.num(p.mob, "DynEx", "New DynEx Scale:");
  if (!exScale) return;
  setDynExScale(exScale);
  log(LogCategory.Admin, `${usrName(p)} has modified Dynamic Explosion Scale: ${exScale}`);
  messageAdmins(`${usrName(p)} has  modified Dynamic Explosion Scale: ${exScale}`);
}

/** give_spell() */
async function giveSpell(p: Player, T: Mob) {
  if (!p.mob) return;
  const spellList = new Map<string, string>();
  const typeLength = "/obj/effect/proc_holder/spell".length + 1;
  for (const A of spellPaths()) spellList.set(A.slice(typeLength), A);
  const S = await prompts.choose(p.mob, "ABRAKADABRA: Choose the spell to give to that guy", [...spellList.keys()]);
  if (!S) return;
  tally("Give Spell");
  log(LogCategory.Admin, `${usrName(p)} gave ${keyName(T)} the spell ${S}.`);
  messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} gave ${e(keyName(T))} the spell ${e(S)}.</span>`);
  const spell = createSpell(spellList.get(S)!);
  if (T.mind) mindAddSpell(T, spell);
  else {
    addSpell(T, spell);
    messageAdminsHtml("<span class='danger'>Spells given to mindless mobs will not be transferred in mindswap or cloning!</span>");
  }
}

/** remove_spell() */
async function removeSpellVerb(p: Player, T: Mob) {
  if (!T.mind || !p.mob) return;
  const spells = spellsOf(T).mind;
  const name = await prompts.choose(p.mob, "NO ABRAKADABRA: Choose the spell to remove", spells.map((s) => s.name));
  const S = spells.find((s) => s.name === name);
  if (!S) return;
  mindRemoveSpell(T, S.type);
  log(LogCategory.Admin, `${usrName(p)} removed the spell ${S.name} from ${keyName(T)}.`);
  messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} removed the spell ${e(S.name)} from ${e(keyName(T))}.</span>`);
  tally("Remove Spell");
}

/** give_disease() */
async function giveDisease(p: Player, T: Mob) {
  if (!(T instanceof Living)) return p.toChat("<span class='notice'>You can only give a disease to a mob of type /mob/living.</span>");
  if (!p.mob) return;
  // SSdisease.diseases: subtypesof(/datum/disease)
  const D = await prompts.choose(p.mob, "ACHOO: Choose the disease to give to that guy", subtypesOf("/datum/disease"));
  if (!D) return;
  forceContractDisease(T, makeDisease(D), false);
  tally("Give Disease");
  log(LogCategory.Admin, `${usrName(p)} gave ${keyName(T)} the disease ${D}.`);
  messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} gave ${e(keyName(T))} the disease ${e(D)}.</span>`);
}

/** object_say(): OSay */
async function objectSay(p: Player, O: Obj) {
  if (!p.mob) return;
  const message = await prompts.text(p.mob, "Make Sound", "What do you want the message to be?", 1024);
  if (!message) return;
  O.say(message);
  log(LogCategory.Admin, `${usrName(p)} made ${O.name} at ${areaCoord(O)} say "${message}"`);
  messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} made ${e(O.name)} at ${e(areaCoord(O))}. say "${e(message)}"</span>`);
  tally("Object Say");
}

/** populate_world(): test mobs in random outfits on random station turfs */
function populateWorld(amount: number) {
  if (amount <= 0) return;
  const stationAreas = [...world.areas.values()].filter((A) => theStationAreas().has(A.type));
  const outfits = subtypesOf("/datum/outfit");
  for (let i = 1; i <= amount; i++) {
    let j = 100;
    let area;
    do {
      area = stationAreas.length ? pick(stationAreas) : null;
      if (area) {
        const candidates = area.turfs;
        if (candidates.length) {
          let k = 100;
          let tile;
          do tile = pick(candidates);
          while ((!tile || !tile.isType("/turf/open/floor")) && --k > 0);
          if (tile) {
            const hooman = world.spawn<Human>("/mob/living/carbon/human", tile);
            equipOutfit(hooman, pick(outfits));
          }
        }
      }
    } while (!area && --j > 0);
  }
}

/** toggle_AI_interact() */
function toggleAiInteract(p: Player) {
  p.aiInteract = !p.aiInteract;
  if (p.mob && isAdminGhost(p.mob)) p.mob.hasUnlimitedSiliconPrivilege = p.aiInteract;
  else if (p.mob instanceof Observer && !p.aiInteract) p.mob.hasUnlimitedSiliconPrivilege = false;
  log(LogCategory.Admin, `${usrName(p)} has ${p.aiInteract ? "activated" : "deactivated"} Admin AI Interact`);
  messageAdmins(`${usrName(p)} has ${p.aiInteract ? "activated" : "deactivated"} their AI interaction`);
}

addVerb({ name: "hide_most_verbs", label: "Adminverbs - Hide Most", category: "Admin", rights: 0, run: (p) => {
  hiddenAdminVerbs.set(p, ADMIN_VERBS_HIDEABLE);
  p.toChat("<span class='interface'>Most of your adminverbs have been hidden.</span>");
  tally("Hide Most Adminverbs");
} });
addVerb({ name: "hide_verbs", label: "Adminverbs - Hide All", category: "Admin", rights: 0, run: (p) => {
  hiddenAdminVerbs.set(p, "all");
  p.toChat("<span class='interface'>Almost all of your adminverbs have been hidden.</span>");
  tally("Hide All Adminverbs");
} });
addVerb({ name: "show_verbs", label: "Adminverbs - Show", category: "Admin", rights: 0, run: (p) => {
  hiddenAdminVerbs.delete(p);
  p.toChat("<span class='interface'>All of your adminverbs are now visible.</span>");
  tally("Show Adminverbs");
} });
addVerb({ name: "invisimin", label: "Invisimin", category: "Admin", rights: R_ADMIN, run: (p) => {
  const M = p.mob;
  if (!M) return;
  if (M.invisibility === INVISIBILITY_OBSERVER) {
    M.invisibility = Number(resolvedVars(M.type).invisibility ?? 0);
    M.toChat("<span class='boldannounce'>Invisimin off. Invisibility reset.</span>");
  } else {
    M.invisibility = INVISIBILITY_OBSERVER;
    M.toChat("<span class='adminnotice'><b>Invisimin on. You are now as invisible as a ghost.</b></span>");
  }
} });
addVerb({ name: "stealth", label: "Stealth Mode", category: "Admin", rights: R_STEALTH, run: (p) => void stealth(p) });
addVerb({ name: "drop_bomb", label: "Drop Bomb", category: "Special Verbs", rights: R_FUN, run: (p) => void dropBomb(p) });
addVerb({ name: "drop_dynex_bomb", label: "Drop DynEx Bomb", category: "Special Verbs", rights: R_FUN, run: (p) => void dropDynexBomb(p) });
addVerb({ name: "get_dynex_range", label: "Get DynEx Range", category: "Debug", rights: R_FUN, run: (p) => void getDynexRange(p) });
addVerb({ name: "get_dynex_power", label: "Get DynEx Power", category: "Debug", rights: R_FUN, run: (p) => void getDynexPower(p) });
addVerb({ name: "set_dynex_scale", label: "Set DynEx Scale", category: "Debug", rights: R_FUN, run: (p) => void setDynexScaleVerb(p) });
addVerb({ name: "give_spell", label: "Give Spell", category: "Fun", rights: R_FUN, run: async (p, a) => {
  const T = await mobArg(p, a, "Give Spell");
  if (T) await giveSpell(p, T);
} });
addVerb({ name: "remove_spell", label: "Remove Spell", category: "Fun", rights: R_FUN, run: async (p, a) => {
  const T = await mobArg(p, a, "Remove Spell");
  if (T) await removeSpellVerb(p, T);
} });
addVerb({ name: "give_disease", label: "Give Disease", category: "Fun", rights: R_FUN, run: async (p, a) => {
  const T = await mobArg(p, a, "Give Disease");
  if (T) await giveDisease(p, T);
} });
addVerb({ name: "object_say", label: "OSay", category: "Special Verbs", rights: R_FUN, run: (p, a) => {
  const O = a.id !== undefined ? world.get(Number(a.id)) : null;
  if (O instanceof Obj) void objectSay(p, O);
} });
addVerb({ name: "togglebuildmodeself", label: "Toggle Build Mode Self", category: "Special Verbs", rights: R_BUILD, run: async (p) => {
  if (!p.checkRights(R_BUILD)) return;
  if (p.mob) {
    const { togglebuildmode } = await import("./buildmode");
    togglebuildmode(p.mob);
  }
  tally("Toggle Build Mode");
} });
addVerb({ name: "check_ai_laws", label: "Check AI Laws", category: "Admin", rights: R_ADMIN, run: (p) => outputAiLaws(p) });
addVerb({ name: "populate_world", label: "Populate World", category: "Debug", rights: R_DEBUG, run: async (p) => {
  if (!p.mob) return;
  const amount = await prompts.num(p.mob, "Populate World", "Amount of mobs to create", 50);
  if (amount !== null) populateWorld(amount);
} });
addVerb({ name: "toggle_AI_interact", label: "Toggle Admin AI Interact", category: "Admin", rights: R_ADMIN, run: (p) => toggleAiInteract(p) });
