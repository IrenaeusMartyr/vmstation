// The techweb, against controllers/subsystem/research.dm, techweb/_techweb.dm, _techweb_node.dm, __techweb_helpers.dm
// and designs.dm. Designs and nodes are global datums built from the typetree at init; a techweb is a set of
// researched, available, visible and hidden nodes with the designs they unlock and the points to spend. The science
// techweb gets the servers' income every second; consoles, lathes and disks keep their own copies and sync from it.
// Original quirks kept: get_price() subtracts a boost from the node's own cost list every time it's asked, nodes'
// Initialize() never runs at boot, and last_bitcoins is the same list that then gets scaled by the time since the
// last fire
import { world } from "../../engine/world";
import { subtypesOf, resolvedVars, typeExists, pathOf } from "../../engine/typetree";
import { Subsystem, Master } from "../../controllers/master";
import type { Atom } from "../../engine/atom";
import { warn } from "../../log";
import { SSeconomy } from "../economy";
import { adjustDepartment, Department } from "../economy";
import { SSshuttle, ShuttleUnlock } from "../shuttle/emergency";
import { gasHooks } from "../atmos/gas";

export const IMPRINTER = 1 << 0;
export const PROTOLATHE = 1 << 1;
export const AUTOLATHE = 1 << 2;
export const CRAFTLATHE = 1 << 3;
export const MECHFAB = 1 << 4;
export const BIOGENERATOR = 1 << 5;
export const LIMBGROWER = 1 << 6;
export const SMELTER = 1 << 7;
export const NANITE_COMPILER = 1 << 8;
/** ALL in a build type or departmental flags check */
export const ALL_FLAGS = 0xffffff;

export enum DepartmentalFlag {
  Security = 1 << 0,
  Medical = 1 << 1,
  Cargo = 1 << 2,
  Science = 1 << 3,
  Engineering = 1 << 4,
  Service = 1 << 5,
  /** NO THIS DOESN'T ALLOW YOU TO PRINT EVERYTHING, IT'S FOR ALL DEPARTMENTS! */
  All = 1 << 6,
}

export const DESIGN_ID_IGNORE = "IGNORE_THIS_DESIGN";
export const RESEARCH_MATERIAL_RECLAMATION_ID = "__materials";
export const TECHWEB_POINT_TYPE_GENERIC = "General Research";
export const TECHWEB_POINT_TYPE_DEFAULT = TECHWEB_POINT_TYPE_GENERIC;
/** TECHWEB_POINT_TYPE_LIST_ASSOCIATIVE_NAMES */
const POINT_TYPE_NAMES: Record<string, string> = { [TECHWEB_POINT_TYPE_GENERIC]: "General Research" };
/** Stops toxins from nullifying RND progression mechanics */
export const TECHWEB_BOMB_POINTCAP = 50000;

/** point type -> amount */
export type PointList = Record<string, number>;

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.keys(v) : []);
const typeOf = (v: unknown) => (typeof v === "string" ? v : pathOf(v));

function numberList(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, n] of Object.entries(raw as Record<string, unknown>)) out[pathOf(k) ?? k] = Number(n);
  return out;
}

/** /datum/design: datum for object designs, used in construction */
export class Design {
  /** Name of the created object. */
  name = "Name";
  /** Description of the created object. */
  desc = "Desc";
  id = DESIGN_ID_IGNORE;
  /** Flag as to what kind machine the design is built in. */
  buildType = 0;
  /** material path (or category) -> amount */
  materials: Record<string, number> = {};
  /** Amount of time required for building the object */
  constructionTime: number | null = null;
  /** The file path of the object that gets created */
  buildPath: string | null = null;
  /** Reagents produced. Currently only supported by the biogenerator. */
  makeReagents: Record<string, number> = {};
  /** Primarily used for Mech Fabricators, but can be used for anything */
  category: string[] | null = null;
  /** List of reagents. Format: "id" = amount. */
  reagentsList: Record<string, number> = {};
  maxstack = 1;
  /** How many times faster than normal is this to build on the protolathe */
  latheTimeFactor = 1;
  /** notify and log for admin investigations if this is printed. */
  dangerousConstruction = false;
  /** bitflags for deplathes. */
  departmentalFlags = ALL_FLAGS;
  unlockedBy: string[] = [];
  researchIcon: string | null = null;
  researchIconState: string | null = null;

  static fromType(path: string) {
    const D = new Design();
    const v = resolvedVars(path);
    if (typeof v.name === "string") D.name = v.name;
    if (typeof v.desc === "string") D.desc = v.desc;
    if (typeof v.id === "string") D.id = v.id;
    if (typeof v.buildType === "number") D.buildType = v.buildType;
    D.materials = numberList(v.materials);
    if (typeof v.constructionTime === "number") D.constructionTime = v.constructionTime;
    const bp = typeOf(v.buildPath);
    D.buildPath = bp && typeExists(bp) ? bp : null;
    D.makeReagents = numberList(v.makeReagents);
    D.category = Array.isArray(v.category) ? v.category.map(String) : null;
    D.reagentsList = numberList(v.reagentsList);
    if (typeof v.maxstack === "number") D.maxstack = v.maxstack;
    if (typeof v.latheTimeFactor === "number") D.latheTimeFactor = v.latheTimeFactor;
    D.dangerousConstruction = !!v.dangerousConstruction;
    if (typeof v.departmentalFlags === "number") D.departmentalFlags = v.departmentalFlags;
    D.researchIcon = typeof v.researchIcon === "string" ? v.researchIcon : null;
    D.researchIconState = typeof v.researchIconState === "string" ? v.researchIconState : null;
    return D;
  }
}

/** Techweb nodes are GLOBAL, there should only be one instance of them in the game. */
export class TechwebNode {
  id: string | null = null;
  displayName = "Errored Node";
  description = "Why are you seeing this?";
  /** Whether it starts off hidden. */
  hidden = false;
  /** Whether it's available without any research. */
  startingNode = false;
  prereqIds: string[] = [];
  designIds: string[] = [];
  /** CALCULATED FROM OTHER NODE'S PREREQUISITES. */
  unlockIds: string[] = [];
  /** path = list(point type = point_value), or null for a reveal without points */
  boostItemPaths = new Map<string, PointList | null>();
  /** boosting this will autounlock this node. */
  autounlockByBoost = true;
  /** Cargo export price. */
  exportPrice = 0;
  /** Point cost to research. type = amount */
  researchCosts: PointList = {};
  category = "Misc";

  static fromType(path: string) {
    const N = new TechwebNode();
    const v = resolvedVars(path);
    N.id = typeof v.id === "string" ? v.id : null;
    if (typeof v.displayName === "string") N.displayName = v.displayName;
    if (typeof v.description === "string") N.description = v.description;
    N.hidden = !!v.hidden;
    N.startingNode = !!v.startingNode;
    N.prereqIds = asList(v.prereqIds).map(String);
    N.designIds = asList(v.designIds).map(String);
    if (v.boostItemPaths && typeof v.boostItemPaths === "object") {
      const raw = v.boostItemPaths as unknown;
      if (Array.isArray(raw)) for (const p of raw) N.boostItemPaths.set(typeOf(p) ?? String(p), null);
      else for (const [k, pts] of Object.entries(raw as Record<string, unknown>)) N.boostItemPaths.set(pathOf(k) ?? k, pts && typeof pts === "object" ? numberList(pts) : null);
    }
    if (v.autounlockByBoost !== undefined) N.autounlockByBoost = !!v.autounlockByBoost;
    if (typeof v.exportPrice === "number") N.exportPrice = v.exportPrice;
    N.researchCosts = numberList(v.researchCosts);
    if (typeof v.category === "string") N.category = v.category;
    return N;
  }

  /** get_price(): the boost comes off the node's own cost list, every time this is asked (the original's quirk) */
  getPrice(host: Techweb | null): PointList {
    if (!host) return this.researchCosts;
    const actualCosts = this.researchCosts;
    const L = host.boostedNodes.get(this.id!);
    if (L) for (const i in L) if (actualCosts[i]) actualCosts[i] -= L[i];
    return actualCosts;
  }
  priceDisplay(TN: Techweb | null) {
    return techwebPointDisplayGeneric(this.getPrice(TN));
  }
  /** on_research(): new proc, not currently in file */
  onResearch() {}
}

class ErrorNode extends TechwebNode {
  constructor() {
    super();
    this.id = "ERROR";
    this.displayName = "ERROR";
    this.description = "This usually means something in the database has corrupted. If it doesn't go away automatically, inform Central Command for their techs to fix it ASAP(tm)";
  }
}
class ErrorDesign extends Design {
  constructor() {
    super();
    this.name = "ERROR";
    this.desc = "This usually means something in the database has corrupted. If this doesn't go away automatically, inform Central Comamnd so their techs can fix this ASAP(tm)";
  }
}

/** Anything that shows a techweb and wants to know when it changes (the R&D console) */
export interface TechwebViewer {
  rescanViews(): void;
  updateUsrDialog(): void;
}
/** A server, as SSresearch sees it */
export interface ResearchMiner {
  working: boolean;
  /** The web it works for */
  storedResearch?: Techweb;
  /** mine(): the server's income, a number */
  mine(): number;
}

/** Techweb datums are meant to store unlocked research, being able to be stored on research consoles, servers, and disks. They are NOT global. */
export class Techweb {
  researchedNodes = new Set<string>();
  visibleNodes = new Set<string>();
  availableNodes = new Set<string>();
  researchedDesigns = new Set<string>();
  /** Custom inserted designs like from disks that should survive recalculation. */
  customDesigns = new Set<string>();
  /** Already boosted nodes that can't be boosted again. node id = point list */
  boostedNodes = new Map<string, PointList>();
  /** Used for unhiding nodes when requirements are met by removing the entry of the node. */
  hiddenNodes = new Set<string>();
  /** items already deconstructed for a generic point boost. path = list(point_type = points) */
  deconstructedItems = new Map<string, PointList | null>();
  /** Available research points. type = number */
  researchPoints: PointList = {};
  consolesAccessing = new Set<TechwebViewer>();
  id = "generic";
  /** IC logs. */
  researchLogs: string[][] = [];
  largestBombValue = 0;
  /** Organization name, used for display. */
  organization = "Third-Party";
  /** Current per-second production, used for display only. */
  lastBitcoins: PointList = {};
  /** Mutations discovered by genetics, this way they are shared and cant be destroyed by destroying a single console */
  discoveredMutations = new Set<string>();
  /** id = number, 1 is available, 2 is all reqs are 1, so on */
  tiers = new Map<string, number>();

  constructor() {
    SSresearch.techwebs.add(this);
    for (const i of SSresearch.techwebNodesStarting) this.researchNode(SSresearch.techwebNodeById(i), true, false, false);
    this.hiddenNodes = new Set(SSresearch.techwebNodesHidden);
  }
  destroy() {
    SSresearch.techwebs.delete(this);
  }

  recalculateNodes(recalculateDesigns = false, wipeCustomDesigns = false) {
    const processing = new Set<string>([...this.researchedNodes, ...this.visibleNodes, ...this.availableNodes]);
    if (recalculateDesigns) {
      this.researchedDesigns = new Set(this.customDesigns);
      if (wipeCustomDesigns) this.customDesigns = new Set();
    }
    for (const id of processing) this.updateNodeStatus(SSresearch.techwebNodeById(id), false);
    for (const V of this.consolesAccessing) {
      V.rescanViews();
      V.updateUsrDialog();
    }
  }

  addPointList(pointlist: PointList) {
    for (const i in pointlist) if (SSresearch.pointTypes[i] && pointlist[i] > 0) this.researchPoints[i] = (this.researchPoints[i] ?? 0) + pointlist[i];
  }
  addPointsAll(amount: number) {
    const l: PointList = {};
    for (const i in SSresearch.pointTypes) l[i] = amount;
    this.addPointList(l);
  }
  removePointList(pointlist: PointList) {
    for (const i in pointlist) if (SSresearch.pointTypes[i] && pointlist[i] > 0) this.researchPoints[i] = Math.max(0, (this.researchPoints[i] ?? 0) - pointlist[i]);
  }
  removePointsAll(amount: number) {
    const l: PointList = {};
    for (const i in SSresearch.pointTypes) l[i] = amount;
    this.removePointList(l);
  }
  modifyPointList(pointlist: PointList) {
    for (const i in pointlist) if (SSresearch.pointTypes[i] && pointlist[i] !== 0) this.researchPoints[i] = Math.max(0, (this.researchPoints[i] ?? 0) + pointlist[i]);
  }
  modifyPointsAll(amount: number) {
    const l: PointList = {};
    for (const i in SSresearch.pointTypes) l[i] = amount;
    this.modifyPointList(l);
  }

  /** copy_research_to(): adds any missing research to theirs */
  copyResearchTo(receiver: Techweb, unlockHidden = true) {
    for (const i of this.researchedNodes) receiver.researchNodeId(i, true, false, false);
    for (const i of this.researchedDesigns) receiver.addDesignById(i);
    if (unlockHidden) for (const i of [...receiver.hiddenNodes]) if (!this.hiddenNodes.has(i)) receiver.hiddenNodes.delete(i); // We can see it so let them see it too.
    receiver.recalculateNodes();
  }
  copy() {
    const returned = new Techweb();
    returned.researchedNodes = new Set(this.researchedNodes);
    returned.visibleNodes = new Set(this.visibleNodes);
    returned.availableNodes = new Set(this.availableNodes);
    returned.researchedDesigns = new Set(this.researchedDesigns);
    returned.hiddenNodes = new Set(this.hiddenNodes);
    return returned;
  }
  getVisibleNodes() {
    return [...this.visibleNodes].filter((i) => !this.hiddenNodes.has(i));
  }
  getAvailableNodes() {
    return [...this.availableNodes].filter((i) => !this.hiddenNodes.has(i));
  }
  getResearchedNodes() {
    return [...this.researchedNodes].filter((i) => !this.hiddenNodes.has(i));
  }

  addPointType(type: string, amount: number) {
    if (!SSresearch.pointTypes[type] || amount <= 0) return false;
    this.researchPoints[type] = (this.researchPoints[type] ?? 0) + amount;
    return true;
  }
  modifyPointType(type: string, amount: number) {
    if (!SSresearch.pointTypes[type]) return false;
    this.researchPoints[type] = Math.max(0, (this.researchPoints[type] ?? 0) + amount);
    return true;
  }
  removePointType(type: string, amount: number) {
    if (!SSresearch.pointTypes[type] || amount <= 0) return false;
    this.researchPoints[type] = Math.max(0, (this.researchPoints[type] ?? 0) - amount);
    return true;
  }

  addDesignById(id: string, custom = false) {
    return this.addDesign(SSresearch.techwebDesignById(id), custom);
  }
  addDesign(design: Design | null, custom = false) {
    if (!design) return false;
    this.researchedDesigns.add(design.id);
    if (custom) this.customDesigns.add(design.id);
    return true;
  }
  removeDesignById(id: string, custom = false) {
    return this.removeDesign(SSresearch.techwebDesignById(id), custom);
  }
  removeDesign(design: Design | null, custom = false) {
    if (!design) return false;
    if (this.customDesigns.has(design.id) && !custom) return false;
    this.customDesigns.delete(design.id);
    this.researchedDesigns.delete(design.id);
    return true;
  }

  getPointTotal(pointlist: PointList) {
    let total = 0;
    for (const i in pointlist) total += pointlist[i];
    return total;
  }
  canAfford(pointlist: PointList) {
    for (const i in pointlist) if ((this.researchPoints[i] ?? 0) < pointlist[i]) return false;
    return true;
  }
  printoutPoints() {
    return techwebPointDisplayGeneric(this.researchPoints);
  }

  researchNodeId(id: string, force = false, autoUpdatePoints = true, getThatDoshId = true) {
    return this.researchNode(SSresearch.techwebNodeById(id), force, autoUpdatePoints, getThatDoshId);
  }
  researchNode(node: TechwebNode | null, force = false, autoAdjustCost = true, getThatDosh = true): boolean {
    if (!node) return false;
    this.updateNodeStatus(node);
    if (!force) if (!this.availableNodes.has(node.id!) || (autoAdjustCost && !this.canAfford(node.getPrice(this)))) return false;
    if (autoAdjustCost) this.removePointList(node.getPrice(this));
    this.researchedNodes.add(node.id!); // Add to our researched list
    for (const id of node.unlockIds) {
      this.visibleNodes.add(id);
      this.updateNodeStatus(SSresearch.techwebNodeById(id));
    }
    for (const id of node.designIds) this.addDesignById(id);
    this.updateNodeStatus(node);
    if (getThatDosh) adjustDepartment(Department.Science, SSeconomy.techwebBounty);
    return true;
  }

  unresearchNodeId(id: string) {
    return this.unresearchNode(SSresearch.techwebNodeById(id));
  }
  unresearchNode(node: TechwebNode | null) {
    if (!node) return false;
    this.researchedNodes.delete(node.id!);
    this.recalculateNodes(true); // Fully rebuild the tree.
    return true;
  }

  boostWithPath(N: TechwebNode | null, itempath: string) {
    if (!N || !itempath) return false;
    let boosted = this.boostedNodes.get(N.id!);
    if (!boosted) this.boostedNodes.set(N.id!, (boosted = {}));
    const worth = N.boostItemPaths.get(itempath);
    if (worth) for (const i in worth) boosted[i] = Math.max(boosted[i] ?? 0, worth[i]);
    if (N.autounlockByBoost) this.hiddenNodes.delete(N.id!);
    this.updateNodeStatus(N);
    return true;
  }

  updateTiers(base: TechwebNode) {
    let current = [base];
    while (current.length) {
      const next: TechwebNode[] = [];
      for (const node of current) {
        let tier = 0;
        if (!this.researchedNodes.has(node.id!)) for (const id of node.prereqIds) tier = Math.max(tier, (this.tiers.get(id) ?? 0) + 1); // researched is tier 0
        if (tier !== (this.tiers.get(node.id!) ?? null)) {
          this.tiers.set(node.id!, tier);
          for (const id of node.unlockIds) next.push(SSresearch.techwebNodeById(id));
        }
      }
      current = next;
    }
  }

  updateNodeStatus(node: TechwebNode, autoupdateConsoles = true) {
    let researched = false;
    let available = false;
    let visible = false;
    if (this.researchedNodes.has(node.id!)) researched = true;
    let needed = node.prereqIds.length;
    for (const id of node.prereqIds) {
      if (this.researchedNodes.has(id)) {
        visible = true;
        needed--;
      }
    }
    if (!needed) available = true;
    this.researchedNodes.delete(node.id!);
    this.availableNodes.delete(node.id!);
    this.visibleNodes.delete(node.id!);
    if (this.hiddenNodes.has(node.id!)) return; // Hidden.
    if (researched) {
      this.researchedNodes.add(node.id!);
      for (const id of node.designIds) this.addDesign(SSresearch.techwebDesignById(id));
    } else if (available) this.availableNodes.add(node.id!);
    else if (visible) this.visibleNodes.add(node.id!);
    this.updateTiers(node);
    if (autoupdateConsoles) {
      for (const V of this.consolesAccessing) {
        V.rescanViews();
        V.updateUsrDialog();
      }
    }
  }

  // Laggy procs to do specific checks, just in case. Don't use them if you can just use the vars that already store all this!
  designHasReqs(D: Design) {
    for (const i of this.researchedNodes) if (SSresearch.techwebNodeById(i).designIds.includes(D.id)) return true;
    return false;
  }
  isDesignResearched(D: Design) {
    return this.isDesignResearchedId(D.id);
  }
  isDesignResearchedId(id: string) {
    return this.researchedDesigns.has(id) ? SSresearch.techwebDesignById(id) : null;
  }
  isNodeResearched(N: TechwebNode) {
    return this.isNodeResearchedId(N.id!);
  }
  isNodeResearchedId(id: string) {
    return this.researchedNodes.has(id) ? SSresearch.techwebNodeById(id) : null;
  }
  /** isNodeVisible(): it asks whether it's researched */
  isNodeVisible(N: TechwebNode) {
    return this.isNodeResearchedId(N.id!);
  }
  isNodeVisibleId(id: string) {
    return this.visibleNodes.has(id) ? SSresearch.techwebNodeById(id) : null;
  }
  isNodeAvailable(N: TechwebNode) {
    return this.isNodeAvailableId(N.id!);
  }
  isNodeAvailableId(id: string) {
    return this.availableNodes.has(id) ? SSresearch.techwebNodeById(id) : null;
  }
}

/** All unlocked. */
export class AdminTechweb extends Techweb {
  override id = "ADMIN";
  override organization = "CentCom";
  constructor() {
    super();
    for (const TN of SSresearch.techwebNodes.values()) this.researchNode(TN, true, true, false);
    for (const i in SSresearch.pointTypes) this.researchPoints[i] = Infinity;
    this.hiddenNodes = new Set();
  }
}

/** Global science techweb for RND consoles. */
export class ScienceTechweb extends Techweb {
  override id = "SCIENCE";
  override organization = "Nanotrasen";
  /** When something is researched, triggers the proc for this techweb only */
  override researchNode(node: TechwebNode | null, force = false, autoAdjustCost = true, getThatDosh = true) {
    const r = super.researchNode(node, force, autoAdjustCost, getThatDosh);
    if (r) node!.onResearch();
    return r;
  }
}

export class SpecializedTechweb extends Techweb {
  allowedBuildtypes = ALL_FLAGS;
  constructor(allowedBuildtypes = ALL_FLAGS) {
    super();
    this.allowedBuildtypes = allowedBuildtypes;
  }
  override addDesign(D: Design | null, custom = false) {
    if (!D || !(D.buildType & this.allowedBuildtypes)) return false;
    return super.addDesign(D, custom);
  }
}

/** /datum/techweb/specialized/autounlocking: the autolathe, limb grower, biogenerator and smelter's own lists */
export class AutounlockingTechweb extends SpecializedTechweb {
  /** if a design has a buildtype that matches the above and either has a category in this or this is null, unlock it. */
  designAutounlockCategories: string[] = ["initial"];
  /** autounlock nodes of this type. */
  nodeAutounlockIds: string[] = [];
  constructor(
    allowedBuildtypes: number,
    public designAutounlockBuildtypes: number,
  ) {
    super(allowedBuildtypes);
    this.autounlock();
  }
  autounlock() {
    for (const id of this.nodeAutounlockIds) this.researchNodeId(id, true, false, false);
    for (const id of SSresearch.techwebDesigns.keys()) {
      const D = SSresearch.techwebDesignById(id);
      if (D.buildType & this.designAutounlockBuildtypes) {
        for (const i of D.category ?? []) {
          if (this.designAutounlockCategories.includes(i)) {
            this.addDesignById(D.id);
            break;
          }
        }
      }
    }
  }
}
export const autolatheTechweb = () => new AutounlockingTechweb(AUTOLATHE, AUTOLATHE);
export const limbgrowerTechweb = () => new AutounlockingTechweb(LIMBGROWER, LIMBGROWER);
export const biogeneratorTechweb = () => new AutounlockingTechweb(BIOGENERATOR, BIOGENERATOR);
export const smelterTechweb = () => new AutounlockingTechweb(SMELTER, SMELTER);
export const exofabTechweb = () => new SpecializedTechweb(MECHFAB);

/** techweb_point_display_generic() */
export function techwebPointDisplayGeneric(pointlist: PointList) {
  const ret: string[] = [];
  for (const i in pointlist) {
    if (SSresearch.pointTypes[i]) ret.push(`${SSresearch.pointTypes[i]}: ${pointlist[i]}`);
    else ret.push(`ERRORED POINT TYPE: ${pointlist[i]}`);
  }
  return ret.join("<BR>");
}
/** techweb_point_display_rdconsole(): with the income per minute */
export function techwebPointDisplayRdconsole(pointlist: PointList, lastPointlist: PointList) {
  const ret: string[] = [];
  for (const i in pointlist) ret.push(`${SSresearch.pointTypes[i] || "ERRORED POINT TYPE"}: ${pointlist[i]} (+${(lastPointlist[i] ?? 0) * (600 / SSresearch.wait)}/ minute)`);
  return ret.join("<BR>");
}
/** techweb_item_boost_check(): node id -> the boost it gives */
export function techwebItemBoostCheck(itemType: string) {
  return SSresearch.techwebBoostItems.get(itemType) ?? null;
}
/** techweb_item_point_check() */
export function techwebItemPointCheck(itemType: string) {
  return SSresearch.techwebPointItems.get(itemType) ?? null;
}

class ResearchSubsystem extends Subsystem {
  override name = "Research";
  override wait = 10;
  override priority = 10; // FIRE_PRIORITY_RESEARCH
  techwebNodes = new Map<string, TechwebNode>();
  techwebDesigns = new Map<string, Design>();
  techwebs = new Set<Techweb>();
  scienceTech!: ScienceTechweb;
  adminTech!: AdminTechweb;
  /** The web a machine works from: the station's, unless somebody else's crew has one of their own (frontier/webs.ts) */
  webFor: (A: Atom | null) => ScienceTechweb = () => this.scienceTech;
  /** These two are what you get if a node/design is deleted and somehow still stored in a console. */
  errorNode!: TechwebNode;
  errorDesign!: Design;
  invalidDesignIds = new Map<string, number>();
  invalidNodeIds = new Map<string, number>();
  invalidNodeBoost = new Map<string, string>();
  servers = new Set<ResearchMiner>();
  techwebNodesStarting = new Set<string>();
  /** category name = node ids */
  techwebCategories = new Map<string, Set<string>>();
  /** path = node id -> point discount */
  techwebBoostItems = new Map<string, Map<string, PointList | null>>();
  /** Node ids that should be hidden by default. */
  techwebNodesHidden = new Set<string>();
  /** path = list(point type = value) */
  techwebPointItems = new Map<string, PointList>([["/obj/item/assembly/signaler/anomaly", { [TECHWEB_POINT_TYPE_GENERIC]: 10000 }]]);
  pointTypes: Record<string, string> = {};
  // ALL OF THESE ARE PER SECOND!
  singleServerIncome: PointList = { [TECHWEB_POINT_TYPE_GENERIC]: 54.3 };
  multiserverCalculation = false;
  lastIncome: number | null = null;
  /** RUNLEVELS_DEFAULT: it doesn't fire in the lobby */
  roundRunning = false;

  /** Initialize(): designs, nodes, the science and admin webs */
  load() {
    this.pointTypes = { ...POINT_TYPE_NAMES };
    this.initializeAllTechwebDesigns();
    this.initializeAllTechwebNodes();
    this.scienceTech = new ScienceTechweb();
    this.adminTech = new AdminTechweb();
    this.autosortCategories();
    this.errorDesign = new ErrorDesign();
    this.errorNode = new ErrorNode();
    return { designs: this.techwebDesigns.size, nodes: this.techwebNodes.size };
  }

  override fire() {
    if (!this.roundRunning) return;
    const paid = new Set<Techweb>();
    if (this.multiserverCalculation) {
      // mine() gives a number, and for(var/i in result) over a number loops over nothing: no income this way
      this.calculateServerCoefficient();
      for (const miner of this.servers) miner.mine(); // SLAVE AWAY, SLAVE.
    } else {
      for (const miner of this.servers) {
        // Just need one to work, for each web there is
        if (miner.working) paid.add(miner.storedResearch ?? this.scienceTech);
      }
    }
    if (this.lastIncome !== null) {
      const incomeTimeDifference = world.time - this.lastIncome;
      for (const web of new Set<Techweb>([this.scienceTech, ...paid])) {
        const bitcoins: PointList = paid.has(web) ? { ...this.singleServerIncome } : {};
        web.lastBitcoins = { ...bitcoins }; // Doesn't take tick drift into account
        for (const i in bitcoins) bitcoins[i] *= incomeTimeDifference / 10;
        web.addPointList(bitcoins);
      }
    }
    this.lastIncome = world.time;
  }

  /** Diminishing returns. */
  calculateServerCoefficient() {
    const amt = this.servers.size;
    if (!amt) return 0;
    return Math.sqrt(100 / amt);
  }

  autosortCategories() {
    for (const I of this.techwebNodes.values()) {
      let cat = this.techwebCategories.get(I.category);
      if (!cat) this.techwebCategories.set(I.category, (cat = new Set()));
      cat.add(I.id!);
    }
  }
  techwebNodeById(id: string): TechwebNode {
    return this.techwebNodes.get(id) ?? this.errorNode;
  }
  techwebDesignById(id: string): Design {
    return this.techwebDesigns.get(id) ?? this.errorDesign;
  }

  initializeAllTechwebNodes() {
    const returned = new Map<string, TechwebNode>();
    for (const path of subtypesOf("/datum/techweb_node")) {
      if (typeof resolvedVars(path).id !== "string") continue;
      const TN = TechwebNode.fromType(path);
      NODE_OVERRIDES[path]?.(TN);
      if (returned.has(TN.id!)) {
        warn(`WARNING: Techweb node ID clash with ID ${TN.id} detected! Path: ${path}`);
        continue;
      }
      returned.set(TN.id!, TN);
      if (TN.startingNode) this.techwebNodesStarting.add(TN.id!);
    }
    for (const TN of this.addedNodes) {
      returned.set(TN.id!, TN);
      if (TN.startingNode) this.techwebNodesStarting.add(TN.id!);
    }
    // Initialize() runs over the old list, before the new one replaces it: at boot it's empty
    this.techwebNodes = returned;
    if (!this.verifyTechwebNodes()) warn("Invalid techweb nodes detected");
    this.calculateTechwebNodes();
    this.calculateTechwebBoostList();
    if (!this.verifyTechwebNodes()) warn("Invalid techweb nodes detected");
  }

  initializeAllTechwebDesigns() {
    const returned = new Map<string, Design>();
    for (const path of subtypesOf("/datum/design")) {
      const id = resolvedVars(path).id;
      if (id === undefined || id === null) {
        warn(`WARNING: Design with null ID detected. Build path: ${typeOf(resolvedVars(path).buildPath)}`);
        continue;
      } else if (id === DESIGN_ID_IGNORE) continue;
      const DN = Design.fromType(path);
      if (returned.has(DN.id)) {
        warn(`WARNING: Design ID clash with ID ${DN.id} detected! Path: ${path}`);
        continue;
      }
      returned.set(DN.id, DN);
    }
    for (const DN of this.addedDesigns) returned.set(DN.id, DN);
    this.techwebDesigns = returned;
  }

  /** Vm/station additions: nodes and designs built in code rather than from the typetree, joining the lists when
   * they load and linked in like the rest. Call at import time */
  private readonly addedNodes: TechwebNode[] = [];
  private readonly addedDesigns: Design[] = [];
  addNode(N: TechwebNode) {
    this.addedNodes.push(N);
  }
  addDesign(D: Design) {
    this.addedDesigns.push(D);
  }

  verifyTechwebNodes() {
    let ok = true;
    for (const [n, N] of [...this.techwebNodes]) {
      if (!N) {
        warn(`Invalid research node with ID ${n} detected and removed.`);
        this.techwebNodes.delete(n);
        this.researchNodeIdError(n);
        ok = false;
        continue;
      }
      for (const p of [...N.prereqIds]) {
        if (!this.techwebNodes.has(p)) {
          warn(`Invalid research prerequisite node with ID ${p} detected in node ${N.displayName}[${N.id}] removed.`);
          N.prereqIds.splice(N.prereqIds.indexOf(p), 1);
          this.researchNodeIdError(p);
          ok = false;
        }
      }
      for (const d of [...N.designIds]) {
        if (!this.techwebDesigns.has(d)) {
          warn(`Invalid research design with ID ${d} detected in node ${N.displayName}[${N.id}] removed.`);
          N.designIds.splice(N.designIds.indexOf(d), 1);
          this.designIdError(d);
          ok = false;
        }
      }
      for (const u of [...N.unlockIds]) {
        if (!this.techwebNodes.has(u)) {
          warn(`Invalid research unlock node with ID ${u} detected in node ${N.displayName}[${N.id}] removed.`);
          N.unlockIds.splice(N.unlockIds.indexOf(u), 1);
          this.researchNodeIdError(u);
          ok = false;
        }
      }
      for (const [p, points] of [...N.boostItemPaths]) {
        if (!typeExists(p)) {
          N.boostItemPaths.delete(p);
          warn(`${p} is not a valid path.`);
          nodeBoostError(N.id!, `${p} is not a valid path.`);
          ok = false;
        }
        if (points) {
          for (const i in points) {
            if (!Number.isFinite(points[i])) {
              nodeBoostError(N.id!, `${points[i]} is not a valid number.`);
              ok = false;
            } else if (!this.pointTypes[i]) {
              nodeBoostError(N.id!, `${i} is not a valid point type.`);
              ok = false;
            }
          }
        }
      }
    }
    return ok;
  }
  researchNodeIdError(id: string) {
    this.invalidNodeIds.set(id, (this.invalidNodeIds.get(id) ?? 0) + 1);
  }
  designIdError(id: string) {
    this.invalidDesignIds.set(id, (this.invalidDesignIds.get(id) ?? 0) + 1);
  }

  calculateTechwebNodes() {
    for (const D of this.techwebDesigns.values()) D.unlockedBy = [];
    for (const node of this.techwebNodes.values()) {
      node.unlockIds = [];
      for (const i of node.designIds) this.techwebDesigns.get(i)?.unlockedBy.push(node.id!);
      if (node.hidden) this.techwebNodesHidden.add(node.id!);
    }
    this.generateTechwebUnlockLinking();
  }
  generateTechwebUnlockLinking() {
    for (const node of this.techwebNodes.values()) node.unlockIds = []; // Clear all unlock links to avoid duplication.
    for (const node of this.techwebNodes.values()) {
      for (const prereqId of node.prereqIds) {
        const prereqNode = this.techwebNodeById(prereqId);
        if (!prereqNode.unlockIds.includes(node.id!)) prereqNode.unlockIds.push(node.id!);
      }
    }
  }
  calculateTechwebBoostList(clearall = false) {
    if (clearall) this.techwebBoostItems = new Map();
    for (const node of this.techwebNodes.values()) {
      for (const [path, worth] of node.boostItemPaths) {
        let L = this.techwebBoostItems.get(path);
        if (!L) this.techwebBoostItems.set(path, (L = new Map()));
        L.set(node.id!, worth);
      }
    }
  }
}

/** The nodes' own procs in all_nodes.dm */
const NODE_OVERRIDES: Record<string, (N: TechwebNode) => void> = {
  // Unlocks the Zeta shuttle for purchase
  "/datum/techweb_node/alientech": (N) => {
    N.onResearch = () => void SSshuttle.shuttlePurchaseRequirementsMet.add(ShuttleUnlock.AlienTech);
  },
  // Crappy way of making syndicate gear decon supported until there's another way.
  "/datum/techweb_node/syndicate_basic": (N) => {
    N.boostItemPaths = new Map();
    for (const path of subtypesOf("/datum/uplink_item")) {
      const v = resolvedVars(path);
      const item = typeOf(v.item);
      if (!item || !v.illegalTech) continue;
      N.boostItemPaths.set(item, null); // allows deconning to unlock.
    }
  },
};

/** node_boost_error() */
function nodeBoostError(id: string, message: string) {
  warn(`Invalid boost information for node [${id}]: ${message}`);
  SSresearch.invalidNodeBoost.set(id, message);
}

export const SSresearch = Master.add(new ResearchSubsystem());
world.events.on("roundStart", () => (SSresearch.roundRunning = true));
// Scientists learn from bluespace gas, stimulum, hyper-noblium and burnt miasma
gasHooks.researchPoints = (amount) => void SSresearch.scienceTech?.addPointType(TECHWEB_POINT_TYPE_DEFAULT, amount);
