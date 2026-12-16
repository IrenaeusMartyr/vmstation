// view_variables/mass_edit_variables.dm: Mass Edit Variables. One var set on every object of a type, or of it and its
// subtypes, with the value chosen as View Variables chooses it.
import { escapeHtml as e } from "../engine/atom";
import { resolvedVars } from "../engine/typetree";
import { create } from "../engine/registry";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { log, LogCategory, info } from "../log";
import { prompts } from "../game/input";
import { messageAdminsHtml } from "../game/announce";
import { keyName } from "../game/investigate";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { R_DEBUG, R_FUN, R_VAREDIT } from "./rights";
import { allOfType, dirHint, textOf, typeOf, varsOf, vvEditVar, vvGetClass, vvGetValue, vvSubtypePrompt, VV, VV_USERKEY_EDIT, VV_ICON_EDIT_LOCK, VV_LOCKED } from "./view_variables";

/** GLOB.VVpixelmovement */
const VV_PIXEL_MOVEMENT = new Set(["step_x", "step_y", "step_size", "bound_height", "bound_width", "bound_x", "bound_y"]);

/** vv_parse_text(): the [var] names in a string that are vars of O */
function vvParseText(O: object, text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\[([^\]]+)\]/g)) if (m[1] in O) out.push(m[1]);
  return out;
}

const replaceVars = (text: string, vars: string[], D: object) => vars.reduce((t, V) => t.split(`[${V}]`).join(String((D as Record<string, unknown>)[V])), text);

/** cmd_mass_modify_object_variables() */
export async function massModifyObjectVariables(p: Player, A: object, varName: string | null = null) {
  if (!p.checkRights(R_VAREDIT)) return;
  // 0 means strict type detection while 1 means this type and all subtypes
  let method = false;
  if (A && (A as { type?: unknown }).type) method = !!(await vvSubtypePrompt(p, typeOf(A)));
  await massmodifyVariables(p, A, varName, method);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Mass Edit Variables");
}

/** massmodify_variables() */
async function massmodifyVariables(p: Player, O: object, varName: string | null, method: boolean) {
  if (!p.checkRights(R_VAREDIT) || !O || !p.mob) return;
  const usr = p.mob;
  let variable: string | null;
  if (!varName) variable = await prompts.choose(usr, "Var: Which var?", varsOf(O).sort());
  else variable = varName;
  if (!variable || !(variable in O)) return;
  const varValue = (O as Record<string, unknown>)[variable];
  if (VV_USERKEY_EDIT.has(variable)) return p.toChat("It's forbidden to mass-modify userkeys. It'll crash everyone's client you dummy.");
  if (VV_LOCKED.has(variable) && !p.checkRights(R_DEBUG)) return;
  if (VV_ICON_EDIT_LOCK.has(variable) && !p.checkRights(R_FUN | R_DEBUG)) return;
  if (VV_PIXEL_MOVEMENT.has(variable)) {
    if (!p.checkRights(R_DEBUG)) return;
    const prompt = await prompts.alert(usr, "Editing this var may irreparably break tile gliding for the rest of the round. THIS CAN'T BE UNDONE", "DANGER", ["ABORT ", "Continue", " ABORT"]);
    if (prompt !== "Continue") return;
  }
  const def = vvGetClass(variable, varValue);
  p.toChat(`Variable appears to be <b>${def.toUpperCase()}</b>.`);
  p.toChat(`Variable contains: ${e(String(varValue))}`);
  if (def === VV.Num) dirHint(p, varValue);
  const value = await vvGetValue(p, { defaultClass: def, currentValue: varValue, varName: variable });
  let newValue = value.value;
  let cls = value.class;
  // `!new_value == null` is never true, so only a missing class stops it, as written
  if (!cls) return;
  if (cls === VV.Message) cls = VV.Text;
  if (value.type) cls = VV.NewType;
  const originalName = textOf(O);
  let rejected = 0;
  let accepted = 0;
  const apply = (D: object, v: unknown) => {
    if (vvEditVar(D, variable!, v) !== false) accepted++;
    else rejected++;
  };
  const findItems = () => {
    p.toChat("Finding items...");
    const items = allOfType(typeOf(O), method);
    p.toChat(`Changing ${items.length} items...`);
    return items;
  };
  switch (cls) {
    case VV.RestoreDefault:
      for (const D of findItems()) apply(D, resolvedVars(D.type)[variable] ?? null);
      break;
    case VV.Text: {
      const varsvars = vvParseText(O, String(newValue));
      const preProcessing = String(newValue);
      let unique = false;
      if (varsvars.length) {
        unique = (await prompts.alert(usr, "Process vars unique to each instance, or same for all?", "Variable Association", ["Unique", "Same"])) === "Unique";
        if (!unique) newValue = replaceVars(preProcessing, varsvars, O);
      }
      for (const D of findItems()) {
        if (unique) newValue = replaceVars(preProcessing, varsvars, D);
        apply(D, newValue);
      }
      break;
    }
    case VV.NewType: {
      const manyAnswer = await prompts.alert(usr, `Create only one ${value.type} and assign each or a new one for each thing`, "How Many", ["One", "Many", "Cancel"]);
      if (manyAnswer === "Cancel" || manyAnswer === null) return;
      const many = manyAnswer === "Many";
      const type = value.type!;
      for (const D of findItems()) {
        if (many && !newValue) newValue = type.startsWith("/datum") ? create(type) : world.spawn(type, null);
        apply(D, newValue);
        newValue = null;
      }
      break;
    }
    default:
      for (const D of findItems()) apply(D, newValue);
  }
  const count = rejected + accepted;
  if (!count) return p.toChat("No objects found");
  if (!accepted) return p.toChat("Every object rejected your edit");
  if (rejected) p.toChat(`${rejected} out of ${count} objects rejected your edit`);
  const now = String((O as Record<string, unknown>)[variable]);
  info(`### MassVarEdit by ${p.userkey}: ${typeOf(O)} (A/R ${accepted}/${rejected}) ${variable}=${e(now)}`);
  log(LogCategory.Admin, `${keyName(usr)} mass modified ${originalName}'s ${variable} to ${now} (${accepted} objects modified)`);
  messageAdminsHtml(`${e(keyName(usr))} mass modified ${e(originalName)}'s ${e(variable)} to ${e(now)} (${accepted} objects modified)`);
}
