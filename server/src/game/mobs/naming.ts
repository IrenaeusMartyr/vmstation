// Renaming a mob everywhere its name is written down, ported from fully_replace_character_name() and
// replace_identification_name() in modules/mob/mob.dm.
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { IdCard } from "../items/items";
import type { Pda } from "../items/pda";
import { isPda } from "../pda_messenger";
import { getAccount } from "../economy";
import { minds } from "../mind";
import { log, LogCategory } from "../../log";
import { world } from "../../engine/world";
import type { Player } from "../../net/player";
import { Living } from "./living";
import { Human, randomName } from "./human";
import { dataCore, findRecord } from "../datacore";
import { namesFile } from "../strings";
import { pick } from "../util";

/** fully_replace_character_name(): the new name on the mob, its mind, its ID and PDA, and any objective about it */
export function fullyReplaceCharacterName(M: Mob, oldname: string | null, newname: string): boolean {
  log(LogCategory.Game, `${M.realName} name changed from ${oldname} to ${newname}`);
  if (!newname) return false;
  M.realName = newname;
  M.name = newname;
  if (M.mind) M.mind.name = newname;
  if (oldname) {
    // update the datacore records! This is goig to be a bit costly.
    replaceRecordsName(M, oldname, newname);
    replaceIdentificationName(M, oldname, newname);
    for (const T of minds) {
      for (const obj of T.getAllObjectives()) {
        // Only update if this mob is a target
        if (obj.target?.current?.realName === M.name) obj.updateExplanationText();
      }
    }
  }
  // The overrides that follow ..(): the cyborg's
  (M as Mob & { onFullyReplaceCharacterName?(oldname: string | null, newname: string): void }).onFullyReplaceCharacterName?.(oldname, newname);
  return true;
}

/** replace_records_name(): only humans have records right now */
function replaceRecordsName(M: Mob, oldname: string, newname: string): void {
  if (!(M instanceof Human)) return;
  for (const L of [dataCore.general, dataCore.medical, dataCore.security, dataCore.locked]) {
    const R = findRecord("name", oldname, L);
    if (R) R.fields.name = newname;
  }
}

/** replace_identification_name(): the first ID and the first PDA carried that bear the old name */
function replaceIdentificationName(M: Mob, oldname: string, newname: string): void {
  // The AI's override renames only its built-in PDA
  if (M.isType("/mob/living/silicon/ai")) {
    const pda = (M as Mob & { aiPDA: Pda | null }).aiPDA;
    if (pda) {
      pda.owner = newname;
      pda.name = `${newname} (${pda.ownjob})`;
    }
    return;
  }
  let searchId = true;
  let searchPda = true;
  const searching: Atom[] = [M];
  for (let i = 0; i < searching.length && (searchId || searchPda); i++) {
    const A = searching[i];
    searching.push(...A.contents);
    if (searchId && A instanceof IdCard) {
      if (A.registeredName !== oldname) continue;
      A.registeredName = newname;
      A.updateLabel();
      const account = getAccount(A.account);
      if (account?.holder === oldname) account.holder = newname;
      searchId = false;
    } else if (searchPda && isPda(A)) {
      if (A.owner !== oldname) continue;
      A.owner = newname;
      A.updateLabel();
      searchPda = false;
    }
  }
}

/** The roles a player picks a name for in their preferences (GLOB.preferences_custom_names) */
export enum CustomNameId {
  Human = "human",
  Clown = "clown",
  Mime = "mime",
  Cyborg = "cyborg",
  AI = "ai",
  Religion = "religion",
  Deity = "deity",
}

/** Each custom name's label, question, whether it may have digits, its group, and whether it may be left empty */
export const CUSTOM_NAMES: Readonly<Record<CustomNameId, { prefName: string; qdesc: string; allowNumbers: boolean; group: string; allowNull: boolean }>> = {
  [CustomNameId.Human]: { prefName: "Backup Human", qdesc: "backup human name, used in the event you are assigned a command role as another species", allowNumbers: false, group: "backup_human", allowNull: false },
  [CustomNameId.Clown]: { prefName: "Clown", qdesc: "clown name", allowNumbers: false, group: "fun", allowNull: false },
  [CustomNameId.Mime]: { prefName: "Mime", qdesc: "mime name", allowNumbers: false, group: "fun", allowNull: false },
  [CustomNameId.Cyborg]: { prefName: "Cyborg", qdesc: "cyborg name (Leave empty to use default naming scheme)", allowNumbers: true, group: "silicons", allowNull: true },
  [CustomNameId.AI]: { prefName: "AI", qdesc: "ai name", allowNumbers: true, group: "silicons", allowNull: false },
  [CustomNameId.Religion]: { prefName: "Chaplain religion", qdesc: "religion", allowNumbers: true, group: "chaplain", allowNull: false },
  [CustomNameId.Deity]: { prefName: "Chaplain deity", qdesc: "deity", allowNumbers: true, group: "chaplain", allowNull: false },
};

/** DEFAULT_CYBORG_NAME: a cyborg with this name uses the standard naming scheme */
export const DEFAULT_CYBORG_NAME = "Default Cyborg Name";
/** DEFAULT_RELIGION and DEFAULT_DEITY */
export const DEFAULT_RELIGION = "Christianity";
export const DEFAULT_DEITY = "Space Jesus";

/** preferences/get_default_name() */
export function getDefaultName(id: CustomNameId, gender = "male"): string {
  switch (id) {
    case CustomNameId.AI:
      return pick(namesFile("ai"));
    case CustomNameId.Cyborg:
      return DEFAULT_CYBORG_NAME;
    case CustomNameId.Clown:
      return pick(namesFile("clown"));
    case CustomNameId.Mime:
      return pick(namesFile("mime"));
    case CustomNameId.Religion:
      return DEFAULT_RELIGION;
    case CustomNameId.Deity:
      return DEFAULT_DEITY;
    default:
      return randomName(gender);
  }
}

/** mob/apply_pref_name(): the player's chosen name for the role, or a random one, never someone else's */
export function applyPrefName(M: Mob, role: CustomNameId, p: Player | null = M.client): boolean {
  const oldname = M.realName;
  const banned = !!p?.roleBans.get("Appearance");
  let newname: string | null = null;
  let loop = 1;
  let safety = 0;
  while (loop && safety < 5) {
    const custom = p?.prefs.customNames?.[role];
    if (custom && !safety && !banned) newname = custom;
    else {
      switch (role) {
        case CustomNameId.Human:
          newname = randomName((M as Mob & { gender?: string }).gender ?? "male");
          break;
        case CustomNameId.Clown:
          newname = pick(namesFile("clown"));
          break;
        case CustomNameId.Mime:
          newname = pick(namesFile("mime"));
          break;
        case CustomNameId.AI:
          newname = pick(namesFile("ai"));
          break;
        default:
          return false;
      }
    }
    for (const other of world.players) {
      const L = other.mob;
      if (!L || L === M || !(L instanceof Living)) continue;
      if (!newname || L.realName === newname) {
        // The name is already taken, so roll again
        newname = null;
        loop++;
        break;
      }
    }
    loop--;
    safety++;
  }
  if (newname) {
    fullyReplaceCharacterName(M, oldname, newname);
    return true;
  }
  return false;
}

/** MAX_NAME_LEN */
export const MAX_NAME_LEN = 42;
/** Names reject_bad_name() refuses, as too metagamey */
const BAD_NAMES = ["space", "floor", "wall", "r-wall", "monkey", "unknown", "inactive ai"];

/**
 * reject_bad_name(): letters (the first of each word capitalised), spaces, common punctuation, and digits and a few
 * symbols when allowed. Any other character rejects the whole name; so does one with fewer than two letters or digits
 */
export function rejectBadName(tIn: string | null, allowNumbers = false, maxLength = MAX_NAME_LEN): string | null {
  if (!tIn || tIn.length > maxLength) return null;
  let alphanumeric = 0;
  let lastCharGroup = 0;
  let out = "";
  for (const ch of tIn) {
    const c = ch.charCodeAt(0);
    if (c >= 65 && c <= 90) {
      out += ch;
      alphanumeric++;
      lastCharGroup = 4;
    } else if (c >= 97 && c <= 122) {
      // Force an uppercase first character
      out += lastCharGroup < 2 ? ch.toUpperCase() : ch;
      alphanumeric++;
      lastCharGroup = 4;
    } else if (c >= 48 && c <= 57) {
      if (!lastCharGroup || !allowNumbers) continue;
      out += ch;
      alphanumeric++;
      lastCharGroup = 3;
    } else if (ch === "'" || ch === "-" || ch === ".") {
      if (!lastCharGroup) continue;
      out += ch;
      lastCharGroup = 2;
    } else if ("~|@:#$%&*+".includes(ch)) {
      // Other symbols, mainly for AI names
      if (!lastCharGroup || !allowNumbers) continue;
      out += ch;
      lastCharGroup = 2;
    } else if (ch === " ") {
      // No double spaces, nor spaces at the start
      if (lastCharGroup <= 1) continue;
      out += ch;
      lastCharGroup = 1;
    } else return null;
  }
  // Tiny names like "A", and names like "' ' ' '"
  if (alphanumeric < 2) return null;
  if (lastCharGroup === 1) out = out.slice(0, -1);
  if (BAD_NAMES.includes(out.toLowerCase())) return null;
  return out;
}
