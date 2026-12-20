// The biogenerator, from modules/hydroponics/biogenerator.dm.
// Produce goes in (or a plant bag's worth), activating it turns the lot into biomass (10 points per unit of
// nutriment, or 1 for produce without any, times the matter bins' productivity), and biomass buys whatever its
// own little techweb knows: every BIOGENERATOR design in the "initial" category, plus designs loaded from a
// design disk. Manipulators cut the cost. Reagent products go into the loaded container.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { DesignDisk } from "../research/disks";
import { registerType } from "../../engine/registry";
import { initial, resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { Machinery, BROKEN } from "../machinery/machinery";
import { componentParts } from "../machinery/construction";
import { GlassContainer } from "../reagents/containers";
import { updateUIs, type UIHost } from "../ui";
import { Grown } from "./grown";
import { sleep } from "../../engine/datum";

const pathOf = (v: unknown): string | null => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
const BIOGENERATOR = 1 << 5;
const BIOMASS = "/datum/material/biomass";

interface BioDesign {
  id: string;
  name: string;
  category: string[];
  cost: number;
  buildPath: string | null;
  makeReagents: Record<string, number>;
}
let allBio: Map<string, BioDesign> | null = null;
/** Every design a biogenerator could ever make, by id */
function bioDesigns(): Map<string, BioDesign> {
  if (allBio) return allBio;
  allBio = new Map();
  for (const p of subtypesOf("/datum/design")) {
    const v = resolvedVars(p);
    if (typeof v.id !== "string" || !(Number(v.buildType ?? 0) & BIOGENERATOR)) continue;
    const mats = (v.materials ?? {}) as Record<string, unknown>;
    const reag: Record<string, number> = {};
    for (const [k, n] of Object.entries((v.makeReagents ?? {}) as Record<string, unknown>)) reag[pathOf(k) ?? k] = Number(n);
    const bp = pathOf(v.buildPath);
    allBio.set(v.id, { id: v.id, name: String(v.name ?? v.id), category: Array.isArray(v.category) ? (v.category as unknown[]).map(String) : [], cost: Number(mats[BIOMASS] ?? 0), buildPath: bp && typeExists(bp) ? bp : null, makeReagents: reag });
  }
  return allBio;
}

export class Biogenerator extends Machinery implements UIHost {
  override type = "/obj/machinery/biogenerator";
  uiKind = "browse";
  uiSize: [number, number] = [350, 520];
  processing = false;
  beaker: GlassContainer | null = null;
  points = 0;
  menustat = "menu";
  efficiency = 0;
  productivity = 0;
  maxItems = 40;
  /** The specialised autounlocking techweb's designs */
  storedResearch = new Set<string>();
  showCategories = ["Food", "Botany Chemicals", "Organic Materials"];
  timesFiveCategories = ["Food", "Botany Chemicals"];

  override initialize() {
    super.initialize();
    for (const d of bioDesigns().values()) if (d.category.includes("initial")) this.storedResearch.add(d.id);
    this.refreshParts();
  }
  override contentsExplosion(severity: number, target?: Atom) {
    super.contentsExplosion(severity, target);
    this.beaker?.exAct(severity, target);
  }
  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    if (A !== this.beaker) return;
    this.beaker = null;
    this.updateIcon();
    updateUIs(this);
  }
  refreshParts() {
    let E = 0;
    let P = 0;
    let maxStorage = 40;
    for (const part of componentParts(this)) {
      const rating = Number(initial(part.type, "rating")) || 1;
      if (part.isType("/obj/item/stock_parts/matter_bin")) {
        P += rating;
        maxStorage = 40 * rating;
      } else if (part.isType("/obj/item/stock_parts/manipulator")) E += rating;
    }
    this.efficiency = E;
    this.productivity = P;
    this.maxItems = maxStorage;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads: Productivity at <b>${this.productivity * 100}%</b>.<br>Matter consumption reduced by <b>${this.efficiency * 25 - 25}</b>%.<br>Machine can hold up to <b>${this.maxItems}</b> pieces of produce.</span>`);
    return l;
  }
  override updateIconState() {
    if (this.panelOpen) this.iconState = "biogen-empty-o";
    else if (!this.beaker) this.iconState = "biogen-empty";
    else if (!this.processing) this.iconState = "biogen-stand";
    else this.iconState = "biogen-work";
  }
  grownInside() {
    return this.contents.filter((c): c is Grown => c instanceof Grown);
  }
  /** The screwdriver opens the panel and lets the container fall out */
  override screwdriverAct(user: Mob, tool: Item) {
    if (this.processing) return user.toChat("<span class='warning'>The biogenerator is currently processing.</span>"), true;
    const r = super.screwdriverAct(user, tool);
    if (this.panelOpen && this.beaker) {
      this.beaker.forceMove(this.getTurf());
      this.beaker = null;
      this.updateIcon();
    }
    return r;
  }
  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>) {
    if (user.intent === Intent.Harm) return super.attackBy(O, user, params);
    if (this.processing) return user.toChat("<span class='warning'>The biogenerator is currently processing.</span>"), true;
    if (O instanceof GlassContainer) {
      if (this.panelOpen) user.toChat("<span class='warning'>Close the maintenance panel first.</span>");
      else if (this.beaker) user.toChat("<span class='warning'>A container is already loaded into the machine.</span>");
      else if (user.transferItemTo(O, this)) {
        this.beaker = O;
        user.toChat("<span class='notice'>You add the container to the machine.</span>");
        this.updateIcon();
        updateUIs(this);
      }
      return true;
    }
    if (O.isType("/obj/item/storage/bag/plants")) {
      let i = this.grownInside().length;
      if (i >= this.maxItems) user.toChat("<span class='warning'>The biogenerator is already full! Activate it.</span>");
      else {
        for (const G of [...O.contents]) {
          if (i >= this.maxItems) break;
          if (!(G instanceof Grown)) continue;
          G.forceMove(this);
          i++;
        }
        if (i < this.maxItems) user.toChat("<span class='info'>You empty the plant bag into the biogenerator.</span>");
        else if (!O.contents.length) user.toChat("<span class='info'>You empty the plant bag into the biogenerator, filling it to its capacity.</span>");
        else user.toChat("<span class='info'>You fill the biogenerator to its capacity.</span>");
        O.updateIcon();
      }
      return true;
    }
    if (O instanceof Grown) {
      if (this.grownInside().length >= this.maxItems) user.toChat("<span class='warning'>The biogenerator is full! Activate it.</span>");
      else if (user.transferItemTo(O, this)) user.toChat(`<span class='info'>You put ${e(O.name)} in ${e(this.name)}</span>`);
      return true;
    }
    if (O.isType("/obj/item/disk/design_disk")) {
      user.visibleMessage(`${e(user.name)} begins to load the ${e(O.name)} in the ${e(this.name)}...`, `You begin to load a design from the ${e(O.name)}...`, "You hear the chatter of a floppy drive.");
      this.processing = true;
      void user.doAfter(1000, this).then((ok) => {
        if (ok) {
          for (const B of (O as DesignDisk).blueprints) if (B && bioDesigns().has(B.id)) this.storedResearch.add(B.id);
        }
        this.processing = false;
      });
      return true;
    }
    if (O.isTool("screwdriver") || O.isTool("crowbar")) return super.attackBy(O, user, params);
    user.toChat(`<span class='warning'>You cannot put this in ${e(this.name)}!</span>`);
    return true;
  }
  override attackHand(user: Mob) {
    if (this.stat & BROKEN || this.panelOpen) return false;
    return super.attackHand(user);
  }
  uiData() {
    let dat = "";
    const a = (label: string, act: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
    if (this.processing) dat += "<div class='statusDisplay'>Biogenerator is processing! Please wait...</div><BR>";
    else {
      const notes: Record<string, string> = { nopoints: "You do not have enough biomass to create products.<BR>Please, put growns into reactor and activate it.", complete: "Operation complete.", void: "Error: No growns inside.<BR>Please, put growns into reactor.", nobeakerspace: "Not enough space left in container. Unable to create product." };
      if (notes[this.menustat]) dat += `<div class='statusDisplay'>${notes[this.menustat]}</div>`;
      this.menustat = "menu";
      if (this.beaker) {
        dat += `<div class='statusDisplay'>Biomass: ${Math.round(this.points * 100) / 100} units.</div><BR>`;
        dat += a("Activate", "activate") + a("Detach Container", "detach");
        for (const cat of this.showCategories) {
          dat += `<h3>${cat}:</h3><div class='statusDisplay'>`;
          for (const id of this.storedResearch) {
            const D = bioDesigns().get(id);
            if (!D || !D.category.includes(cat)) continue;
            dat += `${e(D.name)}: ${a("Make", "create", { id, amount: 1 })}`;
            if (this.timesFiveCategories.includes(cat)) dat += a("x5", "create", { id, amount: 5 });
            if (D.buildPath?.startsWith("/obj/item/stack")) dat += a("x10", "create", { id, amount: 10 });
            dat += `(${Math.round((D.cost / Math.max(1, this.efficiency)) * 100) / 100})<br>`;
          }
          dat += "</div>";
        }
      } else dat += "<div class='statusDisplay'>No container inside, please insert container.</div>";
    }
    return { html: dat };
  }
  async activate(user: Mob) {
    if (user.stat !== Stat.Conscious || this.stat) return;
    if (this.processing) return user.toChat("<span class='warning'>The biogenerator is in the process of working.</span>");
    let S = 0;
    for (const I of this.grownInside()) {
      S += 5;
      const nut = I.reagents.amount("/datum/reagent/consumable/nutriment");
      this.points += nut < 0.1 ? 1 * this.productivity : nut * 10 * this.productivity;
      I.qdel();
    }
    if (!S) {
      this.menustat = "void";
      return;
    }
    this.processing = true;
    this.updateIcon();
    updateUIs(this);
    this.playSound("sound/machines/blender.ogg", 50, true);
    this.usePowerOnce(S * 30);
    await sleep(S + 15 / Math.max(1, this.productivity));
    this.processing = false;
    this.updateIcon();
    updateUIs(this);
  }
  checkCost(D: BioDesign, multiplier = 1): boolean {
    if (!D.cost) return false;
    const cost = (D.cost * multiplier) / Math.max(1, this.efficiency);
    if (cost > this.points) {
      this.menustat = "nopoints";
      return false;
    }
    this.points -= cost;
    this.updateIcon();
    return true;
  }
  checkContainerVolume(D: BioDesign, multiplier = 1): boolean {
    const sum = Object.values(D.makeReagents).reduce((a, n) => a + n, 0) * multiplier;
    if (this.beaker && this.beaker.reagents.total + sum > this.beaker.reagents.maxVolume) {
      this.menustat = "nobeakerspace";
      return false;
    }
    return true;
  }
  createProduct(D: BioDesign, amount: number): boolean {
    if (!this.beaker || !this.loc) return false;
    let made = false;
    if (D.buildPath?.startsWith("/obj/item/stack")) {
      if (!this.checkContainerVolume(D, amount) || !this.checkCost(D, amount)) return false;
      world.spawn(D.buildPath, this.getTurf(), { amount });
      for (const [R, n] of Object.entries(D.makeReagents)) this.beaker.reagents.add(R, n * amount);
      made = true;
    } else {
      for (let i = amount; i > 0; i--) {
        if (!this.checkContainerVolume(D) || !this.checkCost(D)) return made;
        if (D.buildPath) world.spawn(D.buildPath, this.loc);
        for (const [R, n] of Object.entries(D.makeReagents)) this.beaker.reagents.add(R, n);
        made = true;
      }
    }
    this.menustat = "complete";
    this.updateIcon();
    return made;
  }
  detach() {
    if (!this.beaker) return;
    this.beaker.forceMove(this.getTurf());
    this.beaker = null;
    this.updateIcon();
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.panelOpen) return false;
    if (action === "activate") void this.activate(user);
    else if (action === "detach") this.detach();
    else if (action === "create") {
      const amount = Math.min(10, Math.max(1, Number(params.amount) || 1));
      const id = String(params.id ?? "");
      if (!this.storedResearch.has(id)) return false;
      const D = bioDesigns().get(id);
      if (D) this.createProduct(D, amount);
    }
    return true;
  }
  override destroy() {
    this.beaker?.qdel();
    this.beaker = null;
    super.destroy();
  }
}

registerType("/obj/machinery/biogenerator", Biogenerator);
