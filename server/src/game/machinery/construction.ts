// Building and unbuilding machines. Ported from machinery/constructable_frame.dm, computer/buildandrepair.dm,
// items/circuitboards/circuitboard.dm and the default_deconstruction_* procs in machinery/_machinery.dm.
// Metal -> frame -> cable -> board -> parts -> screwdriver -> a brand new machine. And back again with a crowbar
import { beam } from "../effects/beam";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item, WEIGHT_CLASS_BULKY, WEIGHT_CLASS_NORMAL } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { Structure } from "../objects/structures";
import { Machinery, BROKEN, type PartReplacerLike } from "./machinery";
import { Stack } from "../items/items";
import { Storage, CollectMode, bluespaceDumpContentAt } from "../items/storage";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { prob, rand } from "../util";
import { transferFingerprints } from "../forensics";
import type { Movable } from "../../engine/movable";

const pathOf = (v: unknown): string | null => (typeof v === "string" ? v : ((v as { $type?: string } | null)?.$type ?? null));
type Counts = Record<string, number>;
function reqOf(board: string): Counts {
  const r = initial<Record<string, number>>(board, "reqComponents");
  return r && typeof r === "object" ? { ...r } : {};
}

// ---- circuit boards ----
/** machine_circuitboards.dm: the brands a vendor board can be set to */
export const VENDING_NAMES_PATHS: [string, string][] = [
  ["/obj/machinery/vending/boozeomat", "Booze-O-Mat"],
  ["/obj/machinery/vending/coffee", "Solar's Best Hot Drinks"],
  ["/obj/machinery/vending/snack", "Getmore Chocolate Corp"],
  ["/obj/machinery/vending/cola", "Robust Softdrinks"],
  ["/obj/machinery/vending/cigarette", "ShadyCigs Deluxe"],
  ["/obj/machinery/vending/games", "Good Clean Fun"],
  ["/obj/machinery/vending/autodrobe", "AutoDrobe"],
  ["/obj/machinery/vending/wardrobe/sec_wardrobe", "SecDrobe"],
  ["/obj/machinery/vending/wardrobe/medi_wardrobe", "MediDrobe"],
  ["/obj/machinery/vending/wardrobe/engi_wardrobe", "EngiDrobe"],
  ["/obj/machinery/vending/wardrobe/atmos_wardrobe", "AtmosDrobe"],
  ["/obj/machinery/vending/wardrobe/cargo_wardrobe", "CargoDrobe"],
  ["/obj/machinery/vending/wardrobe/robo_wardrobe", "RoboDrobe"],
  ["/obj/machinery/vending/wardrobe/science_wardrobe", "SciDrobe"],
  ["/obj/machinery/vending/wardrobe/hydro_wardrobe", "HyDrobe"],
  ["/obj/machinery/vending/wardrobe/curator_wardrobe", "CuraDrobe"],
  ["/obj/machinery/vending/wardrobe/bar_wardrobe", "BarDrobe"],
  ["/obj/machinery/vending/wardrobe/chef_wardrobe", "ChefDrobe"],
  ["/obj/machinery/vending/wardrobe/jani_wardrobe", "JaniDrobe"],
  ["/obj/machinery/vending/wardrobe/law_wardrobe", "LawDrobe"],
  ["/obj/machinery/vending/wardrobe/chap_wardrobe", "ChapDrobe"],
  ["/obj/machinery/vending/wardrobe/chem_wardrobe", "ChemDrobe"],
  ["/obj/machinery/vending/wardrobe/gene_wardrobe", "GeneDrobe"],
  ["/obj/machinery/vending/wardrobe/viro_wardrobe", "ViroDrobe"],
  ["/obj/machinery/vending/clothing", "ClothesMate"],
  ["/obj/machinery/vending/medical", "NanoMed Plus"],
  ["/obj/machinery/vending/wallmed", "NanoMed"],
  ["/obj/machinery/vending/assist", "Vendomat"],
  ["/obj/machinery/vending/engivend", "Engi-Vend"],
  ["/obj/machinery/vending/hydronutrients", "NutriMax"],
  ["/obj/machinery/vending/hydroseeds", "MegaSeed Servitor"],
  ["/obj/machinery/vending/sustenance", "Sustenance Vendor"],
  ["/obj/machinery/vending/dinnerware", "Plasteel Chef's Dinnerware Vendor"],
  ["/obj/machinery/vending/cart", "PTech"],
  ["/obj/machinery/vending/robotics", "Robotech Deluxe"],
  ["/obj/machinery/vending/engineering", "Robco Tool Maker"],
  ["/obj/machinery/vending/sovietsoda", "BODA"],
  ["/obj/machinery/vending/security", "SecTech"],
  ["/obj/machinery/vending/modularpc", "Deluxe Silicate Selections"],
];
/** machine_circuitboards.dm: what a smartfridge board can build */
const FRIDGES_NAME_PATHS: [string, string][] = [
  ["/obj/machinery/smartfridge", "plant produce"],
  ["/obj/machinery/smartfridge/food", "food"],
  ["/obj/machinery/smartfridge/drinks", "drinks"],
  ["/obj/machinery/smartfridge/extract", "slimes"],
  ["/obj/machinery/smartfridge/organ", "organs"],
  ["/obj/machinery/smartfridge/chemistry", "chems"],
  ["/obj/machinery/smartfridge/chemistry/virology", "viruses"],
  ["/obj/machinery/smartfridge/disks", "disks"],
];
const DEPT_LIST = ["General", "Security", "Medical", "Science", "Engineering"];
/** what a board remembers once it has been set: carried into the machine it builds and back out again */
export interface BoardState {
  name: string;
  buildPath: string | null;
  req: Counts | null;
  /** vendor boards: built off station, the machine it builds sells for free */
  onstation: boolean;
  suction: boolean;
  transmit: boolean;
  targetDept: number;
  /** syndicate shuttle boards: whether war was declared, and whether the shuttle has left */
  syndicateShuttle?: { challenge: boolean; moved: boolean };
  /** public nanite chamber boards */
  cloudId?: number;
  /** supply console boards: what it can order, and whether it has been emagged */
  contraband?: boolean;
  emagged?: boolean;
}

export class Circuitboard extends Item {
  override type = "/obj/item/circuitboard";
  buildPath: unknown = null;
  /** vendor boards: the refill canister the chosen brand takes */
  reqOverride: Counts | null = null;
  /** determines if the circuit board originated from a vendor off station or not */
  onstation = true;
  /** dish drive boards */
  suction = true;
  transmit = true;
  /** department management console boards: 1 General, 2 Security, 3 Medical, 4 Science, 5 Engineering */
  targetDept = 1;
  override initialize() {
    super.initialize();
    // a plain thermomachine board is one or the other
    if (this.isType("/obj/item/circuitboard/machine/thermomachine") && !this.build) {
      const freezer = prob(50);
      this.name = freezer ? "Freezer (Machine Board)" : "Heater (Machine Board)";
      this.buildPath = `/obj/machinery/atmospherics/components/unary/thermomachine/${freezer ? "freezer" : "heater"}`;
    }
  }
  get build() {
    return pathOf(this.buildPath);
  }
  requirements(): Counts {
    return this.reqOverride ? { ...this.reqOverride } : reqOf(this.type);
  }
  saveState(): BoardState {
    return { name: this.name, buildPath: this.build, req: this.reqOverride, onstation: this.onstation, suction: this.suction, transmit: this.transmit, targetDept: this.targetDept };
  }
  loadState(s: BoardState | undefined) {
    if (!s) return;
    this.name = s.name;
    this.buildPath = s.buildPath;
    this.reqOverride = s.req;
    this.onstation = s.onstation;
    this.suction = s.suction;
    this.transmit = s.transmit;
    this.targetDept = s.targetDept;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    const req = this.requirements();
    const nice = Object.entries(req).filter(([, n]) => n).map(([p, n]) => `${n} ${initial<string>(p, "name") ?? p}`);
    if (nice.length) l.push(`<span class='notice'>Required components: ${escapeHtml(nice.join(", "))}.</span>`);
    if (this.isType("/obj/item/circuitboard/machine/dish_drive")) {
      l.push(`<span class='notice'>Its suction function is ${this.suction ? "enabled" : "disabled"}. Use it in-hand to switch.</span>`);
      l.push(`<span class='notice'>Its disposal auto-transmit function is ${this.transmit ? "enabled" : "disabled"}. Alt-click it to switch.</span>`);
    }
    if (this.isType("/obj/item/circuitboard/machine/smartfridge")) {
      const name = FRIDGES_NAME_PATHS.find(([p]) => p === this.build)?.[1] ?? "plant produce";
      l.push(`<span class='info'>${escapeHtml(this.name)} is set to ${name}. You can use a screwdriver to reconfigure it.</span>`);
    }
    if (this.isType("/obj/item/circuitboard/computer/card/minor")) l.push(`Currently set to "${DEPT_LIST[this.targetDept - 1]}".`);
    return l;
  }
  /** set_type(): a vendor board set to a brand */
  setVendorType(path: string) {
    const brand = VENDING_NAMES_PATHS.find(([p]) => p === path);
    if (!brand) return;
    this.buildPath = path;
    this.name = `${brand[1]} Vendor (Machine Board)`;
    const canister = pathOf(initial(path, "refillCanister"));
    this.reqOverride = canister ? { [canister]: 1 } : {};
  }
  override attackBy(item: Item, user: Mob) {
    if (!item.isTool("screwdriver")) return super.attackBy(item, user);
    const say = (m: string) => user.toChat(`<span class='notice'>${m}</span>`);
    const swap = (from: string, a: [string, string], b: [string, string], msgA: string, msgB: string) => {
      if (this.build === from) ((this.buildPath = a[0]), (this.name = a[1]), say(msgA));
      else ((this.buildPath = b[0]), (this.name = b[1]), say(msgB));
    };
    if (this.isType("/obj/item/circuitboard/computer/card/minor")) {
      this.targetDept = this.targetDept === DEPT_LIST.length ? 1 : this.targetDept + 1;
      say(`You set the board to "${DEPT_LIST[this.targetDept - 1]}".`);
    } else if (this.isType("/obj/item/circuitboard/computer/libraryconsole")) {
      swap("/obj/machinery/computer/bookmanagement", ["/obj/machinery/computer/libraryconsole", "Library Visitor Console (Computer Board)"], ["/obj/machinery/computer/bookmanagement", "Book Inventory Management Console (Computer Board)"], "Defaulting access protocols.", "Access protocols successfully updated.");
    } else if (this.isType("/obj/item/circuitboard/computer/rdconsole")) {
      swap("/obj/machinery/computer/rdconsole/core", ["/obj/machinery/computer/rdconsole/robotics", "R&D Console - Robotics (Computer Board)"], ["/obj/machinery/computer/rdconsole/core", "R&D Console (Computer Board)"], "Access protocols successfully updated.", "Defaulting access protocols.");
    } else if (this.isType("/obj/item/circuitboard/machine/processor")) {
      swap("/obj/machinery/processor", ["/obj/machinery/processor/slime", "Slime Processor (Machine Board)"], ["/obj/machinery/processor", "Food Processor (Machine Board)"], "Name protocols successfully updated.", "Defaulting name protocols.");
    } else if (this.isType("/obj/item/circuitboard/machine/chem_master")) {
      const condi = this.build === "/obj/machinery/chem_master";
      this.buildPath = condi ? "/obj/machinery/chem_master/condimaster" : "/obj/machinery/chem_master";
      const n = condi ? "CondiMaster" : "ChemMaster";
      this.name = `${n} 3000 (Machine Board)`;
      say(`You change the circuit board setting to "${n}".`);
    } else if (this.isType("/obj/item/circuitboard/machine/tesla_coil") || this.isType("/obj/item/circuitboard/machine/thermomachine")) {
      const tesla = this.isType("/obj/item/circuitboard/machine/tesla_coil");
      const [a, b, na, nb] = tesla
        ? ["/obj/machinery/power/tesla_coil/power", "/obj/machinery/power/tesla_coil/research", "Research", "Power"]
        : ["/obj/machinery/atmospherics/components/unary/thermomachine/freezer", "/obj/machinery/atmospherics/components/unary/thermomachine/heater", "Heater", "Freezer"];
      const toB = this.build !== b;
      const board = tesla ? (toB ? "/obj/item/circuitboard/machine/tesla_coil/research" : "/obj/item/circuitboard/machine/tesla_coil/power") : toB ? "/obj/item/circuitboard/machine/thermomachine/heater" : "/obj/item/circuitboard/machine/thermomachine/freezer";
      this.name = String(initial(board, "name") ?? this.name);
      this.buildPath = toB ? b : a;
      item.playSound("sound/items/screwdriver.ogg", 50, true);
      say(`You change the circuitboard setting to "${toB ? na : nb}".`);
    } else if (this.isType("/obj/item/circuitboard/machine/smartfridge")) {
      const i = FRIDGES_NAME_PATHS.findIndex(([p]) => p === this.build);
      const next = FRIDGES_NAME_PATHS[i === FRIDGES_NAME_PATHS.length - 1 ? 0 : i + 1];
      this.buildPath = next[0];
      say(`You set the board to ${next[1]}.`);
    } else if (this.isType("/obj/item/circuitboard/machine/vendor")) {
      user.client?.openWindow({ id: `picker:vendorboard${this.id}`, kind: "picker", title: "Choose a new brand", width: 300, height: 420, data: { ui: "vendorboard", action: "set", arg: "path", extra: { board: this.id }, options: VENDING_NAMES_PATHS.map(([p, n]) => ({ id: p, name: n })) } });
    } else return super.attackBy(item, user);
    return true;
  }
  override attackSelf(user: Mob) {
    if (this.isType("/obj/item/circuitboard/machine/dish_drive")) {
      this.suction = !this.suction;
      user.toChat(`<span class='notice'>You ${this.suction ? "enable" : "disable"} the board's suction function.</span>`);
      return;
    }
    super.attackSelf(user);
  }
  override altClick(user: Mob) {
    if (!this.isType("/obj/item/circuitboard/machine/dish_drive") || !user.adjacent(this)) return false;
    this.transmit = !this.transmit;
    user.toChat(`<span class='notice'>You ${this.transmit ? "enable" : "disable"} the board's automatic disposal transmission.</span>`);
    return true;
  }
}
registerUI("vendorboard", (p, _action, params) => {
  const b = world.get(Number(params.board));
  if (!(b instanceof Circuitboard) || !p.mob || !p.mob.isHolding(b)) return;
  b.setVendorType(String(params.path ?? ""));
});

/** What a machine's board remembers. A machine that came with the map has had no board yet, so it gets a new one's */
export function boardStateOf(m: Machinery): BoardState | null {
  if (!m.circuitState && m.circuit && typeExists(m.circuit)) {
    const B = world.spawn<Circuitboard>(m.circuit, null);
    m.circuitState = B.saveState();
    B.qdel();
  }
  return m.circuitState as BoardState | null;
}

/** NODECONSTRUCT_1: machines and structures that don't break into parts (holograms) */
export const NODECONSTRUCT_1 = 1 << 7;

// ---- component parts: what's inside a machine. Generated lazily from the board's defaults ----
const parts = new WeakMap<Machinery, Item[]>();
export function componentParts(m: Machinery): Item[] {
  let p = parts.get(m);
  if (p) return p;
  p = [];
  const board = m.circuit;
  if (board && board.startsWith("/obj/item/circuitboard/machine")) {
    const def = (initial<Record<string, unknown>>(board, "defComponents") ?? {}) as Record<string, unknown>;
    const req = (m.circuitState as BoardState | null)?.req ?? reqOf(board);
    for (const [path, n] of Object.entries(req)) {
      if (!n) continue;
      const use = pathOf(def[path]) ?? path;
      if (!typeExists(use)) continue;
      if (use.startsWith("/obj/item/stack")) {
        const s = world.spawn<Stack>(use, null);
        s.amount = n;
        p.push(s);
      } else for (let i = 0; i < n; i++) p.push(world.spawn<Item>(use, null));
    }
  }
  parts.set(m, p);
  return p;
}
/** Original get_part_rating, summed over parts of a kind (for RefreshParts) */
export function partRating(m: Machinery, base: string): number {
  return componentParts(m).filter((i) => i.isType(base)).reduce((a, i) => a + (Number(initial(i.type, "rating")) || 1), 0);
}

/** What's left of a machine built from parts: spawn_frame(), then its board and parts (machinery/deconstruct()) */
function spawnFrameAndParts(m: Machinery, disassembled: boolean, user: Mob | null) {
  const t = m.getTurf();
  if (!t || !m.circuit?.startsWith("/obj/item/circuitboard/machine")) return;
  const inside = componentParts(m);
  const frame = world.spawn<MachineFrame>("/obj/structure/frame/machine", t);
  frame.setAnchored(m.anchored);
  // the frame is already half broken
  if (!disassembled) frame.objIntegrity = frame.maxIntegrity * 0.5;
  transferFingerprints(m, frame);
  frame.frameState = 2;
  frame.updateIcon();
  if (typeExists(m.circuit)) world.spawn<Circuitboard>(m.circuit, t).loadState?.(m.circuitState as BoardState | undefined);
  for (const i of inside) i.forceMove(t);
  parts.delete(m);
  if (user) log(LogCategory.Game, `${user.userkey ?? "?"} deconstructed ${m.name} (${m.type}) at ${t.x},${t.y},${t.z}`);
}

// ---- machine frame ----
export class MachineFrame extends Structure {
  override type = "/obj/structure/frame/machine";
  frameState = 1;
  circuit: Circuitboard | null = null;
  req: Counts = {};
  components: Item[] = [];
  override updateIconState() {
    this.iconState = ["box_0", "box_0", "box_1", "box_2"][this.frameState] ?? "box_0";
  }
  needed() {
    return Object.values(this.req).reduce((a, n) => a + n, 0);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.circuit) l.push(`It has ${escapeHtml(this.circuit.name)} installed.`);
    if (this.frameState === 3) {
      const need = Object.entries(this.req).filter(([, n]) => n > 0).map(([p, n]) => `${n} ${initial<string>(p, "singularName") ?? initial<string>(p, "name") ?? p}${n === 1 ? "" : "s"}`);
      l.push(need.length ? `It requires ${escapeHtml(need.join(", "))}.` : "It does not require any more components.");
    }
    return l;
  }
  override async attackBy(item: Item, user: Mob) {
    const say = (m: string) => user.toChat(`<span class='notice'>${m}</span>`);
    switch (this.frameState) {
      case 1:
        if (item instanceof Circuitboard) return user.toChat("<span class='warning'>The frame needs wiring first!</span>"), true;
        if (item.isType("/obj/item/stack/cable_coil")) {
          const c = item as Stack;
          if (c.amount < 5) return user.toChat("<span class='warning'>You need five lengths of cable to wire the frame!</span>"), true;
          say("You start to add cables to the frame...");
          if (!(await user.doAfter(20, this)) || this.frameState !== 1 || !c.use(5)) return true;
          say("You add cables to the frame.");
          this.frameState = 2;
          this.updateIcon();
          return true;
        }
        if (item.isTool("screwdriver") && !this.anchored) {
          user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} disassembles the frame.</span>`, "<span class='notice'>You start to disassemble the frame...</span>", "You hear banging and clanking.");
          if (!(await item.useTool(this, user, 40, 50)) || this.frameState !== 1) return true;
          say("You disassemble the frame.");
          spawnStack("/obj/item/stack/sheet/metal", this.getTurf(), 5);
          this.qdel();
          return true;
        }
        if (item.isTool("wrench")) return this.wrench(item, user), true;
        break;
      case 2:
        if (item.isTool("wrench")) return this.wrench(item, user), true;
        if (item instanceof Circuitboard) {
          if (!item.isType("/obj/item/circuitboard/machine")) return user.toChat("<span class='warning'>This frame does not accept circuit boards of this type!</span>"), true;
          if (!this.anchored && initial(item.type, "needsAnchored") !== false && initial(item.type, "needsAnchored") !== 0) return user.toChat("<span class='warning'>The frame needs to be secured first!</span>"), true;
          if (!user.transferItemTo(item, this)) return true;
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          say("You add the circuit board to the frame.");
          this.circuit = item;
          this.req = item.requirements();
          this.components = [];
          this.frameState = 3;
          this.updateIcon();
          return true;
        }
        if (item.isTool("wirecutter")) {
          item.playSound("sound/items/wirecutter.ogg", 50, true);
          say("You remove the cables.");
          this.frameState = 1;
          this.updateIcon();
          spawnStack("/obj/item/stack/cable_coil", this.getTurf(), 5);
          return true;
        }
        break;
      case 3:
        if (item.isTool("crowbar")) {
          item.playSound("sound/items/crowbar.ogg", 50, true);
          const t = this.getTurf();
          this.circuit?.forceMove(t);
          for (const c of this.components) c.forceMove(t);
          say(this.components.length ? "You remove the circuit board and other components." : "You remove the circuit board.");
          this.circuit = null;
          this.components = [];
          this.req = {};
          this.frameState = 2;
          this.updateIcon();
          return true;
        }
        if (item.isTool("wrench") && this.circuit && initial(this.circuit.type, "needsAnchored") === false) return this.wrench(item, user), true;
        if (item.isTool("screwdriver")) {
          if (this.needed() > 0) return say("The frame is missing components."), true;
          item.playSound("sound/items/screwdriver.ogg", 50, true);
          this.finish(user);
          return true;
        }
        if (item instanceof PartReplacer) return this.rped(item, user), true;
        if (this.needed() > 0) {
          for (const path of Object.keys(this.req)) {
            if (this.req[path] <= 0 || !item.isType(path)) continue;
            if (item instanceof Stack) {
              const n = Math.min(item.amount, this.req[path]);
              if (!n || !item.use(n)) return true;
              const have = this.components.find((c): c is Stack => c instanceof Stack && c.stackType === item.stackType);
              if (have) have.add(n);
              else this.components.push(spawnStack(item.stackType, this, n));
              this.req[path] -= n;
            } else {
              if (!user.transferItemTo(item, this)) return true;
              this.components.push(item);
              this.req[path]--;
            }
            say(`You add ${escapeHtml(item.name)} to the frame.`);
            return true;
          }
          if (user.intent !== "harm") return user.toChat("<span class='warning'>You cannot add that to the machine!</span>"), true;
        }
        break;
    }
    return super.attackBy(item, user);
  }
  async wrench(item: Item, user: Mob) {
    user.toChat(`<span class='notice'>You start ${this.anchored ? "un" : ""}securing ${escapeHtml(this.name)}...</span>`);
    if (!(await item.useTool(this, user, 40, 75))) return;
    this.anchored = !this.anchored;
    user.toChat(`<span class='notice'>You ${this.anchored ? "" : "un"}secure ${escapeHtml(this.name)}.</span>`);
  }
  /** Original: the RPED dumps whatever fits, best parts first */
  rped(r: PartReplacer, user: Mob) {
    // The bluespace RPED works at range, with a beam to show for it
    if (!user.adjacent(this)) beam(user, this, "rped_upgrade", "icons/effects/beam", 5);
    const pool = [...r.contents].filter((c): c is Item => c instanceof Item).sort((a, b) => (Number(initial(b.type, "rating")) || 0) - (Number(initial(a.type, "rating")) || 0));
    let any = false;
    for (const path of Object.keys(this.req)) {
      while (this.req[path] > 0) {
        const part = pool.find((p) => p.isType(path) && !p.destroyed && p.loc === r);
        if (!part) break;
        if (part instanceof Stack) {
          const n = Math.min(part.amount, this.req[path]);
          part.use(n);
          this.components.push(spawnStack(part.stackType, this, n));
          this.req[path] -= n;
        } else {
          part.forceMove(this);
          this.components.push(part);
          this.req[path]--;
        }
        user.toChat(`<span class='notice'>${escapeHtml(part.name)} applied.</span>`);
        any = true;
      }
    }
    if (any) r.playSound("sound/items/rped.ogg", 40, true);
  }
  finish(user: Mob) {
    const t = this.getTurf();
    const build = this.circuit?.build;
    if (!t || !build || !typeExists(build)) return;
    const m = world.spawn<Machinery>(build, t, { anchored: this.anchored });
    m.anchored = this.anchored;
    m.circuit = this.circuit!.type;
    m.circuitState = this.circuit!.saveState();
    for (const c of this.components) c.forceMove(null);
    parts.set(m, this.components);
    this.circuit!.qdel();
    (m as Machinery & { onConstruction?(): void }).onConstruction?.();
    (m as Machinery & { refreshParts?(): void }).refreshParts?.();
    log(LogCategory.Game, `${user.userkey} built ${m.name} (${build}) at ${t.x},${t.y},${t.z}`);
    this.circuit = null;
    this.components = [];
    this.qdel();
  }
  override deconstruct() {
    const t = this.getTurf();
    if (t) {
      spawnStack("/obj/item/stack/sheet/metal", t, 5);
      if (this.frameState >= 2) spawnStack("/obj/item/stack/cable_coil", t, 5);
      this.circuit?.forceMove(t);
      for (const c of this.components) c.forceMove(t);
    }
    this.qdel();
  }
}

function spawnStack(path: string, loc: Atom | null, n: number): Stack {
  const s = world.spawn<Stack>(path, loc);
  s.amount = n;
  s.updateIcon();
  return s;
}

// ---- computer frame ----
export class ComputerFrame extends Structure {
  override type = "/obj/structure/frame/computer";
  frameState = 0;
  circuit: Circuitboard | null = null;
  override updateIconState() {
    this.iconState = String(this.frameState === 1 && !this.circuit ? 0 : this.frameState);
  }
  override async attackBy(item: Item, user: Mob) {
    const say = (m: string) => user.toChat(`<span class='notice'>${m}</span>`);
    const set = (s: number) => ((this.frameState = s), this.updateIcon());
    switch (this.frameState) {
      case 0:
        if (item.isTool("wrench")) {
          say("You start wrenching the frame into place...");
          if (!(await item.useTool(this, user, 20, 50)) || this.frameState !== 0) return true;
          say("You wrench the frame into place.");
          this.anchored = true;
          set(1);
          return true;
        }
        if (item.isTool("welder")) {
          say("You start deconstructing the frame...");
          if (!(await item.useTool(this, user, 20, 50)) || this.frameState !== 0) return true;
          say("You deconstruct the frame.");
          spawnStack("/obj/item/stack/sheet/metal", this.getTurf(), 5);
          this.qdel();
          return true;
        }
        break;
      case 1:
        if (item.isTool("wrench") && !this.circuit) {
          say("You start to unfasten the frame...");
          if (!(await item.useTool(this, user, 20, 50))) return true;
          say("You unfasten the frame.");
          this.anchored = false;
          set(0);
          return true;
        }
        if (item instanceof Circuitboard && !this.circuit) {
          if (!item.isType("/obj/item/circuitboard/computer")) return user.toChat("<span class='warning'>This frame does not accept circuit boards of this type!</span>"), true;
          if (!user.transferItemTo(item, this)) return true;
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          say(`You place ${escapeHtml(item.name)} inside the frame.`);
          this.circuit = item;
          set(1);
          return true;
        }
        if (item.isTool("screwdriver") && this.circuit) {
          say(`You screw ${escapeHtml(this.circuit.name)} into place.`);
          set(2);
          return true;
        }
        if (item.isTool("crowbar") && this.circuit) {
          say(`You remove ${escapeHtml(this.circuit.name)}.`);
          this.circuit.forceMove(this.getTurf());
          this.circuit = null;
          set(1);
          return true;
        }
        break;
      case 2:
        if (item.isTool("screwdriver")) {
          say("You unfasten the circuit board.");
          set(1);
          return true;
        }
        if (item.isType("/obj/item/stack/cable_coil")) {
          const c = item as Stack;
          if (c.amount < 5) return user.toChat("<span class='warning'>You need five lengths of cable to wire the frame!</span>"), true;
          say("You start adding cables to the frame...");
          if (!(await user.doAfter(20, this)) || this.frameState !== 2 || !c.use(5)) return true;
          say("You add cables to the frame.");
          set(3);
          return true;
        }
        break;
      case 3:
        if (item.isTool("wirecutter")) {
          say("You remove the cables.");
          spawnStack("/obj/item/stack/cable_coil", this.getTurf(), 5);
          set(2);
          return true;
        }
        if (item.isType("/obj/item/stack/sheet/glass")) {
          const g = item as Stack;
          if (g.amount < 2) return user.toChat("<span class='warning'>You need two sheets of glass for this!</span>"), true;
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          say("You start to put in the glass panel...");
          if (!(await user.doAfter(20, this)) || this.frameState !== 3 || !g.use(2)) return true;
          say("You put in the glass panel.");
          set(4);
          return true;
        }
        break;
      case 4:
        if (item.isTool("crowbar")) {
          say("You remove the glass panel.");
          spawnStack("/obj/item/stack/sheet/glass", this.getTurf(), 2);
          set(3);
          return true;
        }
        if (item.isTool("screwdriver")) {
          say("You connect the monitor.");
          this.finish(user);
          return true;
        }
        break;
    }
    return super.attackBy(item, user);
  }
  override altClick(user: Mob) {
    if (this.anchored) return user.toChat("<span class='warning'>You must unwrench the frame before rotating it!</span>"), true;
    this.dir = ({ 1: 4, 4: 2, 2: 8, 8: 1 } as Record<number, number>)[this.dir] ?? 2;
    return true;
  }
  finish(user: Mob) {
    const t = this.getTurf();
    const build = this.circuit?.build;
    if (!t || !build || !typeExists(build)) return;
    const c = world.spawn<Machinery>(build, t, { dir: this.dir, circuit: this.circuit!.type, circuitState: this.circuit!.saveState() });
    this.circuit!.qdel();
    log(LogCategory.Game, `${user.userkey} built ${c.name} (${build}) at ${t.x},${t.y},${t.z}`);
    this.qdel();
  }
  override deconstruct() {
    const t = this.getTurf();
    if (t) {
      spawnStack("/obj/item/stack/sheet/metal", t, 5);
      if (this.frameState === 4) for (let i = 0; i < 2; i++) world.spawn("/obj/item/shard", t);
      if (this.frameState >= 3) spawnStack("/obj/item/stack/cable_coil", t, 5);
      this.circuit?.forceMove(t);
    }
    this.qdel();
  }
}

/** computer/deconstruct(): the frame keeps the board, and the glass unless the screen was smashed */
export function deconstructComputer(m: Machinery, user: Mob | null) {
  const t = m.getTurf();
  if (!t || m.destroyed) return;
  (m as Machinery & { onDeconstruction?(): void }).onDeconstruction?.();
  if (!(m.flags1 & NODECONSTRUCT_1)) {
    // no circuit, no computer frame
    if (m.circuit && typeExists(m.circuit)) {
      const A = world.spawn<ComputerFrame>("/obj/structure/frame/computer", t);
      A.dir = m.dir;
      A.circuit = world.spawn<Circuitboard>(m.circuit, A);
      A.circuit.loadState?.(m.circuitState as BoardState | undefined);
      A.setAnchored(true);
      if (m.stat & BROKEN) {
        if (user) user.toChat("<span class='notice'>The broken glass falls out.</span>");
        else m.playSound("sound/effects/hit_on_shattered_glass.ogg", 70, true);
        world.spawn("/obj/item/shard", t);
        world.spawn("/obj/item/shard", t);
        A.frameState = 3;
      } else {
        user?.toChat("<span class='notice'>You disconnect the monitor.</span>");
        A.frameState = 4;
      }
      A.updateIcon();
    }
    for (const c of [...m.contents]) if (c.isType("/obj")) (c as Movable).forceMove(t);
  }
  if (user) log(LogCategory.Game, `${user.userkey ?? "?"} deconstructed ${m.name} (${m.type}) at ${t.x},${t.y},${t.z}`);
  m.qdel();
}

/** /obj/item/stock_parts */
export class StockPart extends Item {
  override type = "/obj/item/stock_parts";
  rating = 1;
  override initialize() {
    super.initialize();
    this.pixelX = rand(-5, 5);
    this.pixelY = rand(-5, 5);
  }
  /** get_part_rating() */
  override getPartRating() {
    return this.rating;
  }
}

// ---- the RPED (stock_parts.dm, with the rped storage components of rped.dm) ----
export class PartReplacer extends Storage implements PartReplacerLike {
  override type = "/obj/item/storage/part_replacer";
  worksFromDistance = false;
  pshoomOrBeepboopblorpzingshadashwoosh = "sound/items/rped.ogg";
  altSound: string | null = null;

  /** The rped and bluespace/rped storage components */
  override applyStorageDefaults() {
    const bluespace = this.isType("/obj/item/storage/part_replacer/bluespace");
    this.collectionMode = CollectMode.Everything;
    this.allowQuickGather = true;
    this.allowQuickEmpty = true;
    this.clickGather = true;
    this.maxWClass = bluespace ? WEIGHT_CLASS_BULKY : WEIGHT_CLASS_NORMAL; // can fit vending refills
    this.maxCombinedWClass = bluespace ? 800 : 100;
    this.storageSlots = bluespace ? 400 : 50;
    this.displayNumericalStacking = true;
    super.applyStorageDefaults();
  }

  /** rped/can_be_inserted(): machine parts only */
  override canInsert(I: Item, M: Mob | null, stopMessages = false): boolean {
    const ok = super.canInsert(I, M, stopMessages);
    if (!I.getPartRating()) {
      if (!stopMessages) M?.toChat(`<span class='warning'>${escapeHtml(this.name)} only accepts machine parts!</span>`);
      return false;
    }
    return ok;
  }

  /** The bluespace one's dump_content_at() */
  override dumpContentAt(dest: Atom, M: Mob): Promise<boolean> {
    if (this.isType("/obj/item/storage/part_replacer/bluespace")) return bluespaceDumpContentAt(this, dest, M);
    return super.dumpContentAt(dest, M);
  }

  /** pre_attack(): next to a machine with parts it exchanges them, and the attack carries on */
  override preAttack(T: Atom, user: Mob, params?: Record<string, unknown>): boolean {
    if (!(T instanceof Machinery) || !T.circuit) return super.preAttack(T, user, params);
    if (user.adjacent(T)) {
      // no TK upgrading.
      if (this.worksFromDistance) beam(user, T, "rped_upgrade", "icons/effects/beam", 5);
      T.exchangeParts(user, this);
      return false;
    }
    return super.preAttack(T, user, params);
  }

  /** afterattack(): the bluespace one works from afar */
  override afterAttack(T: Atom, user: Mob, adjacent: boolean, params?: Record<string, unknown>) {
    if (adjacent || !(T instanceof Machinery) || !T.circuit) return super.afterAttack(T, user, adjacent, params);
    if (this.worksFromDistance) {
      beam(user, T, "rped_upgrade", "icons/effects/beam", 5);
      T.exchangeParts(user, this);
      return;
    }
    return super.afterAttack(T, user, adjacent, params);
  }

  /** play_rped_sound(): the bluespace one's pshoom, one time in a hundred its other pshoom */
  playRpedSound() {
    if (this.altSound && prob(1)) this.playSound(this.altSound, 40, true);
    else this.playSound(this.pshoomOrBeepboopblorpzingshadashwoosh, 40, true);
  }
}

Machinery.spawnFrameAndParts = spawnFrameAndParts;
Machinery.componentPartsOf = componentParts;
Machinery.setComponentParts = (m, p) => void parts.set(m, p);
Machinery.circuitRequirementsOf = (m) => ((m.circuitState as BoardState | null)?.req ?? (m.circuit ? reqOf(m.circuit) : {})) as Record<string, number>;

registerType("/obj/item/circuitboard", Circuitboard);
registerType("/obj/structure/frame/machine", MachineFrame);
registerType("/obj/structure/frame/computer", ComputerFrame);
registerType("/obj/item/storage/part_replacer", PartReplacer);
registerType("/obj/item/stock_parts", StockPart);
