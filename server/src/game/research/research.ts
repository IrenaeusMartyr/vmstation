// Research and development. Ported from modules/research. Techweb nodes (111) and designs (771)
// come straight from the typetree. The station techweb earns points over time, the R&D console spends
// them on nodes, and the lathes print whatever's unlocked
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars, typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { Stack } from "../items/items";
import { Subsystem, Master } from "../../controllers/master";
import type { UIHost } from "../ui";
import { Intent } from "../../engine/mob";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { SSblackbox, FeedbackType } from "../blackbox";
import { SSshuttle, ShuttleUnlock } from "../shuttle/emergency";
import { sqlTime } from "../../database/db";

export const IMPRINTER = 1;
export const PROTOLATHE = 2;
export const AUTOLATHE = 4;

export interface Design {
  id: string;
  name: string;
  buildType: number;
  materials: Record<string, number>;
  buildPath: string;
  category: string[];
  /** departmental_flags: which department lathes can print it (ALL by default) */
  departmentalFlags?: number;
}
export interface Node {
  id: string;
  name: string;
  desc: string;
  prereqs: string[];
  designs: string[];
  cost: number;
  starting: boolean;
  hidden: boolean;
  /** Items that reveal this node when an experimentor or destructive analyzer works on them (boost_item_paths) */
  boostPaths?: string[];
}

const designs = new Map<string, Design>();
const nodes = new Map<string, Node>();

/** Design costs. a couple of original designs have costs the dm parser choked on ("list (a = 1, b = 2)" with a space,
 * or tg's "rigid material" category). Fix those up instead of showing ERROR: Report This in the lathe (issue #61) */
function designMaterials(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(raw as Record<string, unknown>)) {
    if (k === "$raw" && typeof n === "string") {
      for (const m of n.matchAll(/(\/datum\/material\/\w+)\s*=\s*(\d+)/g)) out[m[1]] = Number(m[2]);
    } else if (k === "rigid material") out["/datum/material/iron"] = Number(n);
    else if (k.startsWith("/datum/material/") && Number.isFinite(Number(n))) out[k] = Number(n);
  }
  return out;
}

export function loadResearch() {
  for (const p of subtypesOf("/datum/design")) {
    const v = resolvedVars(p);
    const path = (v.buildPath as any)?.$type ?? v.buildPath;
    if (typeof v.id !== "string" || v.id === "IGNORE_THIS_DESIGN" || typeof path !== "string" || !typeExists(path)) continue;
    designs.set(v.id, {
      id: v.id,
      name: String(v.name ?? v.id),
      buildType: Number(v.buildType ?? 0),
      materials: designMaterials(v.materials),
      buildPath: path,
      category: Array.isArray(v.category) ? (v.category as string[]).map(String) : [],
      departmentalFlags: typeof v.departmentalFlags === "number" ? v.departmentalFlags : 0xffffff,
    });
  }
  for (const p of subtypesOf("/datum/techweb_node")) {
    const v = resolvedVars(p);
    if (typeof v.id !== "string") continue;
    const costs = v.researchCosts && typeof v.researchCosts === "object" ? Object.values(v.researchCosts as Record<string, number>) : [];
    nodes.set(v.id, {
      id: v.id,
      name: String(v.displayName ?? v.id),
      desc: String(v.description ?? ""),
      prereqs: (v.prereqIds as string[]) ?? [],
      designs: (v.designIds as string[]) ?? [],
      cost: costs.reduce((a: number, b) => a + Number(b), 0),
      starting: !!v.startingNode,
      hidden: !!v.hidden,
      boostPaths: (Array.isArray(v.boostItemPaths) ? v.boostItemPaths : []).map((b: unknown) => (typeof b === "string" ? b : (b as { $type?: string })?.$type)).filter((b: unknown): b is string => typeof b === "string"),
    });
  }
  // vm/station extras that never existed as techweb datums
  addNode({
    id: "synthflesh_cloning",
    name: "Synthflesh Cloning",
    desc: "Cloning pods grow bodies out of 100u of synthflesh: twice as fast and the clone comes out healthy.",
    prereqs: ["cloning"],
    designs: [],
    cost: 4000,
  });
  // Syndicate research: anything illegal from an uplink can be taken apart to reveal it
  const syndie = nodes.get("syndicate_basic");
  if (syndie) {
    for (const u of subtypesOf("/datum/uplink_item")) {
      const v = resolvedVars(u) as { item?: unknown; illegalTech?: boolean };
      const item = typeof v.item === "string" ? v.item : (v.item as { $type?: string } | null)?.$type;
      if (item && v.illegalTech && !syndie.boostPaths!.includes(item)) syndie.boostPaths!.push(item);
    }
  }
  for (const n of nodes.values()) if (n.starting) station.researched.add(n.id);
  return { designs: designs.size, nodes: nodes.size };
}

/** vm/station originals: nodes and designs the original never had (powersuits etc). Call at import time */
export function addNode(n: Omit<Node, "starting" | "hidden"> & Partial<Node>) {
  nodes.set(n.id, { starting: false, hidden: false, ...n });
}
export function addDesign(d: Design) {
  designs.set(d.id, d);
}

/** The station's techweb */
export const station = { points: 0, researched: new Set<string>(), boosted: new Set<string>(), log: [] as { name: string; cost: number; who: string; where: string }[] };

/** Every design, researched or not (the smelter knows its alloys from the start) */
export function allDesigns(): Design[] {
  return [...designs.values()];
}
export function unlockedDesigns(): Design[] {
  const out: Design[] = [];
  for (const id of station.researched) for (const d of nodes.get(id)?.designs ?? []) {
    const des = designs.get(d);
    if (des) out.push(des);
  }
  // Autolathe has its own starting list (category "initial") even with nothing researched
  for (const d of designs.values()) if (d.category.includes("initial") && !out.includes(d)) out.push(d);
  return out;
}

/** every design id the station has unlocked (nanite programs aren't lathe designs, so they ask this) */
export function researchedDesignIds(): Set<string> {
  const out = new Set<string>();
  for (const id of station.researched) for (const d of nodes.get(id)?.designs ?? []) out.add(d);
  return out;
}

/** techweb_item_boost_check: the nodes this item would boost */
export function boostableNodes(itemType: string): Node[] {
  return [...nodes.values()].filter((n) => n.boostPaths?.includes(itemType));
}
/** boost_with_path: boosting a hidden node reveals it (autounlock_by_boost) */
export function boostWithPath(itemType: string): Node[] {
  const out = boostableNodes(itemType).filter((n) => !station.boosted.has(n.id));
  for (const n of out) station.boosted.add(n.id);
  return out;
}
export function nodeVisible(n: Node) {
  return !n.hidden || station.researched.has(n.id) || station.boosted.has(n.id);
}

export function available(n: Node) {
  return !station.researched.has(n.id) && n.prereqs.every((p) => station.researched.has(p));
}

/** points tick in from the r&d servers, like the original (more servers = more points) */
/** How many servers' worth of research the station makes. research/servers.ts fills this in */
export const researchServers = { output: () => 0 };

class ResearchSubsystem extends Subsystem {
  override name = "research";
  override wait = 10;
  override priority = 92;
  override fire() {
    const servers = researchServers.output();
    station.points += 52.3 * Math.max(servers, 0.25) / 10; // ~52 points a second per server, the original general research rate
  }
}
export const SSresearch = Master.add(new ResearchSubsystem());

/** material storage shared by the lathes (each lathe has its own) */
export const MATERIAL_SHEETS: Record<string, string> = {
  "/datum/material/iron": "/obj/item/stack/sheet/metal",
  "/datum/material/glass": "/obj/item/stack/sheet/glass",
  "/datum/material/silver": "/obj/item/stack/sheet/mineral/silver",
  "/datum/material/gold": "/obj/item/stack/sheet/mineral/gold",
  "/datum/material/diamond": "/obj/item/stack/sheet/mineral/diamond",
  "/datum/material/uranium": "/obj/item/stack/sheet/mineral/uranium",
  "/datum/material/plasma": "/obj/item/stack/sheet/mineral/plasma",
  "/datum/material/titanium": "/obj/item/stack/sheet/mineral/titanium",
  "/datum/material/bluespace": "/obj/item/stack/sheet/bluespace_crystal",
  "/datum/material/bananium": "/obj/item/stack/sheet/mineral/bananium",
  "/datum/material/plastic": "/obj/item/stack/sheet/plastic",
};
export const SHEET_VALUE = 2000; // MINERAL_MATERIAL_AMOUNT

export class Lathe extends Machinery implements UIHost {
  override type = "/obj/machinery/rnd/production";
  buildType = PROTOLATHE;
  /** What the lathe has inside (material path -> amount). obj.materials is what the lathe is made of */
  storedMaterials = new Map<string, number>();
  busy = false;
  uiKind = "lathe";
  uiSize: [number, number] = [520, 580];
  /** allowed_department_flags: department lathes only print their department's designs (null = everything) */
  allowedDepartmentFlags: number | null = null;
  departmentTag = "Unidentified";

  override initialize() {
    super.initialize();
    if (this.isType("/obj/machinery/autolathe")) this.buildType = AUTOLATHE;
    else if (this.isType("/obj/machinery/rnd/production/circuit_imprinter")) this.buildType = IMPRINTER;
    // the techfab prints both
    else if (this.isType("/obj/machinery/rnd/production/techfab")) this.buildType = PROTOLATHE | IMPRINTER;
    else this.buildType = PROTOLATHE;
    const v = resolvedVars(this.type);
    this.allowedDepartmentFlags = typeof v.allowedDepartmentFlags === "number" ? v.allowedDepartmentFlags : null;
    if (typeof v.departmentTag === "string") this.departmentTag = v.departmentTag;
    // Protolathes and imprinters draw on the station's ore silo when there is one (remote_materials)
    if (this.buildType !== AUTOLATHE) world.events.emit("remoteMaterials", this);
  }

  override attackBy(item: Item, user: Mob) {
    // Feeding sheets in
    for (const [mat, sheet] of Object.entries(MATERIAL_SHEETS)) {
      if (item.isType(sheet) && item instanceof Stack) {
        const n = item.amount;
        this.storedMaterials.set(mat, (this.storedMaterials.get(mat) ?? 0) + n * SHEET_VALUE);
        user.unequip(item);
        item.qdel();
        user.toChat(`<span class='notice'>You insert ${n} sheet${n === 1 ? "" : "s"} into ${escapeHtml(this.name)}.</span>`);
        world.events.emit("latheMaterials", this, "deposited", n, "sheets", { [mat]: SHEET_VALUE });
        this.playSound("sound/machines/click.ogg", 30, true);
        return true;
      }
    }
    // The original autolathe also ate any item made of materials (recycling)
    if (this.buildType === AUTOLATHE && item.materials && Object.keys(item.materials).length && user.intent !== Intent.Harm) {
      for (const [m, n] of Object.entries(item.materials)) this.storedMaterials.set(m, (this.storedMaterials.get(m) ?? 0) + Number(n));
      user.unequip(item);
      item.qdel();
      user.toChat(`<span class='notice'>You recycle ${escapeHtml(item.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }

  /** The design's department flags match this lathe's */
  allowsDesign(d: Design) {
    return this.allowedDepartmentFlags === null || ((d.departmentalFlags ?? 0xffffff) & this.allowedDepartmentFlags) !== 0;
  }
  uiData() {
    const list = unlockedDesigns().filter((d) => d.buildType & this.buildType && this.allowsDesign(d));
    return {
      title: this.allowedDepartmentFlags !== null ? `${this.departmentTag} Department Lathe` : this.name,
      materials: [...this.storedMaterials.entries()].map(([m, n]) => ({ id: m, name: m.split("/").pop(), sheets: Math.floor(n / SHEET_VALUE), amount: n })),
      designs: list.map((d) => ({ id: d.id, name: d.name, category: d.category.filter((c) => c !== "initial")[0] ?? "Misc", cost: Object.entries(d.materials).map(([m, n]) => `${Math.round(Number(n))} ${m.split("/").pop()}`).join(", "), can: this.canBuild(d) })),
      busy: this.busy,
    };
  }
  canBuild(d: Design) {
    return Object.entries(d.materials).every(([m, n]) => (this.storedMaterials.get(m) ?? 0) >= Number(n));
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "eject") {
      const m = String(params.id);
      const sheet = MATERIAL_SHEETS[m];
      const have = Math.floor((this.storedMaterials.get(m) ?? 0) / SHEET_VALUE);
      if (!sheet || !have) return false;
      const s = world.spawn<Stack>(sheet, this.getTurf());
      s.amount = Math.min(50, have);
      this.storedMaterials.set(m, (this.storedMaterials.get(m) ?? 0) - s.amount * SHEET_VALUE);
      world.events.emit("latheMaterials", this, "ejected", -s.amount, "sheets", { [m]: SHEET_VALUE });
      return true;
    }
    if (action !== "build" || this.busy || this.stat & (NOPOWER | BROKEN)) return false;
    const d = designs.get(String(params.id));
    if (!d || !(d.buildType & this.buildType) || !this.allowsDesign(d) || !unlockedDesigns().includes(d) || !this.canBuild(d)) return false;
    // Only as many as the materials stretch to
    let count = 0;
    for (const want = Math.max(1, Math.min(10, Number(params.count) || 1)); count < want && this.canBuild(d); count++) for (const [m, n] of Object.entries(d.materials)) this.storedMaterials.set(m, (this.storedMaterials.get(m) ?? 0) - Number(n));
    world.events.emit("latheMaterials", this, "built", -count, d.name, d.materials);
    this.busy = true;
    this.addTimer(() => {
      for (let i = 0; i < count; i++) world.spawn(d.buildPath, this.getTurf());
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "item_printed", count, [this.type, d.buildPath]);
      this.busy = false;
    }, 10 + count * 5);
    investigateLog(this, `${keyName(user)} built ${count} of ${d.buildPath} at ${this.name}(${this.type}).`, InvestigateSubject.Research);
    return true;
  }
}

/** The R&D console: spend points on techweb nodes */
export class RndConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/rdconsole";
  uiKind = "rnd";
  uiSize: [number, number] = [620, 600];
  uiData() {
    return {
      points: Math.floor(station.points),
      nodes: [...nodes.values()].filter(nodeVisible).map((n) => ({ id: n.id, name: n.name, desc: n.desc, cost: n.cost, researched: station.researched.has(n.id), available: available(n), designs: n.designs.map((d) => designs.get(d)?.name ?? d).slice(0, 12) })),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "research") return false;
    const n = nodes.get(String(params.id));
    if (!n || !nodeVisible(n) || !available(n) || station.points < n.cost) return false;
    investigateLog(this, `${keyName(user)} researched ${n.id}(${JSON.stringify({ "General Research": n.cost })}) on techweb id SCIENCE.`, InvestigateSubject.Research);
    SSblackbox.recordFeedback(FeedbackType.Associative, "science_techweb_unlock", 1, { id: n.id, name: n.name, price: JSON.stringify({ "General Research": n.cost }), time: sqlTime(new Date()) });
    station.points -= n.cost;
    station.researched.add(n.id);
    // The alien technology node unlocks the Zeta shuttle for purchase
    if (n.id === "alientech") SSshuttle.shuttlePurchaseRequirementsMet.add(ShuttleUnlock.AlienTech);
    station.log.push({ name: n.name, cost: n.cost, who: (user as Mob & { realName?: string }).realName ?? user.name, where: this.getTurf()?.area?.name ?? "?" });
    this.say(`Researched ${n.name}.`);
    return true;
  }
}

/** Destructive analyzer: feeding it items gives a point boost based on what they're made of */
export class DestructiveAnalyzer extends Machinery {
  override type = "/obj/machinery/rnd/destructive_analyzer";
  override attackBy(item: Item, user: Mob) {
    if (user.intent === Intent.Harm) return super.attackBy(item, user);
    const value = Object.values(item.materials ?? {}).reduce((a: number, b) => a + Number(b), 0) / 20 + 50;
    user.unequip(item);
    item.qdel();
    station.points += value;
    user.toChat(`<span class='notice'>${escapeHtml(this.name)} destroys ${escapeHtml(item.name)}, yielding ${Math.round(value)} research points.</span>`);
    for (const n of boostWithPath(item.type)) user.toChat(`<span class='notice'>The analysis reveals new research: ${escapeHtml(n.name)}.</span>`);
    return true;
  }
}

registerType("/obj/machinery/rnd/production", Lathe);
registerType("/obj/machinery/autolathe", Lathe);
registerType("/obj/machinery/computer/rdconsole", RndConsole);
registerType("/obj/machinery/rnd/destructive_analyzer", DestructiveAnalyzer);
world.events.on("roundStart", () => {
  station.points = 0;
  station.boosted.clear();
});
