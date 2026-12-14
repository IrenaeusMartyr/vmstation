// research/machinery/_production.dm and its subtypes: the protolathe, the circuit imprinter, the techfab and the
// department lathes. Each keeps its own copy of the science techweb (synchronised on demand), prints from remote
// materials (the ore silo, or its own matter bins without one) plus the reagents poured in, and builds after a delay
// that grows with the amount. Manipulators cut the material cost, except for sheets and bluespace crystals, which
// would otherwise be a material duplicator. The interface is the browse window, on the console or (consoleless
// machines) the machine itself
import { world } from "../../engine/world";
import { ReagentFlag } from "../reagents/reagent_flags";
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { EMAGGED } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial, isSubtype } from "../../engine/typetree";
import { RemoteMaterials } from "../components/remote_materials";
import { getMaterialRef, Material, MINERAL_MATERIAL_AMOUNT } from "../materials";
import { componentParts } from "../machinery/construction";
import { Reagents, reagentName } from "../reagents/holder";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { messageAdmins } from "../announce";
import { addFingerprint } from "../forensics";
import { SSblackbox, FeedbackType } from "../blackbox";
import { RndMachine } from "./rdmachines";
import { ALL_FLAGS, DepartmentalFlag, type Design, IMPRINTER, PROTOLATHE, SSresearch, Techweb, techwebItemBoostCheck, techwebItemPointCheck, techwebPointDisplayGeneric } from "./techweb";
import type { UIHost } from "../ui";

export const RDSCREEN_NOBREAK = "<NO_HTML_BREAK>";
export enum FabricatorScreen {
  Main = 1,
  Chemicals = 2,
  Materials = 3,
  Search = 4,
  CategoryView = 5,
}

export const rdLink = (label: string, p: Record<string, unknown>) => `<a href='#' data-act='topic' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
export const rdSearchForm = (p: Record<string, unknown>) => `<form data-act='topic' data-p='${e(JSON.stringify(p))}'><input type='text' name='to_search'><input type='submit' value='Search'></form><HR>`;

/** Joins a page's lines: each gets a <br> unless it carries RDSCREEN_NOBREAK */
export function rdJoin(ui: string[]) {
  return ui.map((l) => (l.includes(RDSCREEN_NOBREAK) ? l.split(RDSCREEN_NOBREAK).join("") : `${l}<br>`)).join("");
}

/** CallMaterialName(): a material's name, or a reagent's */
export function callMaterialName(id: string) {
  const M = getMaterialRef(id);
  if (M) return M.name;
  const name = reagentName(id);
  return name && name !== id ? name : "ERROR: Report This";
}

const partRatingOf = (I: Item) => Number((I as Item & { rating?: number }).rating ?? initial(I.type, "rating")) || 1;

/** efficient_with(): printed sheets and crystals don't get the manipulator discount */
export const efficientWith = (path: string | null) => !!path && !isSubtype(path, "/obj/item/stack/sheet") && !isSubtype(path, "/obj/item/stack/ore/bluespace_crystal");

const designMats = (D: Design, coeff: number) => {
  const m = new Map<string, number>();
  for (const [k, v] of Object.entries(D.materials)) m.set(k, v / coeff);
  return m;
};

/** /obj/machinery/rnd/production */
export class Production extends RndMachine implements UIHost {
  override type = "/obj/machinery/rnd/production";
  uiKind = "browse";
  uiSize: [number, number] = [460, 550];
  /** Whether it can be used without a console. */
  consolelessInterface = false;
  /** Materials needed / coeff = actual. */
  efficiencyCoeff = 1;
  categories: string[] = [];
  remoteMats!: RemoteMaterials;
  allowedDepartmentFlags: number | null = ALL_FLAGS;
  /** What's flick()'d on print. */
  productionAnimation: string | null = null;
  allowedBuildtypes = 0;
  cachedDesigns = new Set<Design>();
  matchingDesigns: Design[] = [];
  /** used for material distribution among other things. */
  departmentTag = "Unidentified";
  storedResearch!: Techweb;
  hostResearch!: Techweb;
  screen = FabricatorScreen.Main;
  selectedCategory: string | null = null;
  reagents!: Reagents;

  override initialize() {
    super.initialize();
    // ui_interact(): only consoleless machines have a window of their own
    if (!this.consolelessInterface) this.uiKind = "";
    this.reagents = new Reagents(0, this, ReagentFlag.OpenContainer);
    this.storedResearch = new Techweb();
    this.hostResearch = SSresearch.scienceTech;
    this.updateResearch();
    this.remoteMats = new RemoteMaterials(this, "lathe", world.mapload);
    this.refreshParts();
  }

  /** update_research() */
  updateResearch() {
    this.hostResearch.copyResearchTo(this.storedResearch, true);
    this.updateDesigns();
  }

  /** update_designs() */
  updateDesigns() {
    this.cachedDesigns.clear();
    for (const i of this.storedResearch.researchedDesigns) {
      const d = SSresearch.techwebDesignById(i);
      if (this.allowsDepartment(d) && d.buildType & this.allowedBuildtypes) this.cachedDesigns.add(d);
    }
  }

  private allowsDepartment(D: Design) {
    return this.allowedDepartmentFlags === null || !!(D.departmentalFlags & this.allowedDepartmentFlags);
  }

  refreshParts() {
    this.calculateEfficiency();
  }


  override destroy() {
    this.storedResearch?.destroy();
    this.remoteMats?.destroy();
    super.destroy();
  }

  /** calculate_efficiency() */
  calculateEfficiency() {
    this.efficiencyCoeff = 1;
    if (this.reagents) {
      // If reagents/materials aren't initialized, don't bother, we'll be doing this again after reagents init anyways.
      this.reagents.maxVolume = 0;
      for (const G of componentParts(this)) {
        if (!G.isType("/obj/item/reagent_containers/glass")) continue;
        const R = (G as Item & { reagents?: Reagents; volume?: number }).reagents;
        this.reagents.maxVolume += (G as Item & { volume?: number }).volume ?? 0;
        R?.transferTo(this.reagents, R.total);
      }
    }
    if (this.remoteMats) {
      let totalStorage = 0;
      for (const M of componentParts(this)) if (M.isType("/obj/item/stock_parts/matter_bin")) totalStorage += partRatingOf(M) * 75000;
      this.remoteMats.setLocalSize(totalStorage);
    }
    let totalRating = 1.2;
    for (const M of componentParts(this)) if (M.isType("/obj/item/stock_parts/manipulator")) totalRating = Math.max(0, Math.min(1, totalRating - partRatingOf(M) * 0.1));
    this.efficiencyCoeff = totalRating === 0 ? Infinity : 1 / totalRating;
  }

  /** on_deconstruction(): we eject the reagents into the beakers */
  override onDeconstruction() {
    for (const G of componentParts(this)) {
      if (!G.isType("/obj/item/reagent_containers/glass")) continue;
      const R = (G as Item & { reagents?: Reagents }).reagents;
      // trans_to() the beaker's own maximum volume
      if (R) this.reagents.transferTo(R, R.maxVolume);
    }
    super.onDeconstruction();
  }

  /** do_print() */
  doPrint(path: string, amount: number, matlist: Map<string, number>, notifyAdmins: boolean, usr: Mob | null) {
    if (notifyAdmins) {
      investigateLog(this, `${keyName(usr)} built ${amount} of ${path} at ${this.name}(${this.type}).`, InvestigateSubject.Research);
      messageAdmins(`${keyName(usr)} has built ${amount} of ${path} at a ${this.name}(${this.type}).`);
    }
    for (let i = 1; i <= amount; i++) {
      const I = world.spawn<Item>(path, this.getTurf());
      if (efficientWith(I.type)) I.materials = Object.fromEntries(matlist);
    }
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "item_printed", amount, [this.type, path]);
  }

  /** check_mat(): how many times the item can be built with the material */
  checkMat(beingBuilt: Design, mat: string) {
    const matContainer = this.remoteMats.matContainer;
    if (!matContainer) return 0; // no connected silo
    const allMaterials: Record<string, number> = { ...beingBuilt.reagentsList, ...beingBuilt.materials };
    let A = getMaterialRef(mat) ? matContainer.getMaterialAmount(mat) : 0;
    if (!A) A = this.reagents.amount(mat);
    // these types don't have their .materials set in do_print, so don't allow them to be constructed efficiently
    const ef = efficientWith(beingBuilt.buildPath) ? this.efficiencyCoeff : 1;
    return Math.floor(A / Math.max(1, allMaterials[mat] / ef));
  }

  /** user_try_print_id() */
  userTryPrintId(id: string, amountParam: unknown, usr: Mob | null) {
    const linked = this.linkedConsole as (RndMachine["linkedConsole"] & { storedResearch?: Techweb }) | null;
    if ((!linked && this.requiresConsole) || !id) return false;
    let amount = amountParam === undefined || amountParam === null ? 1 : Number(amountParam);
    if (Number.isNaN(amount)) amount = 1;
    let D: Design | null;
    if (linked || this.requiresConsole) D = linked?.storedResearch?.researchedDesigns.has(id) ? SSresearch.techwebDesignById(id) : null;
    else D = SSresearch.techwebDesignById(id);
    if (!D) return false;
    if (!this.allowsDepartment(D)) {
      this.say("Warning: Printing failed: This fabricator does not have the necessary keys to decrypt design schematics. Please update the research data with the on-screen button and contact Nanotrasen Support!");
      return false;
    }
    if (D.buildType && !(D.buildType & this.allowedBuildtypes)) {
      this.say("This machine does not have the necessary manipulation systems for this design. Please contact Nanotrasen Support!");
      return false;
    }
    const matContainer = this.remoteMats.matContainer;
    if (!matContainer) {
      this.say("No connection to material storage, please contact the quartermaster.");
      return false;
    }
    if (this.remoteMats.onHold()) {
      this.say("Mineral access is on hold, please contact the quartermaster.");
      return false;
    }
    let power = 1000;
    amount = Math.max(1, Math.min(50, amount));
    for (const M of Object.values(D.materials)) power += Math.round((M * amount) / 35);
    power = Math.min(3000, power);
    this.usePowerOnce(power);
    const coeff = efficientWith(D.buildPath) ? this.efficiencyCoeff : 1;
    const efficientMats = designMats(D, coeff);
    if (!matContainer.hasMaterials(efficientMats, amount)) {
      this.say(`Not enough materials to complete prototype${amount > 1 ? "s" : ""}.`);
      return false;
    }
    for (const [R, n] of Object.entries(D.reagentsList)) {
      if (!this.reagents.has(R, (n * amount) / coeff)) {
        this.say(`Not enough reagents to complete prototype${amount > 1 ? "s" : ""}.`);
        return false;
      }
    }
    matContainer.useMaterials(efficientMats, amount);
    this.remoteMats.siloLog(this, "built", -amount, D.name, efficientMats);
    for (const [R, n] of Object.entries(D.reagentsList)) this.reagents.remove(R, (n * amount) / coeff);
    this.busy = true;
    if (this.productionAnimation) this.flick(this.productionAnimation);
    const timecoeff = D.latheTimeFactor / this.efficiencyCoeff;
    this.addTimer(() => this.resetBusy(), (30 * timecoeff * amount) ** 0.5);
    const path = D.buildPath;
    const dangerous = D.dangerousConstruction;
    this.addTimer(() => path && this.doPrint(path, amount, efficientMats, dangerous, usr), (32 * timecoeff * amount) ** 0.8);
    return true;
  }

  /** search(): designs whose name contains the string */
  search(string: string) {
    this.matchingDesigns = [];
    for (const v of this.storedResearch.researchedDesigns) {
      const D = SSresearch.techwebDesignById(v);
      if (!(D.buildType & this.allowedBuildtypes) || !this.allowsDepartment(D)) continue;
      // findtext(): case-insensitive
      if (D.name.toLowerCase().includes(string.toLowerCase())) this.matchingDesigns.push(D);
    }
  }

  uiTitle() {
    return this.name;
  }
  uiData() {
    return { html: this.generateUi() };
  }

  /** generate_ui() */
  generateUi() {
    const ui = [...this.uiHeader()];
    switch (this.screen) {
      case FabricatorScreen.Materials:
        ui.push(...this.uiScreenMaterials());
        break;
      case FabricatorScreen.Chemicals:
        ui.push(...this.uiScreenChemicals());
        break;
      case FabricatorScreen.Search:
        ui.push(...this.uiScreenSearch());
        break;
      case FabricatorScreen.CategoryView:
        ui.push(...this.uiScreenCategoryView());
        break;
      default:
        ui.push(...this.uiScreenMain());
    }
    return rdJoin(ui);
  }

  uiHeader() {
    const l: string[] = [];
    l.push(`<div class='statusDisplay'><b>${e(this.hostResearch.organization)} ${e(this.departmentTag)} Department Lathe</b>`);
    l.push(`Security protocols: ${this.objFlags & EMAGGED ? "<font color='red'>Disabled</font>" : "<font color='green'>Enabled</font>"}`);
    if (this.remoteMats.matContainer) l.push(rdLink(`<B>Material Amount:</B> ${this.remoteMats.formatAmount()}`, { switch_screen: FabricatorScreen.Materials }));
    else l.push("<font color='red'>No material storage connected, please contact the quartermaster.</font>");
    l.push(rdLink(`<B>Chemical volume:</B> ${this.reagents.total} / ${this.reagents.maxVolume}`, { switch_screen: FabricatorScreen.Chemicals }));
    l.push(rdLink("Synchronize Research", { sync_research: 1 }));
    l.push(`${rdLink("Main Screen", { switch_screen: FabricatorScreen.Main })}</div>${RDSCREEN_NOBREAK}`);
    return l;
  }

  uiScreenMaterials(): string[] {
    const matContainer = this.remoteMats.matContainer;
    if (!matContainer) {
      this.screen = FabricatorScreen.Main;
      return this.uiScreenMain();
    }
    const l: string[] = ["<div class='statusDisplay'><h3>Material Storage:</h3>"];
    for (const [M, amount] of matContainer.materials) {
      l.push(`* ${amount} of ${e(M.name)}: `);
      if (amount >= MINERAL_MATERIAL_AMOUNT) l.push(`${rdLink("Eject", { ejectsheet: M.path, eject_amt: 1 })} ${RDSCREEN_NOBREAK}`);
      if (amount >= MINERAL_MATERIAL_AMOUNT * 5) l.push(`${rdLink("5x", { ejectsheet: M.path, eject_amt: 5 })} ${RDSCREEN_NOBREAK}`);
      if (amount >= MINERAL_MATERIAL_AMOUNT) l.push(`${rdLink("All", { ejectsheet: M.path, eject_amt: 50 })}${RDSCREEN_NOBREAK}`);
      l.push("");
    }
    l.push(`</div>${RDSCREEN_NOBREAK}`);
    return l;
  }

  uiScreenChemicals() {
    const l: string[] = [`<div class='statusDisplay'>${rdLink("Disposal All Chemicals in Storage", { disposeall: 1 })}`, "<h3>Chemical Storage:</h3>"];
    for (const R of this.reagents.list) {
      l.push(`${e(reagentName(R.type))}: ${R.volume}`);
      l.push(rdLink("Purge", { dispose: R.type }));
    }
    l.push("</div>");
    return l;
  }

  uiScreenSearch() {
    const l: string[] = ["<h2>Search Results:</h2>", rdSearchForm({ search: "to_search" })];
    for (const D of this.matchingDesigns) l.push(...this.designMenuEntry(D, this.efficiencyCoeff));
    l.push("</div>");
    return l;
  }

  /** design_menu_entry() */
  designMenuEntry(D: Design, coeffIn?: number) {
    let coeff = coeffIn || this.efficiencyCoeff;
    if (!efficientWith(D.buildPath)) coeff = 1;
    const l: string[] = [];
    let tempMaterial = "";
    let c = 50;
    const allMaterials: Record<string, number> = { ...D.materials, ...D.reagentsList };
    for (const [M, n] of Object.entries(allMaterials)) {
      const t = this.checkMat(D, M);
      tempMaterial += " | ";
      if (t < 1) tempMaterial += `<span class='bad'>${n / coeff} ${e(callMaterialName(M))}</span>`;
      else tempMaterial += ` ${n / coeff} ${e(callMaterialName(M))}`;
      c = Math.min(c, t);
    }
    if (c >= 1) {
      l.push(`${rdLink(e(D.name), { build: D.id, amount: 1 })}${RDSCREEN_NOBREAK}`);
      if (c >= 5) l.push(`${rdLink("x5", { build: D.id, amount: 5 })}${RDSCREEN_NOBREAK}`);
      if (c >= 10) l.push(`${rdLink("x10", { build: D.id, amount: 10 })}${RDSCREEN_NOBREAK}`);
      l.push(`${tempMaterial}${RDSCREEN_NOBREAK}`);
    } else l.push(`<span class='linkOff'>${e(D.name)}</span>${tempMaterial}${RDSCREEN_NOBREAK}`);
    l.push("");
    return l;
  }

  /** Topic() */
  uiAct(user: Mob, action: string, ls: Record<string, unknown>) {
    if (action !== "topic") return false;
    this.handleTopic(user, ls);
    this.updateUsrDialog();
    return true;
  }

  handleTopic(user: Mob, ls: Record<string, unknown>) {
    addFingerprint(this, user);
    if (ls.switch_screen) this.screen = Number(ls.switch_screen);
    if (ls.build) {
      // Causes the Protolathe to build something.
      if (this.busy) this.say("Warning: Fabricators busy!");
      else this.userTryPrintId(String(ls.build), ls.amount, user);
    }
    if (ls.search) {
      // Search for designs with name matching pattern
      this.search(String(ls.to_search ?? ""));
      this.screen = FabricatorScreen.Search;
    }
    if (ls.sync_research) {
      this.updateResearch();
      this.say("Synchronizing research with host technology database.");
    }
    if (ls.category) this.selectedCategory = String(ls.category);
    // Causes the protolathe to dispose of a single reagent (all of it)
    if (ls.dispose) this.reagents.delReagent(String(ls.dispose));
    // Causes the protolathe to dispose of all it's reagents.
    if (ls.disposeall) this.reagents.clear();
    if (ls.ejectsheet) {
      // Causes the protolathe to eject a sheet of material
      const M = getMaterialRef(String(ls.ejectsheet));
      if (M) this.ejectSheets(M, ls.eject_amt);
    }
  }

  /** eject_sheets() */
  ejectSheets(ejectSheet: Material, ejectAmt: unknown) {
    const matContainer = this.remoteMats.matContainer;
    if (!matContainer) {
      this.say("No access to material storage, please contact the quartermaster.");
      return 0;
    }
    if (this.remoteMats.onHold()) {
      this.say("Mineral access is on hold, please contact the quartermaster.");
      return 0;
    }
    const count = matContainer.retrieveSheets(Number(ejectAmt) || 0, ejectSheet, this.getTurf());
    this.remoteMats.siloLog(this, "ejected", -count, "sheets", new Map([[ejectSheet.path, MINERAL_MATERIAL_AMOUNT]]));
    return count;
  }

  uiScreenMain() {
    const l: string[] = [rdSearchForm({ search: "to_search", type: "proto" })];
    l.push(...this.listCategories(this.categories, FabricatorScreen.CategoryView));
    return l;
  }

  uiScreenCategoryView(): string[] {
    if (!this.selectedCategory) return this.uiScreenMain();
    const l: string[] = [`<div class='statusDisplay'><h3>Browsing ${e(this.selectedCategory)}:</h3>`];
    const coeff = this.efficiencyCoeff;
    for (const v of this.storedResearch.researchedDesigns) {
      const D = SSresearch.techwebDesignById(v);
      if (!D.category?.includes(this.selectedCategory) || !(D.buildType & this.allowedBuildtypes)) continue;
      if (!this.allowsDepartment(D)) continue;
      l.push(...this.designMenuEntry(D, coeff));
    }
    l.push("</div>");
    return l;
  }

  /** list_categories() */
  listCategories(categories: string[], menuNum: number): string[] {
    let lineLength = 1;
    let l = "<table style='width:100%' align='center'><tr>";
    for (const C of categories) {
      if (lineLength > 2) {
        l += "</tr><tr>";
        lineLength = 1;
      }
      l += `<td>${rdLink(e(C), { category: C, switch_screen: menuNum })}</td>`;
      lineLength++;
    }
    l += "</tr></table></div>";
    return [l];
  }

  /** COMSIG_ATOM_MULTITOOL_ACT: the remote materials */
  override multitoolAct(user: Mob, I: Item) {
    if (this.remoteMats.onMultitool(user, I)) return true;
    return super.multitoolAct(user, I);
  }
  /** COMSIG_PARENT_ATTACKBY: the remote materials, then the local container */
  protected override parentAttackBy(O: Item, user: Mob) {
    if (this.remoteMats.onAttackBy(O, user)) return true;
    return !this.remoteMats.silo && !!this.remoteMats.matContainer?.attackBy(O, user);
  }
}

const PROTOLATHE_CATEGORIES = ["Power Designs", "Medical Designs", "Bluespace Designs", "Stock Parts", "Equipment", "Tool Designs", "Mining Designs", "Electronics", "Weapons", "Ammo", "Firing Pins", "Computer Parts"];
/** Vm/station additions: a protolathe category for designs added in code. Call at import time */
export function addProtolatheCategory(category: string) {
  if (!PROTOLATHE_CATEGORIES.includes(category)) PROTOLATHE_CATEGORIES.push(category);
}
const IMPRINTER_CATEGORIES = ["AI Modules", "Computer Boards", "Teleportation Machinery", "Medical Machinery", "Engineering Machinery", "Exosuit Modules", "Hydroponics Machinery", "Subspace Telecomms", "Research Machinery", "Misc. Machinery", "Computer Parts"];

/** /obj/machinery/rnd/production/circuit_imprinter */
export class CircuitImprinter extends Production {
  override type = "/obj/machinery/rnd/production/circuit_imprinter";
  override categories = [...IMPRINTER_CATEGORIES];
  override productionAnimation = "circuit_imprinter_ani";
  override allowedBuildtypes = IMPRINTER;

  override disconnectConsole() {
    if (this.linkedConsole) this.linkedConsole.linkedImprinter = null;
    super.disconnectConsole();
  }
  override calculateEfficiency() {
    super.calculateEfficiency();
    let totalRating = 0;
    // There is only one.
    for (const M of componentParts(this)) if (M.isType("/obj/item/stock_parts/manipulator")) totalRating += partRatingOf(M) * 2;
    this.efficiencyCoeff = Math.max(1, totalRating);
  }
}

/** /obj/machinery/rnd/production/protolathe */
export class Protolathe extends Production {
  override type = "/obj/machinery/rnd/production/protolathe";
  override categories = [...PROTOLATHE_CATEGORIES];
  override productionAnimation = "protolathe_n";
  override allowedBuildtypes = PROTOLATHE;

  override disconnectConsole() {
    if (this.linkedConsole) this.linkedConsole.linkedLathe = null;
    super.disconnectConsole();
  }
}

/** /obj/machinery/rnd/production/techfab: no console, both build types */
export class Techfab extends Production {
  override type = "/obj/machinery/rnd/production/techfab";
  override categories = [...PROTOLATHE_CATEGORIES, ...IMPRINTER_CATEGORIES];
  override consoleLink = false;
  override productionAnimation = "protolathe_n";
  override requiresConsole = false;
  override consolelessInterface = true;
  override allowedBuildtypes = PROTOLATHE | IMPRINTER;
}

registerType("/obj/machinery/rnd/production", Production);
registerType("/obj/machinery/rnd/production/circuit_imprinter", CircuitImprinter);
registerType("/obj/machinery/rnd/production/protolathe", Protolathe);
registerType("/obj/machinery/rnd/production/techfab", Techfab);

/** The department machines: their own interface, and only their department's designs */
// (the names come from the type tree)
function departmentType(Base: typeof Production, path: string, flags: number | null, tag: string | null, consoleless: boolean) {
  const C = class extends Base {
    override type = path;
    constructor() {
      super();
      if (consoleless) {
        this.requiresConsole = false;
        this.consolelessInterface = true;
      }
      if (flags !== null) this.allowedDepartmentFlags = flags;
      if (tag !== null) this.departmentTag = tag;
    }
  };
  registerType(path, C);
}
departmentType(CircuitImprinter, "/obj/machinery/rnd/production/circuit_imprinter/department", null, null, true);
departmentType(CircuitImprinter, "/obj/machinery/rnd/production/circuit_imprinter/department/science", DepartmentalFlag.All | DepartmentalFlag.Science, "Science", true);
departmentType(Protolathe, "/obj/machinery/rnd/production/protolathe/department", null, null, true);
departmentType(Techfab, "/obj/machinery/rnd/production/techfab/department", null, null, false);
departmentType(Protolathe, "/obj/machinery/rnd/production/protolathe/department/engineering", DepartmentalFlag.All | DepartmentalFlag.Engineering, "Engineering", true);
departmentType(Protolathe, "/obj/machinery/rnd/production/protolathe/department/service", DepartmentalFlag.All | DepartmentalFlag.Service, "Service", true);
departmentType(Protolathe, "/obj/machinery/rnd/production/protolathe/department/medical", DepartmentalFlag.All | DepartmentalFlag.Medical, "Medical", true);
departmentType(Protolathe, "/obj/machinery/rnd/production/protolathe/department/cargo", DepartmentalFlag.All | DepartmentalFlag.Cargo, "Cargo", true);
departmentType(Protolathe, "/obj/machinery/rnd/production/protolathe/department/science", DepartmentalFlag.All | DepartmentalFlag.Science, "Science", true);
departmentType(Protolathe, "/obj/machinery/rnd/production/protolathe/department/security", DepartmentalFlag.All | DepartmentalFlag.Security, "Security", true);
departmentType(Techfab, "/obj/machinery/rnd/production/techfab/department/engineering", DepartmentalFlag.All | DepartmentalFlag.Engineering, "Engineering", false);
departmentType(Techfab, "/obj/machinery/rnd/production/techfab/department/service", DepartmentalFlag.All | DepartmentalFlag.Service, "Service", false);
departmentType(Techfab, "/obj/machinery/rnd/production/techfab/department/medical", DepartmentalFlag.All | DepartmentalFlag.Medical, "Medical", false);
departmentType(Techfab, "/obj/machinery/rnd/production/techfab/department/cargo", DepartmentalFlag.All | DepartmentalFlag.Cargo, "Cargo", false);
departmentType(Techfab, "/obj/machinery/rnd/production/techfab/department/science", DepartmentalFlag.All | DepartmentalFlag.Science, "Science", false);
departmentType(Techfab, "/obj/machinery/rnd/production/techfab/department/security", DepartmentalFlag.All | DepartmentalFlag.Security, "Security", false);

/** /obj/item/examine()'s research prospects, for a user with a research scanner: boostable nodes and point values,
 *  then the extractable materials (names only) */
Item.researchProspects = (I) => {
  const msg: string[] = ["<font color='purple'>Research prospects:</font> "];
  let sep = "";
  const boostableNodes = techwebItemBoostCheck(I.type);
  if (boostableNodes) {
    for (const id of Object.keys(boostableNodes)) {
      const node = SSresearch.techwebNodeById(id);
      if (!node) continue;
      msg.push(sep, node.displayName);
      sep = ", ";
    }
  }
  const points = techwebItemPointCheck(I.type);
  if (points && Object.keys(points).length) {
    sep = ", ";
    msg.push(techwebPointDisplayGeneric(points));
  }
  // nothing was shown
  if (!sep) msg.push("None");
  msg.push(".<br><font color='purple'>Extractable materials:</font> ");
  const mats = Object.keys(I.materials ?? {});
  if (mats.length) msg.push(mats.map((m) => callMaterialName(m)).join(", "));
  else msg.push("None");
  msg.push(".");
  return msg.join("");
};
