// The autolathe (game/machinery/autolathe.dm) and its wiring (datums/wires/autolathe.dm): a machine of its own, not an
// R&D lathe. It knows its own designs (every "initial" autolathe design, plus what's loaded off design disks and what
// hacking it opens up), takes in sheets and anything made of its ten materials, and prints from a browser window of
// categories and a search. A design costing a category ("rigid material") asks which of the materials to make it from,
// and the item comes out made of it
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { type Mob, Intent, inRange } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery, BROKEN, NOPOWER, IDLE_POWER_USE } from "./machinery";
import { partRating } from "./construction";
import { type UIHost } from "../ui";
import { Wires, isWireTool, WIRE_HACK, WIRE_DISABLE, WIRE_SHOCK, WIRE_ZAP } from "../wires";
import { electrocuteMob } from "../power/power";
import { doSparks } from "../effects/effects";
import { prob, clamp, rand } from "../util";
import { prompts } from "../input";
import { MaterialContainer, type MaterialKey } from "../components/material_container";
import { getMaterialRef, materialsByCategory, setCustomMaterials, Material, MINERAL_MATERIAL_AMOUNT } from "../materials";
import { allDesigns, designById, AUTOLATHE, type Design } from "../research/research";
import { resolvedVars } from "../../engine/typetree";
import { Stack, newStack } from "../items/items";

enum AutolatheMenu {
  Main = 1,
  Category = 2,
  Search = 3,
}

const AUTOLATHE_MATERIALS = [
  "/datum/material/iron",
  "/datum/material/glass",
  "/datum/material/gold",
  "/datum/material/silver",
  "/datum/material/diamond",
  "/datum/material/uranium",
  "/datum/material/plasma",
  "/datum/material/bluespace",
  "/datum/material/bananium",
  "/datum/material/titanium",
] as const;

const CATEGORIES = ["Tools", "Electronics", "Construction", "T-Comm", "Security", "Machinery", "Medical", "Misc", "Dinnerware", "Imported"] as const;

/** DM prints numbers to six significant figures */
const dmNum = (n: number) => String(+n.toPrecision(6));
const isStackPath = (path: string) => path.startsWith("/obj/item/stack");
/** A design's cost key is a material path or, failing that, a category */
const isCategory = (key: string) => !key.startsWith("/");

/** /datum/wires/autolathe */
class AutolatheWires extends Wires {
  override holderType = "/obj/machinery/autolathe";
  override properName = "Autolathe";
  constructor(private readonly A: Autolathe) {
    super(A, [WIRE_HACK, WIRE_DISABLE, WIRE_SHOCK, WIRE_ZAP]);
    this.addDuds(6);
    this.setup();
  }
  override interactable(_user: Mob) {
    return this.A.panelOpen;
  }
  override getStatus() {
    return [`The red light is ${this.A.disabled ? "on" : "off"}.`, `The blue light is ${this.A.hacked ? "on" : "off"}.`];
  }
  override onPulse(wire: string) {
    const A = this.A;
    switch (wire) {
      case WIRE_HACK:
        A.adjustHacked(!A.hacked);
        A.addTimer(() => A.reset(wire), 60);
        break;
      case WIRE_SHOCK:
        A.shocked = !A.shocked;
        A.addTimer(() => A.reset(wire), 60);
        break;
      case WIRE_DISABLE:
        A.disabled = !A.disabled;
        A.addTimer(() => A.reset(wire), 60);
        break;
    }
  }
  /** on_cut(): the shock wire's case is a second WIRE_HACK in the original, so cutting it never sets shocked */
  override onCut(wire: string, mend: boolean, user: Mob | null = null) {
    const A = this.A;
    switch (wire) {
      case WIRE_HACK:
        A.adjustHacked(!mend);
        break;
      case WIRE_DISABLE:
        A.disabled = !mend;
        break;
      case WIRE_ZAP:
        A.shock(user, 50);
        break;
    }
  }
}

export class Autolathe extends Machinery implements UIHost {
  override type = "/obj/machinery/autolathe";
  override density = true;
  override usePower = IDLE_POWER_USE;
  override idlePowerUsage = 10;
  override activePowerUsage = 100;
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];

  hacked = false;
  disabled = false;
  shocked = false;
  busy = false;
  prodCoeff = 1;
  beingBuilt: Design | null = null;
  /** stored_research: the autolathe's own techweb, design ids */
  storedResearch = new Set<string>();
  matchingDesigns: Design[] = [];
  selectedCategory: string | null = null;
  screen = AutolatheMenu.Main;
  wires: AutolatheWires | null = null;
  readonly matContainer = new MaterialContainer(this, AUTOLATHE_MATERIALS, 0, true, null, null, (t, id, amt) => this.afterMaterialInsert(t, id, amt));

  override initialize() {
    super.initialize();
    this.wires = new AutolatheWires(this);
    // /datum/techweb/specialized/autounlocking/autolathe: every autolathe design in the "initial" category
    for (const D of allDesigns()) if (D.buildType & AUTOLATHE && D.category.includes("initial")) this.storedResearch.add(D.id);
    if (this.isType("/obj/machinery/autolathe/hacked")) this.adjustHacked(true);
  }

  override destroy() {
    this.wires?.destroy();
    this.wires = null;
    super.destroy();
  }

  /** ui_interact(): the window opens only while it works, and a live one may shock you */
  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    if (this.shocked && !(this.stat & NOPOWER)) this.shock(user, 50);
    return super.attackHand(user);
  }

  uiTitle() {
    return this.name;
  }
  uiData(user: Mob) {
    let html = "";
    switch (this.screen) {
      case AutolatheMenu.Main:
        html = this.mainWin(user);
        break;
      case AutolatheMenu.Category:
        html = this.categoryWin(user, this.selectedCategory);
        break;
      case AutolatheMenu.Search:
        html = this.searchWin(user);
        break;
    }
    return { html };
  }

  /** on_deconstruction(): out come the sheets */
  onDeconstruction() {
    this.matContainer.retrieveAll();
  }

  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.busy) {
      user.toChat(`<span class="alert">The autolathe is busy. Please wait for completion of previous operation.</span>`);
      return true;
    }
    if (this.defaultDeconstructionScrewdriver(user, "autolathe_t", "autolathe", O)) {
      this.updateUsrDialog();
      return true;
    }
    if (this.defaultDeconstructionCrowbar(user, O)) return true;
    if (this.panelOpen && isWireTool(O)) {
      this.wires?.interact(user);
      return true;
    }
    // so we can hit the machine
    if (user.intent === Intent.Harm) return super.attackBy(O, user, params);
    if (this.stat) return true;
    if (O.isType("/obj/item/disk/design_disk")) {
      user.visibleMessage(`${escapeHtml(user.name)} begins to load \\the ${escapeHtml(O.name)} in \\the ${escapeHtml(this.name)}...`, `You begin to load a design from \\the ${escapeHtml(O.name)}...`, "You hear the chatter of a floppy drive.");
      this.busy = true;
      return user.doAfter(14.4, this).then((ok) => {
        if (ok) for (const B of (O as Item & { blueprints?: (string | null)[] }).blueprints ?? []) if (B && designById(B)) this.storedResearch.add(B);
        this.busy = false;
        return true;
      });
    }
    // COMSIG_PARENT_ATTACKBY: the material container
    if (this.matContainer.attackBy(O, user)) return true;
    return super.attackBy(O, user, params);
  }

  /** AfterMaterialInsert(): id_inserted is a material datum, never the iron path it's compared with, so it always
   * plays the glass animation */
  afterMaterialInsert(typeInserted: string, _idInserted: Material | null, amountInserted: number) {
    if (typeInserted.startsWith("/obj/item/stack/ore/bluespace_crystal")) this.usePowerOnce(MINERAL_MATERIAL_AMOUNT / 10);
    else {
      this.flick("autolathe_r");
      this.usePowerOnce(Math.min(1000, amountInserted / 100));
    }
    this.updateUsrDialog();
  }

  /** Topic(): the links carry the original's href keys */
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (!this.isOperational() || user.incapacitated() || !user.adjacent(this)) return false;
    if (!this.busy) {
      if (params.menu !== undefined) this.screen = Number(params.menu) as AutolatheMenu;
      if (params.category !== undefined) this.selectedCategory = String(params.category);
      if (params.make !== undefined && !(await this.make(user, String(params.make), params.multiplier))) return true;
      if (params.search !== undefined) {
        this.matchingDesigns = [];
        const toSearch = String(params.to_search ?? "").toLowerCase();
        for (const v of this.storedResearch) {
          const D = designById(v);
          if (D && D.name.toLowerCase().includes(toSearch)) this.matchingDesigns.push(D);
        }
      }
    } else user.toChat(`<span class="alert">The autolathe is busy. Please wait for completion of previous operation.</span>`);
    // updateUsrDialog() runs ui_interact() again, shock and all
    if (this.shocked && !(this.stat & NOPOWER)) this.shock(user, 50);
    return true;
  }

  /** href_list["make"]: false when it returns early from Topic() */
  private async make(user: Mob, id: string, multiplierParam: unknown): Promise<boolean> {
    // href protection
    this.beingBuilt = this.storedResearch.has(id) ? designById(id) : null;
    const D = this.beingBuilt;
    if (!D) return false;
    const isStack = isStackPath(D.buildPath);
    const parsed = Number(multiplierParam);
    const multiplier = clamp(Number.isFinite(parsed) ? parsed : 0, 1, 50);
    // stacks are unaffected by production coefficient
    const coeff = isStack ? 1 : this.prodCoeff;
    let totalAmount = 0;
    for (const n of Object.values(D.materials)) totalAmount += n;
    const power = Math.max(2000, (totalAmount * multiplier) / 5);
    const materialsUsed = new Map<MaterialKey, number>();
    // These will apply their material effect, This should usually only be one.
    const customMaterials = new Map<Material, number>();
    for (const [key, n] of Object.entries(D.materials)) {
      const amountNeeded = n * coeff * multiplier;
      let used: MaterialKey | null = getMaterialRef(key) ?? key;
      if (isCategory(key)) {
        const listToShow = materialsByCategory(key).filter((M) => (this.matContainer.materials.get(M) ?? 0) > 0);
        const picked = await prompts.choose(user, `Custom Material: Choose ${key}`, listToShow.map((M) => M.name));
        used = listToShow.find((M) => M.name === picked) ?? null;
        // Didn't pick any material, so you can't build shit either.
        if (!used) return false;
        customMaterials.set(used, (customMaterials.get(used) ?? 0) + amountNeeded);
      }
      materialsUsed.set(used, amountNeeded);
    }
    if (this.matContainer.hasMaterials(materialsUsed)) {
      this.busy = true;
      this.usePowerOnce(power);
      this.iconState = "autolathe_n";
      const time = isStack ? 32 : (32 * coeff * multiplier) ** 0.8;
      this.addTimer(() => this.makeItem(power, materialsUsed, customMaterials, multiplier, coeff, isStack), time);
    } else user.toChat(`<span class="alert">Not enough materials for this operation.</span>`);
    return true;
  }

  /** make_item() */
  makeItem(power: number, materialsUsed: Map<MaterialKey, number>, pickedMaterials: Map<Material, number>, multiplier: number, _coeff: number, isStack: boolean) {
    const A = this.getTurf();
    const D = this.beingBuilt!;
    this.usePowerOnce(power);
    this.matContainer.useMaterials(materialsUsed);
    if (isStack) {
      const N = newStack<Stack>(D.buildPath, A, multiplier);
      N.updateIcon();
    } else {
      for (let i = 1; i <= multiplier; i++) {
        const newItem = world.spawn<Item>(D.buildPath, A);
        newItem.materials = { ...(newItem.materials ?? {}) };
        for (const [mat, n] of materialsUsed) {
          const M = getMaterialRef(mat);
          if (M) newItem.materials[M.path] = n / multiplier;
        }
        // Ensure we get the non multiplied amount
        if (pickedMaterials.size) setCustomMaterials(newItem, pickedMaterials, 1 / multiplier);
      }
    }
    this.iconState = "autolathe";
    this.busy = false;
    this.updateUsrDialog();
  }

  /** RefreshParts(): matter bins hold 75000 each per rating, and manipulators cut the cost */
  refreshParts() {
    this.matContainer.maxAmount = partRating(this, "/obj/item/stock_parts/matter_bin") * 75000;
    const T = 1.2 - partRating(this, "/obj/item/stock_parts/manipulator") * 0.2;
    // Coeff going 1 -> 0,8 -> 0,6 -> 0,4
    this.prodCoeff = Math.min(1, Math.max(0, T));
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    this.matContainer.examine(l);
    if (inRange(user, this, 1) || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads: Storing up to <b>${dmNum(this.matContainer.maxAmount)}</b> material units.<br>Material consumption at <b>${dmNum(this.prodCoeff * 100)}%</b>.</span>`);
    return l;
  }

  private link(label: string, href: Record<string, string | number>) {
    return `<a href='#' data-act='topic' data-p='${escapeHtml(JSON.stringify(href))}'>${label}</a>`;
  }

  /** main_win() */
  mainWin(_user: Mob) {
    let dat = "<div class='statusDisplay'><h3>Autolathe Menu:</h3><br>";
    dat += this.materialsPrintout();
    dat += `<form name='search' data-act='topic' data-p='${escapeHtml(JSON.stringify({ search: "to_search", menu: AutolatheMenu.Search }))}'><input type='text' name='to_search'><input type='submit' value='Search'></form><hr>`;
    let lineLength = 1;
    dat += "<table style='width:100%' align='center'><tr>";
    for (const C of CATEGORIES) {
      if (lineLength > 2) {
        dat += "</tr><tr>";
        lineLength = 1;
      }
      dat += `<td>${this.link(C, { category: C, menu: AutolatheMenu.Category })}</td>`;
      lineLength++;
    }
    dat += "</tr></table></div>";
    return dat;
  }

  /** The make links after a design's name: a stack's x10, x25 and as many as there's material for */
  private stackLinks(D: Design) {
    let dat = "";
    let maxMultiplier: number | null = null;
    for (const [mat, n] of Object.entries(D.materials)) if (!isCategory(mat)) maxMultiplier = Math.min(D.maxstack ?? 1, Math.floor(this.matContainer.getMaterialAmount(mat) / n));
    if (maxMultiplier === null) return dat;
    if (maxMultiplier > 10 && !this.disabled) dat += ` ${this.link("x10", { make: D.id, multiplier: 10 })}`;
    if (maxMultiplier > 25 && !this.disabled) dat += ` ${this.link("x25", { make: D.id, multiplier: 25 })}`;
    if (maxMultiplier > 0 && !this.disabled) dat += ` ${this.link(`x${maxMultiplier}`, { make: D.id, multiplier: maxMultiplier })}`;
    return dat;
  }

  private designLine(D: Design) {
    if (this.disabled || !this.canBuild(D)) return `<span class='linkOff'>${escapeHtml(D.name)}</span>`;
    return this.link(escapeHtml(D.name), { make: D.id, multiplier: 1 });
  }

  /** category_win() */
  categoryWin(_user: Mob, selectedCategory: string | null) {
    let dat = this.link("Return to main menu", { menu: AutolatheMenu.Main });
    dat += `<div class='statusDisplay'><h3>Browsing ${escapeHtml(selectedCategory ?? "")}:</h3><br>`;
    dat += this.materialsPrintout();
    for (const v of this.storedResearch) {
      const D = designById(v);
      if (!D || !selectedCategory || !D.category.includes(selectedCategory)) continue;
      dat += this.designLine(D);
      if (isStackPath(D.buildPath)) dat += this.stackLinks(D);
      else {
        if (!this.disabled && this.canBuild(D, 5)) dat += ` ${this.link("x5", { make: D.id, multiplier: 5 })}`;
        if (!this.disabled && this.canBuild(D, 10)) dat += ` ${this.link("x10", { make: D.id, multiplier: 10 })}`;
      }
      dat += `${this.getDesignCost(D)}<br>`;
    }
    dat += "</div>";
    return dat;
  }

  /** search_win(): no x5 and x10 for things that aren't stacks */
  searchWin(_user: Mob) {
    let dat = this.link("Return to main menu", { menu: AutolatheMenu.Main });
    dat += "<div class='statusDisplay'><h3>Search results:</h3><br>";
    dat += this.materialsPrintout();
    for (const D of this.matchingDesigns) {
      dat += this.designLine(D);
      if (isStackPath(D.buildPath)) dat += this.stackLinks(D);
      dat += `${this.getDesignCost(D)}<br>`;
    }
    dat += "</div>";
    return dat;
  }

  /** materials_printout() */
  materialsPrintout() {
    let dat = `<b>Total amount:</b> ${dmNum(this.matContainer.totalAmount)} / ${dmNum(this.matContainer.maxAmount)} cm<sup>3</sup><br>`;
    for (const [M, mineralAmount] of this.matContainer.materials) if (mineralAmount > 0) dat += `<b>${escapeHtml(M.name)} amount:</b> ${dmNum(mineralAmount)} cm<sup>3</sup><br>`;
    return dat;
  }

  /** can_build() */
  canBuild(D: Design, amount = 1) {
    if (D.makeReagents) return false;
    const coeff = isStackPath(D.buildPath) ? 1 : this.prodCoeff;
    const requiredMaterials = new Map<MaterialKey, number>();
    for (const [i, n] of Object.entries(D.materials)) requiredMaterials.set(i, n * coeff * amount);
    return this.matContainer.hasMaterials(requiredMaterials);
  }

  /** get_design_cost(): a category's cost runs into whatever follows it */
  getDesignCost(D: Design) {
    const coeff = isStackPath(D.buildPath) ? 1 : this.prodCoeff;
    let dat = "";
    for (const [i, n] of Object.entries(D.materials)) {
      if (isCategory(i)) dat += `${dmNum(n * coeff)} ${escapeHtml(i)}`;
      else dat += `${dmNum(n * coeff)} ${escapeHtml(getMaterialRef(i)?.name ?? "")} `;
    }
    return dat;
  }

  /** reset(): a pulsed wire goes back, unless it's been cut since */
  reset(wire: string) {
    switch (wire) {
      case WIRE_HACK:
        if (!this.wires?.isCut(wire)) this.adjustHacked(false);
        break;
      case WIRE_SHOCK:
        if (!this.wires?.isCut(wire)) this.shocked = false;
        break;
      case WIRE_DISABLE:
        if (!this.wires?.isCut(wire)) this.disabled = false;
        break;
    }
  }

  /** shock(): unpowered, no shock */
  shock(user: Mob | null, prb: number) {
    if (this.stat & (BROKEN | NOPOWER)) return false;
    if (!prob(prb)) return false;
    doSparks(5, this);
    return !!electrocuteMob(user, this.getTurf()?.area, this, 0.7, true);
  }

  /** adjust_hacked(): the "hacked" designs come and go with it */
  adjustHacked(state: boolean) {
    this.hacked = state;
    for (const D of allDesigns()) {
      if (D.buildType & AUTOLATHE && D.category.includes("hacked")) {
        if (this.hacked) this.storedResearch.add(D.id);
        else this.storedResearch.delete(D.id);
      }
    }
  }
}

/** /obj/item/disk/design_disk: room for a design or more, by id, to load into lathes */
export class DesignDisk extends Item {
  override type = "/obj/item/disk/design_disk";
  blueprints: (string | null)[] = [];
  maxBlueprints = 1;
  override initialize() {
    super.initialize();
    this.pixelX = rand(-5, 5);
    this.pixelY = rand(-5, 5);
    for (let i = 0; i < this.maxBlueprints; i++) this.blueprints.push(null);
  }
}

/** /obj/item/disk/design_disk/golem_shell: the Liberator's gift, the golem shell design */
export class GolemShellDisk extends DesignDisk {
  override type = "/obj/item/disk/design_disk/golem_shell";
  override initialize() {
    super.initialize();
    this.blueprints[0] = String(resolvedVars("/datum/design/golem_shell").id);
  }
}

/** /obj/item/disk/design_disk/modkit_disc: a unique kinetic accelerator modkit's design, from a necropolis chest */
export class ModkitDisc extends DesignDisk {
  override type = "/obj/item/disk/design_disk/modkit_disc";
  modkitDesign: string | { $type: string } = "/datum/design/unique_modkit";
  override initialize() {
    super.initialize();
    const path = typeof this.modkitDesign === "string" ? this.modkitDesign : this.modkitDesign.$type;
    this.blueprints[0] = String(resolvedVars(path).id);
  }
}

registerType("/obj/machinery/autolathe", Autolathe);
registerType("/obj/item/disk/design_disk/modkit_disc", ModkitDisc);
registerType("/obj/item/disk/design_disk", DesignDisk);
registerType("/obj/item/disk/design_disk/golem_shell", GolemShellDisk);
