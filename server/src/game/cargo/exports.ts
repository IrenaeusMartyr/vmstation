// Cargo exports, against modules/cargo/exports.dm, exports/*.dm and the pirates' exports in events/pirates.dm. Every
// /datum/export in the typetree with export types (sheets, tools, weapons, parts, large objects, lavaland loot, seeds,
// manifests...) prices the things on the supply shuttle when it reaches CentCom. Prices are elastic: selling a lot of
// one thing drops its price, which creeps back up over time. Sold things are deleted, and so is anything nobody wanted.
//
// The rule from the original: export cost of goods in a shipping crate must be equal to or lower than the package
// cost minus the crate and manifest cost, so nothing can be bought and sold at a profit.
import { HOLOGRAM_1, type Atom } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import { subtypesOf, resolvedVars, isSubtype } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { SSprocessing } from "../../controllers/subsystems";
import { Paper } from "../items/paperwork";
import { investigateLog, InvestigateSubject } from "../investigate";
import { SSblackbox, FeedbackType } from "../blackbox";
import { COMMAND_POSITIONS } from "../jobs";
import { prob } from "../util";

/** EXPORT_CARGO and friends */
export const EXPORT_CARGO = 1;
export const EXPORT_EMAG = 2;
export const EXPORT_CONTRABAND = 4;
export const EXPORT_PIRATE = 8;
const MINERAL_MATERIAL_AMOUNT = 2000;
const MANIFEST_ERROR_CHANCE = 5;
export enum ManifestError {
  Name = 1,
  Contents = 2,
  Item = 4,
}

/** /datum/export_report: a "transaction" passed through several exports in one go */
export class ExportReport {
  /** names of atoms sold or deleted by export */
  exportedAtoms: string[] = [];
  /** export => total count of sold objects of its type, only there if any were sold */
  totalAmount = new Map<Export, number>();
  /** export => total value of sold objects */
  totalValue = new Map<Export, number>();
}

type Thing = Atom & { amount?: number; materials?: Record<string, number> };

/** The type paths of a typetree list var */
function typeList(x: unknown): string[] {
  return (Array.isArray(x) ? x : []).map((t) => (typeof t === "string" ? t : (t as { $type?: string })?.$type)).filter((t): t is string => !!t);
}

export class Export {
  /** Only used in the "Received [total_amount] [name]s [message]." message */
  readonly unitName: string;
  readonly message: string;
  /** In cargo credits. Must not allow for infinite price dupes, see above */
  cost: number;
  /** cost includes elasticity, this does not */
  readonly initCost: number;
  /** Roughly the inverse of price elasticity, or "quantity elasticity" */
  readonly kElasticity: number;
  /** The exported types. Without any the export is a base type */
  readonly exportTypes: string[];
  /** False makes the export apply only to a strict type */
  readonly includeSubtypes: boolean;
  readonly excludeTypes: string[];
  /** All of these need to be in the call's categories for this to apply */
  readonly exportCategory: number;
  constructor(readonly path: string) {
    const v = resolvedVars(path);
    this.unitName = String(v.unitName ?? "");
    this.message = String(v.message ?? "");
    this.cost = this.initCost = Number(v.cost ?? 100);
    this.kElasticity = Number(v.kElasticity ?? 1 / 30);
    this.exportTypes = typeList(v.exportTypes);
    this.includeSubtypes = v.includeSubtypes !== false;
    this.excludeTypes = typeList(v.excludeTypes);
    this.exportCategory = Number(v.exportCategory ?? EXPORT_CARGO);
    SSprocessing.processing.add(this);
  }
  destroyed = false;
  /** process(): the price recovers a little every second */
  process() {
    this.cost *= Math.E ** (this.kElasticity * (1 / 30));
    if (this.cost > this.initCost) this.cost = this.initCost;
    return undefined;
  }
  /** get_cost(): 0 cost items are skipped in export */
  getCost(O: Thing, _categories: number, applyElastic: boolean): number {
    const amount = this.getAmount(O);
    if (applyElastic) {
      // anti-derivative of the marginal cost function
      if (this.kElasticity !== 0) return Math.round((this.cost / this.kElasticity) * (1 - Math.E ** (-1 * this.kElasticity * amount)));
      // alternative form derived from L'Hopital to avoid division by 0
      return Math.round(this.cost * amount);
    }
    return Math.round(this.initCost * amount);
  }
  /** get_amount(): credits in the bill, sheets in the stack. A multiplier for the cost, so 0 skips it */
  getAmount(_O: Thing): number {
    return 1;
  }
  /** applies_to() */
  appliesTo(O: Thing, categories: number, applyElastic: boolean) {
    if ((categories & this.exportCategory) !== this.exportCategory) return false;
    if (!this.includeSubtypes && !this.exportTypes.includes(O.type)) return false;
    if (this.includeSubtypes && (!this.exportTypes.some((t) => O.isType(t)) || this.excludeTypes.some((t) => O.isType(t)))) return false;
    if (!this.getCost(O, categories, applyElastic)) return false;
    if (O.flags1 & HOLOGRAM_1) return false;
    return true;
  }
  /** sell_object(): adds the item's cost and amount to the report, once it's actually sold */
  sellObject(O: Thing, report: ExportReport, dryRun: boolean, categories: number, applyElastic: boolean) {
    const theCost = this.getCost(O, categories, applyElastic);
    const amount = this.getAmount(O);
    if (amount <= 0 || theCost <= 0) return false;
    report.totalValue.set(this, (report.totalValue.get(this) ?? 0) + theCost);
    // istype(O, /datum/export/material) never holds for the object sold, so materials count by the sheet too
    report.totalAmount.set(this, (report.totalAmount.get(this) ?? 0) + amount);
    if (!dryRun) {
      // marginal cost modifier
      if (applyElastic) this.cost *= Math.E ** (-1 * this.kElasticity * amount);
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "export_sold_cost", 1, [O.type, String(theCost)]);
    }
    return true;
  }
  /** total_printout(): a line for the cargo console. It must say something if the export adds or takes credits */
  printout(ex: ExportReport, _notes = true) {
    const totalValue = ex.totalValue.get(this) ?? 0;
    const totalAmount = ex.totalAmount.get(this) ?? 0;
    if (!totalAmount || !totalValue) return "";
    let msg = `${totalValue} credits: Received ${totalAmount} `;
    if (totalValue > 0) msg = `+${msg}`;
    if (this.unitName) {
      msg += this.unitName;
      if (totalAmount > 1) msg += "s";
      if (this.message) msg += " ";
    }
    if (this.message) msg += this.message;
    msg += ".";
    return msg;
  }
}

/** An export whose printout ends with a note */
class NotedExport extends Export {
  constructor(path: string, private readonly note: string) {
    super(path);
  }
  override printout(ex: ExportReport, notes = true) {
    const msg = super.printout(ex, notes);
    return msg && notes ? msg + this.note : msg;
  }
}

/** /datum/export/stack: sheets in the stack */
class StackExport extends Export {
  override getAmount(O: Thing) {
    return O.isType("/obj/item/stack") ? (O.amount ?? 0) : 0;
  }
}

/** /datum/export/material: by the sheet's worth of one material */
class MaterialExport extends Export {
  readonly materialId: string | null;
  constructor(path: string) {
    super(path);
    const mat = resolvedVars(path).materialId as { $type?: string } | string | undefined;
    this.materialId = typeof mat === "string" ? mat : mat?.$type ?? null;
  }
  override getAmount(O: Thing) {
    if (!this.materialId) return 0;
    if (!O.isType("/obj/item")) return 0;
    if (!O.materials || !(this.materialId in O.materials)) return 0;
    let amount = Number(O.materials[this.materialId]);
    if (O.isType("/obj/item/stack")) {
      amount *= O.amount ?? 0;
      // Station's ore redemption equipment is really goddamn good
      if (O.isType("/obj/item/stack/ore")) amount *= 0.8;
    }
    return Math.round(amount / MINERAL_MATERIAL_AMOUNT);
  }
}

/** export/seed's global discoveredPlants: species CentCom has had a sample of, and the potency it was */
const discoveredPlants = new Map<string, number>();
type Seed = Thing & { rarity?: number; potency?: number };

/** /datum/export/seed: new species, by rarity. No bonus for potency: send a crappy sample first to "show improvement" later */
class SeedExport extends Export {
  readonly needsDiscovery: boolean;
  constructor(path: string) {
    super(path);
    this.needsDiscovery = !!resolvedVars(path).needsDiscovery;
  }
  override getCost(O: Seed, categories: number, applyElastic: boolean) {
    if (!this.needsDiscovery && discoveredPlants.has(O.type)) return 0;
    if (this.needsDiscovery && !discoveredPlants.has(O.type)) return 0;
    return super.getCost(O, categories, applyElastic) * Number(O.rarity ?? 0);
  }
  override sellObject(O: Seed, report: ExportReport, dryRun: boolean, categories: number, applyElastic: boolean) {
    const sold = super.sellObject(O, report, dryRun, categories, applyElastic);
    if (sold && !dryRun) discoveredPlants.set(O.type, Number(O.potency ?? 0));
    return sold;
  }
}
/** /datum/export/seed/potency: improvements on a species already sent */
class PotencySeedExport extends SeedExport {
  override getCost(O: Seed, categories: number, applyElastic: boolean) {
    const cost = super.getCost(O, categories, applyElastic);
    if (!cost) return 0;
    const potDiff = Number(O.potency ?? 0) - (discoveredPlants.get(O.type) ?? 0);
    return Math.round(super.getCost(O, categories, applyElastic) * potDiff);
  }
}

/** /datum/export/large/reagent_dispenser: more for what's left in it */
class ReagentDispenserExport extends Export {
  readonly contentsCost: number;
  constructor(path: string) {
    super(path);
    this.contentsCost = Number(resolvedVars(path).contentsCost ?? 400);
  }
  override getCost(O: Thing, categories: number, applyElastic: boolean) {
    const D = O as Thing & { reagents: { total: number; maxVolume: number } };
    const ratio = D.reagents.total / D.reagents.maxVolume;
    return super.getCost(O, categories, applyElastic) + Math.round(this.contentsCost * ratio);
  }
}

/** /datum/export/large/gas_canister: ten, and more for nice gases inside */
class GasCanisterExport extends Export {
  override getCost(O: Thing) {
    const air = (O as Thing & { airContents: { get(id: string): number } }).airContents;
    let worth = 10;
    worth += air.get("bz") * 4;
    worth += air.get("stim") * 100;
    worth += air.get("nob") * 1000;
    worth += air.get("miasma") * 10;
    worth += air.get("tritium") * 5;
    worth += air.get("pluox") * 5;
    return worth;
  }
}

/** A shipping manifest's stamps and errors */
type ManifestThing = Thing & { orderCost: number; errors: number; isApproved(): boolean; isDenied(): boolean };
/** /datum/export/manifest_correct: +200 flat */
class ManifestCorrectExport extends Export {
  override appliesTo(O: Thing, categories: number, applyElastic: boolean) {
    if (!super.appliesTo(O, categories, applyElastic)) return false;
    const M = O as ManifestThing;
    return M.isApproved() && !M.errors;
  }
}
/** /datum/export/manifest_error_denied: refunds the package cost minus the crate's */
class ManifestErrorDeniedExport extends Export {
  override appliesTo(O: Thing, categories: number, applyElastic: boolean) {
    if (!super.appliesTo(O, categories, applyElastic)) return false;
    const M = O as ManifestThing;
    return M.isDenied() && !!M.errors;
  }
  override getCost(O: Thing, categories: number, applyElastic: boolean) {
    return super.getCost(O, categories, applyElastic) + (O as ManifestThing).orderCost;
  }
}
/** /datum/export/manifest_error: takes the package cost, which sell_object() refuses as it's below zero */
class ManifestErrorExport extends Export {
  override appliesTo(O: Thing, categories: number, applyElastic: boolean) {
    if (!super.appliesTo(O, categories, applyElastic)) return false;
    const M = O as ManifestThing;
    return M.isApproved() && !!M.errors;
  }
  override getCost(O: Thing) {
    return -(O as ManifestThing).orderCost;
  }
}
/** /datum/export/manifest_correct_denied: takes the package cost minus the crate's */
class ManifestCorrectDeniedExport extends Export {
  override appliesTo(O: Thing, categories: number, applyElastic: boolean) {
    if (!super.appliesTo(O, categories, applyElastic)) return false;
    const M = O as ManifestThing;
    return M.isDenied() && !M.errors;
  }
  override getCost(O: Thing, categories: number, applyElastic: boolean) {
    return super.getCost(O, categories, applyElastic) - (O as ManifestThing).orderCost;
  }
}

/** /datum/export/pirate/ransom: hostages in mint condition, heads of staff worth more */
class RansomExport extends Export {
  override getCost(O: Thing) {
    const H = O as Thing & Mob;
    // mint condition only
    if (H.stat !== 0 || !H.mind || !H.mind.assignedRole) return 0;
    // can't ransom your fellow pirates to CentCom!
    if (H.faction.includes("pirate")) return 0;
    return COMMAND_POSITIONS.includes(H.mind.assignedRole) ? 3000 : 1000;
  }
}
/** /datum/export/pirate/cash: every bill at its value */
class CashExport extends Export {
  override getAmount(O: Thing) {
    return super.getAmount(O) * (O.amount ?? 0) * Number((O as Thing & { value?: number }).value ?? 0);
  }
}
/** /datum/export/pirate/holochip: at face value */
class HolochipExport extends Export {
  override getCost(O: Thing) {
    return Number((O as Thing & { credits?: number }).credits ?? 0);
  }
}

/** Each export datum that overrides a proc, by its type; subtypes use the nearest */
const EXPORT_CLASSES: [string, (path: string) => Export][] = [
  ["/datum/export/stack", (p) => new StackExport(p)],
  ["/datum/export/material", (p) => new MaterialExport(p)],
  ["/datum/export/seed/potency", (p) => new PotencySeedExport(p)],
  ["/datum/export/seed", (p) => new SeedExport(p)],
  ["/datum/export/large/reagent_dispenser", (p) => new ReagentDispenserExport(p)],
  ["/datum/export/large/gas_canister", (p) => new GasCanisterExport(p)],
  // That's why a goddamn metal crate costs that much
  ["/datum/export/large/crate", (p) => new NotedExport(p, " Thanks for participating in Nanotrasen Crates Recycling Program.")],
  // in the unlikely case a miner feels like selling megafauna loot
  ["/datum/export/lavaland/megafauna", (p) => new NotedExport(p, " On behalf of the Nanotrasen RnD division: Thank you for your hard work.")],
  ["/datum/export/singulo/tesla", (p) => new NotedExport(p, " ERROR: Unscheduled energy ball delivery detected.")],
  // failsafe in case someone ships a live singularity to CentCom without the bounty
  ["/datum/export/singulo", (p) => new NotedExport(p, " ERROR: Invalid object detected.")],
  ["/datum/export/manifest_correct_denied", (p) => new ManifestCorrectDeniedExport(p)],
  ["/datum/export/manifest_correct", (p) => new ManifestCorrectExport(p)],
  ["/datum/export/manifest_error_denied", (p) => new ManifestErrorDeniedExport(p)],
  ["/datum/export/manifest_error", (p) => new ManifestErrorExport(p)],
  ["/datum/export/pirate/ransom", (p) => new RansomExport(p)],
  ["/datum/export/pirate/cash", (p) => new CashExport(p)],
  ["/datum/export/pirate/holochip", (p) => new HolochipExport(p)],
];
function makeExport(path: string): Export {
  const found = EXPORT_CLASSES.find(([base]) => path === base || isSubtype(path, base));
  return found ? found[1](path) : new Export(path);
}

/** GLOB.exports_list */
const exportsList: Export[] = [];
/** setupExports(): every export is made; the ones without types are invalid base types and left out */
function setupExports() {
  for (const subtype of subtypesOf("/datum/export")) {
    const E = makeExport(subtype);
    if (E.exportTypes.length) exportsList.push(E);
  }
}

/** GetAllContents(): breadth first, the thing itself first */
function getAllContents(a: Atom): Atom[] {
  const processing: Atom[] = [a];
  const assembled: Atom[] = [];
  while (processing.length) {
    const A = processing.shift()!;
    processing.push(...A.contents);
    assembled.push(A);
  }
  return assembled;
}

/**
 * export_item_and_contents(): price (and unless it's a dry run, sell) something and everything in it. Pass the same
 * report in for several exports in one go
 */
export function exportItemAndContents(AM: Atom, allowedCategories = EXPORT_CARGO, opts: { applyElastic?: boolean; deleteUnsold?: boolean; dryRun?: boolean; report?: ExportReport } = {}): ExportReport {
  const { applyElastic = true, deleteUnsold = true, dryRun = false } = opts;
  if (!exportsList.length) setupExports();
  const contents = getAllContents(AM);
  const report = opts.report ?? new ExportReport();
  // backwards, so the innermost objects are sold first
  for (const thing of contents.reverse()) {
    let sold = false;
    for (const E of exportsList) {
      if (!E.appliesTo(thing, allowedCategories, applyElastic)) continue;
      sold = E.sellObject(thing, report, dryRun, allowedCategories, applyElastic);
      report.exportedAtoms.push(` ${thing.name}`);
      break;
    }
    if (!dryRun && (sold || deleteUnsold)) {
      if (thing instanceof Mob) investigateLog(thing, "deleted through cargo export", InvestigateSubject.Cargo);
      thing.qdel();
    }
  }
  return report;
}

// ---- shipping manifests (cargo/order.dm) ----
export class Manifest extends Paper {
  override type = "/obj/item/paper/fluff/jobs/cargo/manifest";
  orderCost = 0;
  orderId = 0;
  errors = 0;
  /** New(): some manifests come with mistakes on them for cargo to catch */
  rollErrors() {
    if (prob(MANIFEST_ERROR_CHANCE)) this.errors |= ManifestError.Name;
    if (prob(MANIFEST_ERROR_CHANCE)) this.errors |= ManifestError.Contents;
    if (prob(MANIFEST_ERROR_CHANCE)) this.errors |= ManifestError.Item;
  }
  /** is_approved() */
  isApproved() {
    return this.stamps.length > 0 && !this.isDenied();
  }
  /** is_denied() */
  isDenied() {
    // stamped holds the stamps' icon states
    return this.stamps.some((s) => s.state === "paper_stamp-deny");
  }
}
registerType("/obj/item/paper/fluff/jobs/cargo/manifest", Manifest);
