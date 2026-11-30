// Building airlocks. Ported (simplified) from objects/structures/door_assembly.dm.
// Metal -> assembly, wrench it down, wire it, stick airlock electronics in, screwdriver = airlock.
// glass sheets make it a glass airlock, a pen names it, a welder takes an unwired one apart again
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { Structure } from "../objects/structures";
import { Stack } from "../items/items";
import { Airlock } from "./doors";
import { ACCESS_NAMES, allStationAccess } from "../access";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";

enum AssemblyState {
  Unwired = 0,
  Wired = 1,
  Electronics = 2,
}

export class AirlockElectronics extends Item {
  override type = "/obj/item/electronics/airlock";
  accesses: number[] = [];
  oneAccess = 0;
  override attackSelf(user: Mob) {
    const opts = [
      { id: "mode", name: `Mode: ${this.oneAccess ? "ANY of the selected accesses" : "ALL of the selected accesses"} (click to switch)` },
      { id: "clear", name: "Clear all (no access needed)" },
      ...allStationAccess().map((a) => ({ id: String(a), name: `${this.accesses.includes(a) ? "[x]" : "[ ]"} ${ACCESS_NAMES[a] ?? a}` })),
    ];
    user.client?.openWindow({ id: `picker:airlockelec${this.id}`, kind: "picker", title: "Airlock electronics", width: 320, height: 420, data: { ui: "airlockelec", action: "toggle", arg: "acc", extra: { board: this.id }, options: opts } });
  }
}

registerUI("airlockelec", (p, action, params) => {
  const b = world.get(Number(params.board));
  if (action !== "toggle" || !(b instanceof AirlockElectronics) || !p.mob?.holds(b)) return;
  const a = String(params.acc);
  if (a === "mode") b.oneAccess = b.oneAccess ? 0 : 1;
  else if (a === "clear") b.accesses = [];
  else {
    const n = Number(a);
    b.accesses = b.accesses.includes(n) ? b.accesses.filter((x) => x !== n) : [...b.accesses, n];
  }
  b.attackSelf(p.mob); // Reopen with the new ticks
});

export class DoorAssembly extends Structure {
  override type = "/obj/structure/door_assembly";
  override anchored = false;
  override density = true;
  state = AssemblyState.Unwired;
  glass = false;
  createdName = "";
  electronics: AirlockElectronics | null = null;

  path(v: string): string | null {
    const x = initial<{ $type?: string } | string>(this.type, v);
    const p = typeof x === "string" ? x : x?.$type;
    return p && typeExists(p) ? p : null;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    const next = !this.anchored ? "It's not secured to the floor (wrench)." : this.state === AssemblyState.Unwired ? "It needs wiring (5 cable)." : this.state === AssemblyState.Wired ? "It needs airlock electronics." : "Screw it shut to finish it.";
    l.push(`<span class='notice'>${next}${this.glass ? " It has glass panels." : ""}</span>`);
    return l;
  }

  override async attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/pen")) {
      user.client?.openWindow({ id: `textinput:doorname${this.id}`, kind: "textinput", title: "Name the airlock", width: 320, height: 180, data: { ui: "doorassembly", action: "name", arg: "text", extra: { assembly: this.id }, prompt: "What should the airlock be called?", maxLength: 40 } });
      return true;
    }
    if (item.isTool("wrench") && this.state === AssemblyState.Unwired) {
      if (!(await item.useTool(this, user, 40))) return true;
      this.anchored = !this.anchored;
      user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} the airlock assembly.</span>`);
      return true;
    }
    if (item.isTool("welder") && !this.anchored && this.state === AssemblyState.Unwired) {
      if (!(await item.useTool(this, user, 40))) return true;
      const sheets = world.spawn<Stack>("/obj/item/stack/sheet/metal", this.getTurf());
      sheets.amount = 4;
      if (this.glass) world.spawn("/obj/item/stack/sheet/glass", this.getTurf());
      user.toChat("<span class='notice'>You disassemble the airlock assembly.</span>");
      this.qdel();
      return true;
    }
    if (item instanceof Stack && item.isType("/obj/item/stack/sheet/glass") && !this.glass && this.path("glassType")) {
      if (!item.use(1)) return true;
      this.glass = true;
      user.toChat("<span class='notice'>You install glass panels into the airlock assembly.</span>");
      return true;
    }
    if (item instanceof Stack && item.isType("/obj/item/stack/cable_coil") && this.anchored && this.state === AssemblyState.Unwired) {
      if (item.amount < 5) return user.toChat("<span class='warning'>You need five lengths of cable.</span>"), true;
      if (!(await user.doAfter(40, this)) || !item.use(5)) return true;
      this.state = AssemblyState.Wired;
      user.toChat("<span class='notice'>You wire the airlock assembly.</span>");
      return true;
    }
    if (item.isTool("wirecutter") && this.state === AssemblyState.Wired) {
      if (!(await item.useTool(this, user, 40))) return true;
      const c = world.spawn<Stack>("/obj/item/stack/cable_coil", this.getTurf());
      c.amount = 5;
      this.state = AssemblyState.Unwired;
      return true;
    }
    if (item instanceof AirlockElectronics && this.state === AssemblyState.Wired) {
      if (!(await user.doAfter(40, this)) || !user.transferItemTo(item, this)) return true;
      this.electronics = item;
      this.state = AssemblyState.Electronics;
      user.toChat("<span class='notice'>You install the airlock electronics.</span>");
      return true;
    }
    if (item.isTool("crowbar") && this.state === AssemblyState.Electronics && this.electronics) {
      if (!(await item.useTool(this, user, 40))) return true;
      this.electronics.forceMove(this.getTurf());
      this.electronics = null;
      this.state = AssemblyState.Wired;
      return true;
    }
    if (item.isTool("screwdriver") && this.state === AssemblyState.Electronics && this.electronics) {
      if (!(await item.useTool(this, user, 40))) return true;
      this.finish(user);
      return true;
    }
    return super.attackBy(item, user);
  }

  finish(user: Mob) {
    const t = this.getTurf();
    const path = (this.glass ? this.path("glassType") : null) ?? this.path("airlockType") ?? "/obj/machinery/door/airlock";
    if (!t || !this.electronics) return;
    const door = world.spawn<Airlock>(path, t);
    const acc = [...this.electronics.accesses];
    if (this.electronics.oneAccess) {
      door.reqAccess = [];
      door.reqOneAccess = acc;
    } else {
      door.reqAccess = acc;
      door.reqOneAccess = [];
    }
    if (this.createdName) door.name = this.createdName;
    door.dir = this.dir;
    this.electronics.qdel();
    user.toChat(`<span class='notice'>You finish the airlock.</span>`);
    log(LogCategory.Game, `${user.ckey} built ${door.name} at ${t.x},${t.y},${t.z}`);
    this.qdel();
  }
}

registerUI("doorassembly", (p, action, params) => {
  const a = world.get(Number(params.assembly));
  if (action !== "name" || !(a instanceof DoorAssembly) || !p.mob?.adjacent(a)) return;
  a.createdName = String(params.text ?? "").replace(/[<>]/g, "").slice(0, 40).trim();
  if (a.createdName) p.toChat(`<span class='notice'>The airlock will be called ${escapeHtml(a.createdName)}.</span>`);
});

registerType("/obj/structure/door_assembly", DoorAssembly);
registerType("/obj/item/electronics/airlock", AirlockElectronics);
