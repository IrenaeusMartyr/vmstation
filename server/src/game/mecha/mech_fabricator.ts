// game/mecha/mech_fabricator.dm: the exosuit fabricator. Its own exofab techweb (synchronised from an R&D console
// within 7 tiles), its own material container fed sheets at a chosen count, and a browse window of part sets, parts
// and a build queue. Parts cost less with better micro-lasers and build faster with better manipulators, and come
// out on the side it faces, made of what they cost. An emag clears its access with a show of database errors
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { EMAGGED } from "../../engine/obj";
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { ACTIVE_POWER_USE, BROKEN, IDLE_POWER_USE, Machinery, NOPOWER } from "../machinery/machinery";
import { componentParts } from "../machinery/construction";
import { MaterialContainer } from "../components/material_container";
import { getMaterialRef, type Material, MINERAL_MATERIAL_AMOUNT } from "../materials";
import { type Design, exofabTechweb, MECHFAB, SSresearch, type Techweb } from "../research/techweb";
import type { UIHost } from "../ui";

const ACCESS_ROBOTICS = 29;
const link = (label: string, p: Record<string, unknown>, cls = "") => `<a href='#'${cls ? ` class='${cls}'` : ""} data-act='topic' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
const ratingOf = (I: Item) => Number((I as Item & { rating?: number }).rating ?? initial(I.type, "rating")) || 1;

export class MechFabricator extends Machinery implements UIHost {
  override type = "/obj/machinery/mecha_part_fabricator";
  uiKind = "browse";
  uiSize: [number, number] = [1000, 430];
  override idlePowerUsage = 20;
  override activePowerUsage = 5000;
  timeCoeff = 1;
  componentCoeff = 1;
  storedResearch!: Techweb;
  sync = 0;
  partSet: string | null = null;
  beingBuilt: Design | null = null;
  queue: Design[] = [];
  processingQueue = 0;
  screen = "main";
  temp: string | null = null;
  partSets = ["Cyborg", "Ripley", "Firefighter", "Odysseus", "Gygax", "Durand", "H.O.N.K", "Phazon", "Exosuit Equipment", "Exosuit Ammunition", "Cyborg Upgrade Modules", "Misc"];
  readonly matContainer = new MaterialContainer(this, ["/datum/material/iron", "/datum/material/glass", "/datum/material/silver", "/datum/material/gold", "/datum/material/diamond", "/datum/material/plasma", "/datum/material/uranium", "/datum/material/bananium", "/datum/material/titanium", "/datum/material/bluespace"], 0, true, ["/obj/item/stack"], (user) => this.isInsertionReady(user), (t, id, amt) => this.afterMaterialInsert(t, id, amt));

  constructor() {
    super();
    this.reqAccess = [ACCESS_ROBOTICS];
  }

  override initialize() {
    this.matContainer.preciseInsertion = true;
    this.storedResearch = exofabTechweb();
    super.initialize();
  }

  override destroy() {
    this.storedResearch?.destroy();
    super.destroy();
  }

  refreshParts() {
    let T = 0;
    // maximum stocking amount (default 300000, 600000 at T4)
    for (const M of componentParts(this)) if (M.isType("/obj/item/stock_parts/matter_bin")) T += ratingOf(M);
    this.matContainer.maxAmount = 200000 + T * 50000;
    // resources adjustment coefficient (1 -> 0.85 -> 0.7 -> 0.55)
    T = 1.15;
    for (const Ma of componentParts(this)) if (Ma.isType("/obj/item/stock_parts/micro_laser")) T -= ratingOf(Ma) * 0.15;
    this.componentCoeff = T;
    // building time adjustment coefficient (1 -> 0.8 -> 0.6)
    T = -1;
    for (const Ml of componentParts(this)) if (Ml.isType("/obj/item/stock_parts/manipulator")) T += ratingOf(Ml);
    this.timeCoeff = Math.round((1 - (1 * T) / 5) * 100) / 100;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads: Storing up to <b>${this.matContainer.maxAmount}</b> material units.<br>Material consumption at <b>${this.componentCoeff * 100}%</b>.<br>Build time reduced by <b>${100 - this.timeCoeff * 100}%</b>.</span>`);
    return l;
  }

  private sleep(ms: number) {
    return new Promise<void>((r) => this.addTimer(r, ms));
  }

  override emagAct(_user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    this.objFlags |= EMAGGED;
    this.reqAccess = [];
    void (async () => {
      this.say("DB error [Code 0x00F1]");
      await this.sleep(1000);
      this.say("Attempting auto-repair...");
      await this.sleep(1500);
      this.say("User DB corrupted [Code 0x00FA]. Truncating data structure...");
      await this.sleep(3000);
      this.say("User DB truncated. Please contact your Nanotrasen system operator for future assistance.");
    })();
    return true;
  }

  /** output_parts_list() */
  outputPartsList(setName: string | null) {
    let output = "";
    for (const v of this.storedResearch.researchedDesigns) {
      const D = SSresearch.techwebDesignById(v);
      if (!(D.buildType & MECHFAB)) continue;
      if (!setName || !D.category?.includes(setName)) continue;
      output += `<div class='part'>${this.outputPartInfo(D)}<br>[`;
      if (this.checkResources(D)) output += `${link("Build", { part: D.id })} | `;
      output += `${link("Add to queue", { add_to_queue: D.id })}][${link("?", { part_desc: D.id })}]</div>`;
    }
    return output;
  }

  /** output_part_info(): initial(D.name) of a datum instance is its type's name */
  outputPartInfo(D: Design) {
    return `${e(D.name)} (Cost: ${this.outputPartCost(D)}) ${this.getConstructionTimeWCoeff(D) / 1000}sec`;
  }

  outputPartCost(D: Design) {
    let i = 0;
    let output = "";
    for (const c of Object.keys(D.materials)) {
      output += `${i ? " | " : ""}${this.getResourceCostWCoeff(D, c)} ${e(getMaterialRef(c)?.name ?? c)}`;
      i++;
    }
    return output;
  }

  outputAvailableResources() {
    let output = "";
    for (const [M, amount] of this.matContainer.materials) {
      output += `<span class="res_name">${e(M.name)}: </span>${amount} cm&sup3;`;
      if (amount >= MINERAL_MATERIAL_AMOUNT) {
        output += `<span style='font-size:80%;'>- Remove [${link("1", { remove_mat: 1, material: M.path })}]`;
        if (amount >= MINERAL_MATERIAL_AMOUNT * 10) output += ` | [${link("10", { remove_mat: 10, material: M.path })}]`;
        output += ` | [${link("All", { remove_mat: 50, material: M.path })}]</span>`;
      }
      output += "<br/>";
    }
    return output;
  }

  getResourcesWCoeff(D: Design) {
    const resources = new Map<string, number>();
    for (const R of Object.keys(D.materials)) resources.set(R, this.getResourceCostWCoeff(D, R));
    return resources;
  }

  checkResources(D: Design) {
    if (Object.keys(D.reagentsList).length) return false; // No reagents storage - no reagent designs.
    return this.matContainer.hasMaterials(this.getResourcesWCoeff(D));
  }

  /** build_part() */
  async buildPart(D: Design) {
    this.beingBuilt = D;
    this.desc = `It's building a ${D.name}.`;
    const resCoef = this.getResourcesWCoeff(D);
    this.matContainer.useMaterials(resCoef);
    const overlay = { icon: this.icon, state: "fab-active" };
    this.addOverlay(overlay);
    this.usePower = ACTIVE_POWER_USE;
    this.updateUsrDialog();
    await this.sleep(this.getConstructionTimeWCoeff(D));
    this.usePower = IDLE_POWER_USE;
    this.cutOverlay(overlay);
    this.desc = String(initial(this.type, "desc") ?? "Nothing is being built.");
    const location = this.getTurf()?.getStep(this.dir) ?? null;
    const I = world.spawn<Item>(D.buildPath!, location);
    I.materials = Object.fromEntries(resCoef);
    this.say(`The ${I.name} is complete.`);
    this.beingBuilt = null;
    this.updateUsrDialog();
    return true;
  }

  /** add_part_set_to_queue() */
  addPartSetToQueue(setName: string) {
    if (!this.partSets.includes(setName)) return;
    for (const v of this.storedResearch.researchedDesigns) {
      const D = SSresearch.techwebDesignById(v);
      if (D.buildType & MECHFAB && D.category?.includes(setName)) this.addToQueue(D);
    }
  }

  addToQueue(D: Design | null) {
    if (D) this.queue.push(D);
    return this.queue.length;
  }

  removeFromQueue(index: number) {
    if (!Number.isInteger(index) || index < 1 || index > this.queue.length) return false;
    this.queue.splice(index - 1, 1);
    return true;
  }

  /** process_queue() */
  async processQueue(): Promise<boolean | void> {
    let D: Design | undefined = this.queue[0];
    if (!D) {
      this.removeFromQueue(1);
      if (this.queue.length) return this.processQueue();
      return;
    }
    this.temp = null;
    while (D) {
      if (this.stat & (NOPOWER | BROKEN)) return false;
      if (!this.checkResources(D)) {
        this.say("Not enough resources. Queue processing stopped.");
        this.temp = `<span class='alert'>Not enough resources to build next part.</span><br>${link("Try again", { process_queue: 1 })} | ${link("Return", { clear_temp: 1 })}<a>`;
        return false;
      }
      this.removeFromQueue(1);
      await this.buildPart(D);
      D = this.queue[0];
    }
    this.say("Queue processing finished successfully.");
  }

  listQueue() {
    let output = "<b>Queue contains:</b>";
    if (!this.queue.length) output += "<br>Nothing";
    else {
      output += "<ol>";
      this.queue.forEach((D, idx) => {
        const i = idx + 1;
        output += `<li${!this.checkResources(D) ? " style='color: #f00;'" : ""}>`;
        output += `${e(String(initial(D.buildPath!, "name") ?? ""))} - `;
        output += `${i > 1 ? link("&uarr;", { queue_move: -1, index: i }, "arrow") : ""} `;
        output += `${i < this.queue.length ? link("&darr;", { queue_move: 1, index: i }, "arrow") : ""} `;
        output += `${link("Remove", { remove_from_queue: i })}</li>`;
      });
      output += "</ol>";
      output += `[${link("Process queue", { process_queue: 1 })} | ${link("Clear queue", { clear_queue: 1 })}]`;
    }
    return output;
  }

  /** sync(): from the first R&D console in view */
  async syncResearch() {
    this.temp = "Updating local R&D database...";
    this.updateUsrDialog();
    await this.sleep(3000); // only sleep if called by user
    for (const RDC of world.oview(this, 7)) {
      if (!RDC.isType("/obj/machinery/computer/rdconsole")) continue;
      (RDC as typeof RDC & { storedResearch: Techweb }).storedResearch.copyResearchTo(this.storedResearch);
      this.temp = "Processed equipment designs.<br>";
      // check if the tech coefficients have changed
      this.temp += link("Return", { clear_temp: 1 });
      this.updateUsrDialog();
      this.say("Successfully synchronized with R&D server.");
      return;
    }
    this.temp = `Unable to connect to local R&D Database.<br>Please check your connections and try again.<br>${link("Return", { clear_temp: 1 })}`;
    this.updateUsrDialog();
  }

  getResourceCostWCoeff(D: Design, resource: string, roundto = 1) {
    return Math.round(((D.materials[resource] ?? 0) * this.componentCoeff) / roundto) * roundto;
  }

  /** get_construction_time_w_coeff(): initial() of a datum instance's var is its type's */
  getConstructionTimeWCoeff(D: Design, roundto = 1) {
    return Math.round(((D.constructionTime ?? 0) * this.timeCoeff) / roundto) * roundto;
  }

  uiTitle() {
    return this.name;
  }

  override attackHand(user: Mob) {
    // ui_interact(): no window while the outlet is blocked
    const exit = this.getTurf()?.getStep(this.dir);
    if (exit?.density) {
      this.say("Error! Part outlet is obstructed.");
      return true;
    }
    return super.attackHand(user);
  }

  uiData() {
    let leftPart = "";
    if (this.temp) leftPart = this.temp;
    else if (this.beingBuilt) leftPart = `<TT>Building ${e(String(initial(this.beingBuilt.buildPath!, "name") ?? ""))}.<BR>\n\t\t\t\t\t\t\tPlease wait until completion...</TT>`;
    else if (this.screen === "main") {
      leftPart = `${this.outputAvailableResources()}<hr>`;
      leftPart += `${link("Sync with R&D servers", { sync: 1 })}<hr>`;
      for (const partSet of this.partSets) leftPart += `${link(e(partSet), { part_set: partSet })} - [${link("Add all parts to queue", { partset_to_queue: partSet })}]<br>`;
    } else if (this.screen === "parts") {
      leftPart += this.outputPartsList(this.partSet);
      leftPart += `<hr>${link("Return", { screen: "main" })}`;
    }
    const style = "<style>.res_name {font-weight: bold; text-transform: capitalize;} .red {color: #f00;} .part {margin-bottom: 10px;} .arrow {text-decoration: none; font-size: 10px;} td {vertical-align: top; padding: 5px;} h1 {font-size: 18px; margin: 5px 0px;}</style>";
    return { html: `${style}<table style='width: 100%;'><tr><td style='width: 65%; padding-right: 10px;'>${leftPart}</td><td style='width: 35%; background: #ccc;' id='queue'>${this.listQueue()}</td><tr></table>` };
  }

  private findDesign(T: string) {
    for (const v of this.storedResearch.researchedDesigns) {
      const D = SSresearch.techwebDesignById(v);
      if (D.buildType & MECHFAB && D.id === T) return D;
    }
    return null;
  }

  /** Topic(): the queue's own links only refresh the queue (update_queue_on_page()), which the window redraw covers */
  uiAct(_user: Mob, action: string, ls: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (ls.part_set) {
      const tpartSet = String(ls.part_set);
      if (tpartSet === "clear") this.partSet = null;
      else {
        this.partSet = tpartSet;
        this.screen = "parts";
      }
    }
    if (ls.part) {
      const D = this.findDesign(String(ls.part));
      if (D) {
        if (!this.processingQueue) void this.buildPart(D);
        else this.addToQueue(D);
      }
    }
    if (ls.add_to_queue) {
      this.addToQueue(this.findDesign(String(ls.add_to_queue)));
      return this.refreshed();
    }
    if (ls.remove_from_queue) {
      this.removeFromQueue(Number(ls.remove_from_queue));
      return this.refreshed();
    }
    if (ls.partset_to_queue) {
      this.addPartSetToQueue(String(ls.partset_to_queue));
      return this.refreshed();
    }
    if (ls.process_queue) void this.doProcessQueue();
    if (ls.clear_temp) this.temp = null;
    if (ls.screen) this.screen = String(ls.screen);
    if (ls.queue_move && ls.index) {
      const index = Number(ls.index);
      const newIndex = index + Number(ls.queue_move);
      if (Number.isInteger(index) && Number.isInteger(newIndex) && newIndex >= 1 && newIndex <= this.queue.length) {
        const a = this.queue[index - 1];
        this.queue[index - 1] = this.queue[newIndex - 1];
        this.queue[newIndex - 1] = a;
      }
      return this.refreshed();
    }
    if (ls.clear_queue) {
      this.queue = [];
      return this.refreshed();
    }
    if (ls.sync) void this.syncResearch();
    if (ls.part_desc) {
      const D = this.findDesign(String(ls.part_desc));
      if (D) this.temp = `<h1>${e(String(initial(D.buildPath!, "name") ?? ""))} description:</h1>\n\t\t\t\t\t\t\t\t${e(String(initial(D.buildPath!, "desc") ?? ""))}<br>\n\t\t\t\t\t\t\t\t${link("Return", { clear_temp: 1 })}\n\t\t\t\t\t\t\t\t`;
    }
    if (ls.remove_mat && ls.material) {
      const Mat = getMaterialRef(String(ls.material));
      if (Mat) this.matContainer.retrieveSheets(Number(ls.remove_mat), Mat);
    }
    this.updateUsrDialog();
    return true;
  }

  private refreshed() {
    this.updateUsrDialog();
    return true;
  }

  /** do_process_queue() */
  async doProcessQueue() {
    if (this.processingQueue || this.beingBuilt) return false;
    this.processingQueue = 1;
    await this.processQueue();
    this.processingQueue = 0;
    return true;
  }

  onDeconstruction() {
    this.matContainer.retrieveAll();
  }

  /** AfterMaterialInsert() */
  afterMaterialInsert(_typeInserted: string, idInserted: Material | null, _amountInserted: number) {
    const overlay = { icon: this.icon, state: `fab-load-${idInserted?.name ?? ""}` };
    this.addOverlay(overlay);
    this.addTimer(() => this.cutOverlay(overlay), 1000);
    this.updateUsrDialog();
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.defaultDeconstructionScrewdriver(user, "fab-o", "fab-idle", W)) return true;
    if (this.defaultDeconstructionCrowbar(user, W)) return true;
    // COMSIG_PARENT_ATTACKBY: the material container
    const r = this.matContainer.attackBy(W, user);
    if (r) return true;
    return super.attackBy(W, user, params);
  }

  /** is_insertion_ready() */
  isInsertionReady(user: Mob) {
    if (this.panelOpen) {
      user.toChat(`<span class='warning'>You can't load ${e(this.name)} while it's opened!</span>`);
      return false;
    }
    if (this.beingBuilt) {
      user.toChat(`<span class='warning'>The ${e(this.name)} is currently processing! Please wait until completion.</span>`);
      return false;
    }
    return true;
  }
}

registerType("/obj/machinery/mecha_part_fabricator", MechFabricator);
