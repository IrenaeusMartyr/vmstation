// What a mob's dropdown in View Variables does itself: mob.dm's offer_control(), carbon.dm's and human.dm's
// vv_do_topic(), and copying an outfit with its edits (modules/clothing/outfits/vv_outfit.dm)
import { escapeHtml as e } from "../engine/atom";
import type { Item } from "../engine/item";
import type { Mob } from "../engine/mob";
import { resolvedVars, subtypesOf } from "../engine/typetree";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { adminLookupFlw } from "../game/admin_links";
import { messageAdminsHtml } from "../game/announce";
import { SpecialRole } from "../game/antag/roles";
import { newArt } from "../game/combat/martial";
import { pollGhostCandidates } from "../game/ghost_poll";
import { HALLUCINATIONS, hallucinate } from "../game/hallucination";
import { prompts } from "../game/input";
import { keyName } from "../game/investigate";
import { IdCard } from "../game/items/items";
import { registerPostEquip, registerPreEquip } from "../game/jobs";
import { BRAIN_TRAUMA, cureAllTraumas, gainTrauma, TraumaResilience } from "../game/medical/traumas";
import { BODYPART_ROBOTIC, BODY_ZONE_CHEST, BODY_ZONE_HEAD, BODY_ZONE_L_ARM, BODY_ZONE_L_LEG, BODY_ZONE_R_ARM, BODY_ZONE_R_LEG, getBodypart, regenerateLimb } from "../game/mobs/bodyparts";
import { type Carbon, Human, type SlotName } from "../game/mobs/human";
import { allSpecies } from "../game/mobs/species";
import { addQuirk, hasQuirk, QUIRKS, removeQuirk } from "../game/quirks";
import { MAX_NAME_LEN } from "../game/mobs/naming";
import { pick, strippedInput } from "../game/util";
import { adminTicketLog } from "./ahelp";
import { addCustomOutfit } from "./outfit_manager";
import { editedVarsOf, vvEditVar } from "./view_variables";

const usr = (p: Player) => (p.mob ? keyName(p.mob) : p.userkey);
/** log_admin() and message_admins() of the same thing */
function report(p: Player, did: string, html = e(did)) {
  log(LogCategory.Admin, `${usr(p)} ${did}`);
  messageAdminsHtml(`<span class='notice'>${e(usr(p))} ${html}</span>`);
}
/** Whoever it was for may be gone by the time a question is answered */
function stillExists(p: Player, M: Mob): boolean {
  if (!M.destroyed) return true;
  p.toChat("Mob doesn't exist anymore");
  return false;
}

/** offer_control(): the ghosts are asked, and one of those who'd like to takes the mob over */
export async function offerControl(p: Player, M: Mob): Promise<boolean> {
  M.toChat("Control of your mob has been offered to dead players.");
  log(LogCategory.Admin, `${usr(p)} has offered control of (${keyName(M)}) to ghosts.`);
  messageAdminsHtml(`${e(usr(p))} has offered control of (${adminLookupFlw(M)}) to ghosts`);
  let question = `Do you want to play as ${M.realName || M.name}?`;
  if (M.mind?.assignedRole) question += ` Job:${M.mind.assignedRole}.`;
  const status = M.mind?.specialRole || M.mind?.antagDatums[0]?.name;
  if (status) question += ` Status:${status}.`;
  const candidates = await pollGhostCandidates(question, SpecialRole.PAI, { pollTime: 10000 });
  // pollCandidatesForMob(): nobody gets a mob that's gone
  const C = !M.destroyed && candidates.length ? pick(candidates) : null;
  if (!C) {
    M.toChat("There were no ghosts willing to take control.");
    messageAdminsHtml(`No ghosts were willing to take control of ${adminLookupFlw(M)})`);
    return false;
  }
  M.toChat("Your mob has been taken over by a ghost!");
  messageAdminsHtml(`${e(C.mob ? keyName(C.mob) : C.userkey)} has taken control of (${adminLookupFlw(M)})`);
  M.ghostize(false);
  C.setMob(M);
  return true;
}

/** VV_HK_MODIFY_BODYPART */
export async function modifyBodypart(p: Player, C: Carbon) {
  const action = await prompts.choose(p, "Modify Body Part: What would you like to do?", ["add", "remove", "augment"]);
  if (!action) return;
  const has = C.bodyparts.map((B) => B.bodyZone);
  const zones = action === "add" ? [BODY_ZONE_HEAD, BODY_ZONE_L_ARM, BODY_ZONE_R_ARM, BODY_ZONE_L_LEG, BODY_ZONE_R_LEG].filter((z) => !has.includes(z)) : has.filter((z) => action !== "remove" || z !== BODY_ZONE_CHEST);
  const zone = await prompts.choose(p, `${action[0].toUpperCase()}${action.slice(1)} Body Part: Please choose which body part to ${action}`, zones);
  if (zone && stillExists(p, C)) {
    const BP = getBodypart(C, zone);
    if (action === "add") {
      if (BP) p.toChat(`${e(C.name)} already has such bodypart.`);
      else if (!regenerateLimb(C, zone)) p.toChat(`${e(C.name)} cannot have such bodypart.`);
    } else if (action === "augment" && !(C instanceof Human)) p.toChat("Only humans can be augmented.");
    else if (!BP) p.toChat(`${e(C.name)} doesn't have such bodypart.`);
    else if (action === "remove") BP.dropLimb();
    else BP.changeBodypartStatus(BODYPART_ROBOTIC, true, true);
  }
  adminTicketLog(C, `${e(usr(p))} has modified the bodyparts of ${e(C.name)}`);
}

/** VV_HK_MARTIAL_ART */
export async function giveMartialArt(p: Player, C: Carbon) {
  const arts = new Map(subtypesOf("/datum/martial_art").map((t) => [String(resolvedVars(t).name), t.slice("/datum/martial_art/".length)]));
  const result = await prompts.choose(p, "JUDO CHOP: Choose the martial art to teach", [...arts.keys()]);
  if (!stillExists(p, C) || !result) return;
  const art = newArt(arts.get(result)!);
  if (!art || !(C instanceof Human)) return;
  art.teach(C);
  report(p, `has taught ${art.name} to ${keyName(C)}.`);
}

/** VV_HK_GIVE_TRAUMA */
export async function giveTrauma(p: Player, C: Carbon) {
  const result = await prompts.choose(p, "Traumatize: Choose the brain trauma to apply", subtypesOf(BRAIN_TRAUMA));
  if (!stillExists(p, C) || !result) return;
  const trauma = gainTrauma(C, result);
  if (trauma) report(p, `has traumatized ${keyName(C)} with ${trauma.name}`);
}

/** VV_HK_CURE_TRAUMA */
export function cureTraumas(p: Player, C: Carbon) {
  cureAllTraumas(C, TraumaResilience.Absolute);
  report(p, `has cured all traumas from ${keyName(C)}.`);
}

/** VV_HK_HALLUCINATION */
export async function forceHallucination(p: Player, C: Carbon) {
  const result = await prompts.choose(p, "Send Hallucination: Choose the hallucination to apply", Object.keys(HALLUCINATIONS));
  if (stillExists(p, C) && result) hallucinate(C, result, true);
}

/** VV_HK_MOD_QUIRKS */
export async function modifyQuirks(p: Player, H: Human) {
  const options = new Map<string, string | null>([["Clear", null]]);
  for (const name of QUIRKS.keys()) options.set(`${name} (${hasQuirk(H, name) ? "Remove" : "Add"})`, name);
  const result = await prompts.choose(p, "Quirk Mod: Choose quirk to add/remove", [...options.keys()]);
  if (!result || !stillExists(p, H)) return;
  const quirk = options.get(result);
  if (!quirk) for (const name of [...H.quirks]) removeQuirk(H, name);
  else if (hasQuirk(H, quirk)) removeQuirk(H, quirk);
  else addQuirk(H, quirk, true);
}

/** VV_HK_SET_SPECIES */
export async function chooseSpecies(p: Player, H: Human) {
  const result = await prompts.choose(p, "Species: Please choose a new species", allSpecies().map((S) => S.id));
  if (!result || !stillExists(p, H)) return;
  adminTicketLog(H, `${e(usr(p))} has modified the bodyparts of ${e(H.name)} to ${e(result)}`);
  H.setSpecies(result);
}

// ---- /datum/outfit/varedit: an outfit that keeps the edits made to its items ----

const VAREDIT = "/datum/outfit/varedit";
/** The slots copied, and the outfit var each one goes in */
const COPIED_SLOTS: [SlotName, string][] = [
  ["w_uniform", "uniform"], ["back", "back"], ["wear_suit", "suit"], ["belt", "belt"], ["gloves", "gloves"], ["shoes", "shoes"], ["head", "head"],
  ["wear_mask", "mask"], ["neck", "neck"], ["ears", "ears"], ["glasses", "glasses"], ["wear_id", "id"], ["s_store", "suitStore"], ["l_store", "lPocket"], ["r_store", "rPocket"],
];
const HANDS = [["LHAND", "lHand"], ["RHAND", "rHand"]] as const;
type Edits = Record<string, string | number>;

/** collect_vv(): an item's edited vars, only text and numbers "to make it less weirdness prone" */
function collectVv(I: Item): Edits | null {
  const edits: Edits = {};
  for (const name of editedVarsOf(I)) {
    const value = (I as unknown as Record<string, unknown>)[name];
    if (typeof value === "string" || typeof value === "number") edits[name] = value;
  }
  return Object.keys(edits).length ? edits : null;
}

/** copy_outfit() */
export async function copyOutfit(p: Player, H: Human) {
  const vars: Record<string, unknown> = {};
  const edits: Record<string, Edits> = {};
  const copy = (I: Item | null | undefined, key: string, where: string) => {
    if (!I) return;
    vars[key] = I.type;
    const changed = collectVv(I);
    if (changed) edits[where] = changed;
  };
  for (const [slot, key] of COPIED_SLOTS) copy(H.slots[slot], key, slot);
  // Not in the mood to let outfits transfer amputees
  if (H.held.length >= 2) HANDS.forEach(([where, key], i) => copy(H.held[i], key, where));
  const worn = H.slots.wear_id as (Item & { getId?(): IdCard | null }) | null | undefined;
  vars.storedAccess = worn ? [...new Set(worn.getAccess())] : [];
  vars.updateIdName = worn?.getId?.()?.registeredName === H.realName;
  vars.vvValues = edits;
  const pack = H.slots.back;
  if (pack?.isType("/obj/item/storage")) {
    const counts: Record<string, number> = {};
    for (const I of pack.contents) counts[I.type] = (counts[I.type] ?? 0) + 1;
    vars.backpackContents = counts;
  }
  vars.implants = [...new Set(H.implants.map((I) => I.type))];
  const name = strippedInput((await prompts.text(p, "", "Enter the outfit name", MAX_NAME_LEN)) ?? "") ?? "";
  addCustomOutfit(VAREDIT, name, vars);
  p.toChat("Outfit registered, use select equipment to equip it.");
}

// Applying the edits to the wrong objects isn't recommended, so nothing's kept
registerPreEquip(VAREDIT, (H) => H.deleteEquipment());
registerPostEquip(VAREDIT, (H, _visualsOnly, _outfit, v) => {
  for (const [where, edits] of Object.entries((v.vvValues as Record<string, Edits> | null) ?? {})) {
    const hand = HANDS.findIndex(([name]) => name === where);
    const I = hand >= 0 ? H.held[hand] : H.slots[where as SlotName];
    if (I) for (const [name, value] of Object.entries(edits)) vvEditVar(I, name, value);
  }
  const card = (H.slots.wear_id as (Item & { getId?(): IdCard | null }) | null | undefined)?.getId?.();
  if (!card) return;
  const stored = Array.isArray(v.storedAccess) ? v.storedAccess.map(Number).filter(Number.isFinite) : [];
  card.access = [...new Set([...card.access, ...stored])];
  if (v.updateIdName) {
    card.registeredName = H.realName;
    card.updateLabel();
  }
});
