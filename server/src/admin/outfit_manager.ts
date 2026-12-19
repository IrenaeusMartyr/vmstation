// admin/outfits.dm: the Outfit Manager. Admins make outfits from a form, save them to a json file, load them back
// and delete them; the robust quick dress shop offers them under "Custom". datum/outfit's get_json_data() and
// load_from() are the file format.
import { escapeHtml as e } from "../engine/atom";
import { isSubtype, resolvedVars, subtypesOf, typeExists } from "../engine/typetree";
import type { Player } from "../net/player";
import { prompts, ftp } from "../game/input";
import { registerUI } from "../game/ui";
import { addVerb } from "../game/verbs";
import { messageAdminsHtml } from "../game/announce";
import { keyName } from "../game/investigate";
import { outfitPath, type OutfitVars } from "../game/jobs";
import { R_DEBUG } from "./rights";

/** A custom outfit: its type and the vars it was made or loaded with */
export interface CustomOutfit {
  id: number;
  type: string;
  name: string;
  vars: OutfitVars;
}

/** GLOB.custom_outfits: admin created outfits */
export const customOutfits: CustomOutfit[] = [];
let nextOutfitId = 1;
export function addCustomOutfit(type: string, name: string, vars: OutfitVars): CustomOutfit {
  const O: CustomOutfit = { id: nextOutfitId++, type, name, vars };
  customOutfits.push(O);
  return O;
}

/** What outfit/varedit adds to the json */
const VAREDIT_KEYS = [["stored_access", "storedAccess"], ["update_id_name", "updateIdName"], ["vv_values", "vvValues"]] as const;

/** The json keys of get_json_data(), and the outfit var each one is */
const JSON_KEYS: [json: string, key: string, kind: "path" | "raw" | "list"][] = [
  ["uniform", "uniform", "path"], ["suit", "suit", "path"], ["toggle_helmet", "toggleHelmet", "raw"], ["back", "back", "path"],
  ["belt", "belt", "path"], ["gloves", "gloves", "path"], ["shoes", "shoes", "path"], ["head", "head", "path"],
  ["mask", "mask", "path"], ["neck", "neck", "path"], ["ears", "ears", "path"], ["glasses", "glasses", "path"],
  ["id", "id", "path"], ["l_pocket", "lPocket", "path"], ["r_pocket", "rPocket", "path"], ["suit_store", "suitStore", "path"],
  ["r_hand", "rHand", "path"], ["l_hand", "lHand", "path"], ["internals_slot", "internalsSlot", "raw"],
  ["backpack_contents", "backpackContents", "list"], ["box", "box", "path"], ["implants", "implants", "list"], ["accessory", "accessory", "path"],
];

/** text2path(): a type that exists, or null */
const text2path = (v: unknown): string | null => (typeof v === "string" && typeExists(v) ? v : null);

/** get_json_data() */
function jsonData(O: CustomOutfit): Record<string, unknown> {
  const out: Record<string, unknown> = { outfit_type: O.type, name: O.name };
  for (const [json, key, kind] of JSON_KEYS) {
    const v = O.vars[key];
    if (kind === "path") out[json] = outfitPath(v);
    else if (kind === "list" && v && typeof v === "object") {
      // backpack_contents is path = count; implants a list of paths
      if (Array.isArray(v)) out[json] = v.map(outfitPath);
      else out[json] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, n]) => [outfitPath(k) ?? k, n]));
    } else out[json] = v ?? null;
  }
  if (isSubtype(O.type, "/datum/outfit/varedit")) for (const [json, key] of VAREDIT_KEYS) out[json] = O.vars[key];
  return out;
}

/** load_from(): the outfit's vars out of a json file. This could probably use more strict validation */
function loadFrom(json: Record<string, unknown>, type: string): OutfitVars {
  const vars: OutfitVars = { name: json.name };
  for (const [jsonKey, key, kind] of JSON_KEYS) {
    const v = json[jsonKey];
    if (kind === "path") vars[key] = text2path(v);
    else if (kind === "raw") vars[key] = v;
    else if (jsonKey === "backpack_contents") {
      const backpack: Record<string, unknown> = {};
      for (const [item, n] of Object.entries((v as Record<string, unknown>) ?? {})) {
        const itype = text2path(item);
        if (itype) backpack[itype] = n;
      }
      vars[key] = backpack;
    } else {
      vars[key] = Array.isArray(v) ? v.map(text2path).filter(Boolean) : [];
    }
  }
  if (isSubtype(type, "/datum/outfit/varedit")) for (const [jsonKey, key] of VAREDIT_KEYS) vars[key] = json[jsonKey];
  return vars;
}

/** outfit_manager() */
export function outfitManager(p: Player) {
  const link = (label: string, args: Record<string, unknown>) => `<a href='#' data-act='topic' data-p='${e(JSON.stringify(args))}'>${label}</a>`;
  const dat = ["<ul>"];
  for (const O of customOutfits) {
    // outfit/varedit: one made from a mob's worn things in the VV menu
    const vv = Object.keys(O.vars.vvValues ?? {}).length;
    dat.push(`<li>${e(O.name)}${vv ? "(VV)" : ""}</li> ${link("Save", { save_outfit: 1, chosen_outfit: O.id })} ${link("Delete", { delete_outfit: 1, chosen_outfit: O.id })}`);
  }
  dat.push("</ul>");
  dat.push(`${link("Create", { create_outfit_menu: 1 })}<br>`);
  dat.push(link("Load from file", { load_outfit: 1 }));
  p.openWindow({ id: "outfitmanager:main", kind: "browse", title: "outfitmanager", width: 400, height: 400, data: { html: dat.join("") } });
}

/** save_outfit(): the file offered for download */
function saveOutfit(p: Player, O: CustomOutfit) {
  ftp(p, JSON.stringify(jsonData(O)), `${O.name}.json`);
  outfitManager(p);
}

function deleteOutfit(p: Player, O: CustomOutfit) {
  customOutfits.splice(customOutfits.indexOf(O), 1);
  p.toChat("<span class='notice'>Outfit deleted.</span>");
  outfitManager(p);
}

/** load_outfit() */
async function loadOutfit(p: Player) {
  const filedata = (await prompts.file(p, "File", "Pick outfit json file:"))?.text;
  if (!filedata) return;
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(filedata);
  } catch {
    json = null;
  }
  if (!json || typeof json !== "object") {
    p.toChat("<span class='warning'>JSON decode error.</span>");
    return;
  }
  const otype = text2path(json.outfit_type);
  if (!otype || !isSubtype(otype, "/datum/outfit")) {
    p.toChat("<span class='warning'>Malformed/Outdated file.</span>");
    return;
  }
  const vars = loadFrom(json, otype);
  addCustomOutfit(otype, String(vars.name ?? resolvedVars(otype).name ?? "Naked"), vars);
  outfitManager(p);
}

/** create_outfit(): the form, a select of every type for the worn slots and a text box for the rest */
function createOutfit(p: Player) {
  const select = (name: string, base: string) => {
    let s = `<select name="${name}"><option value="">None</option>`;
    for (const path of [base, ...subtypesOf(base)]) s += `<option value="${path}">${path}</option>`;
    return `${s}</select>`;
  };
  const text = (name: string) => `<input type="text" name="${name}" value="">`;
  const row = (label: string, field: string) => `<tr><th>${label}:</th><td>${field}</td></tr>`;
  const dat = `<form name="outfit" data-act="topic">
	<input type="hidden" name="create_outfit_finalize" value="1">
	<table>
		${row("Name", `<input type="text" name="outfit_name" value="Custom Outfit">`)}
		${row("Uniform", select("outfit_uniform", "/obj/item/clothing/under"))}
		${row("Suit", select("outfit_suit", "/obj/item/clothing/suit"))}
		${row("Back", text("outfit_back"))}
		${row("Belt", text("outfit_belt"))}
		${row("Gloves", select("outfit_gloves", "/obj/item/clothing/gloves"))}
		${row("Shoes", select("outfit_shoes", "/obj/item/clothing/shoes"))}
		${row("Head", select("outfit_head", "/obj/item/clothing/head"))}
		${row("Mask", select("outfit_mask", "/obj/item/clothing/mask"))}
		${row("Ears", text("outfit_ears"))}
		${row("Glasses", select("outfit_glasses", "/obj/item/clothing/glasses"))}
		${row("ID", select("outfit_id", "/obj/item/card/id"))}
		${row("Left Pocket", text("outfit_l_pocket"))}
		${row("Right Pocket", text("outfit_r_pocket"))}
		${row("Suit Store", text("outfit_s_store"))}
		${row("Right Hand", text("outfit_r_hand"))}
		${row("Left Hand", text("outfit_l_hand"))}
	</table>
	<br>
	<input type="submit" value="Save">
	</form>`;
  p.openWindow({ id: "outfitmanager:dressup", kind: "browse", title: "Create Outfit", width: 550, height: 600, data: { html: dat } });
}

/** create_outfit_finalize() */
function createOutfitFinalize(p: Player, href: Record<string, unknown>) {
  const vars: OutfitVars = {
    uniform: text2path(href.outfit_uniform), shoes: text2path(href.outfit_shoes), gloves: text2path(href.outfit_gloves),
    suit: text2path(href.outfit_suit), head: text2path(href.outfit_head), back: text2path(href.outfit_back),
    mask: text2path(href.outfit_mask), glasses: text2path(href.outfit_glasses), rHand: text2path(href.outfit_r_hand),
    lHand: text2path(href.outfit_l_hand), suitStore: text2path(href.outfit_s_store), lPocket: text2path(href.outfit_l_pocket),
    rPocket: text2path(href.outfit_r_pocket), id: text2path(href.outfit_id), belt: text2path(href.outfit_belt), ears: text2path(href.outfit_ears),
  };
  const O = addCustomOutfit("/datum/outfit", String(href.outfit_name ?? ""), vars);
  messageAdminsHtml(`${e(p.mob ? keyName(p.mob) : p.userkey)} created "${e(O.name)}" outfit!`);
}

registerUI("outfitmanager", (p, action, params) => {
  if (action !== "topic" || !p.checkRights(R_DEBUG)) return;
  const O = customOutfits.find((x) => x.id === Number(params.chosen_outfit));
  if (params.save_outfit && O) saveOutfit(p, O);
  else if (params.delete_outfit && O) deleteOutfit(p, O);
  else if (params.create_outfit_menu) createOutfit(p);
  else if (params.load_outfit) void loadOutfit(p);
  else if (params.create_outfit_finalize) createOutfitFinalize(p, params);
});

addVerb({ name: "outfit_manager", label: "Outfit Manager", category: "Debug", rights: R_DEBUG, run: (p) => outfitManager(p) });
