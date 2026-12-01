// The ore silo. Ported from modules/mining/machine_silo.dm and datums/components/remote_materials.dm: one
// bluespace store for the station's minerals. Protolathes and circuit imprinters on the station draw from it instead
// of keeping their own, the silo can put any of them on hold or cut them off, and every deposit, ejection and print
// goes in its access log
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { AUTOLATHE, Lathe, MATERIAL_SHEETS, SHEET_VALUE } from "../research/research";
import { Stack } from "../items/items";
import { openUI, updateUIs, type UIHost } from "../ui";
import { stationTime } from "../util";

const e = escapeHtml;
const link = (label: string, act: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
const matName = (m: string) => m.split("/").pop()!;

interface SiloLog {
  timestamp: string;
  machine: string;
  area: string;
  action: string;
  noun: string;
  amount: number;
  materials: Record<string, number>;
}

/** GLOB.ore_silo_default */
export let oreSiloDefault: OreSilo | null = null;

/** Anything that draws on the silo: protolathes, imprinters, techfabs and the ore redemption machine */
export interface MaterialUser {
  id: number;
  name: string;
  z: number;
  destroyed: boolean;
  storedMaterials: Map<string, number>;
  buildType?: number;
  getTurf(): import("../../engine/turf").Turf | null;
  addTimer(fn: () => void, ds: number): unknown;
}
/** Everything that asked for remote materials, so a silo that loads later can find them */
const materialUsers = new Set<MaterialUser>();

/** The station's silo, if there is one (the ORM reports whether it's storing locally) */
export const siloOf = (u: MaterialUser) => (oreSiloDefault && oreSiloDefault.linked.has(u) ? oreSiloDefault : null);
export class OreSilo extends Machinery implements UIHost {
  override type = "/obj/machinery/ore_silo";
  uiKind = "browse";
  uiSize: [number, number] = [600, 550];
  /** material path -> amount, shared by reference with every connected lathe */
  stored = new Map<string, number>();
  linked = new Set<MaterialUser>();
  /** Lathes on hold keep their place but can't touch the silo */
  onHold = new Set<MaterialUser>();
  accessLogs: SiloLog[] = [];
  page = 1;
  override initialize() {
    super.initialize();
    if (!oreSiloDefault && this.z === world.stationZ) oreSiloDefault = this;
  }
  /** Map-loaded lathes that came before the silo connect now */
  lateInitialize() {
    if (oreSiloDefault !== this) return;
    for (const a of [...world.instancesOf(Lathe)]) this.connect(a);
    for (const a of [...materialUsers]) if (!a.destroyed) this.connect(a);
  }
  connect(l: MaterialUser) {
    if (l.z !== world.stationZ || l.buildType === AUTOLATHE || this.linked.has(l)) return;
    // Anything it held already goes into the pool
    for (const [m, n] of l.storedMaterials) this.stored.set(m, (this.stored.get(m) ?? 0) + n);
    l.storedMaterials = this.stored;
    this.linked.add(l);
  }
  disconnect(l: MaterialUser) {
    this.linked.delete(l);
    this.onHold.delete(l);
    if (l.storedMaterials === this.stored) l.storedMaterials = new Map();
  }
  setHold(l: MaterialUser, hold: boolean) {
    if (hold) {
      this.onHold.add(l);
      if (l.storedMaterials === this.stored) l.storedMaterials = new Map();
    } else {
      this.onHold.delete(l);
      // Anything put in while held joins the pool
      if (l.storedMaterials !== this.stored) for (const [m, n] of l.storedMaterials) this.stored.set(m, (this.stored.get(m) ?? 0) + n);
      l.storedMaterials = this.stored;
    }
  }
  override qdel() {
    if (oreSiloDefault === this) oreSiloDefault = null;
    for (const l of [...this.linked]) this.disconnect(l);
    // retrieve_all(): everything comes out as sheets
    for (const m of [...this.stored.keys()]) this.eject(m, Infinity);
    super.qdel();
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Stack) {
      const mat = Object.keys(MATERIAL_SHEETS).find((m) => item.isType(MATERIAL_SHEETS[m]));
      if (!mat) return user.toChat(`<span class='warning'>${e(this.name)} won't accept ${e(item.name)}!</span>`), true;
      const n = item.amount;
      this.stored.set(mat, (this.stored.get(mat) ?? 0) + n * SHEET_VALUE);
      user.unequip(item);
      item.qdel();
      user.toChat(`<span class='notice'>You insert ${n} sheet${n === 1 ? "" : "s"} into ${e(this.name)}.</span>`);
      this.log(this, "deposited", n, "sheets", { [mat]: SHEET_VALUE });
      return true;
    }
    if (item.isTool("multitool")) {
      (item as Item & { buffer?: unknown }).buffer = this;
      user.toChat(`<span class='notice'>You log ${e(this.name)} in the multitool's buffer.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>${e(this.name)} can be linked to techfabs, circuit printers and protolathes with a multitool.</span>`);
    return out;
  }
  /** retrieve_sheets(): up to `want` whole sheets out onto the floor */
  eject(m: string, want: number) {
    const sheet = MATERIAL_SHEETS[m];
    let count = Math.min(want, Math.floor((this.stored.get(m) ?? 0) / SHEET_VALUE));
    if (!sheet || count <= 0) return 0;
    this.stored.set(m, (this.stored.get(m) ?? 0) - count * SHEET_VALUE);
    const total = count;
    while (count > 0) {
      const s = world.spawn<Stack>(sheet, this.getTurf());
      s.amount = Math.min(50, count);
      count -= s.amount;
    }
    return total;
  }
  /** silo_log(): consecutive entries from the same machine doing the same thing merge */
  log(machine: { name: string; getTurf(): import("../../engine/turf").Turf | null }, action: string, amount: number, noun: string, mats: Record<string, number>) {
    if (!Object.keys(mats).length) return;
    const entry: SiloLog = { timestamp: stationTime(world.time), machine: machine.name, area: machine.getTurf()?.area.name ?? "Unknown", action, noun, amount, materials: {} };
    for (const [m, n] of Object.entries(mats)) entry.materials[m] = Number(n) * Math.abs(amount);
    const last = this.accessLogs[0];
    if (last && last.action === action && last.noun === noun && last.machine === entry.machine && last.area === entry.area) {
      last.timestamp = entry.timestamp;
      last.amount += amount;
      for (const [m, n] of Object.entries(entry.materials)) last.materials[m] = (last.materials[m] ?? 0) + n;
    } else this.accessLogs.unshift(entry);
    updateUIs(this);
  }
  uiTitle() {
    return "Ore Silo";
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this) && !user.incapacitated();
  }
  uiData() {
    let dat = "<div class='statusDisplay'><h2>Stored Material:</h2>";
    let any = false;
    for (const [m, amount] of this.stored) {
      const sheets = Math.round(amount) / SHEET_VALUE;
      if (!sheets) continue;
      dat += sheets >= 1 ? link("Eject", "eject", { m, n: 1 }) : "<span class='linkOff'>Eject</span>";
      dat += sheets >= 20 ? link("20x", "eject", { m, n: 20 }) : "<span class='linkOff'>20x</span>";
      dat += ` <b>${e(matName(m))}</b>: ${sheets} sheets<br>`;
      any = true;
    }
    if (!any) dat += "Nothing!";
    dat += "</div><div class='statusDisplay'><h2>Connected Machines:</h2>";
    for (const l of this.linked) {
      const held = this.onHold.has(l);
      dat += `${link("Remove", "remove", { id: l.id })}${link(held ? "Allow" : "Hold", "hold", { id: l.id, hold: !held })} <b>${e(l.name)}</b> in ${e(l.getTurf()?.area.name ?? "nowhere")}<br>`;
    }
    if (!this.linked.size) dat += "Nothing!";
    dat += "</div><div class='statusDisplay'><h2>Access Logs:</h2>";
    const pages = Math.max(1, Math.ceil(this.accessLogs.length / 30));
    const page = Math.max(1, Math.min(pages, this.page));
    if (pages > 1) for (let i = 1; i <= pages; i++) dat += i === page ? `<span class='linkOff'>${i}</span>` : link(String(i), "page", { n: i });
    dat += "<ol>";
    const len = this.accessLogs.length;
    const slice = this.accessLogs.slice((page - 1) * 30, page * 30);
    slice.forEach((x, i) => {
      const mats = Object.entries(x.materials).map(([m, n]) => `${x.amount < 0 ? "-" : "+"}${Math.round(n) / SHEET_VALUE} ${e(matName(m))}`).join(", ");
      dat += `<li value=${len - ((page - 1) * 30 + i)}>(${x.timestamp}) <b>${e(x.machine)}</b> in ${e(x.area)}<br>${e(x.action)} ${Math.abs(x.amount)}x ${e(x.noun)}<br>${mats}</li>`;
    });
    if (!slice.length) dat += "<li>Nothing!</li>";
    return { html: dat + "</ol></div>" };
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    const lathe = () => [...this.linked].find((l) => l.id === Number(params.id));
    if (action === "eject") {
      const m = String(params.m);
      const n = this.eject(m, Math.max(1, Number(params.n) || 1));
      if (n) this.log(this, "ejected", -n, "sheets", { [m]: SHEET_VALUE });
    } else if (action === "remove") {
      const l = lathe();
      if (l) this.disconnect(l);
    } else if (action === "hold") {
      const l = lathe();
      if (l) this.setHold(l, params.hold === true);
    } else if (action === "page") this.page = Number(params.n) || 1;
    else return false;
    updateUIs(this);
    return true;
  }
}

world.events.on("remoteMaterials", (l: MaterialUser) => {
  materialUsers.add(l);
  // Built mid-round: hook it up once it is placed
  const hook = () => oreSiloDefault && !oreSiloDefault.destroyed && oreSiloDefault.connect(l);
  if (l.getTurf()) hook();
  else l.addTimer(hook, 1);
});
world.events.on("latheMaterials", (l: MaterialUser, action: string, amount: number, noun: string, mats: Record<string, number>) => {
  const silo = oreSiloDefault;
  if (silo && silo.linked.has(l) && !silo.onHold.has(l)) silo.log(l, action, amount, noun, mats);
});

registerType("/obj/machinery/ore_silo", OreSilo);
