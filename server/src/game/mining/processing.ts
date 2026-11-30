// The ore processing line. Ported from modules/mining/{machine_processing,machine_stacking,machine_unloading,
// satchel_ore_boxdm}.dm: ore boxes to fill and drag around, the unloading machine that empties boxes onto a
// conveyor, the furnace that smelts ore into sheets of whichever material its console picks (or plasteel), and the
// stacking machine that gathers sheets into stacks of fifty. Mineral machines take input from one side and put
// their output out of the other
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { Structure } from "../objects/structures";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Ore } from "./mining";

const e = escapeHtml;
const DIRS: Record<string, number> = { NORTH: 1, SOUTH: 2, EAST: 4, WEST: 8 };
const dirOf = (v: unknown, fallback: number) => (typeof v === "number" ? v : DIRS[String((v as { $raw?: string } | null)?.$raw ?? v)] ?? fallback);
const SMELT_AMOUNT = 5;
const link = (label: string, act: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;

/** /obj/machinery/mineral: input on one side, output on the other */
export class MineralMachine extends Machinery {
  override type = "/obj/machinery/mineral";
  inputDir = 8;
  outputDir = 4;
  /** Consoles: which way their machine is */
  machinedir = 4;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type) as Record<string, unknown>;
    this.inputDir = dirOf(v.inputDir, this.inputDir);
    this.outputDir = dirOf(v.outputDir, this.outputDir);
  }
  inputTurf(): Turf | null {
    return this.getTurf()?.getStep(this.inputDir) ?? null;
  }
  /** unload_mineral(): out the output side */
  unloadMineral(a: Atom & { forceMove(d: Atom | null): void }) {
    a.forceMove(this.getTurf()?.getStep(this.outputDir) ?? this.getTurf());
  }
}

/** The ore box: shovel ore in, wheel it about, empty it out */
export class OreBox extends Structure implements UIHost {
  override type = "/obj/structure/ore_box";
  uiKind = "browse";
  uiSize: [number, number] = [335, 400];
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Ore) {
      if (!user.transferItemTo(item, this)) return true;
      user.toChat(`<span class='notice'>You put ${e(item.name)} in ${e(this.name)}.</span>`);
      return true;
    }
    // A mining satchel empties straight in
    if (item.isType("/obj/item/storage/bag/ore")) {
      let n = 0;
      for (const o of [...item.contents]) if (o instanceof Ore) {
        o.forceMove(this);
        n++;
      }
      user.toChat(n ? `<span class='notice'>You empty the ore in ${e(item.name)} into ${e(this.name)}.</span>` : `<span class='warning'>${e(item.name)} is empty!</span>`);
      return true;
    }
    if (item.isTool("crowbar")) {
      user.toChat(`<span class='notice'>You begin to dismantle ${e(this.name)}...</span>`);
      void item.useTool(this, user, 50, 50).then((ok: boolean) => {
        if (!ok) return;
        this.dumpOre();
        world.spawn("/obj/item/stack/sheet/mineral/wood", this.getTurf());
        this.qdel();
      });
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  dumpOre() {
    for (const o of [...this.contents]) (o as Item).forceMove(this.getTurf());
  }
  uiTitle() {
    return "Ore Box";
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this) && !user.incapacitated();
  }
  uiData() {
    const counts = new Map<string, number>();
    for (const o of this.contents) if (o instanceof Ore) counts.set(o.name, (counts.get(o.name) ?? 0) + o.amount);
    let dat = "<b>The contents of the ore box reveal...</b><br>";
    for (const [name, n] of counts) dat += `${e(name)}: ${n}<br>`;
    dat += `<br>This unit can hold stacks of ore.<br>${link("Empty box", "empty")}`;
    return { html: dat };
  }
  uiAct(user: Mob, action: string) {
    if (action !== "empty") return false;
    this.dumpOre();
    user.toChat(`<span class='notice'>You empty ${e(this.name)}.</span>`);
    return true;
  }
}

/** The unloading machine: up to ten things a tick off the input tile (and out of ore boxes on it) */
export class UnloadingMachine extends MineralMachine {
  override type = "/obj/machinery/mineral/unloading_machine";
  override process() {
    const t = this.inputTurf();
    if (!t) return;
    let limit = 0;
    for (const b of t.contents) {
      if (!(b instanceof OreBox)) continue;
      for (const o of [...b.contents]) {
        if (!(o instanceof Ore)) continue;
        this.unloadMineral(o);
        if (++limit >= 10) return;
      }
    }
    for (const i of [...t.contents]) {
      if (!(i instanceof Item) || i.anchored) continue;
      this.unloadMineral(i);
      if (++limit >= 10) return;
    }
  }
}

/** The stacking machine: sheets come in one side and leave in stacks of fifty */
export class StackingMachine extends MineralMachine {
  override type = "/obj/machinery/mineral/stacking_machine";
  stacks = new Map<string, number>();
  stackAmt = 50;
  override process() {
    const t = this.inputTurf();
    if (!t) return;
    for (const s of [...t.contents]) {
      if (!s.isType("/obj/item/stack/sheet")) continue;
      const amount = (s as Item & { amount?: number }).amount ?? 1;
      this.stacks.set(s.type, (this.stacks.get(s.type) ?? 0) + amount);
      s.qdel();
    }
    for (const [type, n] of this.stacks) {
      let left = n;
      while (left >= this.stackAmt) {
        this.release(type, this.stackAmt);
        left -= this.stackAmt;
      }
      this.stacks.set(type, left);
    }
  }
  release(type: string, amount: number) {
    if (amount <= 0) return;
    const out = world.spawn<Item & { amount?: number }>(type, null);
    out.amount = amount;
    this.unloadMineral(out);
  }
}
export class StackingConsole extends MineralMachine implements UIHost {
  override type = "/obj/machinery/mineral/stacking_unit_console";
  uiKind = "browse";
  uiSize: [number, number] = [400, 400];
  machine(): StackingMachine | null {
    for (const d of [this.machinedir, 4, 8, 1, 2]) {
      const m = this.getTurf()?.getStep(d)?.contents.find((c): c is StackingMachine => c instanceof StackingMachine);
      if (m) return m;
    }
    return null;
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiTitle() {
    return "Stacking unit console";
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this);
  }
  uiData() {
    const m = this.machine();
    if (!m) return { html: "<b>Stacking unit console</b><br><br>No stacking machine found." };
    let dat = "<b>Stacking unit console</b><br><br>";
    for (const [type, n] of m.stacks) if (n > 0) dat += `${e(String(resolvedVars(type).name ?? type))}: ${n} ${link("Release", "release", { type })}<br>`;
    dat += `<br>Stacking: ${m.stackAmt}`;
    return { html: dat };
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    const m = this.machine();
    if (!m || action !== "release") return false;
    const type = String(params.type);
    const n = m.stacks.get(type) ?? 0;
    m.release(type, n);
    m.stacks.set(type, 0);
    return true;
  }
}

/** The furnace: ore in, the selected material out as sheets, five at a time */
export class ProcessingUnit extends MineralMachine {
  override type = "/obj/machinery/mineral/processing_unit";
  on = false;
  /** sheet type -> sheets' worth of smelted material held */
  stored = new Map<string, number>();
  selected: string | null = "/obj/item/stack/sheet/metal";
  alloy: string | null = null;
  override process() {
    const t = this.inputTurf();
    if (t) {
      for (const o of [...t.contents]) {
        if (!(o instanceof Ore) || !o.refinedType) continue;
        this.stored.set(o.refinedType, (this.stored.get(o.refinedType) ?? 0) + o.amount);
        o.qdel();
      }
    }
    if (!this.on) return;
    if (this.alloy === "plasteel") {
      // Plasteel: one sheet each of metal and plasma per sheet
      const n = Math.min(SMELT_AMOUNT, this.stored.get("/obj/item/stack/sheet/metal") ?? 0, this.stored.get("/obj/item/stack/sheet/mineral/plasma") ?? 0);
      if (!n) return void (this.on = false);
      this.stored.set("/obj/item/stack/sheet/metal", (this.stored.get("/obj/item/stack/sheet/metal") ?? 0) - n);
      this.stored.set("/obj/item/stack/sheet/mineral/plasma", (this.stored.get("/obj/item/stack/sheet/mineral/plasma") ?? 0) - n);
      return this.output("/obj/item/stack/sheet/plasteel", n);
    }
    const mat = this.selected;
    const have = mat ? this.stored.get(mat) ?? 0 : 0;
    if (!mat || !have) return void (this.on = false);
    const n = Math.min(SMELT_AMOUNT, have);
    this.stored.set(mat, have - n);
    this.output(mat, n);
  }
  output(type: string, n: number) {
    if (!typeExists(type)) return;
    const out = world.spawn<Item & { amount?: number }>(type, null);
    out.amount = n;
    this.unloadMineral(out);
  }
}
export class ProcessingConsole extends MineralMachine implements UIHost {
  override type = "/obj/machinery/mineral/processing_unit_console";
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];
  machine(): ProcessingUnit | null {
    for (const d of [this.machinedir, 4, 8, 1, 2]) {
      const m = this.getTurf()?.getStep(d)?.contents.find((c): c is ProcessingUnit => c instanceof ProcessingUnit);
      if (m) return m;
    }
    return null;
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiTitle() {
    return "Production machine console";
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this);
  }
  uiData() {
    const m = this.machine();
    if (!m) return { html: "<b>Smelter control console</b><br><br>No furnace found." };
    let dat = "<b>Smelter control console</b><br><br>";
    for (const [type, n] of m.stored) {
      const name = String(resolvedVars(type).name ?? type);
      dat += `<span class='res_name'>${e(name)}: </span>${n * 2000} cm&sup3; ${m.selected === type && !m.alloy ? "<i>Smelting</i>" : link("<b>Not Smelting</b>", "material", { type })}<br>`;
    }
    dat += `<br><br><b>Smelt Alloys</b><br><span class='res_name'>Plasteel </span>${m.alloy === "plasteel" ? "<i>Smelting</i>" : link("<b>Not Smelting</b>", "alloy", { id: "plasteel" })}<br><br><br>`;
    dat += `Machine is currently ${link(m.on ? "On" : "Off", "toggle")}`;
    return { html: dat };
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    const m = this.machine();
    if (!m) return false;
    if (action === "material") {
      m.selected = String(params.type);
      m.alloy = null;
    } else if (action === "alloy") {
      m.alloy = String(params.id);
      m.selected = null;
    } else if (action === "toggle") m.on = !m.on;
    else return false;
    updateUIs(this);
    return true;
  }
}

registerType("/obj/machinery/mineral", MineralMachine);
registerType("/obj/structure/ore_box", OreBox);
registerType("/obj/machinery/mineral/unloading_machine", UnloadingMachine);
registerType("/obj/machinery/mineral/stacking_machine", StackingMachine);
registerType("/obj/machinery/mineral/stacking_unit_console", StackingConsole);
registerType("/obj/machinery/mineral/processing_unit", ProcessingUnit);
registerType("/obj/machinery/mineral/processing_unit_console", ProcessingConsole);
