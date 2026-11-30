// building pipes. ported (simplified) from modules/atmospherics/machinery/pipes/construction.dm + RPD.dm.
// the RPD prints a pipe fitting (or a disposal pipe segment) in front of you; wrench a fitting down and it
// becomes a real pipe, wrench a real pipe off (if the pressure isn't crazy) and it pops back into a fitting
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Pipe } from "./pipes";
import { rebuildPipenets, pipelineOf, nodesOf } from "./pipenet";
import { ONE_ATMOSPHERE } from "./gas";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";

/** what the RPD can make: [label, path, bent?] */
export const RPD_ATMOS: [string, string, boolean?][] = [
  ["Pipe", "/obj/machinery/atmospherics/pipe/simple/general/visible"],
  ["Bent Pipe", "/obj/machinery/atmospherics/pipe/simple/general/visible", true],
  ["Manifold", "/obj/machinery/atmospherics/pipe/manifold/general/visible"],
  ["4-Way Manifold", "/obj/machinery/atmospherics/pipe/manifold4w/general/visible"],
  ["Gas Pump", "/obj/machinery/atmospherics/components/binary/pump"],
  ["Volume Pump", "/obj/machinery/atmospherics/components/binary/volume_pump"],
  ["Manual Valve", "/obj/machinery/atmospherics/components/binary/valve"],
  ["Passive Gate", "/obj/machinery/atmospherics/components/binary/passive_gate"],
  ["Gas Filter", "/obj/machinery/atmospherics/components/trinary/filter"],
  ["Gas Mixer", "/obj/machinery/atmospherics/components/trinary/mixer"],
  ["Connector", "/obj/machinery/atmospherics/components/unary/portables_connector"],
  ["Vent", "/obj/machinery/atmospherics/components/unary/vent_pump"],
  ["Scrubber", "/obj/machinery/atmospherics/components/unary/vent_scrubber"],
  ["Injector", "/obj/machinery/atmospherics/components/unary/outlet_injector"],
  ["Heat Exchange Pipe", "/obj/machinery/atmospherics/pipe/heat_exchanging/simple"],
];
export const RPD_DISPOSAL: [string, string, boolean?][] = [
  ["Disposal Pipe", "/obj/structure/disposalpipe/segment"],
  ["Bent Disposal Pipe", "/obj/structure/disposalpipe/segment", true],
  ["Junction", "/obj/structure/disposalpipe/junction"],
  ["Y-Junction", "/obj/structure/disposalpipe/junction/yjunction"],
  ["Trunk", "/obj/structure/disposalpipe/trunk"],
  ["Sorting Junction", "/obj/structure/disposalpipe/sorting/mail"],
  ["Disposal Bin", "/obj/machinery/disposal/bin"],
  ["Outlet", "/obj/structure/disposaloutlet"],
  ["Chute", "/obj/machinery/disposal/deliveryChute"],
];
const DIAG: Record<number, number> = { 1: 5, 4: 6, 2: 10, 8: 9 }; // a facing -> the bent dir (n->ne, e->se, s->sw, w->nw)

export class PipeFitting extends Item {
  override type = "/obj/item/pipe";
  pipeType = "";
  pipeDir = 2;
  layer2 = 2;
  bent = false;
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Wrench it down to install it. Use it in hand to rotate.</span>");
    return l;
  }
  override attackSelf(user: Mob) {
    // rotate clockwise (diagonals for bent pipes)
    const order = this.bent ? [5, 6, 10, 9] : [1, 4, 2, 8];
    this.pipeDir = order[(order.indexOf(this.pipeDir) + 1) % 4] ?? order[0];
    this.dir = this.pipeDir;
    user.toChat(`<span class='notice'>You rotate ${escapeHtml(this.name)}.</span>`);
  }
  async wrenchAct(user: Mob, tool: Item) {
    const t = this.getTurf();
    if (!t || !this.pipeType) return false;
    if (!this.loc?.isTurf()) return user.toChat("<span class='warning'>You need to put it down first.</span>"), true;
    if (t.contents.some((c) => c instanceof Machinery && c.type.startsWith("/obj/machinery/atmospherics") && (c as Machinery & { pipingLayer?: number }).pipingLayer === this.layer2 && !(c instanceof Pipe && this.overlapsOk(c)))) return user.toChat("<span class='warning'>Something is already connected there.</span>"), true;
    if (!(await tool.useTool(this, user, 5, 50))) return true;
    const m = world.spawn<Machinery & { pipingLayer?: number }>(this.pipeType, t, { dir: this.pipeDir });
    m.dir = this.pipeDir;
    if ("pipingLayer" in m) m.pipingLayer = this.layer2;
    user.toChat(`<span class='notice'>You fasten ${escapeHtml(this.name)}.</span>`);
    log(LogCategory.Game, `${user.ckey} built ${this.pipeType} at ${t.x},${t.y},${t.z}`);
    this.qdel();
    rebuildPipenets();
    return true;
  }
  overlapsOk(_c: Pipe) {
    return false;
  }
}

/** wrench an installed pipe/component off. the original threw you across the room if the pressure was over 2 atm */
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!item.isTool("wrench") || !(target instanceof Machinery) || !target.type.startsWith("/obj/machinery/atmospherics")) return;
  if (!(target instanceof Pipe) && !nodesOf(target as never).length) return;
  out.handled = true;
  void unwrench(target, user, item);
});
async function unwrench(m: Machinery, user: Mob, tool: Item) {
  const air = m instanceof Pipe ? pipelineOf(m)?.air : nodesOf(m as never).find((l) => l)?.air;
  const env = m.getTurf();
  user.toChat(`<span class='notice'>You begin to unfasten ${escapeHtml(m.name)}...</span>`);
  if (!(await tool.useTool(m, user, 20, 50)) || m.destroyed) return;
  if (air && air.pressure() > 2 * ONE_ATMOSPHERE + 0) {
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} is sent flying by pressure!</span>`, "<span class='userdanger'>The pressure sends you flying!</span>", undefined, user);
    const dir = [1, 2, 4, 8][Math.floor(Math.random() * 4)];
    let dest: Turf | null = user.getTurf();
    for (let i = 0; i < 4 && dest; i++) dest = dest.getStep(dir) ?? dest;
    if (dest) user.throwAt(dest, 4, 1, m);
  }
  const f = world.spawn<PipeFitting>("/obj/item/pipe", env);
  f.pipeType = m.type;
  f.pipeDir = m.dir;
  f.dir = m.dir;
  f.bent = [5, 6, 9, 10].includes(m.dir);
  f.layer2 = (m as Machinery & { pipingLayer?: number }).pipingLayer ?? 2;
  f.name = `${m.name} fitting`;
  f.icon = m.icon;
  f.iconState = m.iconState;
  user.toChat(`<span class='notice'>You unfasten ${escapeHtml(m.name)}.</span>`);
  log(LogCategory.Game, `${user.ckey} unwrenched ${m.type} at ${m.x},${m.y},${m.z}`);
  m.qdel();
  rebuildPipenets();
}

/** disposal segments from the RPD: wrench + weld to finish (original disposalconstruct) */
export class DisposalConstruct extends Item {
  override type = "/obj/structure/disposalconstruct";
  pipeType = "/obj/structure/disposalpipe/segment";
  anchoredDown = false;
  override attackSelf(user: Mob) {
    this.dir = [1, 4, 2, 8, 5, 6, 10, 9][([1, 4, 2, 8, 5, 6, 10, 9].indexOf(this.dir) + 1) % 8];
    user.toChat(`<span class='notice'>You rotate ${escapeHtml(this.name)}.</span>`);
  }
  async wrenchAct(user: Mob, tool: Item) {
    if (!this.loc?.isTurf()) return false;
    if (!(await tool.useTool(this, user, 5, 50))) return true;
    this.anchoredDown = !this.anchoredDown;
    this.anchored = this.anchoredDown;
    user.toChat(`<span class='notice'>You ${this.anchoredDown ? "attach" : "detach"} ${escapeHtml(this.name)}.</span>`);
    return true;
  }
  async welderAct(user: Mob, tool: Item) {
    if (!this.anchoredDown) return user.toChat("<span class='warning'>You need to attach it to the plating first!</span>"), true;
    if (!(await tool.useTool(this, user, 8, 50))) return true;
    const t = this.getTurf();
    if (!t) return true;
    const p = world.spawn(this.pipeType, t, { dir: this.dir });
    p.dir = this.dir;
    (p as Atom & { computeDirs?: () => void }).computeDirs?.();
    (p as Atom & { lateInitialize?: () => void }).lateInitialize?.();
    for (const c of t.contents) if (c !== p) (c as Atom & { lateInitialize?: () => void }).lateInitialize?.();
    user.toChat(`<span class='notice'>You weld ${escapeHtml(this.name)} in place.</span>`);
    this.qdel();
    return true;
  }
}

export class RPD extends Item {
  override type = "/obj/item/pipe_dispenser";
  rpdMode: "atmos" | "disposal" = "atmos";
  rpdChoice = 0;
  layer2 = 2;
  override attackSelf(user: Mob) {
    const list = this.rpdMode === "atmos" ? RPD_ATMOS : RPD_DISPOSAL;
    const opts = [
      { id: "mode", name: `Category: ${this.rpdMode === "atmos" ? "Atmospherics" : "Disposals"} (switch)` },
      ...(this.rpdMode === "atmos" ? [{ id: "layer", name: `Piping layer: ${this.layer2} (cycle)` }] : []),
      ...list.map(([label], i) => ({ id: `p${i}`, name: `${i === this.rpdChoice ? "> " : ""}${label}` })),
    ];
    user.client?.openWindow({ id: `picker:rpd${this.id}`, kind: "picker", title: "Rapid Pipe Dispenser", width: 300, height: 420, data: { ui: "rpd", action: "pick", arg: "what", extra: { r: this.id }, options: opts } });
  }
  override async afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    const t = target.isTurf() ? (target as Turf) : target.getTurf();
    if (!t || t.density) return;
    const [label, path, bent] = (this.rpdMode === "atmos" ? RPD_ATMOS : RPD_DISPOSAL)[this.rpdChoice] ?? [];
    if (!path || !typeExists(path)) return user.toChat("<span class='warning'>The RPD can't make that.</span>");
    user.toChat(`<span class='notice'>You start building a ${label!.toLowerCase()}...</span>`);
    this.playSound("sound/machines/click.ogg", 50, true);
    if (!(await user.doAfter(4, t))) return;
    const dir = bent ? DIAG[user.dir] ?? 5 : user.dir || 2;
    if (this.rpdMode === "atmos") {
      const f = world.spawn<PipeFitting>("/obj/item/pipe", t);
      f.pipeType = path;
      f.pipeDir = dir;
      f.dir = dir;
      f.bent = !!bent;
      f.layer2 = this.layer2;
      f.name = `${label!.toLowerCase()} fitting`;
    } else {
      const c = world.spawn<DisposalConstruct>("/obj/structure/disposalconstruct", t);
      c.pipeType = path;
      c.dir = dir;
      c.name = `disposal ${label!.toLowerCase()} (unanchored)`;
    }
    this.playSound("sound/items/deconstruct.ogg", 50, true);
  }
}
// ---- pipe dispensers (original machinery/pipe/pipe_dispenser.dm): the RPD's menu, as a big anchored box ----
export class PipeDispenser extends Machinery {
  override type = "/obj/machinery/pipedispenser";
  wait = 0;
  get disposal() {
    return this.isType("/obj/machinery/pipedispenser/disposal");
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    const list = this.disposal ? RPD_DISPOSAL : RPD_ATMOS;
    user.client?.openWindow({ id: `picker:pipedisp${this.id}`, kind: "picker", title: this.name, width: 280, height: 420, data: { ui: "pipedispenser", action: "make", arg: "n", extra: { d: this.id }, options: list.map(([label], i) => ({ id: String(i), name: label })) } });
    return true;
  }
  /** feed fittings back in to recycle them */
  override attackBy(item: Item, user: Mob) {
    if (item instanceof PipeFitting || item instanceof DisposalConstruct || item.isType("/obj/item/pipe_meter")) {
      user.toChat(`<span class='notice'>You put ${escapeHtml(item.name)} back into ${escapeHtml(this.name)}.</span>`);
      if (user.isHolding(item)) user.unequip(item, true);
      item.qdel();
      return true;
    }
    if (item.isTool("wrench")) {
      this.anchored = !this.anchored;
      item.playSound("sound/items/ratchet.ogg", 50, true);
      user.toChat(`<span class='notice'>You ${this.anchored ? "fasten" : "unfasten"} ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  make(user: Mob, n: number) {
    if (Date.now() < this.wait || !this.anchored) return;
    const [label, path, bent] = (this.disposal ? RPD_DISPOSAL : RPD_ATMOS)[n] ?? [];
    const t = this.getTurf();
    if (!path || !typeExists(path) || !t) return;
    // Original: 1 second between pipes, 15 for disposal bits
    this.wait = Date.now() + (this.disposal ? 1500 : 1000);
    const dir = bent ? 5 : 2;
    if (!this.disposal) {
      const f = world.spawn<PipeFitting>("/obj/item/pipe", t);
      Object.assign(f, { pipeType: path, pipeDir: dir, bent: !!bent, name: `${label!.toLowerCase()} fitting` });
      f.dir = dir;
    } else {
      const c = world.spawn<DisposalConstruct>("/obj/structure/disposalconstruct", t);
      c.pipeType = path;
      c.dir = dir;
      c.name = `disposal ${label!.toLowerCase()} (unanchored)`;
    }
    this.playSound("sound/machines/click.ogg", 50, true);
    log(LogCategory.Game, `${user.ckey} dispensed a ${label} at ${t.x},${t.y},${t.z}`);
  }
}
registerUI("pipedispenser", (p, _a, params) => {
  const d = world.get(Number(params.d));
  if (d instanceof PipeDispenser && p.mob?.adjacent(d)) d.make(p.mob, Number(params.n));
});
registerType("/obj/machinery/pipedispenser", PipeDispenser);

registerUI("rpd", (p, _a, params) => {
  const r = world.get(Number(params.r));
  const m = p.mob;
  if (!(r instanceof RPD) || !m || r.loc !== m) return;
  const w = String(params.what);
  if (w === "mode") {
    r.rpdMode = r.rpdMode === "atmos" ? "disposal" : "atmos";
    r.rpdChoice = 0;
  } else if (w === "layer") r.layer2 = r.layer2 >= 3 ? 1 : r.layer2 + 1;
  else if (w.startsWith("p")) r.rpdChoice = Number(w.slice(1)) || 0;
  r.attackSelf(m);
});

registerType("/obj/item/pipe", PipeFitting);
registerType("/obj/structure/disposalconstruct", DisposalConstruct);
registerType("/obj/item/pipe_dispenser", RPD);
