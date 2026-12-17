// The limb grower (game/machinery/limbgrower.dm): pour synthflesh in, pick a species and a limb, and out comes a
// synthetic limb ready for limb attachment surgery. Bigger beakers hold more, better manipulators use less, and an emag
// unlocks the synthetic arm blade.
import { world } from "../../engine/world";
import { ReagentFlag } from "../reagents/reagent_flags";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Intent, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { componentParts, partRating } from "../machinery/construction";
import { Bodypart } from "../mobs/bodyparts";
import { Reagents } from "../reagents/holder";
import { limbgrowerTechweb, LIMBGROWER, SSresearch, type Design, type Techweb } from "../research/techweb";
import { updateUIs, type UIHost } from "../ui";
import { parseZone } from "./surgery";

const SYNTHFLESH = "/datum/reagent/medicine/synthflesh";
const CATEGORIES = ["human", "lizard", "fly", "plasmaman", "other"];
/** Species with greyscale parts */
const GREYSCALE = ["human", "lizard"];

type Screen = "main" | "category" | "chemical";
type Beaker = Item & { reagents?: Reagents; volume?: number };

export class LimbGrower extends Machinery implements UIHost {
  override type = "/obj/machinery/limbgrower";
  reagents = new Reagents(100, this, ReagentFlag.OpenContainer);
  busy = false;
  prodCoeff = 1;
  beingBuilt: Design | null = null;
  /** stored_research: /datum/techweb/specialized/autounlocking/limbgrower */
  storedResearch!: Techweb;
  selectedCategory: string | null = null;
  screen: Screen = "main";
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];

  override initialize() {
    this.storedResearch = limbgrowerTechweb();
    super.initialize();
  }

  private beakers(): Beaker[] {
    return componentParts(this).filter((p) => p.isType("/obj/item/reagent_containers/glass"));
  }
  /** RefreshParts() */
  refreshParts() {
    this.reagents.maxVolume = 0;
    for (const G of this.beakers()) {
      this.reagents.maxVolume += G.volume ?? 0;
      if (G.reagents) G.reagents.transferTo(this.reagents, G.reagents.total);
    }
    this.prodCoeff = Math.min(1, Math.max(0, 1.2 - partRating(this, "/obj/item/stock_parts/manipulator") * 0.2));
  }
  /** on_deconstruction(): what's in it goes back into the beakers */
  onDeconstruction() {
    for (const G of this.beakers()) if (G.reagents) this.reagents.transferTo(G.reagents, G.reagents.maxVolume);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer"))
      l.push(`<span class='notice'>The status display reads: Storing up to <b>${this.reagents.maxVolume}u</b> of synthflesh.<br>Synthflesh consumption at <b>${Math.round(this.prodCoeff * 1000) / 10}%</b>.</span>`);
    return l;
  }
  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.busy) {
      user.toChat("<span class='alert'>The Limb Grower is busy. Please wait for completion of previous operation.</span>");
      return true;
    }
    if (this.defaultDeconstructionScrewdriver(user, "limbgrower_panelopen", "limbgrower_idleoff", O)) {
      updateUIs(this);
      return true;
    }
    if (this.panelOpen && this.defaultDeconstructionCrowbar(user, O)) return true;
    // So we can hit the machine
    if (user.intent === Intent.Harm) return super.attackBy(O, user, params);
    // Anything else only does what it does to whatever it's used on: containers pour themselves in
    return false;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    for (const D of SSresearch.techwebDesigns.values()) if (D.buildType & LIMBGROWER && D.category?.includes("emagged")) this.storedResearch.addDesign(D);
    user?.toChat("<span class='warning'>A warning flashes onto the screen, stating that safety overrides have been deactivated!</span>");
    this.emagged = true;
    return true;
  }

  private cost(D: Design): number {
    return (D.reagentsList[SYNTHFLESH] ?? 0) * this.prodCoeff;
  }
  /** can_build(): whether there's enough synthflesh for it */
  canBuild(D: Design): boolean {
    return this.reagents.has(SYNTHFLESH, this.cost(D));
  }

  uiTitle() {
    return "Limb Grower";
  }
  uiData() {
    const link = (label: string, act: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${e(label)}</a>`;
    const amount = (n: number) => Math.round(n * 100) / 100;
    const printout = `<b>Total amount:</b> ${amount(this.reagents.total)} / ${this.reagents.maxVolume} cm<sup>3</sup><br>`;
    if (this.screen === "chemical") {
      const stored = this.reagents.list.map((R) => `${e(R.name)}: ${amount(R.volume)}${link("Purge", "dispose", { path: R.type })}<br>`).join("");
      return { html: `${link("Return to main menu", "menu", { to: "main" })}<div class='statusDisplay'><h3>Browsing Chemical Storage:</h3><br>${printout}${stored}</div>` };
    }
    if (this.screen === "category" && this.selectedCategory) {
      let html = `${link("Return to main menu", "menu", { to: "main" })}<div class='statusDisplay'><h3>Browsing ${e(this.selectedCategory)}:</h3><br>${printout}`;
      for (const id of this.storedResearch.researchedDesigns) {
        const D = SSresearch.techwebDesignById(id);
        if (!D.category?.includes(this.selectedCategory)) continue;
        html += this.canBuild(D) ? link(D.name, "make", { id: D.id }) : `<span class='linkOff'>${e(D.name)}</span>`;
        if (D.reagentsList[SYNTHFLESH]) html += `${amount(this.cost(D))} Synthetic flesh `;
        html += "<br>";
      }
      return { html: `${html}</div>` };
    }
    const rows = CATEGORIES.map((c) => `<tr><td>${link(c, "category", { c })}</td></tr>`).join("");
    return { html: `<div class='statusDisplay'><h3>Limb Grower Menu:</h3><br>${link("Chemical Storage", "menu", { to: "chemical" })}${printout}<table style='width:100%' align='center'>${rows}</table></div>` };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.busy) {
      user.toChat("<span class='alert'>The limb grower is busy. Please wait for completion of previous operation.</span>");
      return false;
    }
    switch (action) {
      case "menu":
        this.screen = params.to === "chemical" ? "chemical" : "main";
        return true;
      case "category":
        if (!CATEGORIES.includes(String(params.c))) return false;
        this.selectedCategory = String(params.c);
        this.screen = "category";
        return true;
      case "dispose": // Get rid of a reagent in case you add the wrong one by mistake
        this.reagents.delReagent(String(params.path));
        return true;
      case "make": {
        this.beingBuilt = this.storedResearch.isDesignResearchedId(String(params.id)) || null;
        if (!this.beingBuilt || !this.canBuild(this.beingBuilt)) return false;
        this.busy = true;
        this.usePowerOnce(Math.max(2000, this.cost(this.beingBuilt) / 5));
        this.flick("limbgrower_fill");
        this.iconState = "limbgrower_idleon";
        this.updateIcon();
        this.addTimer(() => this.buildItem(), 32 * this.prodCoeff);
        return true;
      }
    }
    return false;
  }

  /** build_item() */
  buildItem() {
    const D = this.beingBuilt;
    if (D?.buildPath && this.canBuild(D)) {
      this.reagents.remove(SYNTHFLESH, this.cost(D));
      const made = world.spawn(D.buildPath, this.loc);
      if (made instanceof Bodypart) this.buildLimb(made);
    } else this.visibleMessage("<span class='error'> Something went very wrong and there isnt enough synthflesh anymore!</span>");
    this.busy = false;
    this.flick("limbgrower_unfill");
    this.iconState = "limbgrower_idleoff";
    this.updateIcon();
    updateUIs(this);
  }
  /** build_limb(): named and drawn for the species chosen */
  private buildLimb(limb: Bodypart) {
    const species = this.selectedCategory ?? "human";
    const zone = parseZone(limb.bodyZone);
    limb.shouldDrawGreyscale = GREYSCALE.includes(species);
    limb.icon = limb.shouldDrawGreyscale ? "icons/mob/human_parts_greyscale" : "icons/mob/human_parts";
    limb.iconState = `${species}_${limb.bodyZone}`;
    limb.name = `synthetic ${species} ${zone}`;
    limb.desc = `A synthetic ${species} limb that will morph on its first use in surgery. This one is for the ${zone}.`;
    limb.speciesId = species;
    limb.updateIconDropped();
  }
}
registerType("/obj/machinery/limbgrower", LimbGrower);
