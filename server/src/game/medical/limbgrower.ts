// The limb grower, from game/machinery/limbgrower.dm: pour synthflesh in, pick a species and a limb, and out comes
// a synthetic limb ready for limb attachment surgery. An emag unlocks the synthetic arm blade.
import { world } from "../../engine/world";
import { ReagentFlag } from "../reagents/reagent_flags";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { Reagents } from "../reagents/holder";
import { updateUIs, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";

const LIMBGROWER = 1 << 6;
const SYNTHFLESH = "/datum/reagent/medicine/synthflesh";
const CATEGORIES = ["human", "lizard", "fly", "plasmaman", "other"];
const ZONE_NAMES: Record<string, string> = { l_arm: "left arm", r_arm: "right arm", l_leg: "left leg", r_leg: "right leg", head: "head", chest: "chest" };

interface LimbDesign {
  id: string;
  name: string;
  synthflesh: number;
  categories: string[];
  buildPath: string;
}
let designs: LimbDesign[] | null = null;
function limbDesigns(): LimbDesign[] {
  if (designs) return designs;
  designs = [];
  for (const p of subtypesOf("/datum/design")) {
    const v = resolvedVars(p);
    if (!(Number(v.buildType ?? 0) & LIMBGROWER)) continue;
    const path = (v.buildPath as { $type?: string } | string | undefined);
    const buildPath = typeof path === "string" ? path : path?.$type;
    if (!buildPath || !typeExists(buildPath)) continue;
    const reagents = (v.reagentsList ?? {}) as Record<string, number>;
    designs.push({ id: String(v.id ?? p), name: String(v.name ?? p), synthflesh: Number(reagents[SYNTHFLESH] ?? 0), categories: Array.isArray(v.category) ? (v.category as string[]) : [], buildPath });
  }
  return designs;
}

export class LimbGrower extends Machinery implements UIHost {
  override type = "/obj/machinery/limbgrower";
  reagents = new Reagents(100, this, ReagentFlag.OpenContainer);
  busy = false;
  prodCoeff = 1;
  growerEmagged = false;
  selectedCategory: string | null = null;
  screen: "main" | "category" | "chemical" = "main";
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(100, this, ReagentFlag.OpenContainer);
  }
  /** stored_research: the initial designs, and the emagged ones once it's been emagged */
  known() {
    return limbDesigns().filter((d) => d.categories.includes("initial") || (this.growerEmagged && d.categories.includes("emagged")));
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The status display reads: Storing up to <b>${this.reagents.maxVolume}u</b> of synthflesh.<br>Synthflesh consumption at <b>${this.prodCoeff * 100}%</b>.</span>`);
    return l;
  }
  override attackBy(item: Item, user: Mob) {
    if (this.busy) {
      user.toChat("<span class='alert'>The Limb Grower is busy. Please wait for completion of previous operation.</span>");
      return true;
    }
    // an open container: pour into it
    const c = item as Item & { reagents?: Reagents; amountPerTransfer?: number };
    if (c.reagents && user.intent !== "harm") {
      const moved = c.reagents.transferTo(this.reagents, c.amountPerTransfer ?? 10);
      user.toChat(moved ? `<span class='notice'>You transfer ${Math.round(moved)} units of the solution to ${e(this.name)}.</span>` : `<span class='warning'>${e(item.name)} is empty.</span>`);
      updateUIs(this);
      return true;
    }
    return super.attackBy(item, user);
  }
  override emagAct(user: Mob | null) {
    if (this.growerEmagged) return false;
    this.growerEmagged = true;
    user?.toChat("<span class='warning'>A warning flashes onto the screen, stating that safety overrides have been deactivated!</span>");
    return true;
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    const link = (label: string, act: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${e(label)}</a>`;
    const synth = this.reagents.get(SYNTHFLESH)?.volume ?? 0;
    const printout = `<div class='statusDisplay'><b>Total amount:</b> ${Math.round(this.reagents.total)} / ${this.reagents.maxVolume}<br>${this.reagents.list.map((r) => `${e(r.type.split("/").pop() ?? r.type)}: ${Math.round(r.volume)}`).join("<br>") || "Nothing stored."}</div>`;
    let html = "";
    if (this.screen === "chemical") {
      html += link("Return to main menu", "menu", { to: "main" }) + "<div class='statusDisplay'><h3>Browsing Chemical Storage:</h3>";
      for (const r of this.reagents.list) html += `${e(r.type.split("/").pop() ?? r.type)}: ${Math.round(r.volume)} ${link("Purge", "dispose", { path: r.type })}<br>`;
      html += "</div>";
    } else if (this.screen === "category" && this.selectedCategory) {
      html += link("Return to main menu", "menu", { to: "main" }) + `<div class='statusDisplay'><h3>Browsing ${e(this.selectedCategory)}:</h3>` + printout;
      for (const d of this.known().filter((x) => x.categories.includes(this.selectedCategory!))) {
        const cost = d.synthflesh * this.prodCoeff;
        html += this.busy || synth < cost ? `<span class='linkOff'>${e(d.name)}</span>` : link(d.name, "make", { id: d.id });
        html += ` ${Math.round(cost)} Synthetic flesh<br>`;
      }
      html += "</div>";
    } else {
      html += "<div class='statusDisplay'><h3>Limb Grower Menu:</h3><br>" + link("Chemical Storage", "menu", { to: "chemical" }) + printout;
      html += CATEGORIES.map((c) => link(c, "category", { c })).join("<br>") + "</div>";
    }
    if (this.busy) html = "<div class='statusDisplay'>Growing... please wait.</div>" + html;
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.busy) return user.toChat("<span class='alert'>The limb grower is busy. Please wait for completion of previous operation.</span>"), false;
    if (action === "menu") this.screen = params.to === "chemical" ? "chemical" : params.to === "category" ? "category" : "main";
    else if (action === "category" && CATEGORIES.includes(String(params.c))) {
      this.selectedCategory = String(params.c);
      this.screen = "category";
    } else if (action === "dispose") this.reagents.delReagent(String(params.path));
    else if (action === "make") {
      const d = this.known().find((x) => x.id === params.id);
      if (!d) return false;
      const cost = d.synthflesh * this.prodCoeff;
      if ((this.reagents.get(SYNTHFLESH)?.volume ?? 0) < cost) return false;
      this.busy = true;
      this.usePowerOnce(Math.max(2000, cost / 5));
      this.flick("limbgrower_fill");
      this.iconState = "limbgrower_idleon";
      this.updateIcon();
      const category = this.selectedCategory ?? "human";
      this.addTimer(() => this.buildItem(d, category), 32 * this.prodCoeff);
      log(LogCategory.Game, `${user.userkey} grew a ${d.name} at the limb grower`);
    } else return false;
    return true;
  }
  /** build_item() */
  buildItem(d: LimbDesign, category: string) {
    const cost = d.synthflesh * this.prodCoeff;
    if ((this.reagents.get(SYNTHFLESH)?.volume ?? 0) >= cost) {
      this.reagents.remove(SYNTHFLESH, cost);
      const made = world.spawn<Item & { speciesId?: string }>(d.buildPath, this.getTurf());
      if (d.buildPath.startsWith("/obj/item/bodypart")) {
        // build_limb(): named and drawn for the species chosen
        const zone = d.buildPath.split("/").pop() ?? "";
        made.name = `synthetic ${category} ${ZONE_NAMES[zone] ?? zone}`;
        made.desc = `A synthetic ${category} limb that will morph on its first use in surgery. This one is for the ${ZONE_NAMES[zone] ?? zone}.`;
        made.speciesId = category;
        made.icon = category === "human" || category === "lizard" ? "icons/mob/human_parts_greyscale" : "icons/mob/human_parts";
        made.iconState = `${category}_${zone}`;
        made.updateIcon();
      }
    } else this.visibleMessage("<span class='error'> Something went very wrong and there isnt enough synthflesh anymore!</span>");
    this.busy = false;
    this.flick("limbgrower_unfill");
    this.iconState = "limbgrower_idleoff";
    this.updateIcon();
    updateUIs(this);
  }
}
registerType("/obj/machinery/limbgrower", LimbGrower);
