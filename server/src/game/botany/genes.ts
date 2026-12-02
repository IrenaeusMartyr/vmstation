// The plant DNA manipulator and plant data disks, from modules/hydroponics/gene_modder.dm.
// Load a seed and a disk. Genes can be extracted onto the disk (the seed is destroyed, and core genes are capped
// by the machine's parts), removed from the seed (not core genes), core genes replaced from a disk, and reagent or
// trait genes inserted from a disk. Every change asks for confirmation first, and a modified seed is marked
// "experimental".
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { componentParts } from "../machinery/construction";
import { Silicon } from "../mobs/silicon";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Seed, CoreGene, ReagentGene, TraitGene, type PlantGene } from "./seeds";

/** /obj/item/disk/plantgene */
export class PlantGeneDisk extends Item {
  override type = "/obj/item/disk/plantgene";
  gene: PlantGene | null = null;
  readOnly = 0;
  override initialize() {
    super.initialize();
    this.pixelX = Math.floor(Math.random() * 11) - 5;
    this.pixelY = Math.floor(Math.random() * 11) - 5;
    this.updateIcon();
  }
  override buildOverlays() {
    return [{ icon: this.icon, state: "datadisk_gene", layer: 0.1 }];
  }
  updateName() {
    this.name = this.gene ? `${this.gene.getName()} (plant data disk)` : "plant data disk";
    this.changed();
  }
  override attackSelf(user: Mob) {
    this.readOnly = this.readOnly ? 0 : 1;
    user.toChat(`<span class='notice'>You flip the write-protect tab to ${this.readOnly ? "protected" : "unprotected"}.</span>`);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.gene?.is("/datum/plant_gene/core/potency")) l.push("<span class='notice'>Percent is relative to potency, not maximum volume of the plant.</span>");
    l.push(`The write-protect tab is set to ${this.readOnly ? "protected" : "unprotected"}.`);
    return l;
  }
}

const CORE_ORDER = ["/datum/plant_gene/core/potency", "/datum/plant_gene/core/yield", "/datum/plant_gene/core/production", "/datum/plant_gene/core/endurance", "/datum/plant_gene/core/lifespan", "/datum/plant_gene/core/weed_rate", "/datum/plant_gene/core/weed_chance"];

export class PlantGenes extends Machinery implements UIHost {
  override type = "/obj/machinery/plantgenes";
  uiKind = "browse";
  uiSize: [number, number] = [450, 600];
  seed: Seed | null = null;
  disk: PlantGeneDisk | null = null;
  coreGenes: PlantGene[] = [];
  reagentGenes: PlantGene[] = [];
  traitGenes: PlantGene[] = [];
  target: PlantGene | null = null;
  operation = "";
  maxPotency = 50;
  maxYield = 2;
  minProduction = 12;
  /** also caps lifespan */
  maxEndurance = 10;
  minWchance = 67;
  minWrate = 10;

  override initialize() {
    super.initialize();
    this.refreshParts();
  }
  /** RefreshParts(): better parts let you extract stronger core genes */
  refreshParts() {
    const base = (v: string) => Number(initial(this.type, v));
    for (const M of componentParts(this)) {
      const rating = Number(initial(M.type, "rating")) || 1;
      if (M.isType("/obj/item/stock_parts/manipulator")) {
        this.maxPotency = rating > 3 ? 95 : base("maxPotency") + rating ** 3;
        this.maxYield = base("maxYield") + rating * 2;
      } else if (M.isType("/obj/item/stock_parts/scanning_module")) {
        this.minProduction = rating > 3 ? 1 : 12 - rating * 3;
        this.maxEndurance = base("maxEndurance") + rating * 25;
      } else if (M.isType("/obj/item/stock_parts/micro_laser")) {
        this.minWrate = Math.floor(10 - rating * 2.5);
        this.minWchance = 67 - rating * 16;
      }
    }
    if (this.circuit?.startsWith("/obj/item/circuitboard/machine/plantgenes/vault")) {
      this.maxPotency = 100;
      this.maxYield = 10;
      this.minProduction = 1;
      this.maxEndurance = 100;
      this.minWchance = 0;
      this.minWrate = 0;
    }
  }
  override updateIconState() {
    this.iconState = this.stat & (BROKEN | NOPOWER) ? "dnamod-off" : "dnamod";
  }
  override buildOverlays() {
    const o = [];
    if (this.seed) o.push({ icon: this.icon, state: "dnamod-dna", layer: 0.1 });
    if (this.panelOpen) o.push({ icon: this.icon, state: "dnamod-open", layer: 0.2 });
    return o;
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (user instanceof Silicon) return super.attackBy(I, user, params);
    if (I instanceof Seed) {
      if (this.seed) user.toChat("<span class='warning'>A sample is already loaded into the machine!</span>");
      else if (user.unequip(I, true)) {
        this.insertSeed(I);
        user.toChat(`<span class='notice'>You add ${e(I.name)} to the machine.</span>`);
        openUI(user, this);
      }
      return true;
    }
    if (I instanceof PlantGeneDisk) {
      if (this.operation) return user.toChat("<span class='notice'>Please complete current operation.</span>"), true;
      this.ejectDisk(user);
      if (!user.transferItemTo(I, this)) return true;
      this.disk = I;
      user.toChat(`<span class='notice'>You add ${e(I.name)} to the machine.</span>`);
      openUI(user, this);
      return true;
    }
    return super.attackBy(I, user, params);
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  uiTitle() {
    return "Plant DNA Manipulator";
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this) || user instanceof Silicon;
  }
  uiData(_user: Mob) {
    const a = (label: string, act: string, params: Record<string, string> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
    const gid = (g: PlantGene) => String(this.seed?.genes.indexOf(g) ?? -1);
    if (this.operation) {
      if (!this.seed || (!this.target && this.operation !== "insert") || ((this.operation === "replace" || this.operation === "insert") && !this.disk?.gene)) {
        this.operation = "";
        this.target = null;
      } else {
        let dat = "<div class='line'><h3>Confirm Operation</h3></div>";
        dat += `<div class='statusDisplay'>Are you sure you want to ${this.operation} `;
        const t = this.target;
        switch (this.operation) {
          case "remove":
            dat += `<span class='highlight'>${e(t!.getName())}</span> gene from the <span class='highlight'>${e(this.seed.name)}</span>?<br>`;
            break;
          case "extract": {
            dat += `<span class='highlight'>${e(t!.getName())}</span> gene from the <span class='highlight'>${e(this.seed.name)}</span>?<br>`;
            dat += "<span class='bad'>The sample will be destroyed in process!</span>";
            if (t instanceof CoreGene) {
              const cap = this.extractCap(t);
              if (cap) dat += `<br><br>This device's extraction capabilities are currently limited to <span class='highlight'>${cap[0]}</span> ${cap[1]}. Target gene will be degraded to <span class='highlight'>${cap[0]}</span> ${cap[1]} on extraction.`;
            }
            break;
          }
          case "replace":
            dat += `<span class='highlight'>${e(t!.getName())}</span> gene with <span class='highlight'>${e(this.disk!.gene!.getName())}</span>?<br>`;
            break;
          case "insert":
            dat += `<span class='highlight'>${e(this.disk!.gene!.getName())}</span> gene into the <span class='highlight'>${e(this.seed.name)}</span>?<br>`;
            break;
        }
        dat += `</div><div class='line'>${a("Confirm", "op", { op: this.operation, gene: t ? gid(t) : "" })} ${a("Abort", "abort")}</div>`;
        return { html: dat };
      }
    }
    let dat = "<div class='statusDisplay'>";
    dat += `<div class='line'><div class='statusLabel'>Plant Sample:</div><div class='statusValue'>${a(this.seed ? e(this.seed.name) : "None", "eject_seed")}</div></div>`;
    const diskLabel = !this.disk ? "None" : !this.disk.gene ? "Empty Disk" : e(this.disk.gene.getName());
    dat += `<div class='line'><div class='statusLabel'>Data Disk:</div><div class='statusValue'>${a(diskLabel + (this.disk?.readOnly ? " (RO)" : ""), "eject_disk")}</div></div>`;
    dat += "<br></div>";
    if (this.seed) {
      const canInsert = !!this.disk?.gene && this.disk.gene.canAdd(this.seed);
      const canExtract = !!this.disk && !this.disk.readOnly;
      dat += "<div class='line'><h3>Core Genes</h3></div><div class='statusDisplay'><table>";
      for (const G of this.coreGenes) {
        dat += `<tr><td width='260px'>${e(G.getName())}</td><td>`;
        if (canExtract) dat += a("Extract", "op", { op: "extract", gene: gid(G) });
        if (canInsert && this.disk!.gene!.path === G.path) dat += a("Replace", "op", { op: "replace", gene: gid(G) });
        dat += "</td></tr>";
      }
      dat += "</table></div>";
      if (this.seed.yield !== -1) {
        dat += "<div class='line'><h3>Content Genes</h3></div><div class='statusDisplay'>";
        if (this.reagentGenes.length) {
          dat += "<table>";
          for (const G of this.reagentGenes) dat += `<tr><td width='260px'>${e(G.getName())}</td><td>${canExtract ? a("Extract", "op", { op: "extract", gene: gid(G) }) : ""}${a("Remove", "op", { op: "remove", gene: gid(G) })}</td></tr>`;
          dat += "</table>";
        } else dat += "No content-related genes detected in sample.<br>";
        dat += "</div>";
        if (canInsert && this.disk!.gene instanceof ReagentGene) dat += a(`Insert: ${e(this.disk!.gene.getName())}`, "op", { op: "insert" });
        dat += "<div class='line'><h3>Trait Genes</h3></div><div class='statusDisplay'>";
        if (this.traitGenes.length) {
          dat += "<table>";
          for (const G of this.traitGenes) dat += `<tr><td width='260px'>${e(G.getName())}</td><td>${canExtract ? a("Extract", "op", { op: "extract", gene: gid(G) }) : ""}${a("Remove", "op", { op: "remove", gene: gid(G) })}</td></tr>`;
          dat += "</table>";
        } else dat += "No trait-related genes detected in sample.<br>";
        if (canInsert && this.disk!.gene instanceof TraitGene) dat += a(`Insert: ${e(this.disk!.gene.getName())}`, "op", { op: "insert" });
        dat += "</div>";
      }
    } else dat += "<br>No sample found.<br><span class='highlight'>Please, insert a plant sample to use this device.</span>";
    return { html: dat };
  }
  /** The cap extraction puts on a core gene, if it's past it: [value, label] */
  extractCap(g: CoreGene): [number, string] | null {
    switch (g.path) {
      case "/datum/plant_gene/core/potency": return g.value > this.maxPotency ? [this.maxPotency, "potency"] : null;
      case "/datum/plant_gene/core/lifespan": return g.value > this.maxEndurance ? [this.maxEndurance, "lifespan"] : null;
      case "/datum/plant_gene/core/endurance": return g.value > this.maxEndurance ? [this.maxEndurance, "endurance"] : null;
      case "/datum/plant_gene/core/yield": return g.value > this.maxYield ? [this.maxYield, "yield"] : null;
      case "/datum/plant_gene/core/production": return g.value < this.minProduction ? [this.minProduction, "production"] : null;
      case "/datum/plant_gene/core/weed_rate": return g.value < this.minWrate ? [this.minWrate, "weed rate"] : null;
      case "/datum/plant_gene/core/weed_chance": return g.value < this.minWchance ? [this.minWchance, "weed chance"] : null;
    }
    return null;
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "eject_seed" && !this.operation) {
      if (this.seed) {
        this.seed.forceMove(this.getTurf());
        if (user.adjacent(this)) user.putInHands(this.seed);
        this.seed = null;
        this.updateGenes();
      } else {
        const I = user.getActiveHeld();
        if (I instanceof Seed && user.unequip(I, true)) {
          this.insertSeed(I);
          user.toChat(`<span class='notice'>You add ${e(I.name)} to the machine.</span>`);
        }
      }
      this.updateIcon();
    } else if (action === "eject_disk" && !this.operation) {
      const I = user.getActiveHeld();
      this.ejectDisk(user);
      if (I instanceof PlantGeneDisk && user.transferItemTo(I, this)) {
        this.disk = I;
        user.toChat(`<span class='notice'>You add ${e(I.name)} to the machine.</span>`);
      }
    } else if (action === "op" && params.op === "insert" && this.disk?.gene && this.seed) {
      if (!this.operation) this.operation = "insert";
      else {
        if (!(this.disk.gene instanceof CoreGene) && this.disk.gene.canAdd(this.seed)) {
          this.seed.genes.push(this.disk.gene.copy());
          if (this.disk.gene instanceof ReagentGene) this.seed.reagentsFromGenes();
        }
        this.updateGenes();
        this.repaintSeed();
        this.operation = "";
        this.target = null;
      }
    } else if (action === "op" && this.seed && params.gene !== undefined && params.gene !== "") {
      const G = this.seed.genes[Number(params.gene)];
      const op = String(params.op ?? "");
      if (!G || !["remove", "extract", "replace"].includes(op)) return true;
      if (!this.operation || this.target !== G) {
        this.target = G;
        this.operation = op;
      } else if (this.operation === op && this.target === G) {
        this.doOperation(op, G);
        this.updateGenes();
        this.operation = "";
        this.target = null;
      }
    } else if (action === "abort") {
      this.operation = "";
      this.target = null;
    }
    updateUIs(this);
    return true;
  }
  doOperation(op: string, G: PlantGene) {
    const seed = this.seed!;
    switch (op) {
      case "remove":
        if (!(G instanceof CoreGene)) {
          seed.genes.splice(seed.genes.indexOf(G), 1);
          if (G instanceof ReagentGene) seed.reagentsFromGenes();
        }
        this.repaintSeed();
        return;
      case "extract":
        if (!this.disk || this.disk.readOnly) return;
        this.disk.gene = G;
        if (G instanceof CoreGene) {
          const cap = this.extractCap(G);
          if (cap) G.value = cap[0];
        }
        this.disk.updateName();
        seed.genes.splice(seed.genes.indexOf(G), 1);
        seed.qdel();
        this.seed = null;
        this.updateIcon();
        return;
      case "replace":
        if (this.disk?.gene && this.disk.gene.path === G.path && G instanceof CoreGene) {
          seed.genes.splice(seed.genes.indexOf(G), 1);
          const C = this.disk.gene.copy() as CoreGene;
          seed.genes.push(C);
          C.applyStat(seed);
          this.repaintSeed();
        }
        return;
    }
  }
  insertSeed(S: Seed) {
    if (this.seed) return;
    S.forceMove(this);
    this.seed = S;
    this.updateGenes();
    this.updateIcon();
  }
  ejectDisk(user: Mob | null) {
    if (!this.disk || this.operation) return;
    const d = this.disk;
    d.forceMove(this.getTurf());
    if (user && user.adjacent(this) && !(user instanceof Silicon)) user.putInHands(d);
    this.disk = null;
    this.updateGenes();
  }
  updateGenes() {
    this.coreGenes = [];
    this.reagentGenes = [];
    this.traitGenes = [];
    if (!this.seed) return;
    for (const p of CORE_ORDER) {
      const g = this.seed.getGene(p);
      if (g) this.coreGenes.push(g);
    }
    for (const g of this.seed.genes) {
      if (g instanceof ReagentGene) this.reagentGenes.push(g);
      else if (g instanceof TraitGene) this.traitGenes.push(g);
    }
  }
  /** repaint_seed(): modified seeds are "experimental" */
  repaintSeed() {
    if (!this.seed || this.seed.name.startsWith("experimental")) return;
    this.seed.name = `experimental ${this.seed.name}`;
    this.seed.iconState = "seed-x";
    this.seed.changed();
  }
}

registerType("/obj/item/disk/plantgene", PlantGeneDisk);
registerType("/obj/machinery/plantgenes", PlantGenes);
void world;
