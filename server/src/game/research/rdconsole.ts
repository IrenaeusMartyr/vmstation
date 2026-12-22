// research/rdconsole.dm: the R&D console, the main work horse of the R&D system. It links up to an unlinked
// destructive analyzer, protolathe and circuit imprinter within 3 tiles, and drives them all from one browse window:
// the science techweb (three views), node and design pages, the analyzer's deconstruction choices, the lathes' menus,
// the technology and design disks, and the settings, where a toxins ID can lock it. The production console can't
// research. Original quirks: ejecting a lathe's sheets from the console passes the material's id where its datum
// is wanted and does nothing; copying a design to a disk rewrites the shared design itself (the "Imported" category
// and the autolathe build type); a node page of a hidden node is blank
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { EMAGGED } from "../../engine/obj";
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Computer } from "../machinery/computer";
import { IdCard } from "../items/items";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { SSblackbox, FeedbackType } from "../blackbox";
import { sqlTime } from "../../database/db";
import { addFingerprint } from "../forensics";
import { reagentName } from "../reagents/holder";
import { RndMachine } from "./rdmachines";
import { DestructiveAnalyzer } from "./destructive_analyzer";
import { CircuitImprinter, Production, Protolathe, callMaterialName, efficientWith, rdJoin, rdLink, rdSearchForm, RDSCREEN_NOBREAK } from "./production";
import { DesignDisk, TechDisk } from "./disks";
import { AUTOLATHE, BIOGENERATOR, CRAFTLATHE, type Design, IMPRINTER, LIMBGROWER, MECHFAB, PROTOLATHE, RESEARCH_MATERIAL_RECLAMATION_ID, SMELTER, SSresearch, Techweb, techwebItemBoostCheck, techwebItemPointCheck, type TechwebNode, techwebPointDisplayGeneric, techwebPointDisplayRdconsole } from "./techweb";
import type { UIHost } from "../ui";

export enum RdConsoleUiMode {
  Normal = 1,
  Expert = 2,
  List = 3,
}

export enum RdScreen {
  Menu = 0,
  TechDisk = 1,
  DesignDisk = 20,
  DesignDiskUpload = 21,
  Deconstruct = 3,
  Protolathe = 40,
  ProtolatheMaterials = 41,
  ProtolatheChemicals = 42,
  ProtolatheCategoryView = 43,
  ProtolatheSearch = 44,
  Imprinter = 50,
  ImprinterMaterials = 51,
  ImprinterChemicals = 52,
  ImprinterCategoryView = 53,
  ImprinterSearch = 54,
  Settings = 61,
  DeviceLinking = 62,
  Techweb = 70,
  TechwebNodeview = 71,
  TechwebDesignview = 72,
}

const TEXT_NO_PROTOLATHE = "<div><h3>No Protolathe Linked!</h3></div><br>";
const TEXT_NO_IMPRINTER = "<div><h3>No Circuit Imprinter Linked!</h3></div><br>";
const TEXT_NO_DECONSTRUCT = "<div><h3>No Destructive Analyzer Linked!</h3></div><br>";
const TEXT_NO_TDISK = "<div><h3>No Technology Disk Inserted!</h3></div><br>";
const TEXT_NO_DDISK = "<div><h3>No Design Disk Inserted!</h3></div><br>";
const TEXT_NO_SNODE = "<div><h3>No Technology Node Selected!</h3></div><br>";
const TEXT_NO_SDESIGN = "<div><h3>No Design Selected!</h3></div><br>";

const INDESTRUCTIBLE = 1 << 6;
const live = <T extends { destroyed: boolean }>(x: T | null): x is T => !!x && !x.destroyed;

/** icon2html() of a type's initial icon */
const iconOf = (path: string, icon?: string | null, state?: string | null) => `<span data-icon='${e(String(icon ?? initial(path, "icon") ?? ""))}' data-state='${e(String(state ?? initial(path, "iconState") ?? ""))}'></span>`;
/**
 * /datum/design/icon_html(): the research_designs spritesheet entry. A design with a research_icon of its own, such as
 * a surgery (surgery.dmi's surgery_chest and the rest), has no build_path, and is drawn from its research_icon
 */
const designIcon = (D: Design) => {
  if (D.researchIcon) return `<span data-icon='${e(D.researchIcon.replace(/\.dmi$/, ""))}' data-state='${e(D.researchIconState ?? "")}'></span>`;
  return D.buildPath ? iconOf(D.buildPath, null, D.researchIconState) : "";
};

export class RndConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/rdconsole";
  override iconScreen = "rdcomp";
  override iconKeyboard = "rd_key";
  uiKind = "browse";
  uiSize: [number, number] = [900, 600];
  /** Reference to global science techweb. */
  storedResearch!: Techweb;
  tDisk: TechDisk | null = null;
  dDisk: DesignDisk | null = null;
  linkedDestroy: DestructiveAnalyzer | null = null;
  linkedLathe: Protolathe | null = null;
  linkedImprinter: CircuitImprinter | null = null;
  // UI VARS
  screen = RdScreen.Menu;
  back = RdScreen.Menu;
  locked = false;
  selectedNodeId: string | null = null;
  selectedDesignId: string | null = null;
  selectedCategory: string | null = null;
  matchingDesignIds: string[] = [];
  diskSlotSelected = 0;
  searchstring = "";
  searchtype = "";
  uiMode = RdConsoleUiMode.Normal;
  researchControl = true;

  constructor() {
    super();
    // lA AND SETTING MANIPULATION REQUIRES SCIENTIST ACCESS.
    this.reqAccess = [7]; // ACCESS_TOX
  }

  override initialize() {
    super.initialize();
    this.storedResearch = SSresearch.webFor(this);
    this.storedResearch.consolesAccessing.add(this);
    this.matchingDesignIds = [];
    this.syncRDevices();
  }

  /** SyncRDevices(): makes sure it is properly sync'ed up with the devices attached to it (if any). */
  syncRDevices() {
    for (const D of world.oview(this, 3)) {
      if (!(D instanceof RndMachine)) continue;
      if (D.linkedConsole !== null || D.disabled || D.panelOpen) continue;
      if (D instanceof DestructiveAnalyzer) {
        if (this.linkedDestroy === null) {
          this.linkedDestroy = D;
          D.linkedConsole = this;
        }
      } else if (D instanceof Protolathe) {
        if (this.linkedLathe === null) {
          if (!D.consoleLink) continue;
          this.linkedLathe = D;
          D.linkedConsole = this;
        }
      } else if (D instanceof CircuitImprinter) {
        if (this.linkedImprinter === null) {
          if (!D.consoleLink) continue;
          this.linkedImprinter = D;
          D.linkedConsole = this;
        }
      }
    }
  }

  private unlinkAll() {
    if (this.linkedDestroy) {
      this.linkedDestroy.linkedConsole = null;
      this.linkedDestroy = null;
    }
    if (this.linkedLathe) {
      this.linkedLathe.linkedConsole = null;
      this.linkedLathe = null;
    }
    if (this.linkedImprinter) {
      this.linkedImprinter.linkedConsole = null;
      this.linkedImprinter = null;
    }
  }

  override destroy() {
    this.storedResearch?.consolesAccessing.delete(this);
    this.unlinkAll();
    if (this.tDisk) {
      this.tDisk.forceMove(this.getTurf());
      this.tDisk = null;
    }
    if (this.dDisk) {
      this.dDisk.forceMove(this.getTurf());
      this.dDisk = null;
    }
    this.matchingDesignIds = [];
    super.destroy();
  }

  override attackBy(D: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    // Loading a disk into it.
    if (D.isType("/obj/item/disk")) {
      if (D instanceof TechDisk) {
        if (this.tDisk) return user.toChat("<span class='warning'>A technology disk is already loaded!</span>"), true;
        if (!user.transferItemTo(D, this)) return user.toChat(`<span class='warning'>${e(D.name)} is stuck to your hand!</span>`), true;
        this.tDisk = D;
      } else if (D instanceof DesignDisk) {
        if (this.dDisk) return user.toChat("<span class='warning'>A design disk is already loaded!</span>"), true;
        if (!user.transferItemTo(D, this)) return user.toChat(`<span class='warning'>${e(D.name)} is stuck to your hand!</span>`), true;
        this.dDisk = D;
      } else return user.toChat("<span class='warning'>Machine cannot accept disks in that format.</span>"), true;
      user.toChat(`<span class='notice'>You insert ${e(D.name)} into the ${e(this.name)}!</span>`);
      return true;
    }
    if (!this.linkedDestroy?.busy && !this.linkedLathe?.busy && !this.linkedImprinter?.busy) return super.attackBy(D, user, params);
    return false;
  }

  /** research_node() */
  researchNode(id: string, user: Mob) {
    const R = this.storedResearch;
    if (!R.availableNodes.has(id) || R.researchedNodes.has(id)) {
      this.say("Node unlock failed: Either already researched or not available!");
      return false;
    }
    const TN = SSresearch.techwebNodes.get(id);
    if (!TN) {
      this.say("Node unlock failed: Unknown error.");
      return false;
    }
    const price = TN.getPrice(R);
    if (R.canAfford(price)) {
      investigateLog(this, `${keyName(user)} researched ${id}(${JSON.stringify(price)}) on techweb id ${R.id}.`, InvestigateSubject.Research);
      if (R === SSresearch.scienceTech) SSblackbox.recordFeedback(FeedbackType.Associative, "science_techweb_unlock", 1, { id, name: TN.displayName, price: JSON.stringify(price), time: sqlTime(new Date()) });
      if (R.researchNodeId(id)) {
        this.say(`Successfully researched ${TN.displayName}.`);
        let logname = "Unknown";
        if (user.isType("/mob/living/silicon/ai")) logname = `AI: ${user.name}`;
        if (user.isType("/mob/living/carbon")) {
          const idcard = user.getActiveHeld();
          if (idcard instanceof IdCard) logname = `User: ${idcard.registeredName}`;
        }
        if (user.isType("/mob/living/carbon/human")) {
          const I = (user as Mob & { slots: Record<string, Item | null> }).slots.wear_id;
          const ID = (I as Item & { getId?(): IdCard | null } | null)?.getId?.();
          if (ID instanceof IdCard) logname = `User: ${ID.registeredName}`;
        }
        const T = this.getTurf();
        R.researchLogs.push([TN.displayName, String(price["General Research"] ?? ""), logname, `${T?.area?.name ?? ""} (${this.x},${this.y},${this.z})`]);
        return true;
      }
      this.say("Failed to research node: Internal database error!");
      return false;
    }
    this.say("Not enough research points...");
    return false;
  }

  onDeconstruction() {
    this.unlinkAll();
  }

  override emagAct(user: Mob | null) {
    if (!(this.objFlags & EMAGGED)) {
      user?.toChat(`<span class='notice'>You disable the security protocols${this.locked ? " and unlock the console" : ""}.</span>`);
      this.playSound("sparks", 75, true);
      this.objFlags |= EMAGGED;
      this.locked = false;
    }
    return super.emagAct(user);
  }

  override multitoolAct(user: Mob, I: Item) {
    const r = super.multitoolAct(user, I);
    const lathe = !!this.linkedLathe && this.linkedLathe.multitoolAct(user, I);
    const print = !!this.linkedImprinter && this.linkedImprinter.multitoolAct(user, I);
    return lathe || print || r;
  }

  /** rescan_views(): the search */
  rescanViews() {
    let compare = 0;
    this.matchingDesignIds = [];
    if (this.searchtype === "proto") compare = PROTOLATHE;
    else if (this.searchtype === "imprint") compare = IMPRINTER;
    for (const v of this.storedResearch.researchedDesigns) {
      const D = SSresearch.techwebDesignById(v);
      if (!(D.buildType & compare)) continue;
      if (D.name.toLowerCase().includes(this.searchstring.toLowerCase())) this.matchingDesignIds.push(D.id);
    }
  }

  /** check_canprint() */
  checkCanprint(D: Design, buildtype: number) {
    let amount = 50;
    const lathe = buildtype === IMPRINTER ? this.linkedImprinter : buildtype === PROTOLATHE ? this.linkedLathe : null;
    if (buildtype !== IMPRINTER && buildtype !== PROTOLATHE) return 0;
    if (!live(lathe)) return 0;
    for (const M of Object.keys({ ...D.materials, ...D.reagentsList })) {
      amount = Math.min(amount, lathe.checkMat(D, M));
      if (amount < 1) return 0;
    }
    return amount;
  }

  lockConsole(_user: Mob) {
    this.locked = true;
  }
  unlockConsole(_user: Mob) {
    this.locked = false;
  }

  // ---- the window ----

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

  uiHeader() {
    const R = this.storedResearch;
    const link = (mode: RdConsoleUiMode, label: string) => (this.uiMode === mode ? `<span class='linkOn'>${label}</span>` : rdLink(label, { ui_mode: mode }));
    return [
      `<div class='statusDisplay'><b>${e(R.organization)} Research and Development Network</b>`,
      `Available points: <BR>${techwebPointDisplayRdconsole(R.researchPoints, R.lastBitcoins)}`,
      `Security protocols: ${this.objFlags & EMAGGED ? "<font color='red'>Disabled</font>" : "<font color='green'>Enabled</font>"}`,
      `${rdLink("Main Menu", { switch_screen: RdScreen.Menu })} | ${rdLink("Back", { switch_screen: this.back })}</div>${RDSCREEN_NOBREAK}`,
      `${link(RdConsoleUiMode.Normal, "Normal View")} | ${link(RdConsoleUiMode.Expert, "Expert View")} | ${link(RdConsoleUiMode.List, "List View")}`,
    ];
  }

  uiMainMenu() {
    const l: string[] = [];
    if (this.researchControl) l.push(`<H2>${rdLink("Technology", { switch_screen: RdScreen.Techweb })}`);
    if (this.dDisk) l.push(`<hr>${rdLink("Design Disk", { switch_screen: RdScreen.DesignDisk })}`);
    if (this.tDisk) l.push(`<hr>${rdLink("Tech Disk", { switch_screen: RdScreen.TechDisk })}`);
    if (this.linkedDestroy) l.push(`<hr>${rdLink("Destructive Analyzer", { switch_screen: RdScreen.Deconstruct })}`);
    if (this.linkedLathe) l.push(`<hr>${rdLink("Protolathe", { switch_screen: RdScreen.Protolathe })}`);
    if (this.linkedImprinter) l.push(`<hr>${rdLink("Circuit Imprinter", { switch_screen: RdScreen.Imprinter })}`);
    l.push(`<hr>${rdLink("Settings", { switch_screen: RdScreen.Settings })}</H2>`);
    return l;
  }

  uiLocked() {
    return [`<h3>${rdLink("SYSTEM LOCKED", { switch_screen: RdScreen.Menu, unlock_console: 1 })}</h3></br>`];
  }

  uiSettings() {
    return ["<div class='statusDisplay'><h3>R&D Console Settings:</h3>", rdLink("Device Linkage Menu", { switch_screen: RdScreen.DeviceLinking }), `${rdLink("Lock Console", { lock_console: 1 })}</div>`];
  }

  uiDeviceLinking() {
    return [
      `${rdLink("Settings Menu", { switch_screen: RdScreen.Settings })}<div class='statusDisplay'>`,
      "<h3>R&D Console Device Linkage Menu:</h3>",
      rdLink("Re-sync with Nearby Devices", { find_device: 1 }),
      "<h3>Linked Devices:</h3>",
      this.linkedDestroy ? `* Destructive Analyzer ${rdLink("Disconnect", { disconnect: "destroy" })}` : "* No Destructive Analyzer Linked",
      this.linkedLathe ? `* Protolathe ${rdLink("Disconnect", { disconnect: "lathe" })}` : "* No Protolathe Linked",
      this.linkedImprinter ? `* Circuit Imprinter ${rdLink("Disconnect", { disconnect: "imprinter" })}` : "* No Circuit Imprinter Linked",
      "</div>",
    ];
  }

  /** The material list of a design, red where short, and how many it can make */
  private materialLine(lathe: Production, D: Design) {
    let temp = "";
    let c = 50;
    const all: Record<string, number> = { ...D.materials, ...D.reagentsList };
    const coeff = efficientWith(D.buildPath) ? lathe.efficiencyCoeff : 1;
    for (const [M, n] of Object.entries(all)) {
      const t = lathe.checkMat(D, M);
      temp += " | ";
      if (t < 1) temp += `<span class='bad'>${n / coeff} ${e(callMaterialName(M))}</span>`;
      else temp += ` ${n / coeff} ${e(callMaterialName(M))}`;
      c = Math.min(c, t);
    }
    return { temp, c };
  }

  private protolatheEntry(lathe: Production, D: Design) {
    const l: string[] = [];
    const { temp, c } = this.materialLine(lathe, D);
    if (c >= 1) {
      l.push(`${rdLink(e(D.name), { build: D.id, amount: 1 })}${RDSCREEN_NOBREAK}`);
      if (c >= 5) l.push(`${rdLink("x5", { build: D.id, amount: 5 })}${RDSCREEN_NOBREAK}`);
      if (c >= 10) l.push(`${rdLink("x10", { build: D.id, amount: 10 })}${RDSCREEN_NOBREAK}`);
      l.push(`${temp}${RDSCREEN_NOBREAK}`);
    } else l.push(`<span class='linkOff'>${e(D.name)}</span>${temp}${RDSCREEN_NOBREAK}`);
    l.push("");
    return l;
  }

  private imprinterEntry(lathe: Production, D: Design) {
    let temp = "";
    let check = true;
    const all: Record<string, number> = { ...D.materials, ...D.reagentsList };
    const coeff = efficientWith(D.buildPath) ? lathe.efficiencyCoeff : 1;
    for (const [M, n] of Object.entries(all)) {
      temp += " | ";
      if (!lathe.checkMat(D, M)) {
        check = false;
        temp += ` <span class='bad'>${n / coeff} ${e(callMaterialName(M))}</span>`;
      } else temp += ` ${n / coeff} ${e(callMaterialName(M))}`;
    }
    return check ? `${rdLink(e(D.name), { imprint: D.id })}${temp}` : `<span class='linkOff'>${e(D.name)}</span>${temp}`;
  }

  private allowsDept(lathe: Production, D: Design) {
    return lathe.allowedDepartmentFlags === null || !!(D.departmentalFlags & lathe.allowedDepartmentFlags);
  }

  uiProtolatheHeader(lathe: Production) {
    const l = [`<div class='statusDisplay'>${rdLink("Protolathe Menu", { switch_screen: RdScreen.Protolathe })}`];
    if (lathe.remoteMats.matContainer) l.push(rdLink(`<B>Material Amount:</B> ${lathe.remoteMats.formatAmount()}`, { switch_screen: RdScreen.ProtolatheMaterials }));
    else l.push("<font color='red'>No material storage connected, please contact the quartermaster.</font>");
    l.push(`${rdLink(`<B>Chemical volume:</B> ${lathe.reagents.total} / ${lathe.reagents.maxVolume}`, { switch_screen: RdScreen.ProtolatheChemicals })}</div>`);
    return l;
  }

  uiProtolatheCategoryView(): string[] {
    const lathe = this.linkedLathe;
    if (!live(lathe)) return [TEXT_NO_PROTOLATHE];
    const l = [...this.uiProtolatheHeader(lathe), `<div class='statusDisplay'><h3>Browsing ${e(this.selectedCategory ?? "")}:</h3>`];
    for (const v of this.storedResearch.researchedDesigns) {
      const D = SSresearch.techwebDesignById(v);
      if (!D.category?.includes(this.selectedCategory ?? "") || !(D.buildType & PROTOLATHE)) continue;
      if (!this.allowsDept(lathe, D)) continue;
      l.push(...this.protolatheEntry(lathe, D));
    }
    l.push("</div>");
    return l;
  }

  uiProtolathe(): string[] {
    const lathe = this.linkedLathe;
    if (!live(lathe)) return [TEXT_NO_PROTOLATHE];
    return [...this.uiProtolatheHeader(lathe), rdSearchForm({ search: "to_search", type: "proto" }), ...this.listCategories(lathe.categories, RdScreen.ProtolatheCategoryView)];
  }

  uiProtolatheSearch(): string[] {
    const lathe = this.linkedLathe;
    if (!live(lathe)) return [TEXT_NO_PROTOLATHE];
    const l = [...this.uiProtolatheHeader(lathe)];
    for (const id of this.matchingDesignIds) {
      const D = SSresearch.techwebDesignById(id);
      if (!this.allowsDept(lathe, D)) continue;
      l.push(...this.protolatheEntry(lathe, D));
    }
    l.push("</div>");
    return l;
  }

  uiProtolatheMaterials(): string[] {
    const lathe = this.linkedLathe;
    if (!live(lathe)) return [TEXT_NO_PROTOLATHE];
    const matContainer = lathe.remoteMats.matContainer;
    if (!matContainer) {
      this.screen = RdScreen.Protolathe;
      return this.uiProtolathe();
    }
    const l = [...this.uiProtolatheHeader(lathe), "<div class='statusDisplay'><h3>Material Storage:</h3>"];
    for (const [M, amount] of matContainer.materials) {
      l.push(`* ${amount} of ${e(M.name)}: `);
      if (amount >= 2000) l.push(`${rdLink("Eject", { ejectsheet: M.id, eject_amt: 1 })} ${RDSCREEN_NOBREAK}`);
      if (amount >= 2000 * 5) l.push(`${rdLink("5x", { ejectsheet: M.id, eject_amt: 5 })} ${RDSCREEN_NOBREAK}`);
      if (amount >= 2000) l.push(`${rdLink("All", { ejectsheet: M.id, eject_amt: 50 })}${RDSCREEN_NOBREAK}`);
      l.push("");
    }
    l.push(`</div>${RDSCREEN_NOBREAK}`);
    return l;
  }

  uiProtolatheChemicals(): string[] {
    const lathe = this.linkedLathe;
    if (!live(lathe)) return [TEXT_NO_PROTOLATHE];
    const l = [...this.uiProtolatheHeader(lathe), `<div class='statusDisplay'>${rdLink("Disposal All Chemicals in Storage", { disposeallP: 1 })}`, "<h3>Chemical Storage:</h3>"];
    for (const R of lathe.reagents.list) {
      l.push(`${e(reagentName(R.type))}: ${R.volume}`);
      // [R] in the href: the reagent's name, which del_reagent() never matches
      l.push(rdLink("Purge", { disposeP: reagentName(R.type) }));
    }
    l.push("</div>");
    return l;
  }

  uiCircuitHeader(lathe: Production) {
    const l = [`<div class='statusDisplay'>${rdLink("Circuit Imprinter Menu", { switch_screen: RdScreen.Imprinter })}`];
    if (lathe.remoteMats.matContainer) l.push(rdLink(`<B>Material Amount:</B> ${lathe.remoteMats.formatAmount()}`, { switch_screen: RdScreen.ImprinterMaterials }));
    else l.push("<font color='red'>No material storage connected, please contact the quartermaster.</font>");
    l.push(`${rdLink(`<B>Chemical volume:</B> ${lathe.reagents.total} / ${lathe.reagents.maxVolume}`, { switch_screen: RdScreen.ImprinterChemicals })}</div>`);
    return l;
  }

  uiCircuit(): string[] {
    const lathe = this.linkedImprinter;
    if (!live(lathe)) return [TEXT_NO_IMPRINTER];
    return [...this.uiCircuitHeader(lathe), "<h3>Circuit Imprinter Menu:</h3>", rdSearchForm({ search: "to_search", type: "imprint" }), ...this.listCategories(lathe.categories, RdScreen.ImprinterCategoryView)];
  }

  uiCircuitCategoryView(): string[] {
    const lathe = this.linkedImprinter;
    if (!live(lathe)) return [TEXT_NO_IMPRINTER];
    const l = [...this.uiCircuitHeader(lathe), `<div class='statusDisplay'><h3>Browsing ${e(this.selectedCategory ?? "")}:</h3>`];
    for (const v of this.storedResearch.researchedDesigns) {
      const D = SSresearch.techwebDesignById(v);
      if (!D.category?.includes(this.selectedCategory ?? "") || !(D.buildType & IMPRINTER)) continue;
      if (!this.allowsDept(lathe, D)) continue;
      l.push(this.imprinterEntry(lathe, D));
    }
    l.push("</div>");
    return l;
  }

  uiCircuitSearch(): string[] {
    const lathe = this.linkedImprinter;
    if (!live(lathe)) return [TEXT_NO_IMPRINTER];
    const l = [...this.uiCircuitHeader(lathe), "<div class='statusDisplay'><h3>Search results:</h3>"];
    for (const id of this.matchingDesignIds) {
      const D = SSresearch.techwebDesignById(id);
      if (!this.allowsDept(lathe, D)) continue;
      l.push(this.imprinterEntry(lathe, D));
    }
    l.push("</div>");
    return l;
  }

  uiCircuitChemicals(): string[] {
    const lathe = this.linkedImprinter;
    if (!live(lathe)) return [TEXT_NO_IMPRINTER];
    const l = [...this.uiCircuitHeader(lathe), `${rdLink("Disposal All Chemicals in Storage", { disposeallI: 1 })}<div class='statusDisplay'>`, "<h3>Chemical Storage:</h3>"];
    for (const R of lathe.reagents.list) {
      l.push(`${e(reagentName(R.type))}: ${R.volume}`);
      l.push(rdLink("Purge", { disposeI: reagentName(R.type) }));
    }
    return l;
  }

  uiCircuitMaterials(): string[] {
    const lathe = this.linkedImprinter;
    if (!live(lathe)) return [TEXT_NO_IMPRINTER];
    const matContainer = lathe.remoteMats.matContainer;
    if (!matContainer) {
      this.screen = RdScreen.Imprinter;
      return this.uiCircuit();
    }
    const l = [...this.uiCircuitHeader(lathe), "<h3><div class='statusDisplay'>Material Storage:</h3>"];
    for (const [M, amount] of matContainer.materials) {
      l.push(`* ${amount} of ${e(M.name)}: `);
      if (amount >= 2000) l.push(`${rdLink("Eject", { imprinter_ejectsheet: M.id, eject_amt: 1 })} ${RDSCREEN_NOBREAK}`);
      if (amount >= 2000 * 5) l.push(`${rdLink("5x", { imprinter_ejectsheet: M.id, eject_amt: 5 })} ${RDSCREEN_NOBREAK}`);
      if (amount >= 2000) l.push(`${rdLink("All", { imprinter_ejectsheet: M.id, eject_amt: 50 })}${RDSCREEN_NOBREAK}</div>`);
    }
    return l;
  }

  uiTechdisk(): string[] {
    const disk = this.tDisk;
    if (!live(disk)) return [TEXT_NO_TDISK];
    const l = [
      `<div class='statusDisplay'>Disk Operations: ${rdLink("Clear Disk", { clear_tech: 0 })}`,
      rdLink("Eject Disk", { eject_tech: 1 }),
      rdLink("Upload All", { updt_tech: 0 }),
      `${rdLink("Load Technology to Disk", { copy_tech: 1 })}</div>`,
      "<div class='statusDisplay'><h3>Stored Technology Nodes:</h3>",
    ];
    for (const i of disk.storedResearch.researchedNodes) l.push(rdLink(e(SSresearch.techwebNodeById(i).displayName), { view_node: i, back_screen: this.screen }));
    l.push("</div>");
    return l;
  }

  uiDesigndisk(): string[] {
    const disk = this.dDisk;
    if (!live(disk)) return [TEXT_NO_DDISK];
    const l = [`Disk Operations: ${rdLink("Clear Disk", { clear_design: 0 })}${rdLink("Upload All", { updt_design: 0 })}${rdLink("Eject Disk", { eject_design: 1 })}`];
    for (let i = 1; i <= disk.maxBlueprints; i++) {
      l.push("<div class='statusDisplay'>");
      const D = disk.blueprints[i - 1];
      if (D) {
        l.push(rdLink(e(D.name), { view_design: D.id }));
        l.push(`Operations: ${rdLink("Upload to database", { updt_design: i })} ${rdLink("Clear Slot", { clear_design: i })}`);
      } else l.push(`Empty Slot Operations: ${rdLink("Load Design to Slot", { switch_screen: RdScreen.DesignDiskUpload, disk_slot: i })}`);
      l.push("</div>");
    }
    return l;
  }

  uiDesigndiskUpload(): string[] {
    if (!live(this.dDisk)) return [TEXT_NO_DDISK];
    const l = [`${rdLink("Return to Disk Operations", { switch_screen: RdScreen.DesignDisk, back_screen: this.screen })}<div class='statusDisplay'>`, "<h3>Load Design to Disk:</h3>"];
    for (const v of this.storedResearch.researchedDesigns) {
      const D = SSresearch.techwebDesignById(v);
      l.push(`${e(D.name)} `);
      l.push(rdLink("Copy to Disk", { copy_design: this.diskSlotSelected, copy_design_ID: D.id }));
    }
    l.push("</div>");
    return l;
  }

  uiDeconstruct(): string[] {
    const DA = this.linkedDestroy;
    if (!live(DA)) return [TEXT_NO_DECONSTRUCT];
    const R = this.storedResearch;
    const l: string[] = [];
    const item = DA.loadedItem;
    if (!item) l.push("<div class='statusDisplay'>No item loaded. Standing-by...</div>");
    else {
      l.push(`<div class='statusDisplay'>${RDSCREEN_NOBREAK}`);
      l.push(`<table><tr><td>${iconOf(item.type, item.icon, item.iconState)}</td><td><b>${e(item.name)}</b> ${rdLink("Eject", { eject_item: 1 })}</td></tr></table>${RDSCREEN_NOBREAK}`);
      l.push("Select a node to boost by deconstructing this item. This item can boost:");
      let anything = false;
      const boostableNodes = techwebItemBoostCheck(item.type);
      for (const [id, worth] of boostableNodes ?? []) {
        anything = true;
        const N = SSresearch.techwebNodeById(id);
        l.push(`<div class='statusDisplay'>${RDSCREEN_NOBREAK}`);
        if (R.researchedNodes.has(N.id!)) {
          // already researched
          l.push(`<span class='linkOff'>${e(N.displayName)}</span>`);
          l.push("This node has already been researched.");
        } else if (!worth || !Object.keys(worth).length) {
          // reveal only
          if (R.hiddenNodes.has(N.id!)) {
            l.push(rdLink(e(N.displayName), { deconstruct: N.id }));
            l.push("This node will be revealed.");
          } else {
            l.push(`<span class='linkOff'>${e(N.displayName)}</span>`);
            l.push("This node has already been revealed.");
          }
        } else {
          // boost by the difference
          const differences: Record<string, number> = {};
          const alreadyBoosted = R.boostedNodes.get(N.id!);
          for (const [i, w] of Object.entries(worth)) {
            const already = alreadyBoosted ? (alreadyBoosted[i] ?? 0) : 0;
            const amt = Math.min(w, N.researchCosts[i] ?? 0) - already;
            if (amt > 0) differences[i] = amt;
          }
          if (Object.keys(differences).length) {
            l.push(rdLink(e(N.displayName), { deconstruct: N.id }));
            l.push(`This node will be boosted with the following:<BR>${techwebPointDisplayGeneric(differences)}`);
          } else {
            l.push(`<span class='linkOff'>${e(N.displayName)}</span>`);
            l.push("This node has already been boosted.</span>");
          }
        }
        l.push(`</div>${RDSCREEN_NOBREAK}`);
      }
      // point deconstruction and material reclamation use the same ID to prevent accidentally missing the points
      const pointValues = techwebItemPointCheck(item.type);
      if (pointValues) {
        anything = true;
        l.push(`<div class='statusDisplay'>${RDSCREEN_NOBREAK}`);
        if (R.deconstructedItems.get(item.type)) {
          l.push("<span class='linkOff'>Point Deconstruction</span>");
          l.push("This item's points have already been claimed.");
        } else {
          l.push(rdLink("Point Deconstruction", { deconstruct: RESEARCH_MATERIAL_RECLAMATION_ID }));
          l.push(`This item is worth: <BR>${techwebPointDisplayGeneric(pointValues)}!`);
        }
        l.push(`</div>${RDSCREEN_NOBREAK}`);
      }
      if (!(item.resistanceFlags & INDESTRUCTIBLE)) {
        const materials = Object.entries(item.materials ?? {});
        l.push(`<div class='statusDisplay'>${rdLink(materials.length ? "Material Reclamation" : "Destroy Item", { deconstruct: RESEARCH_MATERIAL_RECLAMATION_ID })}`);
        for (const [M, n] of materials) l.push(`* ${e(callMaterialName(M))} x ${n}`);
        l.push(`</div>${RDSCREEN_NOBREAK}`);
        anything = true;
      }
      if (!anything) l.push("Nothing!");
      l.push("</div>");
    }
    return l;
  }

  uiTechweb(): string[] {
    const R = this.storedResearch;
    const l: string[] = [];
    if (this.uiMode !== RdConsoleUiMode.List) {
      const columns = new Map<number, string[]>();
      let maxTier = 0;
      for (const [id, tier] of R.tiers) {
        const node = SSresearch.techwebNodeById(id);
        if (!columns.has(tier)) columns.set(tier, []);
        columns.get(tier)!.push(...this.uiTechwebSingleNode(node, true, tier !== 1));
        maxTier = Math.max(maxTier, tier);
      }
      l.push(`<table><tr><th align='left'>Researched</th><th align='left'>Available</th><th align='left'>Future</th></tr><tr>${RDSCREEN_NOBREAK}`);
      if (maxTier) {
        for (let tier = 0; tier <= maxTier; tier++) {
          l.push(`<td valign='top'>${RDSCREEN_NOBREAK}`);
          l.push(...(columns.get(tier) ?? []));
          l.push(`</td>${RDSCREEN_NOBREAK}`);
        }
      }
      l.push(`</tr></table>${RDSCREEN_NOBREAK}`);
    } else {
      // This could probably be optimized a bit later.
      const res: TechwebNode[] = [];
      const avail: TechwebNode[] = [];
      const unavail: TechwebNode[] = [];
      for (const v of R.researchedNodes) res.push(SSresearch.techwebNodeById(v));
      for (const v of R.availableNodes) if (!R.researchedNodes.has(v)) avail.push(SSresearch.techwebNodeById(v));
      for (const v of R.visibleNodes) if (!R.availableNodes.has(v)) unavail.push(SSresearch.techwebNodeById(v));
      l.push(`<h2>Technology Nodes:</h2>${RDSCREEN_NOBREAK}`);
      l.push("<div><h3>Available for Research:</h3>");
      for (const N of avail) {
        const notUnlocked = R.availableNodes.has(N.id!) && !R.researchedNodes.has(N.id!);
        const hasPoints = R.canAfford(N.getPrice(R));
        const researchHref = notUnlocked ? (hasPoints ? rdLink("Research", { research_node: N.id }) : "<span class='linkOff bad'>Not Enough Points</span>") : "";
        l.push(`${rdLink(e(N.displayName), { view_node: N.id, back_screen: this.screen })}${researchHref}`);
      }
      l.push("</div><div><h3>Locked Nodes:</h3>");
      for (const N of unavail) l.push(rdLink(e(N.displayName), { view_node: N.id, back_screen: this.screen }));
      l.push("</div><div><h3>Researched Nodes:</h3>");
      for (const N of res) l.push(rdLink(e(N.displayName), { view_node: N.id, back_screen: this.screen }));
      l.push(`</div>${RDSCREEN_NOBREAK}`);
    }
    return l;
  }

  uiTechwebSingleNode(node: TechwebNode, selflink = true, minimal = false): string[] {
    const R = this.storedResearch;
    const l: string[] = [];
    if (R.hiddenNodes.has(node.id!)) return l;
    let displayName = e(node.displayName);
    if (selflink) displayName = rdLink(displayName, { view_node: node.id, back_screen: this.screen });
    l.push(`<div class='statusDisplay technode'><b>${displayName}</b> ${RDSCREEN_NOBREAK}`);
    if (minimal) l.push(`<br>${e(node.description)}`);
    else {
      if (R.researchedNodes.has(node.id!)) l.push("<span class='linkOff'>Researched</span>");
      else if (R.availableNodes.has(node.id!)) {
        if (R.canAfford(node.getPrice(R))) l.push(`<BR>${rdLink(node.priceDisplay(R), { research_node: node.id })}`);
        else l.push(`<BR><span class='linkOff'>${node.priceDisplay(R)}</span>`); // gray - too expensive
      } else l.push(`<BR><span class='linkOff bad'>${node.priceDisplay(R)}</span>`); // red - missing prereqs
      if (this.uiMode === RdConsoleUiMode.Normal) {
        l.push(e(node.description));
        for (const i of node.designIds) {
          const D = SSresearch.techwebDesignById(i);
          l.push(`<span data-tooltip='${e(D.name)}'>${rdLink(designIcon(D), { view_design: i, back_screen: this.screen })}</span>${RDSCREEN_NOBREAK}`);
        }
      }
    }
    l.push(`</div>${RDSCREEN_NOBREAK}`);
    return l;
  }

  uiTechwebNodeview(): string[] {
    const selectedNode = this.selectedNodeId ? SSresearch.techwebNodeById(this.selectedNodeId) : null;
    if (!selectedNode) return [TEXT_NO_SNODE];
    const l: string[] = [];
    // the original appends the error to a list it then throws away
    if (this.storedResearch.hiddenNodes.has(selectedNode.id!)) return [];
    l.push(`<table><tr>${RDSCREEN_NOBREAK}`);
    if (selectedNode.prereqIds.length) l.push(`<th align='left'>Requires</th>${RDSCREEN_NOBREAK}`);
    l.push(`<th align='left'>Current Node</th>${RDSCREEN_NOBREAK}`);
    if (selectedNode.unlockIds.length) l.push(`<th align='left'>Unlocks</th>${RDSCREEN_NOBREAK}`);
    l.push(`</tr><tr>${RDSCREEN_NOBREAK}`);
    if (selectedNode.prereqIds.length) {
      l.push(`<td valign='top'>${RDSCREEN_NOBREAK}`);
      for (const i of selectedNode.prereqIds) l.push(...this.uiTechwebSingleNode(SSresearch.techwebNodeById(i)));
      l.push(`</td>${RDSCREEN_NOBREAK}`);
    }
    l.push(`<td valign='top'>${RDSCREEN_NOBREAK}`);
    l.push(...this.uiTechwebSingleNode(selectedNode, false));
    l.push(`</td>${RDSCREEN_NOBREAK}`);
    if (selectedNode.unlockIds.length) {
      l.push(`<td valign='top'>${RDSCREEN_NOBREAK}`);
      for (const i of selectedNode.unlockIds) l.push(...this.uiTechwebSingleNode(SSresearch.techwebNodeById(i)));
      l.push(`</td>${RDSCREEN_NOBREAK}`);
    }
    l.push(`</tr></table>${RDSCREEN_NOBREAK}`);
    return l;
  }

  uiTechwebDesignview(): string[] {
    const D = this.selectedDesignId ? SSresearch.techwebDesignById(this.selectedDesignId) : null;
    if (!D) return [TEXT_NO_SDESIGN];
    const R = this.storedResearch;
    const l: string[] = [`<div><table><tr><td>${designIcon(D)}</td><td><b>${e(D.name)}</b></td></tr></table>${RDSCREEN_NOBREAK}`];
    if (D.buildType) {
      const lathes: string[] = [];
      const machine = (tip: string, path: string) => `<span data-tooltip='${tip}'>${iconOf(path)}</span>${RDSCREEN_NOBREAK}`;
      if (D.buildType & IMPRINTER) {
        lathes.push(machine("Circuit Imprinter", "/obj/machinery/rnd/production/circuit_imprinter"));
        if (this.linkedImprinter && R.researchedDesigns.has(D.id)) l.push(rdLink("Imprint", { search: 1, type: "imprint", to_search: D.name }));
      }
      if (D.buildType & PROTOLATHE) {
        lathes.push(machine("Protolathe", "/obj/machinery/rnd/production/protolathe"));
        if (this.linkedLathe && R.researchedDesigns.has(D.id)) l.push(rdLink("Construct", { search: 1, type: "proto", to_search: D.name }));
      }
      if (D.buildType & AUTOLATHE) lathes.push(machine("Autolathe", "/obj/machinery/autolathe"));
      if (D.buildType & MECHFAB) lathes.push(machine("Exosuit Fabricator", "/obj/machinery/mecha_part_fabricator"));
      if (D.buildType & BIOGENERATOR) lathes.push(machine("Biogenerator", "/obj/machinery/biogenerator"));
      if (D.buildType & LIMBGROWER) lathes.push(machine("Limbgrower", "/obj/machinery/limbgrower"));
      if (D.buildType & SMELTER) lathes.push(machine("Smelter", "/obj/machinery/mineral/processing_unit"));
      l.push("Construction types:");
      l.push(...lathes);
      l.push("");
    }
    l.push("Required materials:");
    for (const [M, n] of Object.entries({ ...D.materials, ...D.reagentsList })) l.push(`* ${e(callMaterialName(M))} x ${n}`);
    l.push("Unlocked by:");
    for (const i of D.unlockedBy) l.push(...this.uiTechwebSingleNode(SSresearch.techwebNodeById(i)));
    l.push(`${RDSCREEN_NOBREAK}</div>`);
    return l;
  }

  /** generate_ui(): Fuck TGUI. */
  generateUi() {
    const ui = [...this.uiHeader()];
    if (this.locked) ui.push(...this.uiLocked());
    else {
      const screens: Partial<Record<RdScreen, () => string[]>> = {
        [RdScreen.Menu]: () => this.uiMainMenu(),
        [RdScreen.Techweb]: () => this.uiTechweb(),
        [RdScreen.TechwebNodeview]: () => this.uiTechwebNodeview(),
        [RdScreen.TechwebDesignview]: () => this.uiTechwebDesignview(),
        [RdScreen.DesignDisk]: () => this.uiDesigndisk(),
        [RdScreen.DesignDiskUpload]: () => this.uiDesigndiskUpload(),
        [RdScreen.TechDisk]: () => this.uiTechdisk(),
        [RdScreen.Deconstruct]: () => this.uiDeconstruct(),
        [RdScreen.Protolathe]: () => this.uiProtolathe(),
        [RdScreen.ProtolatheCategoryView]: () => this.uiProtolatheCategoryView(),
        [RdScreen.ProtolatheMaterials]: () => this.uiProtolatheMaterials(),
        [RdScreen.ProtolatheChemicals]: () => this.uiProtolatheChemicals(),
        [RdScreen.ProtolatheSearch]: () => this.uiProtolatheSearch(),
        [RdScreen.Imprinter]: () => this.uiCircuit(),
        [RdScreen.ImprinterCategoryView]: () => this.uiCircuitCategoryView(),
        [RdScreen.ImprinterMaterials]: () => this.uiCircuitMaterials(),
        [RdScreen.ImprinterChemicals]: () => this.uiCircuitChemicals(),
        [RdScreen.ImprinterSearch]: () => this.uiCircuitSearch(),
        [RdScreen.Settings]: () => this.uiSettings(),
        [RdScreen.DeviceLinking]: () => this.uiDeviceLinking(),
      };
      ui.push(...(screens[this.screen as RdScreen]?.() ?? []));
    }
    return rdJoin(ui);
  }

  uiTitle() {
    return this.name;
  }
  uiData() {
    return { html: this.generateUi() };
  }

  async uiAct(user: Mob, action: string, ls: Record<string, unknown>) {
    if (action !== "topic") return false;
    // a topic that stops part way (a say() and return, or a runtime) doesn't refresh the window
    if (await this.topic(user, ls)) this.updateUsrDialog();
    return true;
  }

  /** Topic(): false where the original returns early */
  async topic(usr: Mob, ls: Record<string, unknown>): Promise<boolean> {
    addFingerprint(this, usr);
    if (ls.switch_screen !== undefined) {
      this.back = this.screen;
      this.screen = Number(ls.switch_screen);
    }
    if (ls.ui_mode) this.uiMode = Number(ls.ui_mode);
    if (ls.lock_console) {
      if (this.objFlags & EMAGGED) {
        usr.toChat("<span class='boldwarning'>Security protocol error: Unable to lock.</span>");
        return false;
      }
      if (this.allowed(usr)) this.lockConsole(usr);
      else usr.toChat("<span class='boldwarning'>Unauthorized Access.</span>");
    }
    if (ls.unlock_console) {
      if (this.allowed(usr)) this.unlockConsole(usr);
      else usr.toChat("<span class='boldwarning'>Unauthorized Access.</span>");
    }
    if (ls.find_device) {
      this.syncRDevices();
      this.say("Resynced with nearby devices.");
    }
    if (ls.back_screen) this.back = Number(ls.back_screen);
    if (ls.build) {
      // Causes the Protolathe to build something.
      if (!live(this.linkedLathe)) return this.say("No Protolathe Linked!"), false;
      if (this.linkedLathe.busy) this.say("Warning: Protolathe busy!");
      else this.linkedLathe.userTryPrintId(String(ls.build), ls.amount, usr);
    }
    if (ls.imprint) {
      if (!live(this.linkedImprinter)) return this.say("No Circuit Imprinter Linked!"), false;
      if (this.linkedImprinter.busy) this.say("Warning: Imprinter busy!");
      else this.linkedImprinter.userTryPrintId(String(ls.imprint), undefined, usr);
    }
    if (ls.category) this.selectedCategory = String(ls.category);
    if (ls.disconnect) {
      // The R&D console disconnects with a specific device.
      switch (ls.disconnect) {
        case "destroy":
          if (!live(this.linkedDestroy)) return this.say("No Destructive Analyzer Linked!"), false;
          this.linkedDestroy.linkedConsole = null;
          this.linkedDestroy = null;
          break;
        case "lathe":
          if (!live(this.linkedLathe)) return this.say("No Protolathe Linked!"), false;
          this.linkedLathe.linkedConsole = null;
          this.linkedLathe = null;
          break;
        case "imprinter":
          if (!live(this.linkedImprinter)) return this.say("No Circuit Imprinter Linked!"), false;
          this.linkedImprinter.linkedConsole = null;
          this.linkedImprinter = null;
          break;
      }
    }
    if (ls.eject_design) {
      // Eject the design disk.
      if (!this.dDisk) return false; // d_disk.forceMove() on nothing
      this.ejectDisk("design");
      this.screen = RdScreen.Menu;
      this.say("Ejecting Design Disk");
    }
    if (ls.eject_tech) {
      // Eject the technology disk.
      if (!this.tDisk) return false;
      this.ejectDisk("tech");
      this.screen = RdScreen.Menu;
      this.say("Ejecting Technology Disk");
    }
    if (ls.deconstruct) {
      if (!live(this.linkedDestroy)) return this.say("No Destructive Analyzer Linked!"), false;
      if (!(await this.linkedDestroy.userTryDeconId(String(ls.deconstruct), usr))) this.say("Destructive analysis failed!");
    }
    // Protolathe Materials
    if (ls.disposeP) {
      // Causes the protolathe to dispose of a single reagent (all of it)
      if (!live(this.linkedLathe)) return this.say("No Protolathe Linked!"), false;
      this.linkedLathe.reagents.delReagent(String(ls.disposeP));
    }
    if (ls.disposeallP) {
      // Causes the protolathe to dispose of all it's reagents.
      if (!live(this.linkedLathe)) return this.say("No Protolathe Linked!"), false;
      this.linkedLathe.reagents.clear();
    }
    if (ls.ejectsheet) {
      // Causes the protolathe to eject a sheet of material
      if (!live(this.linkedLathe)) return this.say("No Protolathe Linked!"), false;
      if (!this.linkedLathe.remoteMats.matContainer) return this.say("No material storage linked to protolathe!"), false;
      // eject_sheets() gets the material's id, not the material, and retrieve_sheets() runtimes reading its sheet type
      return false;
    }
    // Circuit Imprinter Materials
    if (ls.disposeI) {
      if (!live(this.linkedImprinter)) return this.say("No Circuit Imprinter Linked!"), false;
      this.linkedImprinter.reagents.delReagent(String(ls.disposeI));
    }
    if (ls.disposeallI) {
      if (!live(this.linkedImprinter)) return this.say("No Circuit Imprinter Linked!"), false;
      this.linkedImprinter.reagents.clear();
    }
    if (ls.imprinter_ejectsheet) {
      if (!live(this.linkedImprinter)) return this.say("No Circuit Imprinter Linked!"), false;
      if (!this.linkedImprinter.remoteMats.matContainer) return this.say("No material storage linked to circuit imprinter!"), false;
      // the same runtime as the protolathe's
      return false;
    }
    if (ls.disk_slot) this.diskSlotSelected = Number(ls.disk_slot);
    if (ls.research_node) {
      // honestly should call them out for href exploiting :^)
      if (!this.researchControl) return false;
      if (!SSresearch.webFor(this).availableNodes.has(String(ls.research_node))) return false; // Nope!
      this.researchNode(String(ls.research_node), usr);
    }
    if ("clear_tech" in ls) {
      // Erase la on the technology disk. (ls["clear_tech"] is "0": a non-empty string)
      if (!live(this.tDisk)) return this.say("No Technology Disk Inserted!"), false;
      this.tDisk.storedResearch.destroy();
      this.tDisk.storedResearch = new Techweb();
      this.say("Wiping technology disk.");
    }
    if (ls.copy_tech) {
      // Copy some technology la from the research holder to the disk.
      if (!live(this.tDisk)) return this.say("No Technology Disk Inserted!"), false;
      this.storedResearch.copyResearchTo(this.tDisk.storedResearch);
      this.screen = RdScreen.TechDisk;
      this.say("Downloading to technology disk.");
    }
    if ("clear_design" in ls) {
      // Erases la on the design disk.
      if (!live(this.dDisk)) return this.say("No Design Disk Inserted!"), false;
      const n = Number(ls.clear_design);
      if (!n) {
        for (let i = 1; i <= this.dDisk.maxBlueprints; i++) {
          this.dDisk.blueprints[i - 1] = null;
          this.say("Wiping design disk.");
        }
      } else {
        const D = this.dDisk.blueprints[n - 1];
        if (!D) return false; // D.name on an empty slot
        this.say(`Wiping design ${D.name} from design disk.`);
        this.dDisk.blueprints[n - 1] = null;
      }
    }
    if (ls.search) {
      // Search for designs with name matching pattern
      this.searchstring = String(ls.to_search ?? "");
      this.searchtype = String(ls.type ?? "");
      this.rescanViews();
      this.screen = this.searchtype === "proto" ? RdScreen.ProtolatheSearch : RdScreen.ImprinterSearch;
    }
    if ("updt_tech" in ls) {
      // Uple the research holder with information from the technology disk.
      if (!live(this.tDisk)) return this.say("No Technology Disk Inserted!"), false;
      this.say("Uploading technology disk.");
      this.tDisk.storedResearch.copyResearchTo(this.storedResearch);
    }
    if (ls.copy_design) {
      // Copy design from the research holder to the design disk.
      if (!live(this.dDisk)) return this.say("No Design Disk Inserted!"), false;
      const slot = Number(ls.copy_design);
      const D = SSresearch.techwebDesigns.get(String(ls.copy_design_ID)) ?? null;
      if (D) {
        let autolatheFriendly = true;
        const dropImported = () => {
          if (D.category) D.category = D.category.filter((c) => c !== "Imported");
        };
        if (Object.keys(D.reagentsList).length) {
          autolatheFriendly = false;
          dropImported();
        } else {
          for (const x of Object.keys(D.materials)) {
            if (x !== "/datum/material/iron" && x !== "/datum/material/glass") {
              autolatheFriendly = false;
              dropImported();
            }
          }
        }
        // Specifically excludes circuit imprinter and mechfab
        if (D.buildType & (AUTOLATHE | PROTOLATHE | CRAFTLATHE)) {
          D.buildType = autolatheFriendly ? D.buildType | AUTOLATHE : D.buildType;
          D.category ??= [];
          if (!D.category.includes("Imported")) D.category.push("Imported");
        }
        this.dDisk.blueprints[slot - 1] = D;
      }
      this.screen = RdScreen.DesignDisk;
    }
    if (ls.eject_item) {
      // Eject the item inside the destructive analyzer.
      if (!live(this.linkedDestroy)) return this.say("No Destructive Analyzer Linked!"), false;
      if (this.linkedDestroy.busy) usr.toChat("<span class='danger'>The destructive analyzer is busy at the moment.</span>");
      else if (this.linkedDestroy.loadedItem) {
        this.linkedDestroy.unloadItem();
        this.screen = RdScreen.Menu;
      }
    }
    if (ls.view_node) {
      this.selectedNodeId = String(ls.view_node);
      this.screen = RdScreen.TechwebNodeview;
    }
    if (ls.view_design) {
      this.selectedDesignId = String(ls.view_design);
      this.screen = RdScreen.TechwebDesignview;
    }
    if ("updt_design" in ls) {
      // Uploads a design from disk to the techweb.
      if (!live(this.dDisk)) return this.say("No design disk found."), false;
      const n = Number(ls.updt_design);
      if (!n) {
        for (const D of this.dDisk.blueprints) if (D) this.storedResearch.addDesign(D, true);
      } else this.storedResearch.addDesign(this.dDisk.blueprints[n - 1] ?? null, true);
    }
    return true;
  }

  /** eject_disk() */
  ejectDisk(type: "design" | "tech") {
    if (type === "design" && this.dDisk) {
      this.dDisk.forceMove(this.getTurf());
      this.dDisk = null;
    }
    if (type === "tech" && this.tDisk) {
      this.tDisk.forceMove(this.getTurf());
      this.tDisk = null;
    }
  }
}

/** /obj/machinery/computer/rdconsole/production: no research */
export class ProductionRndConsole extends RndConsole {
  override type = "/obj/machinery/computer/rdconsole/production";
  override researchControl = false;
}

/** /obj/machinery/computer/rdconsole/robotics: robotics access instead of toxins */
export class RoboticsRndConsole extends RndConsole {
  override type = "/obj/machinery/computer/rdconsole/robotics";
  constructor() {
    super();
    this.reqAccess = null;
    this.reqAccessTxt = "29";
  }
}

registerType("/obj/machinery/computer/rdconsole", RndConsole);
registerType("/obj/machinery/computer/rdconsole/production", ProductionRndConsole);
registerType("/obj/machinery/computer/rdconsole/robotics", RoboticsRndConsole);
