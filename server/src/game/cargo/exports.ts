// Cargo exports (modules/cargo/exports.dm and exports/*.dm). Every /datum/export in the typetree (134 of them: sheets,
// tools, weapons, parts, large objects, lavaland loot, seeds, manifests...) prices the things on the supply shuttle
// when it reaches CentCom. Prices are elastic: selling a lot of one thing drops its price, which creeps back up
// over time. Sold things are deleted, and so is anything nobody wanted.
//
// The rule from the original: export cost of goods in a shipping crate must be equal to or lower than the package
// cost minus the crate and manifest cost, so nothing can be bought and sold at a profit.
import type { Atom } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import { subtypesOf, resolvedVars, isSubtype } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { Subsystem, Master } from "../../controllers/master";
import { Paper } from "../items/paperwork";
import { investigateLog, InvestigateSubject } from "../investigate";
import { SSblackbox, FeedbackType } from "../blackbox";

/** EXPORT_CARGO and friends */
export const EXPORT_CARGO = 1;
export const EXPORT_EMAG = 2;
export const EXPORT_CONTRABAND = 4;
export const EXPORT_PIRATE = 8;
const MINERAL_MATERIAL_AMOUNT = 2000;
const MANIFEST_ERROR_NAME = 1;
const MANIFEST_ERROR_CONTENTS = 2;
const MANIFEST_ERROR_ITEM = 4;

/** /datum/export_report */
export class ExportReport {
  exportedAtoms: string[] = [];
  totalAmount = new Map<Export, number>();
  totalValue = new Map<Export, number>();
}

type Thing = Atom & { amount?: number; materials?: Record<string, number>; anchored?: boolean };

export class Export {
  path: string;
  unitName: string;
  message: string;
  cost: number;
  initCost: number;
  kElasticity: number;
  exportTypes: string[];
  includeSubtypes: boolean;
  excludeTypes: string[];
  exportCategory: number;
  materialId: string | null;
  contentsCost: number;
  needsDiscovery: boolean;
  constructor(path: string) {
    const v = resolvedVars(path);
    const types = (x: unknown) => (Array.isArray(x) ? x : []).map((t) => (typeof t === "string" ? t : (t as { $type?: string })?.$type)).filter((t): t is string => !!t);
    this.path = path;
    this.unitName = String(v.unitName ?? "");
    this.message = String(v.message ?? "");
    this.cost = this.initCost = Number(v.cost ?? 100);
    this.kElasticity = Number(v.kElasticity ?? 1 / 30);
    this.exportTypes = types(v.exportTypes);
    this.includeSubtypes = v.includeSubtypes !== false;
    this.excludeTypes = types(v.excludeTypes);
    this.exportCategory = Number(v.exportCategory ?? EXPORT_CARGO);
    const mat = v.materialId as { $type?: string } | string | undefined;
    this.materialId = typeof mat === "string" ? mat : mat?.$type ?? null;
    this.contentsCost = Number(v.contentsCost ?? 400);
    this.needsDiscovery = !!v.needsDiscovery;
  }
  is(p: string) {
    return isSubtype(this.path, p);
  }
  /** process(): the price recovers a little every second */
  recover() {
    this.cost *= Math.E ** (this.kElasticity * (1 / 30));
    if (this.cost > this.initCost) this.cost = this.initCost;
  }
  /** get_amount() */
  amount(o: Thing): number {
    if (this.is("/datum/export/material")) {
      if (!this.materialId || !o.materials) return 0;
      let amt = Number(o.materials[this.materialId] ?? 0);
      if (!amt) return 0;
      if (o.isType("/obj/item/stack")) {
        amt *= o.amount ?? 1;
        if (o.isType("/obj/item/stack/ore")) amt *= 0.8; // Station's ore redemption equipment is really goddamn good
      }
      return Math.round(amt / MINERAL_MATERIAL_AMOUNT);
    }
    if (this.is("/datum/export/stack")) return o.isType("/obj/item/stack") ? o.amount ?? 1 : 0;
    // export/pirate/cash: every bill counts
    if (this.is("/datum/export/pirate/cash")) return (o.amount ?? 1) * (Number(resolvedVars(o.type).value) || 0);
    return 1;
  }
  /** get_cost(): the anti-derivative of the marginal price, so selling ten at once costs the same as one at a time */
  baseCost(o: Thing, elastic: boolean) {
    const amount = this.amount(o);
    if (!elastic) return Math.round(this.initCost * amount);
    if (this.kElasticity !== 0) return Math.round((this.cost / this.kElasticity) * (1 - Math.E ** (-1 * this.kElasticity * amount)));
    return Math.round(this.cost * amount);
  }
  getCost(o: Thing, elastic = true): number {
    if (this.is("/datum/export/large/reagent_dispenser")) {
      const r = (o as Thing & { reagents?: { total: number; maxVolume: number } }).reagents;
      const ratio = r && r.maxVolume ? r.total / r.maxVolume : 0;
      return this.baseCost(o, elastic) + Math.round(this.contentsCost * ratio);
    }
    if (this.is("/datum/export/large/gas_canister")) {
      const air = (o as Thing & { air?: { get(g: string): number } }).air;
      let worth = 10;
      if (air) worth += air.get("bz") * 4 + air.get("stim") * 100 + air.get("nob") * 1000 + air.get("miasma") * 10 + air.get("tritium") * 5 + air.get("pluox") * 5;
      return worth;
    }
    if (this.is("/datum/export/seed")) {
      const s = o as Thing & { rarity?: number; potency?: number };
      const known = discoveredPlants.has(o.type);
      if (!this.needsDiscovery && known) return 0;
      if (this.needsDiscovery && !known) return 0;
      const c = this.baseCost(o, elastic) * Number(s.rarity ?? 0);
      if (!this.is("/datum/export/seed/potency")) return c;
      if (!c) return 0;
      return Math.round(c * (Number(s.potency ?? 0) - (discoveredPlants.get(o.type) ?? 0)));
    }
    // The pirates' cargo hold: hostages in mint condition (heads of staff are worth more) and holochips at face value
    if (this.is("/datum/export/pirate/ransom")) {
      const h = o as Thing & { stat?: number; job?: string | null; ckey?: string | null; faction?: string[] };
      if (h.stat !== 0 || !h.ckey || !h.job || h.faction?.includes("pirate")) return 0;
      return PIRATE_HOOKS.isHead(h.job) ? 3000 : 1000;
    }
    if (this.is("/datum/export/pirate/holochip")) return Number((o as Thing & { credits?: number }).credits ?? 0);
    if (this.is("/datum/export/manifest_error_denied")) return this.baseCost(o, elastic) + manifestOf(o).orderCost;
    if (this.is("/datum/export/manifest_error")) return -manifestOf(o).orderCost;
    if (this.is("/datum/export/manifest_correct_denied")) return this.baseCost(o, elastic) - manifestOf(o).orderCost;
    return this.baseCost(o, elastic);
  }
  /** applies_to() */
  appliesTo(o: Thing, categories: number, elastic: boolean) {
    if ((categories & this.exportCategory) !== this.exportCategory) return false;
    if (!this.includeSubtypes && !this.exportTypes.includes(o.type)) return false;
    if (this.includeSubtypes && (!this.exportTypes.some((t) => o.isType(t)) || this.excludeTypes.some((t) => o.isType(t)))) return false;
    if (!this.getCost(o, elastic)) return false;
    if ((o as Thing & { hologram?: boolean }).hologram) return false;
    // The manifests: which stamp it got, and whether it had errors
    if (this.is("/datum/export/manifest_correct")) return manifestOf(o).approved() && !manifestOf(o).errors;
    if (this.is("/datum/export/manifest_error_denied")) return manifestOf(o).denied() && !!manifestOf(o).errors;
    if (this.is("/datum/export/manifest_error")) return manifestOf(o).approved() && !!manifestOf(o).errors;
    if (this.is("/datum/export/manifest_correct_denied")) return manifestOf(o).denied() && !manifestOf(o).errors;
    return true;
  }
  /** sell_object() */
  sell(o: Thing, report: ExportReport, dryRun: boolean, elastic: boolean) {
    const cost = this.getCost(o, elastic);
    const amount = this.amount(o);
    if (amount <= 0 || cost === 0) return false;
    report.totalValue.set(this, (report.totalValue.get(this) ?? 0) + cost);
    report.totalAmount.set(this, (report.totalAmount.get(this) ?? 0) + (this.is("/datum/export/material") ? amount * MINERAL_MATERIAL_AMOUNT : amount));
    if (!dryRun) {
      if (elastic) this.cost *= Math.E ** (-1 * this.kElasticity * amount);
      if (this.is("/datum/export/seed")) discoveredPlants.set(o.type, Number((o as Thing & { potency?: number }).potency ?? 0));
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "export_sold_cost", 1, [o.type, String(cost)]);
    }
    return true;
  }
  /** total_printout(): a line for the CentCom message */
  /** total_printout(): notes adds the crate recycling thanks */
  printout(report: ExportReport, notes = true) {
    const total = report.totalValue.get(this) ?? 0;
    const n = report.totalAmount.get(this) ?? 0;
    if (!n || !total) return "";
    let msg = `${total > 0 ? "+" : ""}${total} credits: Received ${n} `;
    if (this.unitName) {
      msg += this.unitName + (n > 1 ? "s" : "");
      if (this.message) msg += " ";
    }
    if (this.message) msg += this.message;
    msg += ".";
    if (notes && this.is("/datum/export/large/crate")) msg += " Thanks for participating in Nanotrasen Crates Recycling Program.";
    return msg;
  }
}

/** GLOB.command_positions, filled in by the jobs code */
export const PIRATE_HOOKS = { isHead: (_job: string) => false };

/** export/seed: species CentCom has already had a sample of, and the best potency seen */
const discoveredPlants = new Map<string, number>();

let exportsList: Export[] | null = null;
/** setupExports(): the ones with types to sell (the rest are base types) */
export function exports(): Export[] {
  if (!exportsList) exportsList = subtypesOf("/datum/export").map((p) => new Export(p)).filter((e) => e.exportTypes.length);
  return exportsList;
}

/** GetAllContents(), innermost first */
function allContents(a: Atom): Atom[] {
  const out: Atom[] = [a];
  for (const c of a.contents) out.push(...allContents(c));
  return out;
}

/** export_item_and_contents(): price (and unless it's a dry run, sell) something and everything in it */
export function exportItemAndContents(a: Atom, categories = EXPORT_CARGO, opts: { elastic?: boolean; deleteUnsold?: boolean; dryRun?: boolean; report?: ExportReport } = {}): ExportReport {
  const { elastic = true, deleteUnsold = true, dryRun = false } = opts;
  const report = opts.report ?? new ExportReport();
  for (const thing of allContents(a).reverse()) {
    let sold = false;
    for (const e of exports()) {
      if (!e.appliesTo(thing, categories, elastic)) continue;
      sold = e.sell(thing, report, dryRun, elastic);
      report.exportedAtoms.push(thing.name);
      break;
    }
    if (!dryRun && (sold || deleteUnsold) && !thing.destroyed) {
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
    const chance = 5; // MANIFEST_ERROR_CHANCE
    if (Math.random() * 100 < chance) this.errors |= MANIFEST_ERROR_NAME;
    if (Math.random() * 100 < chance) this.errors |= MANIFEST_ERROR_CONTENTS;
    if (Math.random() * 100 < chance) this.errors |= MANIFEST_ERROR_ITEM;
  }
  approved() {
    return this.stamps.length > 0 && !this.denied();
  }
  denied() {
    return this.stamps.some((s) => s.state.endsWith("stamp-deny"));
  }
}
function manifestOf(o: Atom): Manifest {
  return o instanceof Manifest ? o : Object.assign(Object.create(Manifest.prototype), { orderCost: 0, errors: 0, stamps: [] }) as Manifest;
}
export const MANIFEST_ERRORS = { NAME: MANIFEST_ERROR_NAME, CONTENTS: MANIFEST_ERROR_CONTENTS, ITEM: MANIFEST_ERROR_ITEM };

/** SSprocessing: prices creep back up */
class ExportSubsystem extends Subsystem {
  override name = "Exports";
  override wait = 10;
  override priority = 10;
  override fire() {
    for (const e of exportsList ?? []) e.recover();
  }
}
export const SSexports = Master.add(new ExportSubsystem());

registerType("/obj/item/paper/fluff/jobs/cargo/manifest", Manifest);
